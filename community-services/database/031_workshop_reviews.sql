-- CP68G: isolated review lifecycle. No runtime grants or transport.
BEGIN;
CREATE TABLE erafield_private.workshop_review_revisions (
 revision_id uuid PRIMARY KEY CHECK(revision_id<>'00000000-0000-0000-0000-000000000000'),
 scenario_id uuid NOT NULL,
 reviewed_version_id uuid NOT NULL,
 author_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 previous_revision_id uuid,
 ordinal integer NOT NULL CHECK(ordinal>0),
 body text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((ordinal=1)=(previous_revision_id IS NULL)),
 CHECK(body IS NOT NULL OR previous_revision_id IS NOT NULL),
 CHECK(body IS NULL OR (char_length(body) BETWEEN 1 AND 2000 AND btrim(body,' '||chr(10))<>'' AND replace(body,chr(10),'') !~ '[[:cntrl:]]')),
 UNIQUE(scenario_id,author_id,ordinal),
 UNIQUE(scenario_id,author_id,revision_id),
 FOREIGN KEY(scenario_id,reviewed_version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 FOREIGN KEY(scenario_id,author_id,previous_revision_id) REFERENCES erafield_private.workshop_review_revisions(scenario_id,author_id,revision_id)
);
CREATE TABLE erafield_private.workshop_review_reports (
 report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reporter_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 revision_id uuid NOT NULL REFERENCES erafield_private.workshop_review_revisions(revision_id),
 displayed_version_id uuid NOT NULL REFERENCES erafield_private.scenario_admissions(version_id),
 category text NOT NULL CHECK(category IN('harassment','spam','content','other')),
 explanation text NOT NULL CHECK(char_length(explanation) BETWEEN 1 AND 1000 AND btrim(explanation)<>'' AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(reporter_id,request_id),
 UNIQUE(reporter_id,revision_id)
);
CREATE INDEX workshop_review_reports_revision ON erafield_private.workshop_review_reports(revision_id);
CREATE TABLE erafield_private.workshop_review_decisions (
 decision_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 report_id uuid UNIQUE NOT NULL REFERENCES erafield_private.workshop_review_reports(report_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 outcome text NOT NULL CHECK(outcome IN('dismiss','hide')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id)
);
CREATE VIEW erafield_private.workshop_review_heads AS
 SELECT DISTINCT ON(scenario_id,author_id) *
 FROM erafield_private.workshop_review_revisions ORDER BY scenario_id,author_id,ordinal DESC;
CREATE VIEW erafield_private.workshop_visible_reviews AS
 SELECT h.revision_id,h.scenario_id,h.reviewed_version_id,v.ordinal AS reviewed_version_ordinal,
 a.username AS author_username,h.body,h.created_at
 FROM erafield_private.workshop_review_heads h
 JOIN erafield_private.accounts a ON a.account_id=h.author_id AND a.status='active'
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id)
 JOIN erafield_private.scenario_versions v ON v.scenario_id=h.scenario_id AND v.version_id=h.reviewed_version_id
 JOIN erafield_private.scenario_dependency_bindings b ON b.scenario_id=h.scenario_id AND b.version_id=h.reviewed_version_id
 WHERE h.body IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=ANY(b.asset_digests))
 AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_reports r JOIN erafield_private.workshop_review_decisions d USING(report_id) WHERE r.revision_id=h.revision_id AND d.outcome='hide');

-- Current distributable version fence; retain the actual reviewed version in history.
CREATE FUNCTION erafield_private.lock_workshop_review_target(s_id uuid,v_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE target_owner uuid; digests text[];
BEGIN
 SELECT owner_id INTO target_owner FROM erafield_private.scenarios WHERE scenario_id=s_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 SELECT asset_digests INTO digests FROM erafield_private.scenario_dependency_bindings WHERE scenario_id=s_id AND version_id=v_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 PERFORM 1 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY(digests) ORDER BY asset_sha256 FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications WHERE scenario_id=s_id AND version_id=v_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 RETURN target_owner;
END; $$;

-- Request UUID is the immutable revision identity. Replay never advances a head.
-- Null body is withdrawal: allowed even after unlisting, but only for own head.
CREATE FUNCTION erafield_private.write_workshop_review(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,expected uuid,review_body text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.workshop_review_revisions%ROWTYPE; head erafield_private.workshop_review_revisions%ROWTYPE; target_owner uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF request_key IS NULL OR request_key='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REVIEW_REQUEST'; END IF;
 SELECT * INTO old FROM erafield_private.workshop_review_revisions WHERE revision_id=request_key;
 IF FOUND THEN
  IF ROW(old.author_id,old.scenario_id,old.reviewed_version_id,old.previous_revision_id,old.body) IS DISTINCT FROM ROW(actor_key,s_id,v_id,expected,review_body) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.revision_id;
 END IF;
 SELECT owner_id INTO target_owner FROM erafield_private.scenarios WHERE scenario_id=s_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 IF actor_key=target_owner THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SELF_REVIEW_DENIED'; END IF;
 SELECT * INTO head FROM erafield_private.workshop_review_heads WHERE scenario_id=s_id AND author_id=actor_key;
 IF head.revision_id IS DISTINCT FROM expected THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REVIEW_HEAD'; END IF;
 IF review_body IS NULL THEN
  IF head.body IS NULL OR head.reviewed_version_id IS DISTINCT FROM v_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REVIEW_WITHDRAWAL'; END IF;
 ELSE
  PERFORM erafield_private.lock_workshop_review_target(s_id,v_id);
  IF char_length(review_body) NOT BETWEEN 1 AND 2000 OR btrim(review_body,' '||chr(10))='' OR replace(review_body,chr(10),'') ~ '[[:cntrl:]]' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REVIEW_BODY'; END IF;
  -- Conservative QA hold: a hidden revision cannot be reposted by editing or withdrawing.
  -- No permanent production sanction policy is implied; appeal/reinstatement is outstanding.
  IF EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions x JOIN erafield_private.workshop_review_reports r USING(revision_id) JOIN erafield_private.workshop_review_decisions d USING(report_id) WHERE x.scenario_id=s_id AND x.author_id=actor_key AND d.outcome='hide') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_MODERATION_HOLD'; END IF;
  IF (SELECT count(*) FROM erafield_private.workshop_review_revisions WHERE author_id=actor_key AND created_at>clock_timestamp()-interval '24 hours' AND body IS NOT NULL)>=20 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_RATE_LIMIT'; END IF;
 END IF;
 INSERT INTO erafield_private.workshop_review_revisions(revision_id,scenario_id,reviewed_version_id,author_id,previous_revision_id,ordinal,body)
 VALUES(request_key,s_id,v_id,actor_key,expected,coalesce(head.ordinal,0)+1,review_body);
 RETURN request_key;
END; $$;

CREATE FUNCTION erafield_private.report_workshop_review(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,revision_key uuid,category_key text,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.workshop_review_reports%ROWTYPE; result uuid; author_key uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 SELECT * INTO old FROM erafield_private.workshop_review_reports WHERE reporter_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.revision_id,old.displayed_version_id,old.category,old.explanation) IS DISTINCT FROM ROW(revision_key,v_id,category_key,explanation_text) OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions WHERE revision_id=revision_key AND scenario_id=s_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.report_id;
 END IF;
 PERFORM erafield_private.lock_workshop_review_target(s_id,v_id);
 SELECT author_id INTO author_key FROM erafield_private.workshop_review_revisions WHERE revision_id=revision_key AND scenario_id=s_id;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=revision_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_NOT_PUBLIC'; END IF;
 IF actor_key=author_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SELF_REPORT_DENIED'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.workshop_review_reports WHERE reporter_id=actor_key AND revision_id=revision_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_ALREADY_REPORTED'; END IF;
 IF (SELECT count(*) FROM erafield_private.workshop_review_reports WHERE reporter_id=actor_key AND created_at>clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_RATE_LIMIT'; END IF;
 INSERT INTO erafield_private.workshop_review_reports(reporter_id,request_id,revision_id,displayed_version_id,category,explanation) VALUES(actor_key,request_key,revision_key,v_id,category_key,explanation_text) RETURNING report_id INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION erafield_private.decide_workshop_review_report(actor_key uuid,request_key uuid,report_key uuid,decision_outcome text,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.workshop_review_decisions%ROWTYPE; r erafield_private.workshop_review_reports%ROWTYPE; revision erafield_private.workshop_review_revisions%ROWTYPE; target_owner uuid; result uuid;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO old FROM erafield_private.workshop_review_decisions WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.report_id,old.outcome,old.reason) IS DISTINCT FROM ROW(report_key,decision_outcome,decision_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.decision_id;
 END IF;
 SELECT * INTO r FROM erafield_private.workshop_review_reports WHERE report_id=report_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_NOT_FOUND'; END IF;
 SELECT * INTO STRICT revision FROM erafield_private.workshop_review_revisions WHERE revision_id=r.revision_id;
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.scenarios WHERE scenario_id=revision.scenario_id FOR UPDATE;
 PERFORM 1 FROM erafield_private.workshop_review_reports WHERE report_id=report_key FOR UPDATE;
 IF actor_key IN(r.reporter_id,revision.author_id,target_owner) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='MODERATION_CONFLICT_OF_INTEREST'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.workshop_review_decisions WHERE report_id=report_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_ALREADY_DECIDED'; END IF;
 -- Exact revision only. Never remove the scenario or automatically hide a replacement.
 INSERT INTO erafield_private.workshop_review_decisions(report_id,actor_id,request_id,outcome,reason) VALUES(report_key,actor_key,request_key,decision_outcome,decision_reason) RETURNING decision_id INTO result;
 RETURN result;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['workshop_review_revisions','workshop_review_reports','workshop_review_decisions'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
  EXECUTE format('ALTER TABLE erafield_private.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
 REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
 REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
  END IF;
 END LOOP;
END; $$;
COMMIT;
