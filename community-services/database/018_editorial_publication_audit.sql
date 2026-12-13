-- Extend common audit with editorial and admitted publication history.
-- Backfilled intents are local only; external replay requires separate approval.
BEGIN;
ALTER TABLE erafield_private.community_audit_intents
 ADD COLUMN publication_reservation_id uuid UNIQUE REFERENCES erafield_private.publication_reservations(reservation_id),
 ADD COLUMN flag_publication_id uuid UNIQUE REFERENCES erafield_private.community_flags(flag_id),
 ADD COLUMN featured_assignment_id uuid UNIQUE REFERENCES erafield_private.featured_assignments(assignment_id),
 ADD COLUMN featured_cancellation_id uuid UNIQUE REFERENCES erafield_private.featured_cancellations(assignment_id);
ALTER TABLE erafield_private.community_audit_intents DROP CONSTRAINT community_audit_exact_source;
ALTER TABLE erafield_private.community_audit_intents ADD CONSTRAINT community_audit_exact_source
 CHECK(num_nonnulls(content_event_id,governance_event_id,appeal_review_id,reinstatement_event_id,sanction_review_event_id,
 publication_reservation_id,flag_publication_id,featured_assignment_id,featured_cancellation_id)=1);

-- Only actual finalized/admitted versions, including superseded/hidden ones.
-- Pending/cancelled reservations must not produce publication messages.
INSERT INTO erafield_private.community_audit_intents(publication_reservation_id,created_at)
 SELECT p.reservation_id,p.finalized_at FROM erafield_private.publication_reservations p
 JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
 WHERE p.finalized_at IS NOT NULL AND p.cancelled_at IS NULL;
INSERT INTO erafield_private.community_audit_intents(flag_publication_id,created_at)
 SELECT flag_id,published_at FROM erafield_private.community_flags;
INSERT INTO erafield_private.community_audit_intents(featured_assignment_id,created_at)
 SELECT assignment_id,created_at FROM erafield_private.featured_assignments;
INSERT INTO erafield_private.community_audit_intents(featured_cancellation_id,created_at)
 SELECT assignment_id,cancelled_at FROM erafield_private.featured_cancellations;

CREATE FUNCTION erafield_private.capture_editorial_publication_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'publication_reservations' THEN
  -- Trigger runs only at finalization; verify admission and published pointer.
  IF NOT EXISTS(SELECT 1 FROM erafield_private.scenario_admissions a
    JOIN erafield_private.scenarios s USING(scenario_id)
    WHERE a.scenario_id=NEW.scenario_id AND a.version_id=NEW.version_id
      AND s.current_version_id=NEW.version_id AND s.owner_id=NEW.owner_id AND s.visibility='published')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='AUDIT_PUBLICATION_STATE_MISMATCH'; END IF;
  INSERT INTO erafield_private.community_audit_intents(publication_reservation_id,created_at) VALUES(NEW.reservation_id,NEW.finalized_at);
 WHEN 'community_flags' THEN
  INSERT INTO erafield_private.community_audit_intents(flag_publication_id,created_at) VALUES(NEW.flag_id,NEW.published_at);
 WHEN 'featured_assignments' THEN
  INSERT INTO erafield_private.community_audit_intents(featured_assignment_id,created_at) VALUES(NEW.assignment_id,NEW.created_at);
 WHEN 'featured_cancellations' THEN
  INSERT INTO erafield_private.community_audit_intents(featured_cancellation_id,created_at) VALUES(NEW.assignment_id,NEW.cancelled_at);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNKNOWN_EDITORIAL_AUDIT_SOURCE'; END CASE;
 RETURN NEW;
END; $$;
CREATE TRIGGER capture_publication_audit AFTER UPDATE ON erafield_private.publication_reservations
 FOR EACH ROW WHEN(OLD.finalized_at IS NULL AND NEW.finalized_at IS NOT NULL)
 EXECUTE FUNCTION erafield_private.capture_editorial_publication_audit();
CREATE TRIGGER capture_flag_publication_audit AFTER INSERT ON erafield_private.community_flags
 FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_editorial_publication_audit();
CREATE TRIGGER capture_featured_audit AFTER INSERT ON erafield_private.featured_assignments
 FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_editorial_publication_audit();
CREATE TRIGGER capture_featured_audit AFTER INSERT ON erafield_private.featured_cancellations
 FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_editorial_publication_audit();

-- Retain existing projection signature and lease-scoped reader.
CREATE OR REPLACE VIEW erafield_private.community_audit_projection AS
SELECT i.event_id,p.channel_key,'content-decision'::text AS event_kind,p.target_kind,p.target_id,p.version_id,p.outcome AS action,p.decided_at AS recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_moderation_projection p ON p.event_id=i.content_event_id
UNION ALL
SELECT i.event_id,p.channel_key,'account-governance','account',p.target_id,NULL::uuid,p.action,p.recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_account_governance_projection p ON p.event_id=i.governance_event_id
UNION ALL
SELECT i.event_id,'moderation-logs','appeal-review',CASE WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(r.flag_id,r.scenario_id),r.version_id,v.outcome,v.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.content_appeal_reviews v ON v.appeal_id=i.appeal_review_id
 JOIN erafield_private.content_appeals a ON a.appeal_id=v.appeal_id JOIN erafield_private.content_decisions d USING(decision_id) JOIN erafield_private.content_reports r USING(report_id)
UNION ALL
SELECT i.event_id,'moderation-logs','content-reinstatement',CASE WHEN e.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(e.flag_id,e.scenario_id),e.version_id,'reinstated',x.restored_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.content_reinstatements x ON x.event_id=i.reinstatement_event_id
 JOIN erafield_private.content_unlisting_epochs e USING(decision_id)
UNION ALL
SELECT i.event_id,'moderation-logs','sanction-appeal-review','account',a.appellant_id,NULL::uuid,e.action||':'||r.outcome,r.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.account_sanction_reviews r ON r.event_id=i.sanction_review_event_id
 JOIN erafield_private.account_sanction_appeals a ON a.appeal_id=r.appeal_id JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id
UNION ALL
SELECT i.event_id,'publication-logs','scenario-publication','scenario',p.scenario_id,p.version_id,p.kind,p.finalized_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.publication_reservations p ON p.reservation_id=i.publication_reservation_id
 JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
 WHERE p.finalized_at IS NOT NULL AND p.cancelled_at IS NULL
UNION ALL
SELECT i.event_id,'publication-logs','flag-publication','flag',f.flag_id,NULL::uuid,'new',f.published_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.community_flags f ON f.flag_id=i.flag_publication_id
UNION ALL
SELECT i.event_id,'editorial-logs','featured-editorial','scenario',f.scenario_id,f.version_id,'scheduled',f.created_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.featured_assignments f ON f.assignment_id=i.featured_assignment_id
UNION ALL
SELECT i.event_id,'editorial-logs','featured-editorial','scenario',f.scenario_id,f.version_id,'cancelled',c.cancelled_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.featured_cancellations c ON c.assignment_id=i.featured_cancellation_id
 JOIN erafield_private.featured_assignments f USING(assignment_id);
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
