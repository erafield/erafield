-- erafield E001 version-aware social capability upgrade candidate. LOCAL QA ONLY.
-- Requires installed R2 and disabled writer. No role activation or hosted changes.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$ BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET') THEN RAISE EXCEPTION 'Unexpected administrative context'; END IF;
END;$pre$;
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
SET LOCAL ROLE erafield_social_writer;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_social_bridge.set_rating(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing rating session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.set_bookmark(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing bookmark session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.list_bookmarks(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing list session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.submit_report(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing report session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.social_current_state(actor uuid,target uuid,target_version uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE state jsonb;
BEGIN
 IF target IS NULL OR target_version IS NULL OR target='00000000-0000-0000-0000-000000000000'::uuid OR target_version='00000000-0000-0000-0000-000000000000'::uuid THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC';
 END IF;
 -- Reuse the canonical current-version fence: scenario -> sorted dependency assets -> visibility.
 BEGIN
  PERFORM erafield_private.lock_workshop_review_target(target,target_version);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'REVIEW_VERSION_UNAVAILABLE' THEN RAISE; END IF;
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC';
 END;
 SELECT jsonb_build_object('scenarioId',c.scenario_id,'versionId',c.version_id,
  'ownRating',r.stars,'bookmarked',EXISTS(SELECT 1 FROM erafield_private.workshop_bookmarks b WHERE b.account_id=actor AND b.scenario_id=target),
  'canRate',c.owner_id<>actor,'metrics',jsonb_build_object('ratingCount',c.rating_count,'averageRating',c.average_rating,'verifiedDownloadAccounts',c.verified_download_accounts))
 INTO state FROM erafield_private.workshop_distributable_catalogue c
 LEFT JOIN erafield_private.workshop_ratings r ON r.scenario_id=c.scenario_id AND r.account_id=actor
 WHERE c.scenario_id=target AND c.version_id=target_version;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC'; END IF;
 -- A legacy impossible self-rating must not be presented as valid state.
 IF state->'canRate'='false'::jsonb AND state->'ownRating'<>'null'::jsonb THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_SOCIAL_STATE';
 END IF;
 RETURN state;
END;$body$;
CREATE FUNCTION erafield_private.social_rate_current(actor uuid,target uuid,target_version uuid,stars integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_private.social_current_state(actor,target,target_version);
 PERFORM erafield_private.set_workshop_rating(actor,target,stars);
 RETURN erafield_private.social_current_state(actor,target,target_version);
END;$body$;
CREATE FUNCTION erafield_private.social_bookmark_current(actor uuid,target uuid,target_version uuid,enabled boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_private.social_current_state(actor,target,target_version);
 PERFORM erafield_private.set_workshop_bookmark(actor,target,enabled);
 RETURN erafield_private.social_current_state(actor,target,target_version);
END;$body$;
REVOKE ALL ON FUNCTION erafield_private.social_current_state(uuid,uuid,uuid),erafield_private.social_rate_current(uuid,uuid,uuid,integer),erafield_private.social_bookmark_current(uuid,uuid,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_private.social_current_state(uuid,uuid,uuid),erafield_private.social_rate_current(uuid,uuid,uuid,integer),erafield_private.social_bookmark_current(uuid,uuid,uuid,boolean) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_social_bridge.get_current_state(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,target_version uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_current_state(account_key,target,target_version);
END;$body$;
CREATE FUNCTION erafield_social_bridge.rate_current(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,target_version uuid,stars integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_rate_current(account_key,target,target_version,stars);
END;$body$;
CREATE FUNCTION erafield_social_bridge.bookmark_current(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,target_version uuid,enabled boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_bookmark_current(account_key,target,target_version,enabled);
END;$body$;
CREATE FUNCTION erafield_social_bridge.remove_bookmark(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 IF target IS NULL OR target='00000000-0000-0000-0000-000000000000'::uuid THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BOOKMARK_STATE'; END IF;
 RETURN erafield_private.social_apply_bookmark(account_key,target,false);
END;$body$;
REVOKE ALL ON FUNCTION erafield_social_bridge.get_current_state(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid),
 erafield_social_bridge.rate_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,integer),
 erafield_social_bridge.bookmark_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,boolean),
 erafield_social_bridge.remove_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
REVOKE EXECUTE ON FUNCTION erafield_social_bridge.set_rating(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer),
 erafield_social_bridge.set_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean) FROM erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.get_current_state(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid),
 erafield_social_bridge.rate_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,integer),
 erafield_social_bridge.bookmark_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,boolean),
 erafield_social_bridge.remove_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid) TO erafield_social_writer;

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
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(r,p.oid,'EXECUTE'))<>6
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=ns AND has_function_privilege(r,p.oid,'EXECUTE')
 AND (p.oid NOT IN('erafield_social_bridge.get_current_state(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid)'::regprocedure,'erafield_social_bridge.rate_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,integer)'::regprocedure,'erafield_social_bridge.bookmark_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,boolean)'::regprocedure,'erafield_social_bridge.remove_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid)'::regprocedure,'erafield_social_bridge.list_bookmarks(text,uuid,uuid,uuid,bigint,boolean,bigint,integer)'::regprocedure,'erafield_social_bridge.submit_report(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text)'::regprocedure)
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
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>6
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
SET LOCAL ROLE erafield_social_writer;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_social_bridge.list_bookmarks(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing list session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.submit_report(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing report session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.get_current_state(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing get_current_state session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.rate_current(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing rate_current session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.bookmark_current(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing bookmark_current session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_social_bridge.remove_bookmark(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing remove_bookmark session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
