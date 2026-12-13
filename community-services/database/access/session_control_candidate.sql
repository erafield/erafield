-- Explicit successor migration; no provider table writes or LOGIN activation.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regnamespace('erafield_session_control') IS NOT NULL
 OR to_regclass('erafield_private.application_session_revocations') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_session_controller','erafield_session_control_login'))
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='a0a0c2ad4d2931de2a27480f20f4b46a750e3145e1c6301e1c32667659329231')
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='229d7b2a70d5c61e4a9732388ce5b1c96d3207e44ec0f6b475ddffaa0a636906')
 THEN RAISE EXCEPTION 'Unexpected session control baseline'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE TABLE erafield_private.application_session_revocations (
 account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
 issuer text COLLATE "C" NOT NULL CHECK(issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1'),
 subject uuid NOT NULL CHECK(subject<>'00000000-0000-0000-0000-000000000000'),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 actor_session uuid NOT NULL CHECK(actor_session<>'00000000-0000-0000-0000-000000000000'),
 operation text NOT NULL CHECK(operation IN ('revokeSession','revokeOthers')),
 target_session uuid,
 cutoff timestamptz NOT NULL CHECK(isfinite(cutoff)),
 PRIMARY KEY(account_id,request_id),
 CHECK((operation='revokeSession' AND target_session IS NOT NULL AND target_session<>actor_session AND target_session<>'00000000-0000-0000-0000-000000000000') OR (operation='revokeOthers' AND target_session IS NULL))
);
CREATE INDEX application_session_revocations_subject ON erafield_private.application_session_revocations(issuer,subject,cutoff);
ALTER TABLE erafield_private.application_session_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.application_session_revocations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON erafield_private.application_session_revocations TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_production_identity.application_session_revoked(issuer_key text,subject_key uuid,session_key uuid,session_created timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT EXISTS(SELECT 1 FROM erafield_private.application_session_revocations r
 JOIN erafield_private.identity_bindings b ON b.account_id=r.account_id AND b.issuer=r.issuer AND b.provider_subject=r.subject::text COLLATE "C"
 WHERE r.issuer=issuer_key COLLATE "C" AND r.subject=subject_key AND
 ((r.operation='revokeSession' AND r.target_session=session_key) OR
  (r.operation='revokeOthers' AND r.actor_session<>session_key AND session_created<=r.cutoff)))
$body$;
REVOKE ALL ON FUNCTION erafield_production_identity.application_session_revoked(text,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role,erafield_onboard;
CREATE OR REPLACE FUNCTION erafield_production_identity.current_identity(issuer_key text,subject_key uuid,session_key uuid)
RETURNS TABLE(subject uuid,session_id uuid,mfa boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT u.id, s.id, m.current
 FROM auth.sessions s
 JOIN auth.users u ON u.id=s.user_id

 CROSS JOIN LATERAL (
  SELECT coalesce(s.aal::text='aal2'
   AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.id=s.factor_id
      AND f.user_id=u.id AND f.status::text='verified' AND f.factor_type::text='totp')
   AND EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
      AND c.authentication_method IN ('totp','mfa/totp')),false) AS current
 ) m
 WHERE issuer_key COLLATE "C"='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1'
 AND subject_key<>'00000000-0000-0000-0000-000000000000'::uuid
 AND session_key<>'00000000-0000-0000-0000-000000000000'::uuid
 AND u.id=subject_key AND s.id=session_key
 AND u.role='authenticated' AND u.aud='authenticated'
 AND u.email_confirmed_at IS NOT NULL AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at<=statement_timestamp()
 AND u.deleted_at IS NULL AND u.is_anonymous IS FALSE AND u.is_sso_user IS FALSE
 AND (u.banned_until IS NULL OR (isfinite(u.banned_until) AND u.banned_until<=statement_timestamp()))
 AND s.oauth_client_id IS NULL
 AND isfinite(s.created_at) AND s.created_at<=statement_timestamp()
 AND (s.not_after IS NULL OR (isfinite(s.not_after) AND s.not_after>statement_timestamp()))
 -- Current upstream Auth supports counter-based sessions and legacy token
 -- families. Legacy sessions require a nonrevoked row; never select a token.
 -- Managed-provider version/rotation behavior must be confirmed live.
 AND ((s.refresh_token_counter IS NOT NULL AND s.refresh_token_counter>=0)
   OR (s.refresh_token_counter IS NULL AND EXISTS(
      SELECT 1 FROM auth.refresh_tokens r WHERE r.session_id=s.id
        AND r.user_id::text=u.id::text AND r.revoked IS FALSE)))
 AND NOT erafield_production_identity.application_session_revoked(issuer_key,u.id,s.id,s.created_at)
 AND s.aal::text IN ('aal1','aal2')
 -- Private social rollout: OAuth must resolve to an already-bound canonical
 -- account through the exact managed subject, with both linked identities.
 -- No email matching, no OAuth bootstrap of a second account.
 AND ((EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='password')
       AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='oauth'))
      OR (EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='oauth')
          AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='password')
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='google')
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='email')
          AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND (i.provider IS NULL OR i.provider NOT IN ('email','google')))
          AND EXISTS(SELECT 1 FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
            WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C" AND a.status='active')))
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','oauth','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
REVOKE ALL ON FUNCTION erafield_production_identity.current_identity(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,erafield_onboard;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_session_controller NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_session_control_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_session_controller TO erafield_session_control_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_session_control AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_session_control FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION erafield_session_control.control(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,expected_governance bigint,aal2 boolean,expires_epoch bigint,command jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE op text; req uuid; target uuid; cursor_key uuid; cursor_time timestamptz; page_limit integer; actor_created timestamptz;
 fresh boolean; factor_count integer; other_count integer; result jsonb; more boolean; next_key uuid; event_row erafield_private.application_session_revocations%ROWTYPE;
 uuid_pattern text:='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
BEGIN
 IF account_key IS NULL OR expected_governance IS NULL OR expected_governance<0 OR aal2 IS NULL OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
 OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b
 WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF command IS NULL OR jsonb_typeof(command)<>'object' OR octet_length(command::text)>4096 OR jsonb_typeof(command->'operation') IS DISTINCT FROM 'string'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
 op:=command->>'operation';
 PERFORM 1 FROM erafield_private.accounts a WHERE a.account_id=account_key AND a.status='active' AND a.governance_revision=expected_governance FOR UPDATE;
 IF NOT FOUND OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 SELECT s.created_at INTO STRICT actor_created FROM auth.sessions s WHERE s.id=session_key AND s.user_id=subject_key;
 -- Conservative fresh-session policy; not proof of fresh OTP entry.
 fresh:=actor_created>=clock_timestamp()-interval '10 minutes' AND (aal2 OR EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=session_key AND c.authentication_method='password'));
 IF op='list' THEN
  IF NOT (command ?& ARRAY['operation','afterId','limit']) OR (SELECT count(*) FROM jsonb_object_keys(command))<>3 OR jsonb_typeof(command->'limit') IS DISTINCT FROM 'number' OR (command->>'limit') !~ '^[1-9][0-9]?$'
  OR (command->'afterId'<>'null'::jsonb AND (jsonb_typeof(command->'afterId') IS DISTINCT FROM 'string' OR command->>'afterId' !~ uuid_pattern OR command->>'afterId'='00000000-0000-0000-0000-000000000000'))
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
  page_limit:=(command->>'limit')::int;cursor_key:=(command->>'afterId')::uuid;
  IF page_limit>50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
  IF cursor_key IS NOT NULL THEN
   SELECT s.created_at INTO cursor_time FROM auth.sessions s WHERE s.id=cursor_key AND s.user_id=subject_key AND isfinite(s.created_at) AND s.created_at<=statement_timestamp() AND s.oauth_client_id IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_CURSOR_STALE';END IF;
  END IF;
  SELECT count(*) FILTER(WHERE factor_type::text='totp')::int,count(*) FILTER(WHERE factor_type::text<>'totp')::int INTO factor_count,other_count FROM auth.mfa_factors WHERE user_id=subject_key AND status::text='verified';
  IF factor_count>100 OR other_count>100 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_CONTROL_LIMIT';END IF;
  WITH page AS (
   SELECT s.id,s.created_at,
    CASE WHEN erafield_production_identity.application_session_revoked(issuer_key,subject_key,s.id,s.created_at) THEN 'application_revoked'
    WHEN EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,s.id)) THEN 'eligible' ELSE 'blocked' END AS access
   FROM auth.sessions s WHERE s.user_id=subject_key AND s.oauth_client_id IS NULL AND s.id<>'00000000-0000-0000-0000-000000000000' AND isfinite(s.created_at) AND s.created_at<=statement_timestamp()
   AND (cursor_key IS NULL OR (s.created_at,s.id)<(cursor_time,cursor_key))
   ORDER BY s.created_at DESC,s.id DESC LIMIT page_limit+1
  ), numbered AS (SELECT *,row_number() OVER(ORDER BY created_at DESC,id DESC) AS rn FROM page)
  SELECT coalesce(jsonb_agg(jsonb_build_object('sessionId',id,'createdEpoch',floor(extract(epoch FROM created_at))::bigint,'current',id=session_key,'access',access) ORDER BY rn) FILTER(WHERE rn<=page_limit),'[]'::jsonb),count(*)>page_limit,
   (array_agg(id ORDER BY rn) FILTER(WHERE rn<=page_limit))[page_limit]
   INTO result,more,next_key FROM numbered;
  result:=jsonb_build_object('schemaVersion',1,'accountId',account_key,'operation','list','sessions',result,'nextAfterId',CASE WHEN more THEN next_key ELSE NULL END,'mfaSatisfied',aal2,'verifiedTotpFactors',factor_count,'otherVerifiedFactors',other_count,'canRevoke',fresh);
 ELSIF op IN ('attempt','revokeSession','revokeOthers') THEN
  IF NOT(command ? 'requestId') OR jsonb_typeof(command->'requestId') IS DISTINCT FROM 'string' OR command->>'requestId' !~ uuid_pattern OR command->>'requestId'='00000000-0000-0000-0000-000000000000'
  OR (SELECT count(*) FROM jsonb_object_keys(command))<>(CASE WHEN op='revokeSession' THEN 3 ELSE 2 END)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
  req:=(command->>'requestId')::uuid;
  IF op='revokeSession' THEN
   IF jsonb_typeof(command->'targetSessionId') IS DISTINCT FROM 'string' OR command->>'targetSessionId' !~ uuid_pattern OR command->>'targetSessionId'='00000000-0000-0000-0000-000000000000'
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';END IF;
   target:=(command->>'targetSessionId')::uuid;
  END IF;
  SELECT * INTO event_row FROM erafield_private.application_session_revocations r WHERE r.account_id=account_key AND r.request_id=req;
  IF FOUND THEN
   IF event_row.subject<>subject_key OR event_row.issuer<>issuer_key OR (op<>'attempt' AND (event_row.operation<>op OR event_row.target_session IS DISTINCT FROM target OR event_row.actor_session<>session_key))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_REQUEST_CONFLICT';END IF;
  ELSIF op='attempt' THEN
   RETURN jsonb_build_object('schemaVersion',1,'accountId',account_key,'operation','attempt','requestId',req,'outcome','not_recorded');
  ELSE
   IF NOT fresh THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FRESH_SESSION_REQUIRED';END IF;
   IF op='revokeSession' AND (target=session_key OR NOT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=target AND s.user_id=subject_key AND s.oauth_client_id IS NULL))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_TARGET_UNAVAILABLE';END IF;
   IF (SELECT count(*) FROM erafield_private.application_session_revocations r WHERE r.account_id=account_key)>=512 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_CONTROL_LIMIT';END IF;
   INSERT INTO erafield_private.application_session_revocations(account_id,issuer,subject,request_id,actor_session,operation,target_session,cutoff)
   VALUES(account_key,issuer_key,subject_key,req,session_key,op,target,clock_timestamp()) RETURNING * INTO event_row;
  END IF;
  result:=jsonb_build_object('schemaVersion',1,'accountId',account_key,'operation','attempt','requestId',req,'outcome','application_revoked','action',event_row.operation,'targetSessionId',event_row.target_session,'cutoffEpoch',floor(extract(epoch FROM event_row.cutoff))::bigint);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SESSION_CONTROL';
 END IF;
 IF expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 RETURN result;
END;$body$;
REVOKE ALL ON FUNCTION erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_session_control TO erafield_session_controller;
GRANT EXECUTE ON FUNCTION erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb) TO erafield_session_controller;
DO $verify$
DECLARE r oid:='erafield_session_control_login'::regrole;g oid:='erafield_session_controller'::regrole;n oid:='erafield_session_control'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'auth','USAGE,CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_catalogue_login','erafield_session_login','erafield_onboard_login','erafield_account_login','erafield_social_login','erafield_content_login','erafield_staff_login') AND (has_schema_privilege(x.oid,n,'USAGE,CREATE') OR has_function_privilege(x.oid,'erafield_session_control.control(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'EXECUTE')))
 THEN RAISE EXCEPTION 'Unexpected session control role';END IF;
END;$verify$;
SET LOCAL ROLE erafield_session_controller;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_session_control.control(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
