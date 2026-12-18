-- Successor to ordinary_workshop_discovery_candidate.sql. No historical estimates.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_private.record_workshop_download(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regclass('erafield_private.workshop_distributable_publications') IS NULL
 OR to_regprocedure('erafield_social_bridge.require_player_session(text,uuid,uuid,uuid,bigint,boolean,bigint)') IS NULL
 THEN RAISE EXCEPTION 'Unexpected Workshop receipt predecessor'; END IF;
END;$pre$;

SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.social_download_current(actor uuid,target uuid,target_version uuid,delivery uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor);
 PERFORM erafield_private.lock_workshop_review_target(target,target_version);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications
               WHERE scenario_id=target AND version_id=target_version) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC';
 END IF;
 -- The account and scenario locks serialize concurrent acknowledgements.
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_download_receipts
               WHERE account_id=actor AND scenario_id=target AND version_id=target_version) THEN
  PERFORM erafield_private.record_workshop_download(actor,target,target_version,delivery);
 END IF;
 RETURN true;
END;$body$;
REVOKE ALL ON FUNCTION erafield_private.social_download_current(uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_private.social_download_current(uuid,uuid,uuid,uuid) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_social_bridge.download_current(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,target uuid,target_version uuid,delivery uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN erafield_private.social_download_current(account_key,target,target_version,delivery);
END;$body$;
REVOKE ALL ON FUNCTION erafield_social_bridge.download_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.download_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid) TO erafield_social_writer;
COMMIT;
