-- erafield closed-alpha candidate, separate from migrations 001-032.
-- No provider-managed schema changes, credentials, login or account creation.
-- Only this narrowly scoped function is executable by the NOLOGIN role.
-- Provider session/recovery/MFA semantics require separate live acceptance.
BEGIN;
DO $pre$
BEGIN
 IF current_user <> 'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='erafield_private' AND nspowner='erafield_migration_owner'::regrole)
 THEN RAISE EXCEPTION 'Unexpected administrative context'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='erafield_session_reader')
 OR to_regnamespace('erafield_session_bridge') IS NOT NULL
 THEN RAISE EXCEPTION 'Session bridge already exists; stop for review'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='erafield_catalogue_reader' AND NOT rolcanlogin AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'Expected restricted catalogue role'; END IF;
END; $pre$;
SET LOCAL createrole_self_grant = 'set';
CREATE ROLE erafield_session_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
-- postgres already has administrative access via explicit SET ROLE. This is
-- a narrow grant to the definer only, not to the runtime or provider roles.
SET LOCAL ROLE erafield_migration_owner;
GRANT USAGE ON SCHEMA erafield_private TO postgres;
GRANT SELECT (account_id, governance_revision) ON erafield_private.accounts TO postgres;
GRANT SELECT (issuer, provider_subject, account_id) ON erafield_private.identity_bindings TO postgres;
RESET ROLE;

CREATE SCHEMA erafield_session_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_session_bridge FROM PUBLIC, anon, authenticated, service_role, erafield_catalogue_reader;
CREATE FUNCTION erafield_session_bridge.read_current_binding(
 issuer_key text, subject_key uuid, session_key uuid
) RETURNS TABLE(
 issuer text, subject uuid, "sessionId" uuid, "accountId" uuid,
 "governanceRevision" text, "sessionCurrent" boolean,
 "emailVerified" boolean, "profileComplete" boolean, "mfaCurrent" boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $body$
 SELECT b.issuer, u.id, s.id, a.account_id, a.governance_revision::text,
 true, (u.email_confirmed_at IS NOT NULL AND isfinite(u.email_confirmed_at)
   AND u.email_confirmed_at <= statement_timestamp()), true, m.current
 FROM auth.sessions s
 JOIN auth.users u ON u.id=s.user_id
 JOIN erafield_private.identity_bindings b
   ON b.issuer=issuer_key COLLATE "C" AND b.provider_subject=u.id::text COLLATE "C"
 JOIN erafield_private.accounts a ON a.account_id=b.account_id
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
 -- Closed-alpha password sign-in only. Recovery/invite/unknown methods
 -- cannot enter ordinary protected routes even with a valid JWT.
 AND EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id AND c.authentication_method='password')
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_amr_claims c WHERE c.session_id=s.id
   AND (c.authentication_method IS NULL OR c.authentication_method NOT IN ('password','totp','mfa/totp','token_refresh')))
 -- If a verified factor exists, require current evidence for the exact
 -- verified TOTP factor; other MFA methods are not yet accepted in alpha.
 AND (m.current OR (s.aal::text='aal1' AND NOT EXISTS(
   SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status::text='verified')))
$body$;
REVOKE ALL ON FUNCTION erafield_session_bridge.read_current_binding(text,uuid,uuid)
 FROM PUBLIC, anon, authenticated, service_role, erafield_catalogue_reader;
GRANT USAGE ON SCHEMA erafield_session_bridge TO erafield_session_reader;
GRANT EXECUTE ON FUNCTION erafield_session_bridge.read_current_binding(text,uuid,uuid) TO erafield_session_reader;

DO $verify$
DECLARE
 reader oid := 'erafield_session_reader'::regrole;
 bridge oid := 'erafield_session_bridge'::regnamespace;
 fn oid := 'erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure;
 r record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=reader AND NOT
  (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=reader)
 OR NOT has_schema_privilege(reader,bridge,'USAGE') OR has_schema_privilege(reader,bridge,'CREATE')
 OR has_database_privilege(reader,current_database(),'CREATE')
 OR has_schema_privilege(reader,'public','CREATE')
 OR has_schema_privilege(reader,'erafield_private','USAGE,CREATE')
 OR has_schema_privilege(reader,'auth','USAGE,CREATE')
 THEN RAISE EXCEPTION 'Unexpected reader privilege'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND proowner='postgres'::regrole
 AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR NOT has_function_privilege(reader,fn,'EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=fn AND a.grantee=0)
 THEN RAISE EXCEPTION 'Unexpected bridge function privileges'; END IF;
 FOR r IN SELECT oid,rolname FROM pg_roles WHERE rolname IN
 ('anon','authenticated','service_role','erafield_catalogue_reader','erafield_migration_owner') LOOP
  IF has_schema_privilege(r.oid,bridge,'USAGE,CREATE') OR has_function_privilege(r.oid,fn,'EXECUTE')
  OR pg_has_role(r.oid,reader,'MEMBER')
  THEN RAISE EXCEPTION 'Unexpected bridge access for %',r.rolname; END IF;
 END LOOP;
 -- No provider records are returned. This verifies all referenced columns
 -- and access under the actual definer on the target engine before commit.
 IF EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(
  'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002'))
 THEN RAISE EXCEPTION 'Unexpected preflight binding'; END IF;
END; $verify$;
-- Run the actual minimal function through the restricted role, too.
SET LOCAL ROLE erafield_session_reader;
DO $probe$ BEGIN
 IF current_user<>'erafield_session_reader' THEN RAISE EXCEPTION 'Wrong probe role'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(
  'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002'))
 THEN RAISE EXCEPTION 'Unexpected restricted probe binding'; END IF;
END; $probe$;
RESET ROLE;
COMMIT;
