-- Apply after 001-032 and deploy/flagCollections.sql. Private bridge only.
-- Session, MFA, request replay and the shared activity log belong to the outer bridge.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL ROLE erafield_migration_owner;

-- Direct interventions have a distinct origin. Never fabricate a player report
-- or allow the reporter to become the decider on an existing case.
ALTER TABLE erafield_private.content_reports
 ADD COLUMN direct_staff uuid REFERENCES erafield_private.accounts(account_id),
 ALTER COLUMN reporter_id DROP NOT NULL,
 ADD CHECK(num_nonnulls(reporter_id,direct_staff)=1);
ALTER TABLE erafield_private.workshop_review_reports
 ADD COLUMN direct_staff uuid REFERENCES erafield_private.accounts(account_id),
 ALTER COLUMN reporter_id DROP NOT NULL,
 ADD CHECK(num_nonnulls(reporter_id,direct_staff)=1);

-- Public collections are mutable and distinct from scenario-bound flag_pack_versions.
CREATE TABLE erafield_private.public_pack_reports(
 report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reporter_id uuid REFERENCES erafield_private.accounts(account_id),
 direct_staff uuid REFERENCES erafield_private.accounts(account_id),
 CHECK(num_nonnulls(reporter_id,direct_staff)=1),
 request_id uuid NOT NULL,
 pack_id uuid NOT NULL REFERENCES erafield_private.public_flag_packs(pack_id),
 title text NOT NULL, members uuid[] NOT NULL,
 category text NOT NULL CHECK(category IN('rights','metadata','content','other')),
 explanation text NOT NULL CHECK(length(btrim(explanation)) BETWEEN 1 AND 1000 AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(reporter_id,request_id)
);

-- Append-only rule, source and preview snapshot across all decision ledgers.
-- The primary decision for a public pack lives here, with its exact report snapshot.
CREATE TABLE erafield_private.community_rulings(
 decision_id uuid PRIMARY KEY, report_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 reporter_id uuid REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL, UNIQUE(actor_id,request_id),
 CHECK(actor_id<>owner_id AND actor_id IS DISTINCT FROM reporter_id),
 target jsonb NOT NULL,
 outcome text NOT NULL CHECK(outcome IN('remove','dismiss')),
 rule text NOT NULL CHECK(length(btrim(rule)) BETWEEN 1 AND 80 AND rule !~ '[[:cntrl:]]'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000 AND reason !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_ruling_owner ON erafield_private.community_rulings(owner_id,decision_id);
CREATE INDEX community_ruling_pack ON erafield_private.community_rulings((target->>'packId')) WHERE outcome='remove';
CREATE TABLE erafield_private.community_extra_appeals(
 appeal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid UNIQUE NOT NULL REFERENCES erafield_private.community_rulings(decision_id),
 appellant_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL, UNIQUE(appellant_id,request_id),
 explanation text NOT NULL CHECK(length(btrim(explanation)) BETWEEN 1 AND 1000 AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.community_extra_reviews(
 appeal_id uuid PRIMARY KEY REFERENCES erafield_private.community_extra_appeals(appeal_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL, UNIQUE(actor_id,request_id),
 outcome text NOT NULL CHECK(outcome IN('uphold','restore')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000 AND reason !~ '[[:cntrl:]]'),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Only an independent verifier with private write authority may insert here.
-- Every row asserts fresh technical, rights and durable-object checks for this
-- exact appeal. No client, moderator or API role can supply evidence digests.
CREATE TABLE erafield_private.community_restore_checks(
 appeal_id uuid REFERENCES erafield_private.content_appeals(appeal_id),
 content_sha256 text NOT NULL CHECK(content_sha256 ~ '^[0-9a-f]{64}$'),
 validation_sha256 text NOT NULL CHECK(validation_sha256 ~ '^[0-9a-f]{64}$'),
 policy_sha256 text NOT NULL CHECK(policy_sha256 ~ '^[0-9a-f]{64}$'),
 storage_sha256 text NOT NULL CHECK(storage_sha256 ~ '^[0-9a-f]{64}$'),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 reason_sha256 text NOT NULL CHECK(reason_sha256 ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(appeal_id,checked_at)
);

DO $guard$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['public_pack_reports','community_rulings','community_extra_appeals','community_extra_reviews','community_restore_checks'] LOOP
  EXECUTE format('ALTER TABLE erafield_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON erafield_private.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
 END LOOP;
END;$guard$;

CREATE VIEW erafield_private.community_appeal_status AS
 SELECT a.appeal_id,a.decision_id,a.explanation,a.created_at,
 CASE WHEN x.event_id IS NOT NULL THEN 'restore' WHEN r.outcome='uphold' THEN 'uphold' END AS outcome,
 coalesce(x.reason,r.reason) AS review_reason,r.reviewed_at
 FROM erafield_private.content_appeals a LEFT JOIN erafield_private.content_appeal_reviews r USING(appeal_id)
 LEFT JOIN erafield_private.content_reinstatements x USING(appeal_id,decision_id)
 UNION ALL
 SELECT a.appeal_id,a.decision_id,a.explanation,a.created_at,r.outcome,r.reason,r.reviewed_at
 FROM erafield_private.community_extra_appeals a LEFT JOIN erafield_private.community_extra_reviews r USING(appeal_id);
CREATE VIEW erafield_private.community_extra_restored AS
 SELECT a.decision_id,r.reviewed_at FROM erafield_private.community_extra_appeals a
 JOIN erafield_private.community_extra_reviews r USING(appeal_id) WHERE r.outcome='restore';

-- Keep the existing catalogue projection and reader ACL. A pack hold affects
-- membership only. An individual flag hold excludes that flag from every pack.
CREATE OR REPLACE VIEW erafield_private.flag_catalogue AS
SELECT f.flag_id,f.owner_id,a.username AS creator_username,f.subject_id,s.subject_key,s.display_name AS subject_name,s.subject_kind,
 f.title,f.classification,f.flag_type,f.government_key,f.valid_from_year,f.valid_to_year,f.tags,f.attribution,f.source_reference,f.license_reference,
 b.asset_sha256,b.image_bytes,b.media_type,b.width_px,b.height_px,f.published_at,
 ctx.details AS flag_context,stat.downloads,stat.votes,stat.score,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.pack_id,'title',p.title,'position',array_position(p.members,f.flag_id),'created',p.created_at))
 FROM erafield_private.public_flag_packs p WHERE p.owner_id=f.owner_id AND p.withdrawn_at IS NULL AND f.flag_id=ANY(p.members)
  AND NOT EXISTS(SELECT 1 FROM erafield_private.community_rulings d WHERE d.target->>'packId'=p.pack_id::text AND d.outcome='remove'
   AND NOT EXISTS(SELECT 1 FROM erafield_private.community_extra_restored x WHERE x.decision_id=d.decision_id))), '[]'::jsonb) AS pack_memberships
FROM erafield_private.community_flags f JOIN erafield_private.accounts a ON a.account_id=f.owner_id
 JOIN erafield_private.flag_subjects s USING(subject_id) JOIN erafield_private.flag_assets b USING(asset_sha256)
 LEFT JOIN erafield_private.flag_upload_completions c ON c.flag_id=f.flag_id
 LEFT JOIN erafield_private.flag_contexts ctx ON ctx.reservation_id=c.reservation_id
 CROSS JOIN LATERAL (
  SELECT count(*) FILTER(WHERE saved)::integer AS downloads,count(rating)::integer AS votes,
         round(avg(rating),2)::float8 AS score
  FROM erafield_private.flag_activity WHERE flag_id=f.flag_id
 ) stat
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_withdrawals w WHERE w.flag_id=f.flag_id)
 AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=f.flag_id AND NOT EXISTS(
 SELECT 1 FROM erafield_private.content_unlisting_epochs e JOIN erafield_private.content_reinstatements x USING(decision_id) WHERE e.flag_unlisting_id=u.unlisting_id
));

-- 031 reads, writes and the owner's moderationHeld flag must agree.
CREATE VIEW erafield_private.community_review_holds AS
 SELECT r.revision_id FROM erafield_private.workshop_review_reports r
 JOIN erafield_private.workshop_review_decisions d USING(report_id) WHERE d.outcome='hide'
 AND NOT EXISTS(SELECT 1 FROM erafield_private.community_extra_restored z WHERE z.decision_id=d.decision_id);
REVOKE ALL ON erafield_private.community_review_holds FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION erafield_private.workshop_own_review(actor uuid,s_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r erafield_private.workshop_review_revisions%ROWTYPE; held boolean;
BEGIN
 SELECT * INTO r FROM erafield_private.workshop_review_heads h WHERE h.scenario_id=s_id AND h.author_id=actor;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions x
  JOIN erafield_private.community_review_holds USING(revision_id) WHERE x.scenario_id=s_id AND x.author_id=actor) INTO held;
 RETURN jsonb_build_object('revisionId',r.revision_id,'reviewedVersionId',r.reviewed_version_id,'body',r.body,'moderationHeld',held);
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.workshop_own_review(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.workshop_own_review(uuid,uuid) TO postgres;

-- Ordinary files have no legacy dependency binding. Keep the legacy checks
-- for reviewed versions while matching ordinary_workshop_candidate eligibility.
CREATE OR REPLACE VIEW erafield_private.workshop_visible_reviews AS
 SELECT h.revision_id,h.scenario_id,h.reviewed_version_id,v.ordinal AS reviewed_version_ordinal,
 a.username AS author_username,h.body,h.created_at
 FROM erafield_private.workshop_review_heads h
 JOIN erafield_private.accounts a ON a.account_id=h.author_id AND a.status='active'
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id)
 JOIN erafield_private.scenario_versions v ON v.scenario_id=h.scenario_id AND v.version_id=h.reviewed_version_id
 JOIN erafield_private.scenario_admissions ad ON ad.scenario_id=h.scenario_id AND ad.version_id=h.reviewed_version_id
 LEFT JOIN erafield_private.scenario_dependency_bindings b ON b.scenario_id=h.scenario_id AND b.version_id=h.reviewed_version_id
 WHERE h.body IS NOT NULL
 AND (to_jsonb(ad)->>'admission_kind'='ordinary-file' OR (b.version_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=ANY(b.asset_digests))))
 AND NOT EXISTS(SELECT 1 FROM erafield_private.community_review_holds r WHERE r.revision_id=h.revision_id);

-- Current distributable version fence; retain the actual reviewed version in history.
CREATE OR REPLACE FUNCTION erafield_private.write_workshop_review(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,expected uuid,review_body text)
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
  -- Unresolved moderation holds survive withdrawal and editing.
  IF EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions x
   JOIN erafield_private.community_review_holds USING(revision_id) WHERE x.scenario_id=s_id AND x.author_id=actor_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_MODERATION_HOLD'; END IF;
  IF (SELECT count(*) FROM erafield_private.workshop_review_revisions WHERE author_id=actor_key AND created_at>clock_timestamp()-interval '24 hours' AND body IS NOT NULL)>=20 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_RATE_LIMIT'; END IF;
 END IF;
 INSERT INTO erafield_private.workshop_review_revisions(revision_id,scenario_id,reviewed_version_id,author_id,previous_revision_id,ordinal,body)
 VALUES(request_key,s_id,v_id,actor_key,expected,coalesce(head.ordinal,0)+1,review_body);
 RETURN request_key;
END; $$;

CREATE VIEW erafield_private.community_content_reports AS
 SELECT r.report_id,r.reporter_id,s.owner_id,NULL::uuid AS scenario_owner,
 'scenario'::text AS kind,r.scenario_id,r.version_id,NULL::uuid AS revision_id,
 NULL::uuid AS flag_id,NULL::uuid AS pack_id,r.category,r.explanation,r.created_at
 FROM erafield_private.content_reports r JOIN erafield_private.scenarios s USING(scenario_id)
 UNION ALL
 SELECT r.report_id,r.reporter_id,f.owner_id,NULL,'flag',NULL,NULL,NULL,r.flag_id,NULL,r.category,r.explanation,r.created_at
 FROM erafield_private.content_reports r JOIN erafield_private.community_flags f USING(flag_id)
 UNION ALL
 SELECT r.report_id,r.reporter_id,v.author_id,s.owner_id,'review',v.scenario_id,r.displayed_version_id,r.revision_id,NULL,NULL,r.category,r.explanation,r.created_at
 FROM erafield_private.workshop_review_reports r JOIN erafield_private.workshop_review_revisions v USING(revision_id)
 JOIN erafield_private.scenarios s ON s.scenario_id=v.scenario_id
 UNION ALL
 SELECT r.report_id,r.reporter_id,p.owner_id,NULL,'pack',NULL,NULL,NULL,NULL,r.pack_id,r.category,r.explanation,r.created_at
 FROM erafield_private.public_pack_reports r JOIN erafield_private.public_flag_packs p USING(pack_id);
REVOKE ALL ON erafield_private.community_content_reports,erafield_private.community_appeal_status,
 erafield_private.community_extra_restored FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION erafield_private.community_preview(r erafield_private.community_content_reports)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $f$
DECLARE title_text text; detail text; ordinal_no integer;
BEGIN
 IF r.kind IN ('review','scenario') THEN
  SELECT coalesce(p.title,v.title),v.ordinal,
   coalesce(nullif(to_jsonb(p)->>'description',''),nullif(to_jsonb(v)->>'description',''),
    concat_ws(' / ',nullif(array_to_string(c.categories,', '),''),nullif(array_to_string(c.tags,', '),''),v.package_bytes||' bytes'))
  INTO title_text,ordinal_no,detail
  FROM erafield_private.scenario_versions v
  LEFT JOIN erafield_private.workshop_classified_catalogue p USING(scenario_id,version_id)
  LEFT JOIN erafield_private.workshop_classifications c USING(scenario_id,version_id)
  WHERE v.scenario_id=r.scenario_id AND v.version_id=r.version_id;
  IF r.kind='review' THEN
   SELECT body INTO detail FROM erafield_private.workshop_review_revisions WHERE revision_id=r.revision_id;
  END IF;
 ELSIF r.kind='flag' THEN
  SELECT f.title,concat_ws(' / ',s.display_name,f.classification,f.flag_type,f.attribution,f.license_reference)
  INTO title_text,detail FROM erafield_private.community_flags f JOIN erafield_private.flag_subjects s USING(subject_id) WHERE f.flag_id=r.flag_id;
 ELSE
  SELECT p.title,(SELECT string_agg(f.title,', ' ORDER BY array_position(p.members,f.flag_id))
    FROM erafield_private.community_flags f WHERE f.flag_id=ANY(p.members))
  INTO title_text,detail FROM erafield_private.public_pack_reports p WHERE p.report_id=r.report_id;
 END IF;
 RETURN jsonb_strip_nulls(jsonb_build_object('kind',r.kind,'scenarioId',r.scenario_id,'versionId',r.version_id,
  'flagId',r.flag_id,'packId',r.pack_id,'revisionId',r.revision_id,'title',title_text,'version',ordinal_no,'preview',left(detail,2000)));
END;$f$;

CREATE FUNCTION erafield_private.community_reporter_conflict(actor uuid,kind_key text,vid uuid,rid uuid,fid uuid,pid uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 SELECT EXISTS(SELECT 1 FROM erafield_private.community_content_reports t WHERE t.reporter_id=actor
  AND t.kind=kind_key AND (t.revision_id=rid OR t.flag_id=fid OR t.pack_id=pid OR (kind_key='scenario' AND t.version_id=vid)))
$f$;
REVOKE ALL ON FUNCTION erafield_private.community_reporter_conflict(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- The production bridge calls these two routines under the same staff and
-- session checks as a review. A file read happens between short transactions.
-- Never accept the target or its evidence from an application request.
CREATE FUNCTION erafield_private.community_restore_target(actor uuid,appeal_key uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE d erafield_private.community_rulings%ROWTYPE; r erafield_private.community_content_reports%ROWTYPE;
 result jsonb;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor);
 SELECT n.* INTO d FROM erafield_private.community_rulings n
 JOIN erafield_private.community_appeal_status a USING(decision_id)
 WHERE a.appeal_id=appeal_key AND a.reviewed_at IS NULL AND n.outcome='remove';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO STRICT r FROM erafield_private.community_content_reports WHERE report_id=d.report_id;
 IF actor IN(d.actor_id,d.owner_id,d.reporter_id,r.scenario_owner)
  OR erafield_private.community_reporter_conflict(actor,r.kind,r.version_id,r.revision_id,r.flag_id,r.pack_id)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_CONFLICT_OF_INTEREST'; END IF;
 IF r.kind='scenario' THEN
  SELECT jsonb_build_object('kind',r.kind,'scenarioId',v.scenario_id,'versionId',v.version_id,
   'sha256',v.package_sha256,'bytes',v.package_bytes,'mediaType',to_jsonb(v)->>'media_type',
   'admission',to_jsonb(a)->>'admission_kind','originalStorage',a.storage_receipt_sha256)
  INTO result FROM erafield_private.scenario_versions v
  JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
  JOIN erafield_private.scenarios s USING(scenario_id)
  JOIN erafield_private.content_unlisting_epochs e ON e.decision_id=d.decision_id AND e.visibility_revision=s.visibility_revision
  WHERE v.scenario_id=r.scenario_id AND v.version_id=r.version_id AND s.owner_id=d.owner_id
   AND s.current_version_id=v.version_id AND s.visibility='unlisted'
   AND to_jsonb(v)->>'ordinary_file'='true' AND to_jsonb(a)->>'admission_kind'='ordinary-file';
 ELSIF r.kind='flag' THEN
  SELECT jsonb_build_object('kind',r.kind,'flagId',f.flag_id,'sha256',b.asset_sha256,'bytes',b.image_bytes,
   'mediaType',b.media_type,'widthPx',b.width_px,'heightPx',b.height_px,'source',f.source_reference,
   'license',f.license_reference,'originalPolicy',f.policy_sha256,'originalStorage',c.storage_sha256)
  INTO result FROM erafield_private.community_flags f JOIN erafield_private.flag_assets b USING(asset_sha256)
  JOIN erafield_private.flag_upload_completions c USING(flag_id)
  JOIN erafield_private.flag_upload_reservations u ON u.reservation_id=c.reservation_id AND u.owner_id=f.owner_id
    AND u.policy_sha256=f.policy_sha256 AND u.asset_sha256=f.asset_sha256
  WHERE f.flag_id=r.flag_id AND f.owner_id=d.owner_id AND f.source_reference='Original work'
   AND f.license_reference IN('CC BY 4.0','CC0 1.0')
   AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_withdrawals w WHERE w.flag_id=f.flag_id);
 ELSE RETURN NULL;
 END IF;
 IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESTORE_VALIDATION_REQUIRED'; END IF;
 RETURN result||jsonb_build_object('actorId',actor,'appealId',appeal_key,'decisionId',d.decision_id,'rule',d.rule);
END;$f$;

CREATE FUNCTION erafield_private.community_record_check(actor uuid,appeal_key uuid,evidence jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE item jsonb;
BEGIN
 item:=erafield_private.community_restore_target(actor,appeal_key);
 IF item IS NULL OR item->>'sha256' IS DISTINCT FROM evidence->>'content'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESTORE_VALIDATION_REQUIRED'; END IF;
 INSERT INTO erafield_private.community_restore_checks
  (appeal_id,content_sha256,validation_sha256,policy_sha256,storage_sha256,actor_id,reason_sha256)
 VALUES(appeal_key,evidence->>'content',evidence->>'validation',evidence->>'policy',evidence->>'storage',actor,evidence->>'reasonDigest');
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.community_restore_target(uuid,uuid),
 erafield_private.community_record_check(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.community_restore_target(uuid,uuid),
 erafield_private.community_record_check(uuid,uuid,jsonb) TO postgres;

CREATE FUNCTION erafield_private.community_content(actor uuid,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=payload->>'operation'; req uuid:=(payload->>'requestId')::uuid;
 item jsonb:=payload->'target'; kind_key text:=item->>'kind';
 sid uuid:=(item->>'scenarioId')::uuid; vid uuid:=(item->>'versionId')::uuid;
 fid uuid:=(item->>'flagId')::uuid; pid uuid:=(item->>'packId')::uuid; rid uuid:=(item->>'revisionId')::uuid;
 report_key uuid:=(payload->>'reportId')::uuid; decision_key uuid:=(payload->>'decisionId')::uuid;
 appeal_key uuid:=(payload->>'appealId')::uuid; cursor_id uuid:=(payload->>'afterId')::uuid;
 category_key text:=payload->>'category'; explanation_text text:=payload->>'explanation';
 rule_key text:=payload->>'rule'; reason_text text:=payload->>'reason'; action_key text:=payload->>'outcome';
 r erafield_private.community_content_reports%ROWTYPE; d erafield_private.community_rulings%ROWTYPE;
 pack erafield_private.public_flag_packs%ROWTYPE; evidence erafield_private.community_restore_checks%ROWTYPE;
 rows_json jsonb; page_size integer:=20; truncated boolean:=false; owner_key uuid; scenario_owner_key uuid; event_key uuid;
BEGIN
 IF op IN('queue','decide','direct','appeals','reviewAppeal') THEN
  PERFORM erafield_private.lock_moderation_staff(actor);
 ELSIF op IN('report','notices','appeal') THEN
  PERFORM erafield_private.lock_cloud_account(actor);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_OPERATION';
 END IF;

 IF op='queue' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('reportId',(q).report_id,'target',erafield_private.community_preview(q),
   'category',(q).category,'explanation',(q).explanation,'createdAt',(q).created_at) ORDER BY (q).report_id),'[]') INTO rows_json
  FROM (SELECT z FROM erafield_private.community_content_reports z
   WHERE (cursor_id IS NULL OR z.report_id>cursor_id) AND z.reporter_id<>actor
   AND NOT erafield_private.community_reporter_conflict(actor,z.kind,z.version_id,z.revision_id,z.flag_id,z.pack_id)
   AND z.owner_id<>actor AND z.scenario_owner IS DISTINCT FROM actor
   AND NOT EXISTS(SELECT 1 FROM erafield_private.content_decisions n WHERE n.report_id=z.report_id)
   AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_decisions n WHERE n.report_id=z.report_id)
   AND NOT EXISTS(SELECT 1 FROM erafield_private.community_rulings n WHERE n.report_id=z.report_id)
   ORDER BY z.report_id LIMIT 21) page(q);
 ELSIF op IN('notices','appeals') THEN
  SELECT coalesce(jsonb_agg(q.data ORDER BY q.id),'[]') INTO rows_json FROM (
   SELECT CASE WHEN op='appeals' THEN a.appeal_id ELSE n.decision_id END AS id,
    jsonb_strip_nulls(jsonb_build_object('decisionId',n.decision_id,'target',n.target,'rule',n.rule,'reason',n.reason,
     'createdAt',CASE WHEN op='appeals' THEN a.created_at ELSE n.created_at END,
     'appealId',a.appeal_id,'explanation',a.explanation,'outcome',a.outcome,'reviewReason',a.review_reason,
     'direct',n.reporter_id IS NULL)) AS data
   FROM erafield_private.community_rulings n LEFT JOIN erafield_private.community_appeal_status a USING(decision_id)
   WHERE n.outcome='remove' AND (
    (op='notices' AND n.owner_id=actor AND (cursor_id IS NULL OR n.decision_id>cursor_id))
    OR (op='appeals' AND a.appeal_id IS NOT NULL AND a.reviewed_at IS NULL
     AND (cursor_id IS NULL OR a.appeal_id>cursor_id) AND actor NOT IN(n.actor_id,n.owner_id)
     AND n.reporter_id IS DISTINCT FROM actor AND NOT erafield_private.community_reporter_conflict(actor,n.target->>'kind',
      (n.target->>'versionId')::uuid,(n.target->>'revisionId')::uuid,(n.target->>'flagId')::uuid,(n.target->>'packId')::uuid)
     AND NOT EXISTS(SELECT 1 FROM erafield_private.scenarios s
      WHERE n.target->>'kind'='review' AND s.scenario_id=(n.target->>'scenarioId')::uuid AND s.owner_id=actor)))
   ORDER BY id LIMIT 21) q;
 END IF;
 IF rows_json IS NOT NULL THEN
  -- Keep the page inside the bridge byte budget even with multibyte text.
  WHILE octet_length(rows_json::text)>238000 AND jsonb_array_length(rows_json)>1 LOOP
   rows_json:=rows_json-(-1);
   page_size:=jsonb_array_length(rows_json); truncated:=true;
  END LOOP;
  RETURN jsonb_build_object('items',rows_json-20,'nextId',CASE WHEN jsonb_array_length(rows_json)>20 OR truncated THEN
   rows_json->(page_size-1)->>(CASE op WHEN 'queue' THEN 'reportId' WHEN 'appeals' THEN 'appealId' ELSE 'decisionId' END) END);
 END IF;

 IF req IS NULL OR req='00000000-0000-0000-0000-000000000000' THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_REQUEST';
 END IF;
 IF op IN('report','appeal') AND (jsonb_typeof(payload->'explanation') IS DISTINCT FROM 'string'
  OR length(btrim(explanation_text))=0 OR length(explanation_text)>1000 OR explanation_text ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_EXPLANATION';
 END IF;
 IF op IN('decide','direct','reviewAppeal') AND (jsonb_typeof(payload->'reason') IS DISTINCT FROM 'string'
  OR length(btrim(reason_text))=0 OR length(reason_text)>1000 OR reason_text ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_REASON';
 END IF;
 IF op IN('decide','direct') AND (jsonb_typeof(payload->'rule') IS DISTINCT FROM 'string'
  OR length(btrim(rule_key))=0 OR length(rule_key)>80 OR rule_key ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_RULE';
 END IF;

 IF op IN('appeal','reviewAppeal') THEN
  IF op='reviewAppeal' THEN
   IF action_key IS NULL OR action_key NOT IN('uphold','restore') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_APPEAL_OUTCOME';
   END IF;
   SELECT a.decision_id INTO decision_key FROM erafield_private.community_appeal_status a WHERE a.appeal_id=appeal_key;
  END IF;
  SELECT * INTO d FROM erafield_private.community_rulings WHERE decision_id=decision_key AND outcome='remove' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_NOT_ELIGIBLE'; END IF;
  SELECT * INTO STRICT r FROM erafield_private.community_content_reports WHERE report_id=d.report_id;
  IF op='appeal' THEN
   IF d.owner_id<>actor OR EXISTS(SELECT 1 FROM erafield_private.community_appeal_status WHERE decision_id=decision_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_NOT_ELIGIBLE';
   END IF;
   IF r.kind IN('scenario','flag') THEN
    appeal_key:=erafield_private.submit_content_appeal(actor,req,decision_key,explanation_text);
   ELSE
    INSERT INTO erafield_private.community_extra_appeals(decision_id,appellant_id,request_id,explanation)
    VALUES(decision_key,actor,req,explanation_text) RETURNING appeal_id INTO appeal_key;
   END IF;
   RETURN jsonb_build_object('appealId',appeal_key);
  END IF;
  IF actor IN(d.actor_id,d.owner_id,d.reporter_id,r.scenario_owner)
   OR erafield_private.community_reporter_conflict(actor,r.kind,r.version_id,r.revision_id,r.flag_id,r.pack_id) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_CONFLICT_OF_INTEREST';
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.community_appeal_status WHERE appeal_id=appeal_key AND reviewed_at IS NOT NULL) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_ALREADY_REVIEWED';
  END IF;

  IF r.kind IN('scenario','flag') THEN
   PERFORM erafield_private.review_content_appeal(actor,req,appeal_key,
    CASE WHEN action_key='restore' THEN 'recommend_reinstatement' ELSE 'uphold' END,reason_text);
   IF action_key='restore' THEN
    SELECT * INTO evidence FROM erafield_private.community_restore_checks WHERE appeal_id=appeal_key
     AND actor_id=actor AND reason_sha256=encode(sha256(convert_to(reason_text,'UTF8')),'hex')
     AND checked_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp() ORDER BY checked_at DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESTORE_VALIDATION_REQUIRED'; END IF;
    PERFORM erafield_private.reinstate_content(actor,req,appeal_key,evidence.content_sha256,
     evidence.validation_sha256,evidence.policy_sha256,evidence.storage_sha256,reason_text);
    IF r.kind='scenario' THEN PERFORM erafield_private.lock_workshop_review_target(r.scenario_id,r.version_id);
    ELSIF NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=r.flag_id) THEN
     RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET';
    END IF;
   END IF;
  ELSE
   IF action_key='restore' THEN
    PERFORM erafield_private.lock_cloud_account(d.owner_id);
    IF r.kind='review' THEN
     PERFORM erafield_private.lock_workshop_review_target(r.scenario_id,r.version_id);
    ELSE
     PERFORM erafield_private.lock_publishing_account(d.owner_id,true);
     SELECT * INTO STRICT pack FROM erafield_private.public_flag_packs WHERE pack_id=r.pack_id FOR UPDATE;
     PERFORM 1 FROM erafield_private.community_flags WHERE flag_id=ANY(pack.members) ORDER BY flag_id FOR SHARE;
     IF pack.withdrawn_at IS NOT NULL OR pack.owner_id<>d.owner_id OR NOT EXISTS(
      SELECT 1 FROM erafield_private.public_pack_reports p WHERE p.report_id=r.report_id AND p.members=pack.members AND p.title=pack.title)
      OR (SELECT count(*) FROM erafield_private.flag_catalogue WHERE flag_id=ANY(pack.members) AND owner_id=d.owner_id)<>cardinality(pack.members)
     THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET'; END IF;
    END IF;
   END IF;
   INSERT INTO erafield_private.community_extra_reviews(appeal_id,actor_id,request_id,outcome,reason)
    VALUES(appeal_key,actor,req,action_key,reason_text);
   IF action_key='restore' AND r.kind='review' AND NOT EXISTS(
    SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=r.revision_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REINSTATEMENT_TARGET';
   END IF;
  END IF;
  RETURN jsonb_build_object('appealId',appeal_key,'outcome',action_key);
 END IF;

 IF op='decide' THEN
  SELECT * INTO r FROM erafield_private.community_content_reports WHERE report_id=report_key AND reporter_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_NOT_FOUND'; END IF;
  IF action_key IS NULL OR action_key NOT IN('dismiss','remove') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_OUTCOME';
  END IF;
  kind_key:=r.kind; sid:=r.scenario_id; vid:=r.version_id; rid:=r.revision_id; pid:=r.pack_id; fid:=r.flag_id;
 ELSE
  IF item IS DISTINCT FROM jsonb_strip_nulls(jsonb_build_object('kind',kind_key,'scenarioId',sid,'versionId',vid,
    'flagId',fid,'packId',pid,'revisionId',rid)) OR NOT coalesce(CASE kind_key
   WHEN 'scenario' THEN sid IS NOT NULL AND vid IS NOT NULL AND num_nonnulls(fid,pid,rid)=0
   WHEN 'review' THEN sid IS NOT NULL AND vid IS NOT NULL AND rid IS NOT NULL AND num_nonnulls(fid,pid)=0
   WHEN 'flag' THEN fid IS NOT NULL AND num_nonnulls(sid,vid,rid,pid)=0
   WHEN 'pack' THEN pid IS NOT NULL AND num_nonnulls(sid,vid,rid,fid)=0 END,false)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REPORT_TARGET'; END IF;
  IF op='direct' THEN action_key:='remove'; category_key:='content'; explanation_text:=reason_text; END IF;
 END IF;

 -- Serialize with publication, revision changes, withdrawal and other decisions.
 IF kind_key IN('scenario','review') THEN
  SELECT owner_id INTO scenario_owner_key FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
  IF kind_key='review' THEN
   SELECT author_id INTO owner_key FROM erafield_private.workshop_review_revisions WHERE revision_id=rid AND scenario_id=sid;
  ELSE owner_key:=scenario_owner_key; END IF;
 ELSIF kind_key='flag' THEN
  SELECT owner_id INTO owner_key FROM erafield_private.community_flags WHERE flag_id=fid FOR UPDATE;
 ELSE
  SELECT * INTO pack FROM erafield_private.public_flag_packs WHERE pack_id=pid FOR UPDATE;
  owner_key:=pack.owner_id;
 END IF;
 IF owner_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REPORT_TARGET'; END IF;
 IF actor=owner_key OR (op<>'report' AND actor IN(scenario_owner_key,r.reporter_id)) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='MODERATION_CONFLICT_OF_INTEREST';
 END IF;
 -- A second report or a direct intervention cannot bypass a reporter conflict.
 IF op<>'report' AND erafield_private.community_reporter_conflict(actor,kind_key,vid,rid,fid,pid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='MODERATION_CONFLICT_OF_INTEREST'; END IF;
 IF op='decide' AND EXISTS(SELECT 1 FROM erafield_private.community_rulings WHERE report_id=report_key)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_ALREADY_DECIDED'; END IF;

 -- Stale cases may still be dismissed. Never act on a successor version.
 IF op='report' OR action_key='remove' THEN
  IF kind_key IN('scenario','review') THEN
   PERFORM erafield_private.lock_workshop_review_target(sid,vid);
   IF op='decide' AND kind_key='scenario' AND EXISTS(SELECT 1 FROM erafield_private.workshop_publications p
    WHERE p.version_id=vid AND p.updated_at>r.created_at)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
   IF kind_key='review' AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=rid AND scenario_id=sid)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
  ELSIF kind_key='flag' THEN
   IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=fid)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
  ELSE
   IF pack.withdrawn_at IS NOT NULL OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue f
    WHERE f.flag_id=ANY(pack.members) AND f.pack_memberships @> jsonb_build_array(jsonb_build_object('id',pid)))
    OR (op='decide' AND NOT EXISTS(SELECT 1 FROM erafield_private.public_pack_reports p
     WHERE p.report_id=report_key AND p.members=pack.members AND p.title=pack.title))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_MODERATION_TARGET'; END IF;
  END IF;
  IF op='decide' AND EXISTS(SELECT 1 FROM erafield_private.community_extra_restored x
   JOIN erafield_private.community_rulings n USING(decision_id) WHERE x.reviewed_at>=r.created_at
   AND (n.target->>'packId'=pid::text OR n.target->>'revisionId'=rid::text))
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_REPORT_EPISODE'; END IF;
 END IF;

 IF op IN('report','direct') THEN
  IF kind_key='pack' THEN
   IF op='report' AND (SELECT count(*) FROM erafield_private.public_pack_reports WHERE reporter_id=actor
    AND created_at>clock_timestamp()-interval '24 hours')>=10 THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_RATE_LIMIT';
   END IF;
   INSERT INTO erafield_private.public_pack_reports(reporter_id,direct_staff,request_id,pack_id,title,members,category,explanation)
   VALUES(CASE WHEN op='report' THEN actor END,CASE WHEN op='direct' THEN actor END,req,pid,pack.title,pack.members,category_key,explanation_text)
   RETURNING report_id INTO report_key;
  ELSIF op='report' THEN
   IF kind_key='review' THEN report_key:=erafield_private.report_workshop_review(actor,req,sid,vid,rid,category_key,explanation_text);
   ELSE report_key:=erafield_private.submit_content_report(actor,req,sid,vid,fid,category_key,explanation_text); END IF;
  ELSIF kind_key='review' THEN
   INSERT INTO erafield_private.workshop_review_reports(direct_staff,request_id,revision_id,displayed_version_id,category,explanation)
   VALUES(actor,req,rid,vid,category_key,explanation_text) RETURNING report_id INTO report_key;
  ELSE
   INSERT INTO erafield_private.content_reports(direct_staff,request_id,scenario_id,version_id,flag_id,category,explanation)
   VALUES(actor,req,sid,vid,fid,category_key,explanation_text) RETURNING report_id INTO report_key;
  END IF;
  IF op='report' THEN RETURN jsonb_build_object('reportId',report_key); END IF;
  SELECT * INTO STRICT r FROM erafield_private.community_content_reports WHERE report_id=report_key;
 END IF;
 item:=erafield_private.community_preview(r);
 IF kind_key='pack' THEN
  decision_key:=gen_random_uuid();
 ELSIF kind_key='review' THEN
  IF op='direct' THEN
   INSERT INTO erafield_private.workshop_review_decisions(report_id,actor_id,request_id,outcome,reason)
    VALUES(report_key,actor,req,'hide',reason_text) RETURNING decision_id INTO decision_key;
  ELSE
   decision_key:=erafield_private.decide_workshop_review_report(actor,req,report_key,
    CASE WHEN action_key='remove' THEN 'hide' ELSE 'dismiss' END,reason_text);
  END IF;
 ELSIF op='direct' THEN
  -- Same native unlisting epochs and redacted outbox as 024. There is no
  -- reporter to notify on this path, and the intervention is atomic.
  IF kind_key='scenario' THEN UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=sid;
  ELSE INSERT INTO erafield_private.flag_unlistings(flag_id,actor_id,reason) VALUES(fid,actor,reason_text); END IF;
  INSERT INTO erafield_private.content_decisions(report_id,actor_id,affected_owner_id,request_id,outcome,reason)
   VALUES(report_key,actor,owner_key,req,'unlist',reason_text) RETURNING decision_id INTO decision_key;
  INSERT INTO erafield_private.moderation_audit(decision_id) VALUES(decision_key) RETURNING event_id INTO event_key;
  INSERT INTO erafield_private.moderation_delivery_intents(event_id,channel_key) VALUES(event_key,'moderation-logs');
  INSERT INTO erafield_private.moderation_notices(decision_id,recipient_id,notice_kind) VALUES(decision_key,owner_key,'content-unlisted');
 ELSE
  decision_key:=erafield_private.decide_content_report(actor,req,report_key,
   CASE WHEN action_key='remove' THEN 'unlist' ELSE 'dismiss' END,reason_text);
 END IF;
 INSERT INTO erafield_private.community_rulings(decision_id,report_id,actor_id,owner_id,reporter_id,request_id,target,outcome,rule,reason)
 VALUES(decision_key,report_key,actor,owner_key,r.reporter_id,req,item,action_key,rule_key,reason_text);
 RETURN jsonb_build_object('decisionId',decision_key);
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.community_preview(erafield_private.community_content_reports),
 erafield_private.community_content(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.community_content(uuid,jsonb) TO postgres;
RESET ROLE;
COMMIT;
