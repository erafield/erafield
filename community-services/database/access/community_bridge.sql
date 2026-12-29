-- Install last, after community_content.sql and community_governance.sql.
-- One callable entry point. Explicit credential provisioning is separate.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_session_bridge.read_current_binding(text,uuid,uuid)') IS NULL
 OR to_regprocedure('erafield_private.community_content(uuid,jsonb)') IS NULL
 OR to_regprocedure('erafield_private.community_governance(uuid,jsonb)') IS NULL
 THEN RAISE EXCEPTION 'Missing Community prerequisites'; END IF;
END;$pre$;
CREATE ROLE erafield_community_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_community_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_community_operator TO erafield_community_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_community_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_community_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_community_bridge TO erafield_community_operator;

SET LOCAL ROLE erafield_migration_owner;
-- Actor-scoped request receipts. Never store raw player reports or appeals here.
CREATE TABLE erafield_private.community_receipts (
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 operation text NOT NULL, target_id uuid, reason text,
 request_digest bytea NOT NULL CHECK(octet_length(request_digest)=32),
 receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor_id,request_id)
);
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.community_receipts
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
ALTER TABLE erafield_private.community_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.community_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX community_recent ON erafield_private.community_receipts(recorded_at DESC, actor_id, request_id);
CREATE FUNCTION erafield_private.community_dispatch(actor uuid,revision bigint,assured boolean,fresh boolean,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation';
 privileged boolean:=op IN ('prepareRestore','queue','decide','direct','appeals','reviewAppeal','account','govern','badge','sanctionQueue','sanctionReview','audit');
 write_op boolean:=op IN ('report','decide','direct','appeal','reviewAppeal','govern','badge','selectBadges','sanctionAppeal','sanctionReview');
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
   FROM erafield_private.community_receipts WHERE operation IN ('decide','direct','reviewAppeal','govern','badge','sanctionReview')
   ORDER BY recorded_at DESC,actor_id,request_id LIMIT 50) d;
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
REVOKE ALL ON FUNCTION erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_community_bridge.perform_action(issuer_key text,subject_key uuid,session_key uuid,actor uuid,revision bigint,aal2 boolean,expires_epoch bigint,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE answer jsonb; i int; recent boolean;
BEGIN
 FOR i IN 1..2 LOOP
  IF actor IS NULL OR revision IS NULL OR revision<0 OR aal2 IS NULL OR expires_epoch IS NULL
   OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
   OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b
    WHERE b."accountId"=actor AND b."governanceRevision"=revision::text AND b."sessionCurrent"
    AND b."emailVerified" AND b."profileComplete" AND b."mfaCurrent"=aal2)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
  IF i=1 THEN
   recent:=EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=session_key AND s.user_id=subject_key
    AND s.created_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()
    AND EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method IN ('password','mfa/totp','totp')));
   answer:=erafield_private.community_dispatch(actor,revision,aal2,recent,payload);
  END IF;
 END LOOP;
 RETURN answer;
END;$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_community_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) TO erafield_community_operator;
COMMIT;
