-- Beta closed social sign-in: preserve exact canonical account, email identity,
-- verified subject/session, AMR, MFA, revocation (when installed), and grants.
-- No provider writes, signup opening, new roles, or OAuth-only bootstrap.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $apply$
DECLARE session_control boolean;
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET') OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='f2015b26055e360f44298a1ebe9c69994b609193b1405705629c8263a861fe47') OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='229d7b2a70d5c61e4a9732388ce5b1c96d3207e44ec0f6b475ddffaa0a636906') THEN RAISE EXCEPTION 'Unexpected beta social baseline'; END IF;
 session_control:=to_regclass('erafield_private.application_session_revocations') IS NOT NULL;
 IF session_control THEN
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='e532881573bf5b148ef7411d9475b163d772614c68d35f5832a5be0376f39dba') THEN RAISE EXCEPTION 'Unexpected beta session-control identity'; END IF;
  EXECUTE $definition$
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
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider IN ('google','discord'))
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='email')
          AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND (i.provider IS NULL OR i.provider NOT IN ('email','google','discord')))
          AND EXISTS(SELECT 1 FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
            WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C" AND a.status='active')))
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','oauth','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
$definition$;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='a0a0c2ad4d2931de2a27480f20f4b46a750e3145e1c6301e1c32667659329231') THEN RAISE EXCEPTION 'Unexpected beta account identity'; END IF;
  EXECUTE $definition$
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
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider IN ('google','discord'))
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider='email')
          AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND (i.provider IS NULL OR i.provider NOT IN ('email','google','discord')))
          AND EXISTS(SELECT 1 FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
            WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C" AND a.status='active')))
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','oauth','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
$definition$;
 END IF;
 EXECUTE $definition$
CREATE OR REPLACE FUNCTION erafield_production_account.manage(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,expected_governance bigint,aal2 boolean,expires_epoch bigint,expected_username text,requested_username text)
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
 FROM (SELECT DISTINCT i.provider FROM auth.identities i WHERE i.user_id=subject_key AND i.provider IN ('email','google','discord')) known;
 RETURN jsonb_build_object('schemaVersion',1,'accountId',account_key,'username',actual_name,'nextRenameEpoch',CASE WHEN changed_at IS NULL THEN NULL ELSE ceil(extract(epoch FROM changed_at+interval '720 hours'))::bigint END,'linkedProviders',providers,'mfaSatisfied',aal2);
END;$body$;
$definition$;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='596a9bbbb4df3d65454ba1dc0a832b56d2ff713409ef94fdc803f65538e373b7') OR NOT (CASE WHEN session_control THEN EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='4852a0cb2f15541416337c5e877e9b79268b27be67db5d61c36be9b5d4004cb6') ELSE EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='3925613542df4f82c26440ad03ad1e52560908d69daf37d50ce0e253429cfc65') END) THEN RAISE EXCEPTION 'Beta social successor mismatch'; END IF;
END;$apply$;
COMMIT;
