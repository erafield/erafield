-- Unified typed audit delivery foundation. Keep existing event IDs, leases and results.
-- No actual Discord transport or runtime grants.
BEGIN;
CREATE TABLE erafield_private.community_audit_intents (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 content_event_id uuid UNIQUE REFERENCES erafield_private.moderation_delivery_intents(event_id),
 governance_event_id uuid UNIQUE REFERENCES erafield_private.account_governance_delivery_intents(event_id),
 appeal_review_id uuid UNIQUE REFERENCES erafield_private.content_appeal_reviews(appeal_id),
 reinstatement_event_id uuid UNIQUE REFERENCES erafield_private.content_reinstatements(event_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(num_nonnulls(content_event_id,governance_event_id,appeal_review_id,reinstatement_event_id)=1),
 CHECK(content_event_id IS NULL OR event_id=content_event_id),
 CHECK(governance_event_id IS NULL OR event_id=governance_event_id),
 CHECK(reinstatement_event_id IS NULL OR event_id=reinstatement_event_id)
);
-- Backfill before changing the old queue FK. Preserve every existing lease,
-- attempt, terminal result and event ID, never requeue completed effects.
INSERT INTO erafield_private.community_audit_intents(event_id,content_event_id,created_at)
 SELECT event_id,event_id,created_at FROM erafield_private.moderation_delivery_intents;
INSERT INTO erafield_private.community_audit_intents(event_id,governance_event_id,created_at)
 SELECT event_id,event_id,created_at FROM erafield_private.account_governance_delivery_intents;
INSERT INTO erafield_private.community_audit_intents(appeal_review_id,created_at)
 SELECT appeal_id,reviewed_at FROM erafield_private.content_appeal_reviews;
INSERT INTO erafield_private.community_audit_intents(event_id,reinstatement_event_id,created_at)
 SELECT event_id,event_id,restored_at FROM erafield_private.content_reinstatements;
ALTER TABLE erafield_private.moderation_delivery_jobs DROP CONSTRAINT moderation_delivery_jobs_event_id_fkey;
ALTER TABLE erafield_private.moderation_delivery_jobs ADD CONSTRAINT moderation_delivery_jobs_community_event_fkey FOREIGN KEY(event_id) REFERENCES erafield_private.community_audit_intents(event_id);
INSERT INTO erafield_private.moderation_delivery_jobs(event_id)
 SELECT event_id FROM erafield_private.community_audit_intents ON CONFLICT(event_id) DO NOTHING;
DROP TRIGGER moderation_delivery_enqueue ON erafield_private.moderation_delivery_intents;
DROP FUNCTION erafield_private.enqueue_moderation_delivery();
CREATE TABLE erafield_private.appeal_outcome_notices (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.community_audit_intents(event_id),
 recipient_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 appeal_id uuid NOT NULL REFERENCES erafield_private.content_appeals(appeal_id),
 notice_kind text NOT NULL CHECK(notice_kind IN('appeal-reviewed','content-reinstated')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(appeal_id,notice_kind)
);
INSERT INTO erafield_private.appeal_outcome_notices(event_id,recipient_id,appeal_id,notice_kind,created_at)
 SELECT i.event_id,a.appellant_id,a.appeal_id,'appeal-reviewed',i.created_at
 FROM erafield_private.community_audit_intents i JOIN erafield_private.content_appeals a ON a.appeal_id=i.appeal_review_id;
INSERT INTO erafield_private.appeal_outcome_notices(event_id,recipient_id,appeal_id,notice_kind,created_at)
 SELECT i.event_id,a.appellant_id,a.appeal_id,'content-reinstated',i.created_at
 FROM erafield_private.community_audit_intents i JOIN erafield_private.content_reinstatements x ON x.event_id=i.reinstatement_event_id JOIN erafield_private.content_appeals a ON a.appeal_id=x.appeal_id;

CREATE FUNCTION erafield_private.enqueue_community_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 INSERT INTO erafield_private.moderation_delivery_jobs(event_id) VALUES(NEW.event_id);
 IF NEW.appeal_review_id IS NOT NULL THEN
  INSERT INTO erafield_private.appeal_outcome_notices(event_id,recipient_id,appeal_id,notice_kind)
  SELECT NEW.event_id,a.appellant_id,a.appeal_id,'appeal-reviewed' FROM erafield_private.content_appeals a WHERE a.appeal_id=NEW.appeal_review_id;
 ELSIF NEW.reinstatement_event_id IS NOT NULL THEN
  INSERT INTO erafield_private.appeal_outcome_notices(event_id,recipient_id,appeal_id,notice_kind)
  SELECT NEW.event_id,a.appellant_id,a.appeal_id,'content-reinstated' FROM erafield_private.content_reinstatements x JOIN erafield_private.content_appeals a USING(appeal_id) WHERE x.event_id=NEW.reinstatement_event_id;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER community_audit_enqueue AFTER INSERT ON erafield_private.community_audit_intents FOR EACH ROW EXECUTE FUNCTION erafield_private.enqueue_community_audit();
CREATE FUNCTION erafield_private.capture_community_audit_intent() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'moderation_delivery_intents' THEN INSERT INTO erafield_private.community_audit_intents(event_id,content_event_id) VALUES(NEW.event_id,NEW.event_id);
 WHEN 'account_governance_delivery_intents' THEN INSERT INTO erafield_private.community_audit_intents(event_id,governance_event_id) VALUES(NEW.event_id,NEW.event_id);
 WHEN 'content_appeal_reviews' THEN INSERT INTO erafield_private.community_audit_intents(appeal_review_id) VALUES(NEW.appeal_id);
 WHEN 'content_reinstatements' THEN INSERT INTO erafield_private.community_audit_intents(event_id,reinstatement_event_id) VALUES(NEW.event_id,NEW.event_id);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNKNOWN_AUDIT_SOURCE'; END CASE;
 RETURN NEW;
END; $$;
CREATE TRIGGER capture_community_audit AFTER INSERT ON erafield_private.moderation_delivery_intents FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_community_audit_intent();
CREATE TRIGGER capture_community_audit AFTER INSERT ON erafield_private.account_governance_delivery_intents FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_community_audit_intent();
CREATE TRIGGER capture_community_audit AFTER INSERT ON erafield_private.content_appeal_reviews FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_community_audit_intent();
CREATE TRIGGER capture_community_audit AFTER INSERT ON erafield_private.content_reinstatements FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_community_audit_intent();

-- Narrow common transport projection. User text, private identities, reasons,
-- evidence/credentials and storage keys never enter this view. Target UUID
-- remains pseudonymous personal data in account events; restrict channels.
CREATE VIEW erafield_private.community_audit_projection AS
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
 JOIN erafield_private.content_unlisting_epochs e USING(decision_id);

-- Lease-scoped read for future trusted dispatcher; no arbitrary URL/channel
-- destination from a caller. The external worker still must validate lease
-- and handle timeouts/ambiguity; DB read is not proof of actual delivery.
CREATE FUNCTION erafield_private.read_claimed_community_audit(target_event uuid,token uuid)
RETURNS SETOF erafield_private.community_audit_projection
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM 1 FROM erafield_private.moderation_delivery_jobs j WHERE j.event_id=target_event AND j.state='leased' AND j.lease_id=token AND j.lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_LEASE_INVALID'; END IF;
 RETURN QUERY SELECT p.* FROM erafield_private.community_audit_projection p WHERE p.event_id=target_event;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='AUDIT_PROJECTION_MISSING'; END IF;
END; $$;
CREATE FUNCTION erafield_private.list_appeal_outcome_notices(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(event_id uuid,appeal_id uuid,notice_kind text,outcome text,reason text,created_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_NOTICE_QUERY'; END IF;
 RETURN QUERY SELECT n.event_id,n.appeal_id,n.notice_kind,
 CASE WHEN n.notice_kind='appeal-reviewed' THEN v.outcome ELSE 'reinstated' END,
 CASE WHEN n.notice_kind='appeal-reviewed' THEN v.reason ELSE x.reason END,n.created_at
 FROM erafield_private.appeal_outcome_notices n JOIN erafield_private.content_appeals a ON a.appeal_id=n.appeal_id AND a.appellant_id=n.recipient_id
 JOIN erafield_private.community_audit_intents i ON i.event_id=n.event_id
 LEFT JOIN erafield_private.content_appeal_reviews v ON v.appeal_id=i.appeal_review_id
 LEFT JOIN erafield_private.content_reinstatements x ON x.event_id=i.reinstatement_event_id
 WHERE n.recipient_id=actor_key ORDER BY n.created_at DESC,n.event_id LIMIT page_limit;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['community_audit_intents','appeal_outcome_notices'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
 EXECUTE format('ALTER TABLE erafield_private.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
 REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
 REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
