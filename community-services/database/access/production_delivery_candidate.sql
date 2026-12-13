-- Production delivery/cloud recovery/dependency resolver capability candidates.
-- No LOGIN activation, new content or provider mutation.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$ BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres' OR NOT pg_has_role(current_user,'erafield_migration_owner','SET') OR to_regprocedure('erafield_social_bridge.require_player_session(text,uuid,uuid,uuid,bigint,boolean,bigint)') IS NULL THEN RAISE EXCEPTION 'Unexpected production read baseline';END IF;
END;$pre$;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_delivery NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_delivery_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_delivery TO erafield_delivery_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_production_delivery AUTHORIZATION erafield_migration_owner;
REVOKE ALL ON SCHEMA erafield_production_delivery FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE erafield_cloud_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_cloud_read_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_cloud_reader TO erafield_cloud_read_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_production_cloud AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_production_cloud FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE erafield_dependency_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_dependency_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_dependency_reader TO erafield_dependency_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_production_dependency AUTHORIZATION erafield_migration_owner;
REVOKE ALL ON SCHEMA erafield_production_dependency FROM PUBLIC,anon,authenticated,service_role;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_production_delivery.scenario(s_id uuid,v_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 BEGIN PERFORM erafield_private.lock_workshop_review_target(s_id,v_id);
 EXCEPTION WHEN check_violation THEN IF SQLERRM='REVIEW_VERSION_UNAVAILABLE' THEN RETURN NULL; ELSE RAISE;END IF;END;
 SELECT jsonb_build_object('scenarioId',p.scenario_id,'versionId',p.version_id,'sha256',v.package_sha256,'bytes',v.package_bytes)
 INTO result FROM erafield_private.workshop_distributable_publications p JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 WHERE p.scenario_id=s_id AND p.version_id=v_id;
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_production_delivery.flag(k uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM 1 FROM erafield_private.community_flags WHERE flag_id=k FOR SHARE;
 SELECT jsonb_build_object('sha256',asset_sha256,'bytes',image_bytes,'widthPx',width_px,'heightPx',height_px,'mediaType',media_type)
 INTO result FROM erafield_private.flag_catalogue WHERE flag_id=k;
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_production_dependency.resolve(name_key text,version_key bigint,hash_key text)
RETURNS TABLE(asset_sha256 text,asset_kind text,asset_bytes bigint,technical_sha256 text,policy_sha256 text,storage_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT * FROM erafield_private.resolve_tiled_dependency(name_key,version_key,hash_key)
$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_production_delivery,erafield_production_dependency FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_production_delivery TO erafield_delivery;
GRANT EXECUTE ON FUNCTION erafield_production_delivery.scenario(uuid,uuid),erafield_production_delivery.flag(uuid) TO erafield_delivery;
GRANT USAGE ON SCHEMA erafield_production_dependency TO erafield_dependency_reader;
GRANT EXECUTE ON FUNCTION erafield_production_dependency.resolve(text,bigint,text) TO erafield_dependency_reader;
CREATE FUNCTION erafield_private.production_cloud_account(actor uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('accountId',account_id,'role',role,'status',status,'governanceRevision',governance_revision::text,
 'publishingRestricted',coalesce(publishing_restricted_until>clock_timestamp(),false),'discordMembershipCurrent',erafield_private.staff_discord_current(account_id))
 FROM erafield_private.accounts WHERE account_id=actor FOR UPDATE
$f$;
CREATE FUNCTION erafield_private.production_cloud_snapshot(actor uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE s jsonb; p jsonb;
BEGIN
 s:=erafield_private.cloud_retention_snapshot(actor);
 SELECT coalesce(jsonb_agg(jsonb_build_object('revisionId',revision_id,'scenarioId',scenario_id,'scenarioVersionId',scenario_version_id,'dependencyKind',dependency_kind)),'[]'::jsonb)
 INTO p FROM (SELECT revision_id,scenario_id,scenario_version_id,dependency_kind FROM erafield_private.cloud_revisions WHERE owner_id=actor LIMIT 10001) bounded;
 RETURN jsonb_build_object('snapshot',s,'pins',p);
END;$f$;
CREATE FUNCTION erafield_private.production_cloud_revision(actor uuid,k uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('ownerId',r.owner_id,'campaignId',r.campaign_id,'revisionId',r.revision_id,'baseRevisionId',r.base_revision_id,'saveSha256',r.save_sha256,'saveBytes',r.save_bytes,'saveSchemaVersion',r.save_schema_version,'gameVersion',r.game_version,'scenarioId',r.scenario_id,'scenarioVersionId',r.scenario_version_id,'dependencyKind',r.dependency_kind)
 FROM erafield_private.cloud_revisions r JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id)
 WHERE r.owner_id=actor AND r.revision_id=k AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations d WHERE d.revision_id=r.revision_id)
 AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions c WHERE c.owner_id=r.owner_id AND c.campaign_id=r.campaign_id)
$f$;
REVOKE ALL ON FUNCTION erafield_private.production_cloud_account(uuid),erafield_private.production_cloud_snapshot(uuid),erafield_private.production_cloud_revision(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.production_cloud_account(uuid),erafield_private.production_cloud_snapshot(uuid),erafield_private.production_cloud_revision(uuid,uuid) TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_production_cloud.account(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.production_cloud_account(account_key);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_production_cloud.snapshot(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.production_cloud_snapshot(account_key);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_production_cloud.revision(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.production_cloud_revision(account_key,k);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_production_cloud FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_production_cloud TO erafield_cloud_reader;
GRANT EXECUTE ON FUNCTION erafield_production_cloud.account(text,uuid,uuid,uuid,bigint,boolean,bigint),erafield_production_cloud.snapshot(text,uuid,uuid,uuid,bigint,boolean,bigint),erafield_production_cloud.revision(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid) TO erafield_cloud_reader;
DO $verify$
DECLARE r oid:='erafield_delivery_login'::regrole;g oid:='erafield_delivery'::regrole;n oid:='erafield_production_delivery'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE') OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>2
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND (p.oid NOT IN('erafield_production_delivery.scenario(uuid,uuid)'::regprocedure,'erafield_production_delivery.flag(uuid)'::regprocedure) OR p.proowner<>'erafield_migration_owner'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 THEN RAISE EXCEPTION 'Unexpected production delivery role';END IF;
 -- No broad ambient exemptions. Exact prior hosted RLS trigger fingerprint only.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_production_delivery') AND nspname !~ '^pg_'),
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
 ) THEN RAISE EXCEPTION 'Unexpected ambient production delivery access'; END IF;

END;$verify$;
DO $verify$
DECLARE r oid:='erafield_cloud_read_login'::regrole;g oid:='erafield_cloud_reader'::regrole;n oid:='erafield_production_cloud'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE') OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>3
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND (p.oid NOT IN('erafield_production_cloud.account(text,uuid,uuid,uuid,bigint,boolean,bigint)'::regprocedure,'erafield_production_cloud.snapshot(text,uuid,uuid,uuid,bigint,boolean,bigint)'::regprocedure,'erafield_production_cloud.revision(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid)'::regprocedure) OR p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 THEN RAISE EXCEPTION 'Unexpected production cloud role';END IF;
 -- No broad ambient exemptions. Exact prior hosted RLS trigger fingerprint only.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_production_cloud') AND nspname !~ '^pg_'),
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
 ) THEN RAISE EXCEPTION 'Unexpected ambient production cloud access'; END IF;

END;$verify$;
DO $verify$
DECLARE r oid:='erafield_dependency_login'::regrole;g oid:='erafield_dependency_reader'::regrole;n oid:='erafield_production_dependency'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE') OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND (p.oid NOT IN('erafield_production_dependency.resolve(text,bigint,text)'::regprocedure) OR p.proowner<>'erafield_migration_owner'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 THEN RAISE EXCEPTION 'Unexpected production dependency role';END IF;
 -- No broad ambient exemptions. Exact prior hosted RLS trigger fingerprint only.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_production_dependency') AND nspname !~ '^pg_'),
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
 ) THEN RAISE EXCEPTION 'Unexpected ambient production dependency access'; END IF;

END;$verify$;
COMMIT;
