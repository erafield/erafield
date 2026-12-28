BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION erafield_content_bridge.flag_submission(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb);
SET LOCAL ROLE erafield_migration_owner;
DROP FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb);
-- Keep registry rows and all published assets, reservations and audit records.
COMMIT;
