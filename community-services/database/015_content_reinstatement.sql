-- Candidate quota-safe restoration of exact moderated content.
-- No actual media/storage revalidation, live authorization or runtime grants.
BEGIN;
ALTER TABLE erafield_private.scenarios ADD COLUMN visibility_revision bigint NOT NULL DEFAULT 0 CHECK(visibility_revision>=0);
CREATE FUNCTION erafield_private.guard_scenario_visibility_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.visibility_revision<>0 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='VISIBILITY_REVISION_SERVER_OWNED'; END IF;
 ELSE
  IF NEW.visibility_revision IS DISTINCT FROM OLD.visibility_revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='VISIBILITY_REVISION_SERVER_OWNED'; END IF;
  IF NEW.visibility IS DISTINCT FROM OLD.visibility THEN NEW.visibility_revision:=OLD.visibility_revision+1; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER scenario_visibility_revision_guard BEFORE INSERT OR UPDATE ON erafield_private.scenarios
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_scenario_visibility_revision();

-- Retain all prior unlisting rows. Each subsequent flag unlisting is a new
-- immutable episode, never delete the prior moderation history.
ALTER TABLE erafield_private.flag_unlistings ADD COLUMN unlisting_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE erafield_private.flag_unlistings DROP CONSTRAINT flag_unlistings_pkey;
ALTER TABLE erafield_private.flag_unlistings ADD PRIMARY KEY(unlisting_id);
ALTER TABLE erafield_private.flag_unlistings ADD UNIQUE(flag_id,unlisting_id);
CREATE INDEX flag_unlistings_by_flag ON erafield_private.flag_unlistings(flag_id);

CREATE TABLE erafield_private.content_unlisting_epochs (
 decision_id uuid PRIMARY KEY REFERENCES erafield_private.content_decisions(decision_id),
 scenario_id uuid, version_id uuid, visibility_revision bigint,
 flag_id uuid, flag_unlisting_id uuid UNIQUE,
 CHECK((scenario_id IS NOT NULL AND version_id IS NOT NULL AND visibility_revision IS NOT NULL AND visibility_revision>=0 AND flag_id IS NULL AND flag_unlisting_id IS NULL)
 OR (scenario_id IS NULL AND version_id IS NULL AND visibility_revision IS NULL AND flag_id IS NOT NULL AND flag_unlisting_id IS NOT NULL)),
 UNIQUE(scenario_id,visibility_revision),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 FOREIGN KEY(flag_id,flag_unlisting_id) REFERENCES erafield_private.flag_unlistings(flag_id,unlisting_id)
);
-- Only historical unlistings with exact matching current state can be restored.
-- Prior direct/unmatched owner DML remains hidden with no restoration authority.
INSERT INTO erafield_private.content_unlisting_epochs(decision_id,scenario_id,version_id,visibility_revision)
SELECT d.decision_id,r.scenario_id,r.version_id,s.visibility_revision
FROM erafield_private.content_decisions d JOIN erafield_private.content_reports r USING(report_id)
JOIN erafield_private.scenarios s ON s.scenario_id=r.scenario_id AND s.current_version_id=r.version_id
WHERE d.outcome='unlist' AND s.visibility='unlisted' AND s.owner_id=d.affected_owner_id;
INSERT INTO erafield_private.content_unlisting_epochs(decision_id,flag_id,flag_unlisting_id)
SELECT d.decision_id,r.flag_id,u.unlisting_id
FROM erafield_private.content_decisions d JOIN erafield_private.content_reports r USING(report_id)
JOIN erafield_private.flag_unlistings u ON u.flag_id=r.flag_id AND u.actor_id=d.actor_id AND u.reason=d.reason
JOIN erafield_private.community_flags f ON f.flag_id=r.flag_id AND f.owner_id=d.affected_owner_id
WHERE d.outcome='unlist';
CREATE TABLE erafield_private.content_reinstatements (
 decision_id uuid PRIMARY KEY REFERENCES erafield_private.content_unlisting_epochs(decision_id),
 appeal_id uuid UNIQUE NOT NULL REFERENCES erafield_private.content_appeal_reviews(appeal_id),
 event_id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 content_sha256 text COLLATE "C" NOT NULL CHECK(char_length(content_sha256)=64 AND content_sha256 ~ '^[0-9a-f]{64}$'),
 validation_sha256 text COLLATE "C" NOT NULL CHECK(char_length(validation_sha256)=64 AND validation_sha256 ~ '^[0-9a-f]{64}$'),
 policy_sha256 text COLLATE "C" NOT NULL CHECK(char_length(policy_sha256)=64 AND policy_sha256 ~ '^[0-9a-f]{64}$'),
 storage_sha256 text COLLATE "C" NOT NULL CHECK(char_length(storage_sha256)=64 AND storage_sha256 ~ '^[0-9a-f]{64}$'),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 restored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id)
);
CREATE FUNCTION erafield_private.capture_content_unlisting_epoch() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.content_reports%ROWTYPE; rev bigint; episode uuid;
BEGIN
 IF NEW.outcome<>'unlist' THEN RETURN NEW; END IF;
 SELECT * INTO STRICT r FROM erafield_private.content_reports WHERE report_id=NEW.report_id;
 -- Do not use a report from before the latest successful reinstatement.
 IF EXISTS(SELECT 1 FROM erafield_private.content_reinstatements x JOIN erafield_private.content_unlisting_epochs e USING(decision_id)
 WHERE ((r.scenario_id IS NOT NULL AND e.scenario_id=r.scenario_id) OR (r.flag_id IS NOT NULL AND e.flag_id=r.flag_id))
 AND x.restored_at>=r.created_at) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REPORT_EPISODE'; END IF;
 IF r.scenario_id IS NOT NULL THEN
  SELECT visibility_revision INTO rev FROM erafield_private.scenarios WHERE scenario_id=r.scenario_id AND current_version_id=r.version_id AND visibility='unlisted' AND owner_id=NEW.affected_owner_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNLISTING_STATE_MISMATCH'; END IF;
  INSERT INTO erafield_private.content_unlisting_epochs(decision_id,scenario_id,version_id,visibility_revision) VALUES(NEW.decision_id,r.scenario_id,r.version_id,rev);
 ELSE
  SELECT u.unlisting_id INTO STRICT episode FROM erafield_private.flag_unlistings u
  JOIN erafield_private.community_flags f ON f.flag_id=u.flag_id AND f.owner_id=NEW.affected_owner_id
  WHERE u.flag_id=r.flag_id AND u.actor_id=NEW.actor_id AND u.reason=NEW.reason
  AND NOT EXISTS(SELECT 1 FROM erafield_private.content_unlisting_epochs e WHERE e.flag_unlisting_id=u.unlisting_id);
  INSERT INTO erafield_private.content_unlisting_epochs(decision_id,flag_id,flag_unlisting_id) VALUES(NEW.decision_id,r.flag_id,episode);
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER capture_unlisting_epoch AFTER INSERT ON erafield_private.content_decisions FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_content_unlisting_epoch();

-- All original scenario invariants preserved; the only new transition is
-- same-version unlisted->published with an exact immutable epoch receipt.
CREATE OR REPLACE FUNCTION erafield_private.guard_scenario_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.visibility<>'draft' OR NEW.current_version_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_MUST_START_DRAFT'; END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
 END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_RETENTION_REQUIRED'; END IF;
 IF NEW.scenario_id IS DISTINCT FROM OLD.scenario_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_SCENARIO_IDENTITY'; END IF;
 IF OLD.visibility='draft' AND NEW.visibility NOT IN('draft','published') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DRAFT_MUST_BE_PUBLISHED_FIRST'; END IF;
 IF OLD.visibility IN('withdrawn','unlisted') AND (NEW.visibility IS DISTINCT FROM OLD.visibility OR NEW.current_version_id IS DISTINCT FROM OLD.current_version_id) THEN
  IF NOT (OLD.visibility='unlisted' AND NEW.visibility='published' AND NEW.current_version_id=OLD.current_version_id AND EXISTS(
    SELECT 1 FROM erafield_private.content_reinstatements x JOIN erafield_private.content_unlisting_epochs e USING(decision_id)
    WHERE e.scenario_id=OLD.scenario_id AND e.version_id=OLD.current_version_id AND e.visibility_revision=OLD.visibility_revision
  )) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_REPUBLICATION_UNIMPLEMENTED'; END IF;
 END IF;
 IF OLD.visibility='published' AND NEW.visibility='draft' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_CANNOT_RETURN_TO_DRAFT'; END IF;
 IF NEW.current_version_id IS DISTINCT FROM OLD.current_version_id AND OLD.current_version_id IS NOT NULL THEN
  IF NEW.visibility<>'published' OR NOT EXISTS(SELECT 1 FROM erafield_private.scenario_versions n JOIN erafield_private.scenario_versions o ON o.scenario_id=n.scenario_id WHERE n.scenario_id=OLD.scenario_id AND n.version_id=NEW.current_version_id AND o.version_id=OLD.current_version_id AND n.ordinal>o.ordinal) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NONFORWARD_VERSION_TRANSITION'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE VIEW erafield_private.flag_catalogue AS
SELECT f.flag_id,f.owner_id,a.username AS creator_username,f.subject_id,s.subject_key,s.display_name AS subject_name,s.subject_kind,
 f.title,f.classification,f.flag_type,f.government_key,f.valid_from_year,f.valid_to_year,f.tags,f.attribution,f.source_reference,f.license_reference,
 b.asset_sha256,b.image_bytes,b.media_type,b.width_px,b.height_px,f.published_at
FROM erafield_private.community_flags f JOIN erafield_private.accounts a ON a.account_id=f.owner_id
 JOIN erafield_private.flag_subjects s USING(subject_id) JOIN erafield_private.flag_assets b USING(asset_sha256)
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=f.flag_id AND NOT EXISTS(
 SELECT 1 FROM erafield_private.content_unlisting_epochs e JOIN erafield_private.content_reinstatements x USING(decision_id) WHERE e.flag_unlisting_id=u.unlisting_id
));

-- Trusted future adapter must bind fresh validation, rights/policy and durable
-- object presence to this exact immutable asset and appeal. Digests alone are
-- synthetic assertions, not proof of actual checks.
CREATE FUNCTION erafield_private.reinstate_content(actor_key uuid,request_key uuid,appeal_key uuid,expected_digest text,
 validation_digest text,policy_digest text,storage_digest text,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE a erafield_private.content_appeals%ROWTYPE; d erafield_private.content_decisions%ROWTYPE;
 r erafield_private.content_reports%ROWTYPE; review erafield_private.content_appeal_reviews%ROWTYPE; e erafield_private.content_unlisting_epochs%ROWTYPE;
 old erafield_private.content_reinstatements%ROWTYPE; s erafield_private.scenarios%ROWTYPE;
 policy erafield_private.publication_policy%ROWTYPE; digest text; bytes integer; result uuid; at_time timestamptz; used bigint;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESTORATION_REQUIRES_READ_COMMITTED'; END IF;
 SELECT * INTO a FROM erafield_private.content_appeals WHERE appeal_id=appeal_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_NOT_FOUND'; END IF;
 -- Consistent account lock order; no lock reversal against 014 governance.
 PERFORM 1 FROM erafield_private.accounts WHERE account_id IN(actor_key,a.appellant_id) ORDER BY account_id FOR UPDATE;
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO STRICT d FROM erafield_private.content_decisions WHERE decision_id=a.decision_id;
 SELECT * INTO STRICT r FROM erafield_private.content_reports WHERE report_id=d.report_id;
 SELECT * INTO review FROM erafield_private.content_appeal_reviews WHERE appeal_id=appeal_key;
 IF NOT FOUND OR review.outcome<>'recommend_reinstatement' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REINSTATEMENT_NOT_RECOMMENDED'; END IF;
 IF actor_key IN(a.appellant_id,d.actor_id,r.reporter_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_CONFLICT_OF_INTEREST'; END IF;
 SELECT * INTO old FROM erafield_private.content_reinstatements WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.appeal_id,old.content_sha256,old.validation_sha256,old.policy_sha256,old.storage_sha256,old.reason) IS DISTINCT FROM ROW(appeal_key,expected_digest,validation_digest,policy_digest,storage_digest,decision_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.event_id;
 END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.content_reinstatements WHERE appeal_id=appeal_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_ALREADY_REINSTATED'; END IF;
 PERFORM erafield_private.lock_publishing_account(a.appellant_id,true);
 SELECT * INTO e FROM erafield_private.content_unlisting_epochs WHERE decision_id=d.decision_id;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNLISTING_EPOCH_NOT_FOUND'; END IF;
 IF e.scenario_id IS NOT NULL THEN
  SELECT * INTO STRICT s FROM erafield_private.scenarios WHERE scenario_id=e.scenario_id FOR UPDATE;
  IF s.owner_id<>a.appellant_id OR s.visibility<>'unlisted' OR s.current_version_id<>e.version_id OR s.visibility_revision<>e.visibility_revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET'; END IF;
  SELECT v.package_sha256,v.package_bytes INTO STRICT digest,bytes FROM erafield_private.scenario_versions v
  JOIN erafield_private.scenario_admissions ad USING(scenario_id,version_id)
  JOIN erafield_private.publication_reservations p USING(scenario_id,version_id)
  WHERE v.scenario_id=e.scenario_id AND v.version_id=e.version_id AND p.owner_id=a.appellant_id AND p.finalized_at IS NOT NULL;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.publication_reservations p WHERE p.scenario_id=e.scenario_id AND p.owner_id=a.appellant_id AND p.kind='new' AND p.finalized_at IS NOT NULL) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_LEDGER_REQUIRED'; END IF;
  SELECT * INTO STRICT policy FROM erafield_private.publication_policy WHERE singleton FOR SHARE;
  IF bytes>policy.max_package_bytes THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PACKAGE_LIMIT'; END IF;
  at_time:=clock_timestamp();
  SELECT (SELECT count(*) FROM erafield_private.scenarios WHERE owner_id=a.appellant_id AND visibility='published')+
    (SELECT count(*) FROM erafield_private.publication_reservations WHERE owner_id=a.appellant_id AND kind='new' AND finalized_at IS NULL AND cancelled_at IS NULL AND expires_at>at_time) INTO used;
  IF used>=policy.max_published THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLISHED_SCENARIO_LIMIT'; END IF;
 ELSE
  SELECT asset_sha256 INTO STRICT digest FROM erafield_private.community_flags WHERE flag_id=e.flag_id AND owner_id=a.appellant_id FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings WHERE unlisting_id=e.flag_unlisting_id AND flag_id=e.flag_id)
   OR EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=e.flag_id AND u.unlisting_id<>e.flag_unlisting_id AND NOT EXISTS(
    SELECT 1 FROM erafield_private.content_unlisting_epochs x JOIN erafield_private.content_reinstatements y USING(decision_id) WHERE x.flag_unlisting_id=u.unlisting_id
   )) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET'; END IF;
 END IF;
 IF digest IS DISTINCT FROM expected_digest THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REINSTATEMENT_DIGEST_MISMATCH'; END IF;
 INSERT INTO erafield_private.content_reinstatements(decision_id,appeal_id,actor_id,request_id,content_sha256,validation_sha256,policy_sha256,storage_sha256,reason)
 VALUES(d.decision_id,appeal_key,actor_key,request_key,expected_digest,validation_digest,policy_digest,storage_digest,decision_reason) RETURNING event_id INTO result;
 IF e.scenario_id IS NOT NULL THEN UPDATE erafield_private.scenarios SET visibility='published' WHERE scenario_id=e.scenario_id; END IF;
 RETURN result;
END; $$;

-- Owner-specific status for appeal execution, separate from historical review.
CREATE FUNCTION erafield_private.list_content_reinstatements(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(appeal_id uuid,decision_id uuid,reason text,restored_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_APPEAL_QUERY'; END IF;
 RETURN QUERY SELECT x.appeal_id,x.decision_id,x.reason,x.restored_at FROM erafield_private.content_reinstatements x JOIN erafield_private.content_appeals a ON a.appeal_id=x.appeal_id WHERE a.appellant_id=actor_key ORDER BY x.restored_at DESC,x.appeal_id LIMIT page_limit;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['content_unlisting_epochs','content_reinstatements'] LOOP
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
