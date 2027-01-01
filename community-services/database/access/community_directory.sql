-- Apply once after community_editorial.sql. No data rewrite or new grants.
-- Keep existing callers' self reply unchanged. Only the opt-in self check
-- can receive the setup hint, which is not authority for any staff action.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
BEGIN
 IF session_user<>'postgres' OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid='erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb)'::regprocedure
   AND proowner='erafield_migration_owner'::regrole AND prosecdef
   AND md5(replace(prosrc,chr(13),''))='c80f45043178731d4aacd222ac5711d5'
 ) THEN RAISE EXCEPTION 'Unexpected Community directory predecessor'; END IF;
END;$pre$;

CREATE OR REPLACE FUNCTION erafield_private.community_dispatch(actor uuid,revision bigint,assured boolean,fresh boolean,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation';
 privileged boolean:=op IN ('directory','editorial','feature','unfeature','verify','unverify','prepareRestore','queue','decide','direct','appeals','reviewAppeal','account','govern','badge','sanctionQueue','sanctionReview','audit');
 write_op boolean:=op IN ('feature','unfeature','verify','unverify','report','decide','direct','appeal','reviewAppeal','govern','badge','selectBadges','sanctionAppeal','sanctionReview');
 who erafield_private.accounts%ROWTYPE;
 term text; cursor_key text;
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
 IF op='directory' THEN
  -- Canonical usernames have a unique C-collation index. No client-supplied
  -- limit or offset. Treat underscores literally in substring searches.
  IF NOT (p ?& ARRAY['query','after']) OR (p-'operation'-'query'-'after')<>'{}'::jsonb
    OR jsonb_typeof(p->'query')<>'string' OR jsonb_typeof(p->'after') NOT IN ('string','null')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  term:=p->>'query';
  cursor_key:=p->>'after';
  IF term COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   target:=term::uuid;
   IF target='00000000-0000-0000-0000-000000000000' OR cursor_key IS NOT NULL
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  ELSE
   IF term COLLATE "C" !~ '^[A-Za-z0-9_]{0,24}$'
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
   term:=lower(term COLLATE "C");
   IF cursor_key IS NOT NULL AND (cursor_key COLLATE "C" !~ '^[a-z0-9][a-z0-9_]{1,22}[a-z0-9]$'
      OR strpos(cursor_key,term)=0)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  END IF;
  -- Disabled profiles include account-erasure tombstones. Do not list
  -- these even on an exact-ID lookup. Only fetch badges for visible rows.
  WITH matches AS MATERIALIZED (
   SELECT a.username_key,a.account_id,a.username,a.role,a.status,a.publishing_restricted_until
   FROM erafield_private.accounts a
   WHERE a.status IN ('active','banned') AND a.username_key>coalesce(cursor_key,'') COLLATE "C"
    AND (target IS NULL AND (term='' OR strpos(a.username_key,term)>0) OR a.account_id=target)
   ORDER BY a.username_key LIMIT 26
  ), page AS (SELECT * FROM matches ORDER BY username_key LIMIT 25)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'accountId',a.account_id,'username',a.username,'role',a.role,'status',a.status,
   'until',a.publishing_restricted_until,'badges',coalesce(b.earned,'{}'))
   ORDER BY a.username_key),'[]'::jsonb),
   'next',CASE WHEN (SELECT count(*) FROM matches)>25 THEN max(a.username_key) END)
  INTO v FROM page a LEFT JOIN LATERAL (
   SELECT e.earned FROM erafield_private.community_badge_events e
   WHERE e.account_id=a.account_id ORDER BY e.revision DESC LIMIT 1
  ) b ON true;
 ELSIF op='audit' THEN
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
   IF p->'staffSetup'='true'::jsonb THEN
    v:=v||jsonb_build_object('staffSetup',who.role IN ('moderator','administrator') AND assured IS FALSE);
   END IF;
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
