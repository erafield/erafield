-- Apply after community_directory.sql. The private dispatcher computes the
-- current staff predicate for the account on every opted-in self read. Only
-- the session bridge knows which verified auth subject owns this session.
-- Keep the existing signature, owner, session checks and EXECUTE grants.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolbypassrls)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure
    AND proowner='postgres'::regrole AND prosecdef AND md5(replace(prosrc,chr(13),''))='56f9b633c8ea5c3473c95edfc421bfd0')
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb)'::regprocedure
    AND proowner='erafield_migration_owner'::regrole AND prosecdef AND position('staffSetup' in prosrc)>0)
 OR NOT has_column_privilege(current_user,'auth.mfa_factors','user_id','SELECT')
 OR NOT has_column_privilege(current_user,'auth.mfa_factors','status','SELECT')
 THEN RAISE EXCEPTION 'Missing Community staff setup prerequisites'; END IF;
END;$pre$;

CREATE OR REPLACE FUNCTION erafield_community_bridge.perform_action(issuer_key text,subject_key uuid,session_key uuid,actor uuid,revision bigint,aal2 boolean,expires_epoch bigint,payload jsonb)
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
   -- AAL1 alone is not evidence that setup is needed. Suppress the hint if
   -- any verified factor exists. Never send provider IDs or factor details.
   IF payload->>'operation'='self' AND payload->'staffSetup'='true'::jsonb
      AND answer->'staffSetup'='true'::jsonb THEN
    answer:=answer||jsonb_build_object('staffSetup',aal2 IS FALSE AND NOT EXISTS(
      SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=subject_key AND f.status::text='verified'));
   END IF;
  END IF;
 END LOOP;
 RETURN answer;
END;$f$;
COMMIT;
