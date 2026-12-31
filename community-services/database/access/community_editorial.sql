-- Apply once after community_badge_catalog.sql and ordinary Workshop discovery.
-- Preserve the existing five-slot schedule, role checks and immutable receipts.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
BEGIN
 IF session_user<>'postgres'
 OR to_regprocedure('erafield_private.community_cosmetics(text[])') IS NULL
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb)'::regprocedure
   AND proowner='erafield_migration_owner'::regrole AND prosecdef
   AND md5(replace(prosrc,chr(13),''))='135d5a176f5b4ebe33aa4b789ddb2025')
 THEN RAISE EXCEPTION 'Unexpected Community editorial predecessor'; END IF;
END;$pre$;

CREATE TABLE erafield_private.scenario_verification_events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 scenario_id uuid NOT NULL,
 version_id uuid NOT NULL,
 verified boolean NOT NULL,
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 UNIQUE(actor_id,request_id)
);
ALTER TABLE erafield_private.scenario_verification_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.scenario_verification_events FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.scenario_verification_events
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE INDEX scenario_verification_current ON erafield_private.scenario_verification_events(scenario_id,version_id,seq DESC);

-- The view owner resolves these flags. No new reader grants or publisher tags.
-- Keep both row types aligned for the existing SETOF search and bookmark functions.
CREATE OR REPLACE VIEW erafield_private.workshop_classified_catalogue AS
 SELECT c.*,coalesce(e.categories,m.categories,ARRAY[]::text[]) AS categories,coalesce(e.tags,m.tags,ARRAY[]::text[]) AS tags,
 coalesce(e.description,v.description) AS description,v.package_sha256,v.media_type,
 CASE WHEN e.revision IS NULL THEN k.cover ELSE e.cover END AS cover,
 EXISTS(SELECT 1 FROM erafield_private.featured_assignments f
  WHERE f.scenario_id=c.scenario_id AND f.starts_at<=statement_timestamp() AND f.ends_at>statement_timestamp()
  AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id)) AS is_featured,
 coalesce((SELECT b.verified FROM erafield_private.scenario_verification_events b
  WHERE b.scenario_id=c.scenario_id AND b.version_id=c.version_id ORDER BY b.seq DESC LIMIT 1),false) AS is_verified
 FROM erafield_private.workshop_catalogue c LEFT JOIN erafield_private.workshop_classifications m USING(scenario_id,version_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 LEFT JOIN erafield_private.workshop_listing_heads e USING(version_id)
 LEFT JOIN erafield_private.workshop_version_covers k USING(version_id);
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_catalogue AS
 SELECT c.* FROM erafield_private.workshop_classified_catalogue c
 JOIN LATERAL (
  SELECT 1 FROM erafield_private.workshop_distributable_publications p
  WHERE p.scenario_id=c.scenario_id AND p.version_id=c.version_id LIMIT 1
 ) AS eligible ON true;
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_featured AS
 SELECT f.*,coalesce(e.description,v.description) AS description,v.package_sha256,v.media_type,
 true AS is_featured, coalesce((SELECT b.verified FROM erafield_private.scenario_verification_events b
  WHERE b.scenario_id=f.scenario_id AND b.version_id=f.version_id ORDER BY b.seq DESC LIMIT 1),false) AS is_verified
 FROM erafield_private.workshop_featured f
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id) JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 LEFT JOIN erafield_private.workshop_listing_heads e USING(version_id);

CREATE FUNCTION erafield_private.community_editorial(actor uuid,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $edit$
DECLARE
 op text:=p->>'operation'; sid uuid:=(p#>>'{target,scenarioId}')::uuid; vid uuid:=(p#>>'{target,versionId}')::uuid;
 rid uuid:=(p->>'requestId')::uuid; expected uuid:=(p->>'expectedId')::uuid;
 owner_key uuid; current_feature uuid; current_verification uuid; until_time timestamptz;
 slot_key integer; instant timestamptz; result uuid;
BEGIN
 IF op NOT IN ('editorial','feature','unfeature','verify','unverify')
 OR p#>>'{target,kind}' IS DISTINCT FROM 'scenario' OR (op<>'editorial' AND
  (p->>'reason' IS NULL OR char_length(btrim(p->>'reason')) NOT BETWEEN 1 AND 1000 OR p->>'reason' ~ '[[:cntrl:]]'))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_EDITORIAL'; END IF;
 -- Same lock order as schedule_featured, including writers in other sessions.
 PERFORM erafield_private.lock_featured_staff(actor);
 SELECT owner_id INTO owner_key FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications
   WHERE scenario_id=sid AND version_id=vid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_SCENARIO'; END IF;
 IF actor=owner_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CONFLICT_OF_INTEREST'; END IF;
 instant:=clock_timestamp();
 SELECT f.assignment_id,f.ends_at INTO current_feature,until_time FROM erafield_private.featured_assignments f
 WHERE f.scenario_id=sid AND f.starts_at<=instant AND f.ends_at>instant
 AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id);
 SELECT CASE WHEN b.verified THEN b.event_id END INTO current_verification
 FROM erafield_private.scenario_verification_events b WHERE b.scenario_id=sid AND b.version_id=vid ORDER BY b.seq DESC LIMIT 1;
 IF op='editorial' THEN
  RETURN jsonb_build_object('featuredId',current_feature,'featuredUntil',until_time,'verifiedId',current_verification);
 ELSIF op='feature' THEN
  IF current_feature IS NOT NULL OR expected IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_FEATURE'; END IF;
  SELECT s INTO slot_key FROM generate_series(1,5) AS s
  WHERE NOT EXISTS(SELECT 1 FROM erafield_private.featured_assignments f
   WHERE (f.slot=s OR f.scenario_id=sid) AND f.starts_at<instant+interval '720 hours' AND f.ends_at>instant
   AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id))
  ORDER BY s LIMIT 1;
  IF slot_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_CONFLICT'; END IF;
  result:=erafield_private.schedule_featured(actor,rid,sid,vid,slot_key,instant,instant+interval '720 hours',p->>'reason');
 ELSIF op='unfeature' THEN
  IF current_feature IS NULL OR expected IS DISTINCT FROM current_feature
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_FEATURE'; END IF;
  result:=erafield_private.cancel_featured(actor,rid,current_feature,p->>'reason');
 ELSE
  IF expected IS DISTINCT FROM current_verification OR (op='verify')<>(current_verification IS NULL)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_VERIFICATION'; END IF;
  INSERT INTO erafield_private.scenario_verification_events(scenario_id,version_id,verified,actor_id,request_id)
  VALUES(sid,vid,op='verify',actor,rid) RETURNING event_id INTO result;
 END IF;
 RETURN jsonb_build_object('eventId',result);
END;$edit$;
REVOKE ALL ON FUNCTION erafield_private.community_editorial(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION erafield_private.community_dispatch(actor uuid,revision bigint,assured boolean,fresh boolean,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation';
 privileged boolean:=op IN ('editorial','feature','unfeature','verify','unverify','prepareRestore','queue','decide','direct','appeals','reviewAppeal','account','govern','badge','sanctionQueue','sanctionReview','audit');
 write_op boolean:=op IN ('feature','unfeature','verify','unverify','report','decide','direct','appeal','reviewAppeal','govern','badge','selectBadges','sanctionAppeal','sanctionReview');
 who erafield_private.accounts%ROWTYPE;
 rid uuid; fingerprint bytea; old erafield_private.community_receipts%ROWTYPE; v jsonb; target uuid;
BEGIN
 IF op IS NULL OR NOT (privileged OR op IN ('self','indicators','report','notices','appeal','selectBadges','sanctionAppeal','receipt'))
 OR jsonb_typeof(p)<>'object' OR octet_length(p::text)>16384
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
 IF privileged THEN
  IF assured IS NOT TRUE THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_FORBIDDEN'; END IF;
  IF op IN ('account','govern','badge') THEN
   PERFORM 1 FROM erafield_private.accounts WHERE account_id IN (actor,(p->>'accountId')::uuid) ORDER BY account_id FOR UPDATE;
  ELSIF op='sanctionReview' THEN
   -- Lock both participants in the same order as account governance.
   PERFORM 1 FROM erafield_private.accounts WHERE account_id=actor OR account_id=(
    SELECT appellant_id FROM erafield_private.account_sanction_appeals WHERE appeal_id=(p->>'appealId')::uuid
   ) ORDER BY account_id FOR UPDATE;
  END IF;
  PERFORM erafield_private.lock_moderation_staff(actor);
 ELSE
  PERFORM erafield_private.lock_cloud_account(actor);
 END IF;
 SELECT * INTO STRICT who FROM erafield_private.accounts WHERE account_id=actor;
 IF who.governance_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF (op='badge' OR (op='govern' AND p->>'action' IN ('appoint_moderator','revoke_moderator','ban'))) AND who.role<>'administrator'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMIN_REQUIRED'; END IF;
 IF op='sanctionAppeal' AND (fresh IS NOT TRUE OR who.role<>'player')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RECOVERY_REAUTH_REQUIRED'; END IF;
 IF op='prepareRestore' THEN
  RETURN erafield_private.community_restore_target(actor,(p->>'appealId')::uuid);
 END IF;
 IF op='receipt' THEN
  RETURN jsonb_build_object('recorded',EXISTS(SELECT 1 FROM erafield_private.community_receipts
   WHERE actor_id=actor AND request_id=(p->>'originalId')::uuid));
 END IF;
 IF write_op THEN
  rid:=(p->>'requestId')::uuid;
  IF rid IS NULL OR rid='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  fingerprint:=sha256(convert_to((p-'restoreEvidence')::text,'UTF8'));
  SELECT * INTO old FROM erafield_private.community_receipts WHERE actor_id=actor AND request_id=rid;
  IF FOUND THEN
   IF old.request_digest<>fingerprint THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
   RETURN old.receipt;
  END IF;
 END IF;
 IF op='audit' THEN
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb)) INTO v FROM (
   SELECT operation,actor_id AS "actorId",request_id AS "requestId",recorded_at AS "createdAt",target_id AS "targetId",reason
   FROM erafield_private.community_receipts WHERE operation IN ('feature','unfeature','verify','unverify','decide','direct','reviewAppeal','govern','badge','sanctionReview')
   ORDER BY recorded_at DESC,actor_id,request_id LIMIT 50) d;
 ELSIF op IN ('editorial','feature','unfeature','verify','unverify') THEN
  v:=erafield_private.community_editorial(actor,p);
 ELSIF op IN ('queue','decide','direct','appeals','reviewAppeal','report','notices','appeal') THEN
  IF op='reviewAppeal' AND p->>'outcome'='restore' AND p?'restoreEvidence' THEN
   PERFORM erafield_private.community_record_check(actor,(p->>'appealId')::uuid,p->'restoreEvidence');
  END IF;
  v:=erafield_private.community_content(actor,p-'restoreEvidence');
 ELSE
  v:=erafield_private.community_governance(actor,p);
  IF op='self' THEN
   IF assured IS NOT TRUE OR who.role NOT IN ('administrator','moderator')
   THEN v:=v||jsonb_build_object('role',NULL); END IF;
   IF fresh IS NOT TRUE OR who.role<>'player' THEN v:=v||jsonb_build_object('sanctions','[]'::jsonb); END IF;
  END IF;
 END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR octet_length(v::text)>245000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID_RESULT'; END IF;
 IF write_op THEN
  target:=coalesce(p->>'accountId',p->>'reportId',p->>'appealId',p->>'decisionId',p->>'eventId',
    p#>>'{target,revisionId}',p#>>'{target,versionId}',p#>>'{target,flagId}',p#>>'{target,packId}')::uuid;
  INSERT INTO erafield_private.community_receipts(actor_id,request_id,operation,target_id,reason,request_digest,receipt)
  VALUES(actor,rid,op,target,CASE WHEN privileged THEN p->>'reason' END,fingerprint,v);
 END IF;
 IF privileged THEN PERFORM erafield_private.lock_moderation_staff(actor); END IF;
 RETURN v;
END;$f$;
RESET ROLE;
COMMIT;
