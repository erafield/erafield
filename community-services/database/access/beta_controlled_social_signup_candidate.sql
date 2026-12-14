-- Controlled Beta first-time signup; retain singleton, email, time and invoker restrictions.
-- No signup admission row created, no provider mutation or automatic activation.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$ BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres' OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('erafield_first_signup.before_user_created(jsonb)') AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND proacl::text='{postgres=X/postgres,supabase_auth_admin=X/postgres}' AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='7293507ec4ddbbce8480ef140da29453d32ed0dae0d014aa069d0aba219dd92c') OR EXISTS(SELECT 1 FROM erafield_first_signup.admission) THEN RAISE EXCEPTION 'Unexpected controlled signup baseline'; END IF;
END;$pre$;
CREATE OR REPLACE FUNCTION erafield_first_signup.before_user_created(event jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE
    denied constant jsonb := '{"error":{"http_code":403,"message":"Registration is currently restricted."}}'::jsonb;
    candidate text;
    observed_at timestamptz := clock_timestamp();
BEGIN
    IF jsonb_typeof(event) IS DISTINCT FROM 'object'
       OR event #> '{metadata,name}' IS DISTINCT FROM '"before-user-created"'::jsonb
       OR jsonb_typeof(event->'user') IS DISTINCT FROM 'object'
       OR ((event #> '{user,app_metadata,provider}') IS DISTINCT FROM '"email"'::jsonb
       AND (event #> '{user,app_metadata,provider}') IS DISTINCT FROM '"google"'::jsonb
       AND (event #> '{user,app_metadata,provider}') IS DISTINCT FROM '"discord"'::jsonb)
       OR event #> '{user,is_anonymous}' IS DISTINCT FROM 'false'::jsonb
       OR jsonb_typeof(event #> '{user,email}') IS DISTINCT FROM 'string'
       OR COALESCE(event #>> '{user,phone}', '') <> '' THEN
        RETURN denied;
    END IF;
    candidate := lower((event #>> '{user,email}') COLLATE "C");
    IF length(candidate) NOT BETWEEN 3 AND 254
       OR candidate COLLATE "C" !~ '^[!-?A-~]+@[!-?A-~]+$' THEN
        RETURN denied;
    END IF;
    IF EXISTS (
        SELECT 1 FROM erafield_first_signup.admission a
        WHERE a.singleton AND a.email COLLATE "C" = candidate COLLATE "C"
          AND a.armed_at <= observed_at AND observed_at < a.expires_at
    ) THEN
        RETURN '{}'::jsonb;
    END IF;
    RETURN denied;
END;
$function$;
DO $post$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('erafield_first_signup.before_user_created(jsonb)') AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND proacl::text='{postgres=X/postgres,supabase_auth_admin=X/postgres}' AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='ef7aa32c2ced502bcb08af1ba4a79aa6fe329a2452e11423cf3ddb6d8c3a0b13') THEN RAISE EXCEPTION 'Unexpected controlled signup successor'; END IF; END;$post$;
COMMIT;
