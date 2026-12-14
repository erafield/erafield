-- Controlled Beta first-time social onboarding. Apply only after closed social predecessor,
-- explicit provider signup authorization, verified managed linking behavior and exact role review.
-- No email matching, no account merge or auth schema writes. Existing profile owns atomic bootstrap.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET') OR to_regclass('erafield_private.application_session_revocations') IS NOT NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='3925613542df4f82c26440ad03ad1e52560908d69daf37d50ce0e253429cfc65') OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.profile(text,uuid,uuid,boolean,bigint,text)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='59b9210d7c640a28be5492d7be0c5a1b49570dcf93e7b830d7b823bfc84a40fb') OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_account.manage(text,uuid,uuid,uuid,bigint,boolean,bigint,text,text)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='596a9bbbb4df3d65454ba1dc0a832b56d2ff713409ef94fdc803f65538e373b7') THEN RAISE EXCEPTION 'Unexpected beta onboarding predecessor'; END IF;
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
          AND EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider IN ('google','discord'))
          AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND (i.provider IS NULL OR i.provider NOT IN ('email','google','discord')))
          -- Provider-owned identity records, never editable user metadata.
          AND NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.user_id=u.id AND i.provider IN ('google','discord')
            AND (i.provider_id IS NULL OR btrim(i.provider_id)='' OR i.identity_data->'email_verified' IS DISTINCT FROM 'true'::jsonb OR coalesce(i.identity_data->>'email','')=''))
          AND (EXISTS(SELECT 1 FROM erafield_private.identity_bindings b JOIN erafield_private.accounts a USING(account_id)
            WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C" AND a.status='active')
            OR (NOT EXISTS(SELECT 1 FROM erafield_private.identity_bindings b WHERE b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C")
                AND (SELECT count(*) FROM auth.identities i WHERE i.user_id=u.id)=1))))
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','oauth','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
DO $verify$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_production_identity.current_identity(text,uuid,uuid)'::regprocedure AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='d089e3a26a40dd9cf85bdb06129a260ecd04e1e99d0fd0a48e56e0f18a5ce802') THEN RAISE EXCEPTION 'Unexpected beta onboarding successor'; END IF; END;$verify$;
COMMIT;
