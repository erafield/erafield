-- erafield candidate catalogue role. Not part of migrations 001-032.
-- Server-side metadata access only; no login or client/renderer grants.
BEGIN;
DO $pre$
BEGIN
 IF current_user <> 'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='erafield_private' AND nspowner='erafield_migration_owner'::regrole)
 THEN RAISE EXCEPTION 'Unexpected administrative context'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='erafield_catalogue_reader')
 THEN RAISE EXCEPTION 'Catalogue role already exists; stop for review'; END IF;
END; $pre$;
SET LOCAL createrole_self_grant = 'set';
CREATE ROLE erafield_catalogue_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
SET LOCAL ROLE erafield_migration_owner;
GRANT USAGE ON SCHEMA erafield_private TO erafield_catalogue_reader;
-- Only existing public metadata projections. No security-definer changes.
GRANT SELECT ON erafield_private.workshop_distributable_catalogue,
 erafield_private.workshop_distributable_featured, erafield_private.flag_catalogue TO erafield_catalogue_reader;
GRANT EXECUTE ON FUNCTION erafield_private.search_distributable_workshop(text,text,text,text,integer),
 erafield_private.search_flags(text,uuid,text,integer) TO erafield_catalogue_reader;
RESET ROLE;
DO $verify$
DECLARE
 reader oid := 'erafield_catalogue_reader'::regrole;
 ns oid := 'erafield_private'::regnamespace;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE oid=reader AND NOT (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))
 OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=reader)
 OR NOT has_schema_privilege(reader,ns,'USAGE') OR has_schema_privilege(reader,ns,'CREATE')
 OR has_database_privilege(reader,current_database(),'CREATE')
 THEN RAISE EXCEPTION 'Unexpected catalogue role privileges'; END IF;
 IF (SELECT count(*) FROM pg_class c WHERE c.relnamespace=ns AND c.relkind IN ('r','v','m','p','f') AND has_table_privilege(reader,c.oid,'SELECT')) <> 3
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace=ns AND c.relkind IN ('r','v','m','p','f')
   AND (has_table_privilege(reader,c.oid,'SELECT') IS DISTINCT FROM (c.relkind='v' AND c.relname IN ('workshop_distributable_catalogue','workshop_distributable_featured','flag_catalogue'))
     OR has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
     OR has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES')
     OR (c.relname NOT IN ('workshop_distributable_catalogue','workshop_distributable_featured','flag_catalogue') AND has_any_column_privilege(reader,c.oid,'SELECT'))))
 THEN RAISE EXCEPTION 'Unexpected catalogue table or column access'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace=ns AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(reader,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'Unexpected catalogue sequence access'; END IF;
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(reader,p.oid,'EXECUTE')) <> 2
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(reader,p.oid,'EXECUTE')
    AND p.oid NOT IN ('erafield_private.search_distributable_workshop(text,text,text,text,integer)'::regprocedure,'erafield_private.search_flags(text,uuid,text,integer)'::regprocedure))
 THEN RAISE EXCEPTION 'Unexpected catalogue function access'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') AND (has_schema_privilege(r.oid,ns,'USAGE,CREATE') OR pg_has_role(r.oid,reader,'MEMBER')))
 THEN RAISE EXCEPTION 'Unexpected client access'; END IF;
END; $verify$;
COMMIT;
