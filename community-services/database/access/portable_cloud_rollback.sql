-- Stop the /11 service first. Revert only the portable entry points.
-- Campaigns, revision history, usage, presentations and private files stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
DROP FUNCTION erafield_content_bridge.portable_save(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb) RESTRICT;
SET LOCAL ROLE erafield_migration_owner;
DROP FUNCTION erafield_private.portable_save(uuid,text,jsonb) RESTRICT;
COMMIT;
