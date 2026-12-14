-- Successor to the unadmitted session-control candidate. No auth writes.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regclass('erafield_private.application_session_abandonments') IS NOT NULL
 OR to_regprocedure('erafield_session_control.control_recovery(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)') IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND provolatile='v' AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='b88b38f9006a3d24060462284f1464a1b77b3458fe70ad766c0d433393f6bf80')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='erafield_session_control_login' AND NOT rolcanlogin AND NOT rolbypassrls)
 OR NOT has_function_privilege('erafield_session_controller','erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected session recovery baseline'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE TABLE erafield_private.application_session_abandonments(
 account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
 issuer text COLLATE "C" NOT NULL CHECK(issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1'),
 subject uuid NOT NULL CHECK(subject<>'00000000-0000-0000-0000-000000000000'),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 abandoned_at timestamptz NOT NULL CHECK(isfinite(abandoned_at)),
 PRIMARY KEY(account_id,request_id)
);
ALTER TABLE erafield_private.application_session_abandonments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.application_session_abandonments FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON erafield_private.application_session_abandonments TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_session_control.control_recovery(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,expected_governance bigint,aal2 boolean,expires_epoch bigint,command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE op text; req uuid; prior jsonb; abandoned erafield_private.application_session_abandonments%ROWTYPE;
BEGIN
 IF command IS NULL OR jsonb_typeof(command)<>'object' OR octet_length(command::text)>4096 OR jsonb_typeof(command->'operation') IS DISTINCT FROM 'string'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
 op:=command->>'operation';
 IF op='list' THEN RETURN erafield_session_control.control(issuer_key,subject_key,session_key,account_key,expected_governance,aal2,expires_epoch,command); END IF;
 IF op NOT IN('attempt','settle','revokeOthers','revokeSession') OR jsonb_typeof(command->'requestId') IS DISTINCT FROM 'string'
 OR command->>'requestId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR command->>'requestId'='00000000-0000-0000-0000-000000000000'
 OR (SELECT count(*) FROM jsonb_object_keys(command))<>(CASE WHEN op='revokeSession' THEN 3 ELSE 2 END)
 OR (op='revokeSession' AND (jsonb_typeof(command->'targetSessionId') IS DISTINCT FROM 'string' OR command->>'targetSessionId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR command->>'targetSessionId'='00000000-0000-0000-0000-000000000000'))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL'; END IF;
 req:=(command->>'requestId')::uuid;
 -- Existing control takes the canonical account lock and rechecks session.
 -- Both original mutation and settlement are serialized at this boundary.
 prior:=erafield_session_control.control(issuer_key,subject_key,session_key,account_key,expected_governance,aal2,expires_epoch,jsonb_build_object('operation','attempt','requestId',req));
 SELECT * INTO abandoned FROM erafield_private.application_session_abandonments r WHERE r.account_id=account_key AND r.request_id=req;
 IF FOUND THEN
  IF abandoned.subject<>subject_key OR abandoned.issuer<>issuer_key OR prior->>'outcome'<>'not_recorded'
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_REQUEST_CONFLICT'; END IF;
  IF op IN('revokeOthers','revokeSession') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_REQUEST_ABANDONED'; END IF;
 ELSIF op IN('revokeOthers','revokeSession') THEN
  RETURN erafield_session_control.control(issuer_key,subject_key,session_key,account_key,expected_governance,aal2,expires_epoch,command);
 ELSIF prior->>'outcome'='application_revoked' OR op='attempt' THEN
  RETURN prior;
 ELSE
  IF (SELECT count(*) FROM erafield_private.application_session_abandonments r WHERE r.account_id=account_key)>=512
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_CONTROL_LIMIT'; END IF;
  INSERT INTO erafield_private.application_session_abandonments(account_id,issuer,subject,request_id,abandoned_at)
  VALUES(account_key,issuer_key,subject_key,req,clock_timestamp()) RETURNING * INTO abandoned;
 END IF;
 IF expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 RETURN jsonb_build_object('schemaVersion',1,'accountId',account_key,'operation','attempt','requestId',req,'outcome','abandoned');
END;$body$;
REVOKE ALL ON FUNCTION erafield_session_control.control_recovery(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) FROM erafield_session_controller;
GRANT EXECUTE ON FUNCTION erafield_session_control.control_recovery(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) TO erafield_session_controller;
DO $verify$
DECLARE r oid:='erafield_session_control_login'::regrole; n oid:='erafield_session_control'::regnamespace;
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR NOT has_function_privilege(r,'erafield_session_control.control_recovery(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'EXECUTE')
 OR has_function_privilege(r,'erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'EXECUTE')
 OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'auth','USAGE,CREATE')
 OR EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_account_login','erafield_session_login','erafield_social_login','erafield_content_login','erafield_staff_login') AND has_function_privilege(x.oid,'erafield_session_control.control_recovery(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'EXECUTE'))
 THEN RAISE EXCEPTION 'Unexpected session recovery grants'; END IF;
END;$verify$;
COMMIT;
