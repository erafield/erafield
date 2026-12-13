-- Production account bootstrap and open verified identity candidate.
-- Apply only after exact hosted preflight and owner authorization. No passwords,
-- provider account writes or LOGIN activation. Existing identities are preserved.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regnamespace('erafield_production_identity') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_onboard','erafield_onboard_login'))
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='cf426febb11ced6c8a31c0bfaaee9303efd80fbc668b7753716680100f793095')
 THEN RAISE EXCEPTION 'Unexpected production identity baseline'; END IF;
END;$pre$;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_onboard NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_onboard_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_onboard TO erafield_onboard_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_production_identity AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_production_identity FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION erafield_production_identity.current_identity(issuer_key text,subject_key uuid,session_key uuid)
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
 AND s.aal::text IN ('aal1','aal2')
 -- Ordinary fresh password or configured Google OAuth session only.
 AND (EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='password')
      OR (EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='oauth')
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='google')))
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','oauth','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
REVOKE ALL ON FUNCTION erafield_production_identity.current_identity(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,erafield_onboard;
CREATE OR REPLACE FUNCTION erafield_session_bridge.read_current_binding(issuer_key text,subject_key uuid,session_key uuid)
RETURNS TABLE(issuer text, subject uuid, "sessionId" uuid, "accountId" uuid,"governanceRevision" text,"sessionCurrent" boolean,"emailVerified" boolean,"profileComplete" boolean,"mfaCurrent" boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT b.issuer,i.subject,i.session_id,a.account_id,a.governance_revision::text,true,true,true,i.mfa
 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i
 JOIN erafield_private.identity_bindings b ON b.issuer=issuer_key COLLATE "C" AND b.provider_subject=i.subject::text COLLATE "C"
 JOIN erafield_private.accounts a ON a.account_id=b.account_id
 WHERE a.status='active'
$body$;
SET LOCAL ROLE erafield_migration_owner;
GRANT INSERT(username),SELECT(username,status) ON erafield_private.accounts TO postgres;
GRANT INSERT(issuer,provider_subject,account_id) ON erafield_private.identity_bindings TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_production_identity.profile(issuer_key text,subject_key uuid,session_key uuid,aal2 boolean,expires_epoch bigint,requested_username text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE existing_id uuid; existing_name text; existing_status text; name_constraint text; created_id uuid;
BEGIN
 IF aal2 IS NULL OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
 OR NOT EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i WHERE i.mfa=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF requested_username IS NOT NULL THEN
  IF char_length(requested_username) NOT BETWEEN 3 AND 24 OR requested_username !~ '^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$' OR requested_username ~ '[^A-Za-z0-9_]'
  OR lower(requested_username COLLATE "C") IN ('admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_USERNAME';END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('erafield-profile/1:'||issuer_key||':'||subject_key::text,0));
 END IF;
 SELECT a.account_id,a.username,a.status INTO existing_id,existing_name,existing_status
 FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
 WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=subject_key::text COLLATE "C";
 IF existing_id IS NOT NULL AND existing_status<>'active' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 IF existing_id IS NULL AND requested_username IS NOT NULL THEN
  BEGIN
   INSERT INTO erafield_private.accounts(username) VALUES(requested_username) RETURNING account_id INTO created_id;
   INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES(issuer_key,subject_key::text,created_id);
   existing_id:=created_id;existing_name:=requested_username;
  EXCEPTION WHEN unique_violation THEN
   GET STACKED DIAGNOSTICS name_constraint=CONSTRAINT_NAME;
   IF name_constraint='username_unique' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='USERNAME_UNAVAILABLE';ELSE RAISE;END IF;
  END;
 ELSIF existing_id IS NOT NULL AND requested_username IS NOT NULL AND existing_name<>requested_username THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PROFILE_ALREADY_EXISTS';
 END IF;
 IF expires_epoch<=extract(epoch FROM clock_timestamp())
 OR NOT EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i WHERE i.mfa=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF existing_id IS NULL THEN RETURN jsonb_build_object('schemaVersion',1,'phase','profile_required');END IF;
 RETURN jsonb_build_object('schemaVersion',1,'phase','complete','username',existing_name);
END;$body$;
REVOKE ALL ON FUNCTION erafield_production_identity.profile(text,uuid,uuid,boolean,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_production_identity TO erafield_onboard;
GRANT EXECUTE ON FUNCTION erafield_production_identity.profile(text,uuid,uuid,boolean,bigint,text) TO erafield_onboard;
DO $verify$
DECLARE r oid:='erafield_onboard_login'::regrole;g oid:='erafield_onboard'::regrole;n oid:='erafield_production_identity'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR NOT has_function_privilege(r,'erafield_production_identity.profile(text,uuid,uuid,boolean,bigint,text)'::regprocedure,'EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected onboarding role'; END IF;
 -- No broad ambient exemptions. Exact prior hosted RLS trigger fingerprint only.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_production_identity') AND nspname !~ '^pg_'),
 usable AS (SELECT * FROM ns WHERE has_schema_privilege(r,oid,'USAGE'))
 SELECT 1 FROM ns WHERE has_schema_privilege(r,oid,'CREATE')
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_class c ON c.relnamespace=u.oid WHERE CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_proc p ON p.pronamespace=u.oid WHERE has_function_privilege(r,p.oid,'EXECUTE') AND NOT(
 u.nspname='public' AND p.proname='rls_auto_enable' AND p.pronargs=0
 AND p.proowner='postgres'::regrole AND p.prorettype='event_trigger'::regtype AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
 AND encode(sha256(convert_to(rtrim(replace(pg_get_functiondef(p.oid),E'\r\n',E'\n'),E'\n'),'UTF8')),'hex')='57b81bdc0f5e5d17d43f1c935b82ff2b14b2f83bf46a06f58310d1d5f6b9be1b'
 AND (SELECT count(*) FROM pg_event_trigger e WHERE e.evtfoid=p.oid)=1
 AND EXISTS(SELECT 1 FROM pg_event_trigger e WHERE e.evtfoid=p.oid AND e.evtname='ensure_rls' AND e.evtevent='ddl_command_end' AND e.evtenabled='O' AND cardinality(e.evttags)=3 AND e.evttags @> ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO'])
 )
 UNION ALL SELECT 1 FROM pg_foreign_server f WHERE has_server_privilege(r,f.oid,'USAGE')
 UNION ALL SELECT 1 FROM pg_database d WHERE d.datallowconn AND NOT d.datistemplate AND d.datname<>current_database() AND has_database_privilege(r,d.oid,'CONNECT')
 ) THEN RAISE EXCEPTION 'Unexpected ambient onboarding access'; END IF;

 IF EXISTS(SELECT 1 FROM pg_roles r2 WHERE r2.rolname IN('anon','authenticated','service_role','erafield_catalogue_login','erafield_session_login','erafield_social_login','erafield_content_login') AND (has_schema_privilege(r2.oid,n,'USAGE,CREATE') OR has_function_privilege(r2.oid,'erafield_production_identity.profile(text,uuid,uuid,boolean,bigint,text)'::regprocedure,'EXECUTE'))) THEN RAISE EXCEPTION 'Unexpected onboarding grant';END IF;
END;$verify$;
SET LOCAL ROLE erafield_onboard;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_production_identity.profile(NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
