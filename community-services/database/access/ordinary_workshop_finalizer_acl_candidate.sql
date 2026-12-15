BEGIN;
DO $pre$
DECLARE f regprocedure := 'erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text)'::regprocedure;
DECLARE b regprocedure := 'erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text)'::regprocedure;
BEGIN
 IF current_user <> 'postgres' OR session_user <> 'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND proowner='erafield_migration_owner'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=b AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR NOT has_schema_privilege('postgres','erafield_private','USAGE')
 OR has_function_privilege('postgres',f,'EXECUTE')
 OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','erafield_content_login','erafield_content_writer']) AS r(name) WHERE has_function_privilege(r.name,f,'EXECUTE'))
 THEN RAISE EXCEPTION 'Unexpected ordinary finalizer authority'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
GRANT EXECUTE ON FUNCTION erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text) TO postgres;
RESET ROLE;
DO $post$
DECLARE f regprocedure := 'erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text)'::regprocedure;
BEGIN
 IF NOT has_function_privilege('postgres',f,'EXECUTE')
 OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','erafield_content_login','erafield_content_writer']) AS r(name) WHERE has_function_privilege(r.name,f,'EXECUTE'))
 OR EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected finalizer privilege result'; END IF;
END;$post$;
COMMIT;
