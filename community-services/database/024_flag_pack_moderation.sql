-- Extend common moderation domain with exact pack-version targets.
-- No public routes or provider execution. Preserve all earlier migrations.
BEGIN;
ALTER TABLE erafield_private.flag_pack_versions ADD UNIQUE(pack_id,pack_version_id);
ALTER TABLE erafield_private.content_reports ADD COLUMN pack_id uuid, ADD COLUMN pack_version_id uuid,
 ADD FOREIGN KEY(pack_id,pack_version_id) REFERENCES erafield_private.flag_pack_versions(pack_id,pack_version_id);
ALTER TABLE erafield_private.content_unlisting_epochs ADD COLUMN pack_id uuid, ADD COLUMN pack_version_id uuid,
 ADD FOREIGN KEY(pack_id,pack_version_id) REFERENCES erafield_private.flag_pack_versions(pack_id,pack_version_id);
DO $$ DECLARE t text; k text; n integer; BEGIN
 FOREACH t IN ARRAY ARRAY['content_reports','content_unlisting_epochs'] LOOP
 SELECT count(*),min(conname) INTO n,k FROM pg_constraint WHERE conrelid=format('erafield_private.%I',t)::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%scenario_id IS NOT NULL%';
 IF n<>1 THEN RAISE EXCEPTION 'Unexpected typed target constraint: %',t; END IF;
 EXECUTE format('ALTER TABLE erafield_private.%I DROP CONSTRAINT %I',t,k);
 END LOOP;
END; $$;
ALTER TABLE erafield_private.content_reports ADD CONSTRAINT content_report_exact_target CHECK(
 (scenario_id IS NOT NULL AND version_id IS NOT NULL AND flag_id IS NULL AND pack_id IS NULL AND pack_version_id IS NULL)
 OR (scenario_id IS NULL AND version_id IS NULL AND flag_id IS NOT NULL AND pack_id IS NULL AND pack_version_id IS NULL)
 OR (scenario_id IS NULL AND version_id IS NULL AND flag_id IS NULL AND pack_id IS NOT NULL AND pack_version_id IS NOT NULL));
ALTER TABLE erafield_private.content_unlisting_epochs ADD CONSTRAINT unlisting_epoch_exact_target CHECK(
 (scenario_id IS NOT NULL AND version_id IS NOT NULL AND visibility_revision IS NOT NULL AND visibility_revision>=0 AND flag_id IS NULL AND flag_unlisting_id IS NULL AND pack_id IS NULL AND pack_version_id IS NULL)
 OR (scenario_id IS NULL AND version_id IS NULL AND visibility_revision IS NULL AND flag_id IS NOT NULL AND flag_unlisting_id IS NOT NULL AND pack_id IS NULL AND pack_version_id IS NULL)
 OR (scenario_id IS NULL AND version_id IS NULL AND visibility_revision IS NULL AND flag_id IS NULL AND flag_unlisting_id IS NULL AND pack_id IS NOT NULL AND pack_version_id IS NOT NULL));
CREATE INDEX pack_unlisting_epochs_by_pack ON erafield_private.content_unlisting_epochs(pack_id) WHERE pack_id IS NOT NULL;
CREATE FUNCTION erafield_private.flag_pack_has_hold(pack_key uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT EXISTS(SELECT 1 FROM erafield_private.content_unlisting_epochs e WHERE e.pack_id=pack_key AND NOT EXISTS(SELECT 1 FROM erafield_private.content_reinstatements x WHERE x.decision_id=e.decision_id));
$$;
CREATE FUNCTION erafield_private.flag_pack_manifest_digest(version_key uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('erafield-flag-pack/1',p.owner_id,v.pack_id,v.pack_version_id,v.scenario_id,v.scenario_version_id,v.ordinal,v.title,v.flag_ids,v.policy_sha256)::text,'UTF8')),'hex')
 FROM erafield_private.flag_pack_versions v JOIN erafield_private.flag_packs p USING(pack_id) WHERE v.pack_version_id=version_key;
$$;
CREATE FUNCTION erafield_private.guard_flag_pack_hold() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM 1 FROM erafield_private.flag_packs WHERE pack_id=NEW.pack_id FOR UPDATE;
 IF erafield_private.flag_pack_has_hold(NEW.pack_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_MODERATION_HOLD'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER flag_pack_hold BEFORE INSERT ON erafield_private.flag_pack_versions FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_flag_pack_hold();
CREATE FUNCTION erafield_private.submit_flag_pack_report(actor_key uuid,request_key uuid,pack_key uuid,pack_version_key uuid,category_key text,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.content_reports%ROWTYPE; result uuid; s_id uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 SELECT * INTO old FROM erafield_private.content_reports WHERE reporter_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.pack_id,old.pack_version_id,old.category,old.explanation) IS DISTINCT FROM ROW(pack_key,pack_version_key,category_key,explanation_text) OR old.pack_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.report_id;
 END IF;
 IF pack_key IS NULL OR pack_version_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REPORT_TARGET'; END IF;
 SELECT scenario_id INTO s_id FROM erafield_private.flag_packs WHERE pack_id=pack_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_TARGET_NOT_PUBLIC'; END IF;
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=s_id FOR SHARE;
 PERFORM 1 FROM erafield_private.flag_packs WHERE pack_id=pack_key FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_pack_catalogue c WHERE c.pack_id=pack_key AND c.pack_version_id=pack_version_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_TARGET_NOT_PUBLIC'; END IF;
 IF (SELECT count(*) FROM erafield_private.content_reports WHERE reporter_id=actor_key AND created_at>clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_RATE_LIMIT'; END IF;
 INSERT INTO erafield_private.content_reports(reporter_id,request_id,pack_id,pack_version_id,category,explanation) VALUES(actor_key,request_key,pack_key,pack_version_key,category_key,explanation_text) RETURNING report_id INTO result;
 RETURN result;
END; $$;


CREATE OR REPLACE VIEW erafield_private.flag_pack_catalogue AS
SELECT p.pack_id,v.pack_version_id,p.scenario_id,v.scenario_version_id,p.owner_id,a.username AS creator_username,v.ordinal,v.title,cardinality(v.flag_ids) AS flag_count,v.published_at
FROM erafield_private.flag_packs p JOIN erafield_private.accounts a ON a.account_id=p.owner_id
 JOIN LATERAL (SELECT x.* FROM erafield_private.flag_pack_versions x WHERE x.pack_id=p.pack_id ORDER BY x.ordinal DESC LIMIT 1) v ON true
 JOIN erafield_private.workshop_publications s ON s.scenario_id=p.scenario_id AND s.version_id=v.scenario_version_id AND s.owner_id=p.owner_id
WHERE NOT erafield_private.flag_pack_has_hold(p.pack_id)
 AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=p.pack_id)
 AND NOT EXISTS(SELECT 1 FROM unnest(v.flag_ids) id WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue f WHERE f.flag_id=id));

CREATE OR REPLACE FUNCTION erafield_private.submit_content_report(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,f_id uuid,category_key text,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.content_reports%ROWTYPE; result uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 SELECT * INTO old FROM erafield_private.content_reports WHERE reporter_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF old.pack_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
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

CREATE OR REPLACE FUNCTION erafield_private.decide_content_report(actor_key uuid,request_key uuid,report_key uuid,decision_outcome text,decision_reason text)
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
 IF r.pack_id IS NOT NULL THEN
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.flag_packs WHERE pack_id=r.pack_id FOR UPDATE;
 ELSIF r.scenario_id IS NOT NULL THEN
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.scenarios WHERE scenario_id=r.scenario_id FOR UPDATE;
 ELSE
 SELECT owner_id INTO STRICT target_owner FROM erafield_private.community_flags WHERE flag_id=r.flag_id FOR UPDATE;
 END IF;
 IF actor_key IN(r.reporter_id,target_owner) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='MODERATION_CONFLICT_OF_INTEREST'; END IF;
 IF decision_outcome='unlist' THEN
 IF r.pack_id IS NOT NULL THEN
 IF r.pack_version_id IS DISTINCT FROM (SELECT pv.pack_version_id FROM erafield_private.flag_pack_versions pv WHERE pv.pack_id=r.pack_id ORDER BY ordinal DESC LIMIT 1)
 OR EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=r.pack_id)
 OR erafield_private.flag_pack_has_hold(r.pack_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
 ELSIF r.scenario_id IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION erafield_private.capture_content_unlisting_epoch() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.content_reports%ROWTYPE; rev bigint; episode uuid;
BEGIN
 IF NEW.outcome<>'unlist' THEN RETURN NEW; END IF;
 SELECT * INTO STRICT r FROM erafield_private.content_reports WHERE report_id=NEW.report_id;
 -- Do not use a report from before the latest successful reinstatement.
 IF EXISTS(SELECT 1 FROM erafield_private.content_reinstatements x JOIN erafield_private.content_unlisting_epochs e USING(decision_id)
 WHERE ((r.scenario_id IS NOT NULL AND e.scenario_id=r.scenario_id) OR (r.flag_id IS NOT NULL AND e.flag_id=r.flag_id) OR (r.pack_id IS NOT NULL AND e.pack_id=r.pack_id))
 AND x.restored_at>=r.created_at) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REPORT_EPISODE'; END IF;
 IF r.pack_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_packs p WHERE p.pack_id=r.pack_id AND p.owner_id=NEW.affected_owner_id) OR r.pack_version_id IS DISTINCT FROM (SELECT v.pack_version_id FROM erafield_private.flag_pack_versions v WHERE v.pack_id=r.pack_id ORDER BY ordinal DESC LIMIT 1) OR erafield_private.flag_pack_has_hold(r.pack_id) OR EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=r.pack_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNLISTING_STATE_MISMATCH'; END IF;
  INSERT INTO erafield_private.content_unlisting_epochs(decision_id,pack_id,pack_version_id) VALUES(NEW.decision_id,r.pack_id,r.pack_version_id);
 ELSIF r.scenario_id IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION erafield_private.reinstate_content(actor_key uuid,request_key uuid,appeal_key uuid,expected_digest text,
 validation_digest text,policy_digest text,storage_digest text,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE a erafield_private.content_appeals%ROWTYPE; d erafield_private.content_decisions%ROWTYPE;
 r erafield_private.content_reports%ROWTYPE; review erafield_private.content_appeal_reviews%ROWTYPE; e erafield_private.content_unlisting_epochs%ROWTYPE;
 old erafield_private.content_reinstatements%ROWTYPE; s erafield_private.scenarios%ROWTYPE;
 policy erafield_private.publication_policy%ROWTYPE; pack erafield_private.flag_packs%ROWTYPE; pv erafield_private.flag_pack_versions%ROWTYPE; member uuid; digest text; bytes integer; result uuid; at_time timestamptz; used bigint;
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
 IF e.pack_id IS NOT NULL THEN
  SELECT * INTO STRICT pack FROM erafield_private.flag_packs WHERE pack_id=e.pack_id;
  PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=pack.scenario_id FOR SHARE;
  SELECT * INTO STRICT pack FROM erafield_private.flag_packs WHERE pack_id=e.pack_id FOR UPDATE;
  SELECT * INTO STRICT pv FROM erafield_private.flag_pack_versions WHERE pack_version_id=e.pack_version_id AND pack_id=e.pack_id;
  IF pack.owner_id<>a.appellant_id OR pv.pack_version_id IS DISTINCT FROM (SELECT z.pack_version_id FROM erafield_private.flag_pack_versions z WHERE z.pack_id=e.pack_id ORDER BY ordinal DESC LIMIT 1)
   OR EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=e.pack_id)
   OR EXISTS(SELECT 1 FROM erafield_private.content_unlisting_epochs u WHERE u.pack_id=e.pack_id AND u.decision_id<>e.decision_id AND NOT EXISTS(SELECT 1 FROM erafield_private.content_reinstatements z WHERE z.decision_id=u.decision_id))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET'; END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications w WHERE w.scenario_id=pv.scenario_id AND w.version_id=pv.scenario_version_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_DEPENDENCY_NOT_PUBLIC'; END IF;
  FOR member IN SELECT x FROM unnest(pv.flag_ids) x ORDER BY x LOOP
   PERFORM 1 FROM erafield_private.community_flags WHERE flag_id=member FOR SHARE;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=member) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_DEPENDENCY_NOT_PUBLIC'; END IF;
  END LOOP;
  SELECT erafield_private.flag_pack_manifest_digest(pv.pack_version_id) INTO digest;
 ELSIF e.scenario_id IS NOT NULL THEN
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

CREATE OR REPLACE VIEW erafield_private.discord_moderation_projection AS
SELECT i.event_id,i.channel_key,d.decision_id,d.outcome,
 CASE WHEN r.pack_id IS NOT NULL THEN 'flag-pack' WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END AS target_kind,
 coalesce(r.pack_id,r.flag_id,r.scenario_id) AS target_id,
 coalesce(r.pack_version_id,r.version_id) AS version_id,d.decided_at
FROM erafield_private.moderation_delivery_intents i JOIN erafield_private.moderation_audit a USING(event_id)
 JOIN erafield_private.content_decisions d USING(decision_id) JOIN erafield_private.content_reports r USING(report_id);

ALTER TABLE erafield_private.community_audit_intents
 ADD COLUMN pack_publication_id uuid UNIQUE REFERENCES erafield_private.flag_pack_versions(pack_version_id),
 ADD COLUMN pack_withdrawal_id uuid UNIQUE REFERENCES erafield_private.flag_pack_withdrawals(pack_id);
ALTER TABLE erafield_private.community_audit_intents DROP CONSTRAINT community_audit_exact_source;
ALTER TABLE erafield_private.community_audit_intents ADD CONSTRAINT community_audit_exact_source CHECK(num_nonnulls(content_event_id,governance_event_id,appeal_review_id,reinstatement_event_id,sanction_review_event_id,publication_reservation_id,flag_publication_id,featured_assignment_id,featured_cancellation_id,pack_publication_id,pack_withdrawal_id)=1);
WITH history AS (INSERT INTO erafield_private.community_audit_intents(pack_publication_id,created_at) SELECT pack_version_id,published_at FROM erafield_private.flag_pack_versions RETURNING event_id)
 INSERT INTO erafield_private.community_dispatch_holds(event_id,reason) SELECT event_id,'pre-dispatch-history' FROM history;
WITH history AS (INSERT INTO erafield_private.community_audit_intents(pack_withdrawal_id,created_at) SELECT pack_id,withdrawn_at FROM erafield_private.flag_pack_withdrawals RETURNING event_id)
 INSERT INTO erafield_private.community_dispatch_holds(event_id,reason) SELECT event_id,'pre-dispatch-history' FROM history;
CREATE FUNCTION erafield_private.capture_flag_pack_audit() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_TABLE_NAME='flag_pack_versions' THEN
  INSERT INTO erafield_private.community_audit_intents(pack_publication_id,created_at) VALUES(NEW.pack_version_id,NEW.published_at);
 ELSIF TG_TABLE_NAME='flag_pack_withdrawals' THEN
  INSERT INTO erafield_private.community_audit_intents(pack_withdrawal_id,created_at) VALUES(NEW.pack_id,NEW.withdrawn_at);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNKNOWN_PACK_AUDIT_SOURCE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER flag_pack_publication_audit AFTER INSERT ON erafield_private.flag_pack_versions FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_flag_pack_audit();
CREATE TRIGGER flag_pack_withdrawal_audit AFTER INSERT ON erafield_private.flag_pack_withdrawals FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_flag_pack_audit();


CREATE OR REPLACE VIEW erafield_private.community_audit_projection AS
SELECT i.event_id,p.channel_key,'content-decision'::text AS event_kind,p.target_kind,p.target_id,p.version_id,p.outcome AS action,p.decided_at AS recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_moderation_projection p ON p.event_id=i.content_event_id
UNION ALL
SELECT i.event_id,p.channel_key,'account-governance','account',p.target_id,NULL::uuid,p.action,p.recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_account_governance_projection p ON p.event_id=i.governance_event_id
UNION ALL
SELECT i.event_id,'moderation-logs','appeal-review',CASE WHEN r.pack_id IS NOT NULL THEN 'flag-pack' WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(r.pack_id,r.flag_id,r.scenario_id),coalesce(r.pack_version_id,r.version_id),v.outcome,v.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.content_appeal_reviews v ON v.appeal_id=i.appeal_review_id
 JOIN erafield_private.content_appeals a ON a.appeal_id=v.appeal_id JOIN erafield_private.content_decisions d USING(decision_id) JOIN erafield_private.content_reports r USING(report_id)
UNION ALL
SELECT i.event_id,'moderation-logs','content-reinstatement',CASE WHEN e.pack_id IS NOT NULL THEN 'flag-pack' WHEN e.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(e.pack_id,e.flag_id,e.scenario_id),coalesce(e.pack_version_id,e.version_id),'reinstated',x.restored_at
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
 JOIN erafield_private.featured_assignments f USING(assignment_id)
UNION ALL
SELECT i.event_id,'publication-logs','flag-pack-publication','flag-pack',v.pack_id,v.pack_version_id,CASE WHEN v.ordinal=1 THEN 'new' ELSE 'update' END,v.published_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.flag_pack_versions v ON v.pack_version_id=i.pack_publication_id
UNION ALL
SELECT i.event_id,'publication-logs','flag-pack-publication','flag-pack',w.pack_id,v.pack_version_id,'withdrawn',w.withdrawn_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.flag_pack_withdrawals w ON w.pack_id=i.pack_withdrawal_id JOIN LATERAL(SELECT x.pack_version_id FROM erafield_private.flag_pack_versions x WHERE x.pack_id=w.pack_id ORDER BY x.ordinal DESC LIMIT 1) v ON true;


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
