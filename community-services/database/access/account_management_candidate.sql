-- Production account self-management and closed Google identity policy candidate.
-- Reviewed successor migration only; no provider changes or LOGIN activation.
-- Existing account bootstrap and service role remain compatible.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regnamespace('erafield_production_account') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_account_manager','erafield_account_login'))
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='680b7a5dd30e266706111cc5bd0ae54f41dc7971fd60e65e3407ebdaee0d4833')
 THEN RAISE EXCEPTION 'Unexpected account management baseline'; END IF;
END;$pre$;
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
-- Existing grants on current_identity remain unchanged.
REVOKE ALL ON FUNCTION erafield_production_identity.current_identity(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,erafield_onboard;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_account_manager NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_account_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_account_manager TO erafield_account_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_production_account AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_production_account FROM PUBLIC,anon,authenticated,service_role;
SET LOCAL ROLE erafield_migration_owner;
GRANT SELECT(account_id,username,username_changed_at,status,governance_revision),UPDATE(username) ON erafield_private.accounts TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_production_account.manage(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,expected_governance bigint,aal2 boolean,expires_epoch bigint,expected_username text,requested_username text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actual_name text; changed_at timestamptz; actual_revision bigint; actual_status text; name_constraint text; providers jsonb;
BEGIN
 IF account_key IS NULL OR account_key='00000000-0000-0000-0000-000000000000'::uuid OR expected_governance IS NULL OR expected_governance<0
 OR aal2 IS NULL OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
 OR NOT EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i WHERE i.mfa=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF (expected_username IS NULL)<>(requested_username IS NULL) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_USERNAME';END IF;
 IF requested_username IS NOT NULL AND (
  char_length(expected_username) NOT BETWEEN 3 AND 24 OR expected_username !~ '^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$' OR expected_username ~ '[^A-Za-z0-9_]'
  OR char_length(requested_username) NOT BETWEEN 3 AND 24 OR requested_username !~ '^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$' OR requested_username ~ '[^A-Za-z0-9_]'
  OR lower(requested_username COLLATE "C") IN ('admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined'))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_USERNAME';END IF;
 -- Lock canonical row for rename; read-only status does not need a row lock.
 IF requested_username IS NULL THEN
  SELECT a.username,a.username_changed_at,a.governance_revision,a.status INTO actual_name,changed_at,actual_revision,actual_status
  FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
  WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=subject_key::text COLLATE "C" AND a.account_id=account_key;
 ELSE
  SELECT a.username,a.username_changed_at,a.governance_revision,a.status INTO actual_name,changed_at,actual_revision,actual_status
  FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
  WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=subject_key::text COLLATE "C" AND a.account_id=account_key FOR UPDATE OF a;
 END IF;
 IF actual_name IS NULL OR actual_status<>'active' OR actual_revision<>expected_governance
 OR expires_epoch<=extract(epoch FROM clock_timestamp())
 OR NOT EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i WHERE i.mfa=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF requested_username IS NOT NULL THEN
  IF expected_username COLLATE "C"<>actual_name COLLATE "C" THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='USERNAME_CHANGED';END IF;
  IF requested_username COLLATE "C"<>actual_name COLLATE "C" THEN
   BEGIN
    -- Existing canonical trigger owns cooldown and timestamp; no bypass.
    UPDATE erafield_private.accounts SET username=requested_username WHERE account_id=account_key
    RETURNING username,username_changed_at,governance_revision INTO actual_name,changed_at,actual_revision;
   EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS name_constraint=CONSTRAINT_NAME;
    IF name_constraint='username_unique' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='USERNAME_UNAVAILABLE';ELSE RAISE;END IF;
   END;
  END IF;
 END IF;
 IF expires_epoch<=extract(epoch FROM clock_timestamp())
 OR NOT EXISTS(SELECT 1 FROM erafield_production_identity.current_identity(issuer_key,subject_key,session_key) i WHERE i.mfa=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 SELECT coalesce(jsonb_agg(provider ORDER BY provider COLLATE "C"),'[]'::jsonb) INTO providers
 FROM (SELECT DISTINCT i.provider FROM auth.identities i WHERE i.user_id=subject_key AND i.provider IN ('email','google')) known;
 RETURN jsonb_build_object('schemaVersion',1,'accountId',account_key,'username',actual_name,'nextRenameEpoch',CASE WHEN changed_at IS NULL THEN NULL ELSE ceil(extract(epoch FROM changed_at+interval '720 hours'))::bigint END,'linkedProviders',providers,'mfaSatisfied',aal2);
END;$body$;
REVOKE ALL ON FUNCTION erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_production_account TO erafield_account_manager;
GRANT EXECUTE ON FUNCTION erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text) TO erafield_account_manager;
DO $verify$
DECLARE r oid:='erafield_account_login'::regrole;g oid:='erafield_account_manager'::regrole;n oid:='erafield_production_account'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR NOT has_function_privilege(r,'erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text)'::regprocedure,'EXECUTE')
 OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'auth','USAGE,CREATE')
 THEN RAISE EXCEPTION 'Unexpected account management role'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_catalogue_login','erafield_session_login','erafield_onboard_login','erafield_social_login','erafield_content_login') AND (has_schema_privilege(x.oid,n,'USAGE,CREATE') OR has_function_privilege(x.oid,'erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text)'::regprocedure,'EXECUTE'))) THEN RAISE EXCEPTION 'Unexpected account management grant';END IF;
END;$verify$;
SET LOCAL ROLE erafield_account_manager;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_production_account.manage(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
