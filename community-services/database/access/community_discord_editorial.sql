-- Optional. Install the updated log worker before enabling new feed events.
-- An editorial receipt is already deduplicated and contains a public version ID.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>'postgres'
 OR to_regprocedure('erafield_private.community_editorial(uuid,jsonb)') IS NULL
 OR to_regprocedure('erafield_private.capture_discord_editorial()') IS NOT NULL
 OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('erafield_private.discord_feed')
  AND attname='badge_key' AND NOT attisdropped)
 THEN RAISE EXCEPTION 'Missing or changed Discord editorial predecessor'; END IF;
END;$guard$;
SET LOCAL ROLE erafield_migration_owner;
ALTER TABLE erafield_private.discord_feed
 DROP CONSTRAINT discord_feed_event_type_check,
 ADD CONSTRAINT discord_feed_event_type_check CHECK(event_type IN(
  'report','appeal','remove','dismiss','direct_remove','uphold','restore','reverse',
  'appoint_moderator','revoke_moderator','restrict_publishing','lift_publishing','ban',
  'badge_award','badge_revoke','appoint_administrator','revoke_administrator',
  'feature','unfeature','verify','unverify'));

CREATE FUNCTION erafield_private.capture_discord_editorial() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp SET lock_timeout='1s' AS $feed$
DECLARE creator text; staff text; next_id bigint;
BEGIN
 SELECT a.username INTO STRICT creator
 FROM erafield_private.scenario_versions v
 JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.accounts a ON a.account_id=s.owner_id
 WHERE v.version_id=NEW.target_id;
 SELECT username INTO STRICT staff FROM erafield_private.accounts WHERE account_id=NEW.actor_id;
 UPDATE erafield_private.discord_feed_clock SET last_id=last_id+1 WHERE singleton RETURNING last_id INTO STRICT next_id;
 INSERT INTO erafield_private.discord_feed(id,event_type,category,case_id,target_label,actor_label)
 VALUES(next_id,NEW.operation,'scenario',NEW.target_id,creator,staff);
 RETURN NEW;
END;$feed$;
REVOKE ALL ON FUNCTION erafield_private.capture_discord_editorial() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER discord_editorial AFTER INSERT ON erafield_private.community_receipts
 FOR EACH ROW WHEN(NEW.operation IN('feature','unfeature','verify','unverify'))
 EXECUTE FUNCTION erafield_private.capture_discord_editorial();
RESET ROLE;
COMMIT;
