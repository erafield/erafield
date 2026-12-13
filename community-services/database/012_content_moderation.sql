-- Candidate reports, typed content decisions, private audit and delivery intents.
-- No actual Discord transport, staff identity adapter, or public permissions.
BEGIN;
CREATE TABLE erafield_private.content_reports (
 report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reporter_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 scenario_id uuid, version_id uuid,
 flag_id uuid REFERENCES erafield_private.community_flags(flag_id),
 category text NOT NULL CHECK(category IN('rights','metadata','content','other')),
 explanation text NOT NULL CHECK(char_length(explanation) BETWEEN 1 AND 2000 AND btrim(explanation)<>'' AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(reporter_id,request_id),
 CHECK((scenario_id IS NOT NULL AND version_id IS NOT NULL AND flag_id IS NULL) OR (scenario_id IS NULL AND version_id IS NULL AND flag_id IS NOT NULL)),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id)
);
CREATE INDEX content_reports_by_reporter ON erafield_private.content_reports(reporter_id,created_at);
CREATE TABLE erafield_private.content_decisions (
 decision_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 report_id uuid UNIQUE NOT NULL REFERENCES erafield_private.content_reports(report_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 affected_owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 outcome text NOT NULL CHECK(outcome IN('dismiss','unlist')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id)
);
-- Private authoritative event and redacted transport intent. The event and
-- intent commit atomically with the decision. No user prose in Discord payload.
CREATE TABLE erafield_private.moderation_audit (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid UNIQUE NOT NULL REFERENCES erafield_private.content_decisions(decision_id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.moderation_delivery_intents (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.moderation_audit(event_id),
 channel_key text NOT NULL CHECK(channel_key='moderation-logs'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Recipient-bound notices, not sent email or actual UI notifications.
CREATE TABLE erafield_private.moderation_notices (
 decision_id uuid NOT NULL REFERENCES erafield_private.content_decisions(decision_id),
 recipient_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 notice_kind text NOT NULL CHECK(notice_kind IN('report-result','content-unlisted')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(decision_id,recipient_id,notice_kind)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['content_reports','content_decisions','moderation_audit','moderation_delivery_intents','moderation_notices'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
 END LOOP;
END; $$;
CREATE FUNCTION erafield_private.submit_content_report(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,f_id uuid,category_key text,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.content_reports%ROWTYPE; result uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 SELECT * INTO old FROM erafield_private.content_reports WHERE reporter_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.scenario_id,old.version_id,old.flag_id,old.category,old.explanation) IS DISTINCT FROM ROW(s_id,v_id,f_id,category_key,explanation_text) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.report_id;
 END IF;
 IF s_id IS NOT NULL AND v_id IS NOT NULL AND f_id IS NULL THEN
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=s_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=s_id AND version_id=v_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_TARGET_NOT_PUBLIC'; END IF;
 ELSIF s_id IS NULL AND v_id IS NULL AND f_id IS NOT NULL THEN
 PERFORM 1 FROM erafield_private.community_flags WHERE flag_id=f_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=f_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_TARGET_NOT_PUBLIC'; END IF;
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REPORT_TARGET'; END IF;
 -- Provisional abuse bound; active verified identity enforced by future adapter.
 IF (SELECT count(*) FROM erafield_private.content_reports WHERE reporter_id=actor_key AND created_at>clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_RATE_LIMIT'; END IF;
 INSERT INTO erafield_private.content_reports(reporter_id,request_id,scenario_id,version_id,flag_id,category,explanation)
 VALUES(actor_key,request_key,s_id,v_id,f_id,category_key,explanation_text) RETURNING report_id INTO result;
 RETURN result;
END; $$;
CREATE FUNCTION erafield_private.lock_moderation_staff(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND role IN('moderator','administrator')) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_REQUIRED'; END IF;
END; $$;
CREATE FUNCTION erafield_private.decide_content_report(actor_key uuid,request_key uuid,report_key uuid,decision_outcome text,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.content_reports%ROWTYPE; old erafield_private.content_decisions%ROWTYPE; target_owner uuid; result uuid; event_key uuid;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO old FROM erafield_private.content_decisions WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.report_id,old.outcome,old.reason) IS DISTINCT FROM ROW(report_key,decision_outcome,decision_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.decision_id;
 END IF;
 IF decision_outcome IS NULL OR decision_outcome NOT IN('dismiss','unlist') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_OUTCOME'; END IF;
 SELECT * INTO r FROM erafield_private.content_reports WHERE report_id=report_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_NOT_FOUND'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.content_decisions WHERE report_id=report_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_ALREADY_DECIDED'; END IF;
 IF r.scenario_id IS NOT NULL THEN
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.scenarios WHERE scenario_id=r.scenario_id FOR UPDATE;
 ELSE
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.community_flags WHERE flag_id=r.flag_id FOR UPDATE;
 END IF;
 IF actor_key IN(r.reporter_id,target_owner) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='MODERATION_CONFLICT_OF_INTEREST'; END IF;
 IF decision_outcome='unlist' THEN
 IF r.scenario_id IS NOT NULL THEN
 -- A report on v1 does not authorize removal of an unreviewed v2.
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=r.scenario_id AND version_id=r.version_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
 UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=r.scenario_id;
 ELSE
 IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=r.flag_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
 INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES(r.flag_id,actor_key,decision_reason);
 END IF;
 END IF;
 INSERT INTO erafield_private.content_decisions(report_id,actor_id,affected_owner_id,request_id,outcome,reason)
 VALUES(report_key,actor_key,target_owner,request_key,decision_outcome,decision_reason) RETURNING decision_id INTO result;
 INSERT INTO erafield_private.moderation_audit(decision_id) VALUES(result) RETURNING event_id INTO event_key;
 INSERT INTO erafield_private.moderation_delivery_intents(event_id,channel_key) VALUES(event_key,'moderation-logs');
 INSERT INTO erafield_private.moderation_notices(decision_id,recipient_id,notice_kind) VALUES(result,r.reporter_id,'report-result');
 IF decision_outcome='unlist' THEN INSERT INTO erafield_private.moderation_notices(decision_id,recipient_id,notice_kind) VALUES(result,target_owner,'content-unlisted'); END IF;
 RETURN result;
END; $$;
-- Allowlisted projection: no reporter identity, reasons, source text, target
-- owner username, credentials, or private campaign data.
CREATE VIEW erafield_private.discord_moderation_projection AS
SELECT i.event_id,i.channel_key,d.decision_id,d.outcome,
 CASE WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END AS target_kind,
 coalesce(r.flag_id,r.scenario_id) AS target_id,
 r.version_id,d.decided_at
FROM erafield_private.moderation_delivery_intents i JOIN erafield_private.moderation_audit a USING(event_id)
 JOIN erafield_private.content_decisions d USING(decision_id) JOIN erafield_private.content_reports r USING(report_id);

-- Only recipient's notices. Reporter sees outcome, not staff-only reason or
-- identity of other participants. Affected owner sees reason for sanction.
CREATE FUNCTION erafield_private.list_moderation_notices(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(decision_id uuid,notice_kind text,outcome text,reason text,created_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_NOTICE_QUERY'; END IF;
 RETURN QUERY SELECT n.decision_id,n.notice_kind,d.outcome,CASE WHEN n.notice_kind='content-unlisted' THEN d.reason ELSE NULL END,n.created_at
 FROM erafield_private.moderation_notices n JOIN erafield_private.content_decisions d ON d.decision_id=n.decision_id WHERE n.recipient_id=actor_key
 ORDER BY n.created_at DESC,n.decision_id,n.notice_kind LIMIT page_limit;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['content_reports','content_decisions','moderation_audit','moderation_delivery_intents','moderation_notices'] LOOP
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
