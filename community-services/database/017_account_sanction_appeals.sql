-- Restricted recovery and exact-sanction appeal review. No live auth or grants.
BEGIN;
CREATE TABLE erafield_private.account_sanction_appeals (
 appeal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sanction_event_id uuid NOT NULL REFERENCES erafield_private.account_governance_events(event_id),
 sanction_revision bigint NOT NULL CHECK(sanction_revision>=0),
 appellant_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 explanation text NOT NULL CHECK(char_length(explanation) BETWEEN 1 AND 2000 AND btrim(explanation)<>'' AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(appellant_id,request_id), UNIQUE(sanction_event_id,sanction_revision)
);
CREATE TABLE erafield_private.account_sanction_reviews (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 appeal_id uuid UNIQUE NOT NULL REFERENCES erafield_private.account_sanction_appeals(appeal_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 outcome text NOT NULL CHECK(outcome IN('uphold','reverse')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 old_revision bigint NOT NULL CHECK(old_revision>=0),
 new_revision bigint NOT NULL,
 old_status text NOT NULL CHECK(old_status IN('active','banned')),
 new_status text NOT NULL CHECK(new_status IN('active','banned')),
 old_restriction timestamptz,new_restriction timestamptz,
 resumed_sanction_event_id uuid REFERENCES erafield_private.account_governance_events(event_id),
 session_revocation_sha256 text COLLATE "C" CHECK(char_length(session_revocation_sha256)=64 AND session_revocation_sha256 ~ '^[0-9a-f]{64}$'),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id),
 CHECK((outcome='reverse' AND new_revision=old_revision+1) OR (outcome='uphold' AND new_revision=old_revision AND new_status=old_status AND new_restriction IS NOT DISTINCT FROM old_restriction)),
 CHECK((session_revocation_sha256 IS NOT NULL)=(outcome='reverse' AND old_status='banned')),
 CHECK(resumed_sanction_event_id IS NULL OR (outcome='reverse' AND new_status='active' AND new_restriction IS NOT NULL))
);
-- Only a separately authenticated, freshly reauthenticated recovery adapter
-- may invoke these narrow owner-scoped functions. Never use as general auth.
CREATE FUNCTION erafield_private.lock_sanction_subject(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RECOVERY_REQUIRES_READ_COMMITTED'; END IF;
 PERFORM 1 FROM erafield_private.accounts WHERE account_id=actor_key AND role='player' AND status IN('active','banned') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RECOVERY_NOT_ELIGIBLE'; END IF;
END; $$;
-- Resolve the effective sanction at an audited revision, never by fuzzy
-- timestamp matching. A reversal can explicitly resume an earlier restriction.
CREATE FUNCTION erafield_private.sanction_source_at(target_key uuid,revision_key bigint)
RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT source_id FROM (
 SELECT e.event_id AS source_id FROM erafield_private.account_governance_events e
 WHERE e.target_id=target_key AND e.new_revision=revision_key AND e.action IN('ban','restrict_publishing')
 UNION ALL
 SELECT r.resumed_sanction_event_id FROM erafield_private.account_sanction_reviews r
 JOIN erafield_private.account_sanction_appeals a ON a.appeal_id=r.appeal_id
 WHERE a.appellant_id=target_key AND r.outcome='reverse' AND r.new_revision=revision_key AND r.resumed_sanction_event_id IS NOT NULL
 ) x
$$;
CREATE FUNCTION erafield_private.sanction_matches_current(target_key uuid,sanction_key uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=pg_catalog,erafield_private AS $$
 SELECT EXISTS(
 SELECT 1 FROM erafield_private.account_governance_events e JOIN erafield_private.accounts a ON a.account_id=e.target_id
 WHERE e.event_id=sanction_key AND e.target_id=target_key AND e.event_id=erafield_private.sanction_source_at(target_key,a.governance_revision)
 AND a.role='player' AND e.new_restriction IS NOT DISTINCT FROM a.publishing_restricted_until
 AND ((e.action='ban' AND a.status='banned') OR (e.action='restrict_publishing' AND a.status='active' AND a.publishing_restricted_until>clock_timestamp()))
 )
$$;
CREATE FUNCTION erafield_private.submit_account_sanction_appeal(actor_key uuid,request_key uuid,sanction_key uuid,expected_revision bigint,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.account_sanction_appeals%ROWTYPE; result uuid; rev bigint;
BEGIN
 PERFORM erafield_private.lock_sanction_subject(actor_key);
 SELECT * INTO old FROM erafield_private.account_sanction_appeals WHERE appellant_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.sanction_event_id,old.sanction_revision,old.explanation) IS DISTINCT FROM ROW(sanction_key,expected_revision,explanation_text) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.appeal_id; END IF;
 IF NOT erafield_private.sanction_matches_current(actor_key,sanction_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_NOT_APPEALABLE'; END IF;
 SELECT governance_revision INTO STRICT rev FROM erafield_private.accounts WHERE account_id=actor_key;
 IF rev IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_SANCTION_APPEAL'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.account_sanction_appeals WHERE sanction_event_id=sanction_key AND sanction_revision=rev) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_APPEAL_ALREADY_EXISTS'; END IF;
 INSERT INTO erafield_private.account_sanction_appeals(sanction_event_id,sanction_revision,appellant_id,request_id,explanation)
 VALUES(sanction_key,rev,actor_key,request_key,explanation_text) RETURNING appeal_id INTO result;
 RETURN result;
END; $$;

-- Ban reversal is a candidate database transition ONLY. The future trusted
-- adapter must revoke old provider sessions and prevent stale credentials
-- regaining access; the receipt digest is not that proof by itself.
CREATE FUNCTION erafield_private.review_account_sanction_appeal(actor_key uuid,request_key uuid,appeal_key uuid,review_outcome text,review_reason text,revocation_digest text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE a erafield_private.account_sanction_appeals%ROWTYPE; e erafield_private.account_governance_events%ROWTYPE;
 t erafield_private.accounts%ROWTYPE; old erafield_private.account_sanction_reviews%ROWTYPE; staff_role text;
 status_after text; restriction_after timestamptz; revision_after bigint; result uuid; resumed uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RECOVERY_REQUIRES_READ_COMMITTED'; END IF;
 SELECT * INTO a FROM erafield_private.account_sanction_appeals WHERE appeal_id=appeal_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_APPEAL_NOT_FOUND'; END IF;
 PERFORM 1 FROM erafield_private.accounts WHERE account_id IN(actor_key,a.appellant_id) ORDER BY account_id FOR UPDATE;
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT role INTO STRICT staff_role FROM erafield_private.accounts WHERE account_id=actor_key;
 SELECT * INTO STRICT e FROM erafield_private.account_governance_events WHERE event_id=a.sanction_event_id;
 IF e.action NOT IN('ban','restrict_publishing') OR e.target_id<>a.appellant_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SANCTION_SOURCE'; END IF;
 IF actor_key IN(a.appellant_id,e.actor_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_APPEAL_CONFLICT_OF_INTEREST'; END IF;
 IF e.action='ban' AND staff_role<>'administrator' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMIN_REQUIRED'; END IF;
 SELECT * INTO old FROM erafield_private.account_sanction_reviews WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.appeal_id,old.outcome,old.reason,old.session_revocation_sha256) IS DISTINCT FROM ROW(appeal_key,review_outcome,review_reason,revocation_digest) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.event_id; END IF;
 IF review_outcome IS NULL OR review_outcome NOT IN('uphold','reverse') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SANCTION_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.account_sanction_reviews WHERE appeal_id=appeal_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_APPEAL_ALREADY_REVIEWED'; END IF;
 IF NOT erafield_private.sanction_matches_current(a.appellant_id,e.event_id) OR a.sanction_revision IS DISTINCT FROM (SELECT governance_revision FROM erafield_private.accounts WHERE account_id=a.appellant_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_SANCTION_APPEAL'; END IF;
 IF review_outcome='reverse' AND e.action='ban' THEN
  IF revocation_digest IS NULL OR char_length(revocation_digest)<>64 OR revocation_digest COLLATE "C" !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_REVOCATION_EVIDENCE_REQUIRED'; END IF;
 ELSIF revocation_digest IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNEXPECTED_REVOCATION_EVIDENCE'; END IF;
 SELECT * INTO STRICT t FROM erafield_private.accounts WHERE account_id=a.appellant_id;
 status_after:=t.status;restriction_after:=t.publishing_restricted_until;revision_after:=t.governance_revision;
 IF review_outcome='reverse' THEN
  IF e.action='ban' THEN status_after:='active';
  ELSE restriction_after:=e.old_restriction; END IF;
  -- Carry the exact prior restriction's source into the new revision. If
  -- previous audited state cannot be resolved, fail closed rather than invent it.
  IF restriction_after>clock_timestamp() THEN
   resumed:=erafield_private.sanction_source_at(a.appellant_id,e.old_revision);
   IF NOT EXISTS(SELECT 1 FROM erafield_private.account_governance_events prior WHERE prior.event_id=resumed AND prior.target_id=a.appellant_id AND prior.action='restrict_publishing' AND prior.new_restriction=restriction_after) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PRIOR_SANCTION_SOURCE_UNRESOLVED';
   END IF;
  END IF;
  UPDATE erafield_private.accounts SET status=status_after,publishing_restricted_until=restriction_after WHERE account_id=a.appellant_id RETURNING governance_revision INTO revision_after;
 END IF;
 INSERT INTO erafield_private.account_sanction_reviews(appeal_id,actor_id,request_id,outcome,reason,old_revision,new_revision,old_status,new_status,old_restriction,new_restriction,resumed_sanction_event_id,session_revocation_sha256)
 VALUES(appeal_key,actor_key,request_key,review_outcome,review_reason,t.governance_revision,revision_after,t.status,status_after,t.publishing_restricted_until,restriction_after,resumed,revocation_digest)
 RETURNING event_id INTO result;
 RETURN result;
END; $$;

-- Private recovery inbox: only the authenticated player's own sanction history
-- and review outcomes. No cloud data, actor identity or session evidence.
CREATE FUNCTION erafield_private.list_account_sanction_cases(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(sanction_event_id uuid,sanction_revision bigint,action text,reason text,recorded_at timestamptz,restriction_until timestamptz,is_current boolean,
 appeal_id uuid,appeal_explanation text,review_outcome text,review_reason text,reviewed_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_sanction_subject(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_RECOVERY_QUERY'; END IF;
 RETURN QUERY
 WITH owned AS (
  SELECT e.*,ac.governance_revision AS current_rev,erafield_private.sanction_matches_current(actor_key,e.event_id) AS effective
  FROM erafield_private.account_governance_events e JOIN erafield_private.accounts ac ON ac.account_id=e.target_id
  WHERE e.target_id=actor_key AND e.action IN('ban','restrict_publishing')
 ), episodes AS (
  SELECT e.event_id,e.new_revision AS episode_revision FROM owned e
  UNION SELECT a.sanction_event_id,a.sanction_revision FROM erafield_private.account_sanction_appeals a WHERE a.appellant_id=actor_key
  UNION SELECT e.event_id,e.current_rev FROM owned e WHERE e.effective
 )
 SELECT e.event_id,x.episode_revision,e.action,e.reason,e.recorded_at,e.new_restriction,(e.effective AND x.episode_revision=e.current_rev),
 a.appeal_id,a.explanation,r.outcome,r.reason,r.reviewed_at
 FROM episodes x JOIN owned e ON e.event_id=x.event_id
 LEFT JOIN erafield_private.account_sanction_appeals a ON a.sanction_event_id=x.event_id AND a.sanction_revision=x.episode_revision AND a.appellant_id=actor_key
 LEFT JOIN erafield_private.account_sanction_reviews r ON r.appeal_id=a.appeal_id
 ORDER BY (e.effective AND x.episode_revision=e.current_rev) DESC,x.episode_revision DESC,e.event_id LIMIT page_limit;
END; $$;

-- Extend the existing typed outbox without replacing the queue, leases or
-- historical outcomes. The review is also the recipient-bound notice source.
ALTER TABLE erafield_private.community_audit_intents ADD COLUMN sanction_review_event_id uuid UNIQUE REFERENCES erafield_private.account_sanction_reviews(event_id);
ALTER TABLE erafield_private.community_audit_intents DROP CONSTRAINT community_audit_intents_check;
ALTER TABLE erafield_private.community_audit_intents ADD CONSTRAINT community_audit_exact_source CHECK(num_nonnulls(content_event_id,governance_event_id,appeal_review_id,reinstatement_event_id,sanction_review_event_id)=1);
ALTER TABLE erafield_private.community_audit_intents ADD CONSTRAINT community_audit_sanction_id CHECK(sanction_review_event_id IS NULL OR event_id=sanction_review_event_id);
CREATE FUNCTION erafield_private.capture_sanction_review_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 INSERT INTO erafield_private.community_audit_intents(event_id,sanction_review_event_id) VALUES(NEW.event_id,NEW.event_id);
 RETURN NEW;
END; $$;
CREATE TRIGGER capture_sanction_review_audit AFTER INSERT ON erafield_private.account_sanction_reviews FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_sanction_review_audit();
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
 JOIN erafield_private.account_sanction_appeals a ON a.appeal_id=r.appeal_id JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['account_sanction_appeals','account_sanction_reviews'] LOOP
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
