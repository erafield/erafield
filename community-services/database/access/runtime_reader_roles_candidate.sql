-- erafield closed-alpha candidate: provision disabled runtime identities.
-- No passwords, LOGIN activation, provider schema changes or data mutations.
BEGIN;
DO $pre$
DECLARE r text;
BEGIN
 IF current_user<>'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='erafield_private' AND nspowner='erafield_migration_owner'::regrole)
 OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='erafield_session_bridge' AND nspowner='postgres'::regrole)
 THEN RAISE EXCEPTION 'Unexpected administrative context'; END IF;
 FOREACH r IN ARRAY ARRAY['erafield_catalogue_reader','erafield_session_reader'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r AND NOT
    (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
  OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.member WHERE g.rolname=r)
  THEN RAISE EXCEPTION 'Unexpected capability group: %',r; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('erafield_catalogue_login','erafield_session_login'))
 THEN RAISE EXCEPTION 'Runtime identity already exists; stop for review'; END IF;
END; $pre$;

SET LOCAL createrole_self_grant = 'set';
CREATE ROLE erafield_catalogue_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
CREATE ROLE erafield_session_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_catalogue_reader TO erafield_catalogue_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
GRANT erafield_session_reader TO erafield_session_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;

DO $verify$
DECLARE
 pair record;
 reader oid;
 own_group oid;
 private_ns oid := 'erafield_private'::regnamespace;
 bridge_ns oid := 'erafield_session_bridge'::regnamespace;
 is_catalogue boolean;
BEGIN
 FOR pair IN SELECT * FROM (VALUES
 ('erafield_catalogue_login','erafield_catalogue_reader',true),
 ('erafield_session_login','erafield_session_reader',false)) AS p(login_name,group_name,catalogue) LOOP
  reader:=pair.login_name::regrole; own_group:=pair.group_name::regrole; is_catalogue:=pair.catalogue;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=reader AND rolconnlimit=2 AND NOT
   (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
  OR (SELECT count(*) FROM pg_auth_members WHERE member=reader)<>1
  OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=reader AND roleid=own_group AND inherit_option AND NOT set_option AND NOT admin_option)
  OR NOT pg_has_role(reader,own_group,'USAGE') OR pg_has_role(reader,own_group,'SET')
  OR has_schema_privilege(reader,private_ns,'USAGE') IS DISTINCT FROM is_catalogue
  OR has_schema_privilege(reader,bridge_ns,'USAGE') IS DISTINCT FROM (NOT is_catalogue)
  OR has_schema_privilege(reader,private_ns,'CREATE') OR has_schema_privilege(reader,bridge_ns,'CREATE')
  OR has_schema_privilege(reader,'auth','USAGE,CREATE') OR has_schema_privilege(reader,'public','CREATE')
  OR has_database_privilege(reader,current_database(),'CREATE')
  THEN RAISE EXCEPTION 'Unexpected runtime role boundary: %',pair.login_name; END IF;
  IF EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN (private_ns,bridge_ns)
   AND CASE WHEN c.relkind IN ('r','v','m','p','f') THEN
    (has_table_privilege(reader,c.oid,'SELECT') IS DISTINCT FROM
      (is_catalogue AND c.relnamespace=private_ns AND c.relkind='v' AND c.relname IN ('flag_catalogue','workshop_distributable_catalogue','workshop_distributable_featured')))
    OR ((NOT (is_catalogue AND c.relnamespace=private_ns AND c.relkind='v' AND c.relname IN ('flag_catalogue','workshop_distributable_catalogue','workshop_distributable_featured'))) AND has_any_column_privilege(reader,c.oid,'SELECT'))
    OR has_table_privilege(reader,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    OR has_any_column_privilege(reader,c.oid,'INSERT,UPDATE,REFERENCES')
   WHEN c.relkind='S' THEN has_sequence_privilege(reader,c.oid,'USAGE,SELECT,UPDATE')
   ELSE false END)
  THEN RAISE EXCEPTION 'Unexpected runtime relation access: %',pair.login_name; END IF;
  IF (SELECT count(*) FROM pg_class c WHERE c.relnamespace=private_ns AND c.relkind='v' AND has_table_privilege(reader,c.oid,'SELECT')) <> (CASE WHEN is_catalogue THEN 3 ELSE 0 END)
  OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace IN (private_ns,bridge_ns) AND has_function_privilege(reader,p.oid,'EXECUTE')) <> (CASE WHEN is_catalogue THEN 2 ELSE 1 END)
  OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace IN (private_ns,bridge_ns) AND has_function_privilege(reader,p.oid,'EXECUTE')
    AND NOT (CASE WHEN is_catalogue THEN p.oid IN
     ('erafield_private.search_distributable_workshop(text,text,text,text,integer)'::regprocedure,
      'erafield_private.search_flags(text,uuid,text,integer)'::regprocedure)
    ELSE p.oid='erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure END))
  THEN RAISE EXCEPTION 'Unexpected runtime projection or function access: %',pair.login_name; END IF;
 END LOOP;
END; $verify$;
COMMIT;

SELECT r.rolname AS runtime_role,r.rolcanlogin AS login_enabled,r.rolconnlimit AS connection_limit,
 g.rolname AS capability_group,m.inherit_option AS inherits_capability,m.set_option AS can_set_group,m.admin_option AS can_administer_group
FROM pg_roles r JOIN pg_auth_members m ON m.member=r.oid JOIN pg_roles g ON g.oid=m.roleid
WHERE r.rolname IN ('erafield_catalogue_login','erafield_session_login')
ORDER BY r.rolname;
