-- Explicit opt-in saved-collection successor after workshop_lifecycle_candidate.
-- Local candidate only; the restricted social login MUST remain disabled.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
DECLARE r oid:='erafield_social_login'::regrole; g oid:='erafield_social_writer'::regrole; n oid:='erafield_social_bridge'::regnamespace;
 expected text[]:=ARRAY[
 'get_current_state(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid)',
 'rate_current(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, integer)',
 'bookmark_current(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, boolean)',
 'remove_bookmark(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid)',
 'list_bookmarks(text, uuid, uuid, uuid, bigint, boolean, bigint, integer)',
 'submit_report(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, uuid, uuid, text, text)',
 'review_page(uuid, uuid, uuid, integer)',
 'own_review(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid)',
 'write_review(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, uuid, uuid, text)',
 'report_review(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, uuid, uuid, text, text)',
 'own_publications(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, integer)',
 'own_versions(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, integer, integer)',
 'withdraw_publication(text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, uuid, bigint)'];
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND NOT rolcanlogin AND rolconnlimit=2 AND NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_schema_privilege(r,'auth','USAGE,CREATE') OR has_schema_privilege(r,'erafield_private','USAGE,CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>cardinality(expected)
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND
  (NOT(p.proname||'('||oidvectortypes(p.proargtypes)||')'=ANY(expected)) OR p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN(n,'erafield_private'::regnamespace,'auth'::regnamespace) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'Unexpected saved collection baseline';END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
-- Scenario-level membership is existing product semantics. No invented saved
-- version: present the current exact distributable version, or a redacted tombstone.
-- Ascending UUID keyset needs no cursor lookup and survives bookmark removal.
CREATE FUNCTION erafield_private.saved_scenario_page(actor uuid,after_id uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 OR after_id='00000000-0000-0000-0000-000000000000'::uuid THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'scenarioId',x.scenario_id,'availability',CASE WHEN c.version_id IS NULL THEN 'unavailable' ELSE 'available' END,
  'versionId',c.version_id,'ordinal',c.ordinal,'title',c.title,'creatorUsername',c.creator_username,'packageBytes',c.package_bytes
 ) ORDER BY x.scenario_id),'[]'::jsonb) INTO result
 FROM (SELECT b.scenario_id FROM erafield_private.workshop_bookmarks b
  WHERE b.account_id=actor AND (after_id IS NULL OR b.scenario_id>after_id)
  ORDER BY b.scenario_id LIMIT page_limit+1) x
 LEFT JOIN erafield_private.workshop_distributable_publications c ON c.scenario_id=x.scenario_id;
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.saved_scenario_page(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_private.saved_scenario_page(uuid,uuid,integer) TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_social_bridge.saved_scenarios(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,after_id uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.saved_scenario_page(account_key,after_id,page_limit);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_social_bridge.saved_scenarios(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.saved_scenarios(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer) TO erafield_social_writer;
DO $verify$
DECLARE r oid:='erafield_social_login'::regrole; n oid:='erafield_social_bridge'::regnamespace;
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>14
 OR NOT has_function_privilege(r,'erafield_social_bridge.saved_scenarios(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer)','EXECUTE')
 OR has_function_privilege(r,'erafield_private.saved_scenario_page(uuid,uuid,integer)','EXECUTE')
 OR EXISTS(SELECT 1 FROM pg_roles a WHERE a.rolname IN('anon','authenticated','service_role','erafield_catalogue_reader','erafield_session_reader') AND has_function_privilege(a.oid,'erafield_social_bridge.saved_scenarios(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer)','EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolcanlogin)
 OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid='erafield_social_bridge.saved_scenarios(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer)'::regprocedure
  AND (a.grantee NOT IN(p.proowner,'erafield_social_writer'::regrole) OR a.grantee<>p.proowner AND a.is_grantable))
 OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.oid='erafield_private.saved_scenario_page(uuid,uuid,integer)'::regprocedure
  AND (a.grantee NOT IN(p.proowner,'postgres'::regrole) OR a.grantee<>p.proowner AND a.is_grantable))
 THEN RAISE EXCEPTION 'Unexpected saved collection grants';END IF;
END;$verify$;
SET LOCAL ROLE erafield_social_writer;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_social_bridge.saved_scenarios(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,1);RAISE EXCEPTION 'Missing saved session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
