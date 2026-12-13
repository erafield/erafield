-- Separate disabled service role. No staff appointment, provider write,
-- sanction, appeal execution, or ordinary player access.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regnamespace('erafield_staff_bridge') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_staff_moderator','erafield_staff_login'))
 THEN RAISE EXCEPTION 'Unexpected staff moderation baseline';END IF;
END;$pre$;
CREATE ROLE erafield_staff_moderator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_staff_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_staff_moderator TO erafield_staff_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_staff_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_staff_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_staff_bridge TO erafield_staff_moderator;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.staff_moderation_lock(actor uuid,revision bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor AND governance_revision=revision)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
END;$f$;
CREATE FUNCTION erafield_private.staff_moderation_page(actor uuid,kind text,after_id uuid,page_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor);
 IF kind IS NULL OR kind NOT IN('content','review') OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_QUERY';END IF;
 IF kind='content' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x."reportId"),'[]'::jsonb) INTO result FROM (
 SELECT r.report_id AS "reportId",r.scenario_id AS "scenarioId",r.version_id AS "versionId",r.flag_id AS "flagId",r.category,r.explanation,r.created_at AS "createdAt"
 FROM erafield_private.content_reports r
 LEFT JOIN erafield_private.scenarios s ON s.scenario_id=r.scenario_id
 LEFT JOIN erafield_private.community_flags f ON f.flag_id=r.flag_id
 WHERE (after_id IS NULL OR r.report_id>after_id) AND r.reporter_id<>actor AND coalesce(s.owner_id,f.owner_id)<>actor
 AND NOT EXISTS(SELECT 1 FROM erafield_private.content_decisions d WHERE d.report_id=r.report_id)
 ORDER BY r.report_id LIMIT page_limit+1) x;
 ELSE
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x."reportId"),'[]'::jsonb) INTO result FROM (
 SELECT r.report_id AS "reportId",v.scenario_id AS "scenarioId",r.displayed_version_id AS "versionId",r.revision_id AS "revisionId",v.body AS "reviewBody",r.category,r.explanation,r.created_at AS "createdAt"
 FROM erafield_private.workshop_review_reports r JOIN erafield_private.workshop_review_revisions v ON v.revision_id=r.revision_id
 JOIN erafield_private.scenarios s ON s.scenario_id=v.scenario_id
 WHERE (after_id IS NULL OR r.report_id>after_id) AND actor NOT IN(r.reporter_id,v.author_id,s.owner_id)
 AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_decisions d WHERE d.report_id=r.report_id)
 ORDER BY r.report_id LIMIT page_limit+1) x;
 END IF;
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_private.staff_moderation_decide(actor uuid,kind text,request_key uuid,report_key uuid,outcome text,reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF request_key IS NULL OR report_key IS NULL OR outcome IS NULL OR reason IS NULL OR char_length(reason) NOT BETWEEN 1 AND 1000 OR btrim(reason)='' OR reason ~ '[[:cntrl:]]'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_DECISION';END IF;
 IF kind='content' AND outcome IN('dismiss','unlist') THEN RETURN erafield_private.decide_content_report(actor,request_key,report_key,outcome,reason);
 ELSIF kind='review' AND outcome IN('dismiss','hide') THEN RETURN erafield_private.decide_workshop_review_report(actor,request_key,report_key,outcome,reason);
 ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MODERATION_DECISION';END IF;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.staff_moderation_lock(uuid,bigint),erafield_private.staff_moderation_page(uuid,text,uuid,integer),erafield_private.staff_moderation_decide(uuid,text,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.staff_moderation_lock(uuid,bigint),erafield_private.staff_moderation_page(uuid,text,uuid,integer),erafield_private.staff_moderation_decide(uuid,text,uuid,uuid,text,text) TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_staff_bridge.require_staff(issuer_key text,subject_key uuid,session_key uuid,actor uuid,revision bigint,aal2 boolean,expires_epoch bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF actor IS NULL OR revision IS NULL OR revision<0 OR aal2 IS DISTINCT FROM true OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
 OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=actor AND b."governanceRevision"=revision::text AND b."sessionCurrent" AND b."emailVerified" AND b."profileComplete" AND b."mfaCurrent")
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 PERFORM erafield_private.staff_moderation_lock(actor,revision);
 IF expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=actor AND b."governanceRevision"=revision::text AND b."sessionCurrent" AND b."emailVerified" AND b."profileComplete" AND b."mfaCurrent")
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
END;$f$;
CREATE FUNCTION erafield_staff_bridge.report_page(issuer_key text,subject_key uuid,session_key uuid,actor uuid,revision bigint,aal2 boolean,expires_epoch bigint,kind text,after_id uuid,page_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_staff_bridge.require_staff(issuer_key,subject_key,session_key,actor,revision,aal2,expires_epoch);
 result:=erafield_private.staff_moderation_page(actor,kind,after_id,page_limit);
 PERFORM erafield_staff_bridge.require_staff(issuer_key,subject_key,session_key,actor,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_staff_bridge.decide_report(issuer_key text,subject_key uuid,session_key uuid,actor uuid,revision bigint,aal2 boolean,expires_epoch bigint,kind text,request_key uuid,report_key uuid,outcome text,reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result uuid;
BEGIN
 PERFORM erafield_staff_bridge.require_staff(issuer_key,subject_key,session_key,actor,revision,aal2,expires_epoch);
 result:=erafield_private.staff_moderation_decide(actor,kind,request_key,report_key,outcome,reason);
 PERFORM erafield_staff_bridge.require_staff(issuer_key,subject_key,session_key,actor,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_staff_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_staff_bridge.report_page(text,uuid,uuid,uuid,bigint,boolean,bigint,text,uuid,integer),erafield_staff_bridge.decide_report(text,uuid,uuid,uuid,bigint,boolean,bigint,text,uuid,uuid,text,text) TO erafield_staff_moderator;
DO $verify$
DECLARE r oid:='erafield_staff_login'::regrole; n oid:='erafield_staff_bridge'::regnamespace;
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>2
 OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'auth','USAGE,CREATE')
 OR EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_catalogue_login','erafield_session_login','erafield_social_login','erafield_content_login','erafield_account_login') AND (has_schema_privilege(x.oid,n,'USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(x.oid,p.oid,'EXECUTE'))))
 THEN RAISE EXCEPTION 'Unexpected staff moderation access';END IF;
END;$verify$;
COMMIT;
