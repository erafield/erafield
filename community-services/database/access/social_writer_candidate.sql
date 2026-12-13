-- erafield closed-alpha social writer candidate; local rehearsal only.
-- Four operations, ordinary players only. Disabled login; no passwords or provider writes.
-- Trusted backend must verify the JWT before supplying its exact session tuple.
BEGIN;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='erafield_private' AND nspowner='erafield_migration_owner'::regrole)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('erafield_session_bridge.read_current_binding(text,uuid,uuid)') AND proowner='postgres'::regrole AND prosecdef)
 THEN RAISE EXCEPTION 'Unexpected administrative context'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_social_writer','erafield_social_login')) OR to_regnamespace('erafield_social_bridge') IS NOT NULL
 THEN RAISE EXCEPTION 'Social writer already exists; stop for review'; END IF;
END; $pre$;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_social_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
-- The migration owner owns application locks and operations. No new table
-- grants to postgres; only five fixed helper capabilities to the bridge owner.
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.social_lock_player(actor uuid,revision bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REQUIRES_READ_COMMITTED';
 END IF;
 PERFORM 1 FROM erafield_private.accounts a WHERE a.account_id=actor
 AND a.role='player' AND a.status='active' AND a.governance_revision=revision FOR UPDATE;
 RETURN FOUND;
END;$body$;
CREATE FUNCTION erafield_private.social_apply_rating(actor uuid,target uuid,stars integer) RETURNS smallint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM 1 FROM erafield_private.scenarios s WHERE s.scenario_id=target FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=target) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_NOT_PUBLIC';
 END IF;
 RETURN erafield_private.set_workshop_rating(actor,target,stars);
END;$body$;
CREATE FUNCTION erafield_private.social_apply_bookmark(actor uuid,target uuid,enabled boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF enabled IS TRUE THEN
  PERFORM 1 FROM erafield_private.scenarios s WHERE s.scenario_id=target FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=target) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_NOT_PUBLIC';
  END IF;
 END IF;
 RETURN erafield_private.set_workshop_bookmark(actor,target,enabled);
END;$body$;
CREATE FUNCTION erafield_private.social_list_bookmarks(actor uuid,page_limit integer)
RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT * FROM erafield_private.list_distributable_workshop_bookmarks(actor,page_limit)
$body$;
CREATE FUNCTION erafield_private.social_submit_report(actor uuid,request_key uuid,s_id uuid,v_id uuid,f_id uuid,category_key text,explanation_text text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF request_key IS NULL OR request_key='00000000-0000-0000-0000-000000000000'::uuid
 OR category_key IS NULL OR category_key NOT IN('rights','metadata','content','other')
 OR explanation_text IS NULL OR char_length(explanation_text) NOT BETWEEN 1 AND 2000 OR btrim(explanation_text)='' OR explanation_text ~ '[[:cntrl:]]'
 OR NOT ((s_id IS NOT NULL AND v_id IS NOT NULL AND f_id IS NULL) OR (s_id IS NULL AND v_id IS NULL AND f_id IS NOT NULL))
 OR '00000000-0000-0000-0000-000000000000'::uuid IN(s_id,v_id,f_id)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_REPORT_TARGET'; END IF;
 -- Original immutable ledger owns exact replay/conflict rules. Account lock
 -- is already held, so another request from this actor cannot race replay.
 IF EXISTS(SELECT 1 FROM erafield_private.content_reports r WHERE r.reporter_id=actor AND r.request_id=request_key) THEN
  RETURN erafield_private.submit_content_report(actor,request_key,s_id,v_id,f_id,category_key,explanation_text);
 END IF;
 IF s_id IS NOT NULL THEN
  PERFORM 1 FROM erafield_private.scenarios s WHERE s.scenario_id=s_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=s_id AND p.version_id=v_id)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REPORT_TARGET_NOT_PUBLIC'; END IF;
 END IF;
 -- Existing routine locks exact flag target and checks current flag catalogue,
 -- enforces original 24h limit and persists immutable report.
 RETURN erafield_private.submit_content_report(actor,request_key,s_id,v_id,f_id,category_key,explanation_text);
END;$body$;
REVOKE ALL ON FUNCTION erafield_private.social_lock_player(uuid,bigint),erafield_private.social_apply_rating(uuid,uuid,integer),erafield_private.social_apply_bookmark(uuid,uuid,boolean),erafield_private.social_list_bookmarks(uuid,integer),erafield_private.social_submit_report(uuid,uuid,uuid,uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer;
GRANT EXECUTE ON FUNCTION erafield_private.social_lock_player(uuid,bigint),erafield_private.social_apply_rating(uuid,uuid,integer),erafield_private.social_apply_bookmark(uuid,uuid,boolean),erafield_private.social_list_bookmarks(uuid,integer),erafield_private.social_submit_report(uuid,uuid,uuid,uuid,uuid,text,text) TO postgres;
RESET ROLE;
CREATE SCHEMA erafield_social_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_social_bridge FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader;
CREATE FUNCTION erafield_social_bridge.require_player_session(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF account_key IS NULL OR revision IS NULL OR revision<0 OR aal2 IS NULL OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740 THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';
 END IF;
 -- Avoid locking arbitrary supplied accounts before a matching live binding.
 IF NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b
 WHERE b."accountId"=account_key AND b."governanceRevision"=revision::text AND b."sessionCurrent"
 AND b."emailVerified" AND b."profileComplete" AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF NOT erafield_private.social_lock_player(account_key,revision) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';
 END IF;
 -- VOLATILE function obtains a fresh READ COMMITTED snapshot after account lock.
 IF expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(
 SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b
 WHERE b."accountId"=account_key AND b."governanceRevision"=revision::text AND b."sessionCurrent"
 AND b."emailVerified" AND b."profileComplete" AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
END;$body$;
CREATE FUNCTION erafield_social_bridge.set_rating(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,stars integer
) RETURNS smallint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_apply_rating(account_key,target,stars);
END;$body$;
CREATE FUNCTION erafield_social_bridge.set_bookmark(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,enabled boolean
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_apply_bookmark(account_key,target,enabled);
END;$body$;
CREATE FUNCTION erafield_social_bridge.list_bookmarks(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,page_limit integer
) RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN QUERY SELECT * FROM erafield_private.social_list_bookmarks(account_key,page_limit);
END;$body$;
CREATE FUNCTION erafield_social_bridge.submit_report(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,
 request_key uuid,s_id uuid,v_id uuid,f_id uuid,category_key text,explanation_text text
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_submit_report(account_key,request_key,s_id,v_id,f_id,category_key,explanation_text);
END;$body$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_social_bridge FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer;
GRANT USAGE ON SCHEMA erafield_social_bridge TO erafield_social_writer;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.set_rating(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer),
 erafield_social_bridge.set_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean),
 erafield_social_bridge.list_bookmarks(text,uuid,uuid,uuid,bigint,boolean,bigint,integer),
 erafield_social_bridge.submit_report(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text) TO erafield_social_writer;
DO $verify$
DECLARE r oid:='erafield_social_writer'::regrole; ns oid:='erafield_social_bridge'::regnamespace; x record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r)
 OR NOT has_schema_privilege(r,ns,'USAGE') OR has_schema_privilege(r,ns,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'public','CREATE')
 OR has_schema_privilege(r,'auth','USAGE,CREATE') OR has_schema_privilege(r,'erafield_private','USAGE,CREATE')
 OR has_schema_privilege(r,'erafield_session_bridge','USAGE,CREATE')
 THEN RAISE EXCEPTION 'Unexpected social writer privilege'; END IF;
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(r,p.oid,'EXECUTE'))<>4
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(r,p.oid,'EXECUTE')
 AND (p.oid NOT IN('erafield_social_bridge.set_rating(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer)'::regprocedure,'erafield_social_bridge.set_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean)'::regprocedure,'erafield_social_bridge.list_bookmarks(text,uuid,uuid,uuid,bigint,boolean,bigint,integer)'::regprocedure,'erafield_social_bridge.submit_report(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text)'::regprocedure)
 OR p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace IN('erafield_private'::regnamespace,'erafield_session_bridge'::regnamespace) AND has_function_privilege(r,p.oid,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN('erafield_private'::regnamespace,'auth'::regnamespace,'erafield_session_bridge'::regnamespace,ns) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'Unexpected social writer access'; END IF;
 FOR x IN SELECT oid,rolname FROM pg_roles WHERE rolname IN('anon','authenticated','service_role','erafield_catalogue_reader','erafield_session_reader','erafield_catalogue_login','erafield_session_login','erafield_migration_owner') LOOP
  IF has_schema_privilege(x.oid,ns,'USAGE,CREATE') OR pg_has_role(x.oid,r,'MEMBER')
   OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(x.oid,p.oid,'EXECUTE'))
  THEN RAISE EXCEPTION 'Unexpected social bridge access for %',x.rolname; END IF;
 END LOOP;
END;$verify$;
-- Provision disabled server identity only. No password or login activation.
CREATE ROLE erafield_social_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_social_writer TO erafield_social_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
DO $login_verify$
DECLARE r oid:='erafield_social_login'::regrole; g oid:='erafield_social_writer'::regrole; n oid:='erafield_social_bridge'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'public','CREATE')
 OR has_schema_privilege(r,'auth','USAGE,CREATE') OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'erafield_session_bridge','USAGE,CREATE')
 THEN RAISE EXCEPTION 'Unexpected disabled writer login boundary'; END IF;
 -- Auth PUBLIC EXECUTE is not callable without schema USAGE. Only the four observed zero-argument helpers are accepted; all other grants remain denied.
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>4
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace IN(n,'erafield_private'::regnamespace,'erafield_session_bridge'::regnamespace,'auth'::regnamespace) AND has_function_privilege(r,p.oid,'EXECUTE') AND NOT ((p.pronamespace=n AND has_function_privilege(g,p.oid,'EXECUTE')) OR (p.pronamespace='auth'::regnamespace AND p.proname IN('email','jwt','role','uid') AND p.pronargs=0 AND p.prokind='f'
 AND NOT has_schema_privilege(r,p.pronamespace,'USAGE,CREATE')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee IN(r,g) AND a.privilege_type='EXECUTE'))))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN(n,'erafield_private'::regnamespace,'erafield_session_bridge'::regnamespace,'auth'::regnamespace) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'Unexpected disabled writer login object access'; END IF;
 -- Audit ambient reachable objects. Only the exact previously observed RLS
 -- event trigger is exempt; no broad public-schema or provider exemption.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_private','erafield_session_bridge','erafield_social_bridge') AND nspname !~ '^pg_'),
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
 ) THEN RAISE EXCEPTION 'Unexpected ambient writer login access'; END IF;
END;$login_verify$;
-- No actual player mutation. Null identity must be rejected for all four functions.
SET LOCAL ROLE erafield_social_writer;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_social_bridge.set_rating(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing rating session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.set_bookmark(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing bookmark session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.list_bookmarks(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing list session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.submit_report(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing report session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
SELECT r.rolname AS runtime_role,r.rolcanlogin AS login_enabled,r.rolconnlimit AS connection_limit,
 g.rolname AS capability_group,m.inherit_option AS inherits_capability,m.set_option AS can_set_group,m.admin_option AS can_administer_group,
 (SELECT count(*) FROM pg_proc p WHERE p.pronamespace='erafield_social_bridge'::regnamespace AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS bridge_functions
FROM pg_roles r JOIN pg_auth_members m ON m.member=r.oid JOIN pg_roles g ON g.oid=m.roleid
WHERE r.rolname='erafield_social_login';
