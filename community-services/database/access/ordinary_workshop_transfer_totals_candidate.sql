-- Ordinary Workshop only. Apply with the matching delivery bridge while the service is stopped.
-- Preserve the published baseline once. Older clients may still send verified
-- account receipts. Those feed Trending, never a second increment of Downloads.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_private.social_download_current(uuid,uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('erafield_production_delivery.scenario(uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Unexpected Workshop transfer predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;

CREATE TABLE erafield_private.workshop_transfer_totals (
 scenario_id uuid PRIMARY KEY REFERENCES erafield_private.scenarios(scenario_id) ON DELETE CASCADE,
 downloads bigint NOT NULL CHECK(downloads >= 0)
);
ALTER TABLE erafield_private.workshop_transfer_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.workshop_transfer_totals FROM PUBLIC,anon,authenticated,service_role,erafield_delivery,erafield_delivery_login;
INSERT INTO erafield_private.workshop_transfer_totals(scenario_id,downloads)
 SELECT w.scenario_id,count(DISTINCT w.account_id)
 FROM erafield_private.workshop_download_receipts w
 JOIN erafield_private.accounts a ON a.account_id=w.account_id AND a.status='active'
 GROUP BY w.scenario_id;

-- This routine has no public route. The trusted HTTP writer calls it once
-- after a validated package finishes. A replacement can land during transfer.
CREATE FUNCTION erafield_production_delivery.completed_workshop_transfer(target uuid, delivered_version uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM erafield_private.scenario_admissions a
    WHERE a.scenario_id=target AND a.version_id=delivered_version) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='UNKNOWN_WORKSHOP_TRANSFER';
 END IF;
 INSERT INTO erafield_private.workshop_transfer_totals AS totals(scenario_id,downloads)
 VALUES(target,1) ON CONFLICT(scenario_id) DO UPDATE SET downloads=totals.downloads+1;
 RETURN true;
END;$body$;
REVOKE ALL ON FUNCTION erafield_production_delivery.completed_workshop_transfer(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role,erafield_delivery_login;
GRANT EXECUTE ON FUNCTION erafield_production_delivery.completed_workshop_transfer(uuid,uuid) TO erafield_delivery;

-- Retain the column name required by existing catalogue, creator and social
-- projections. The displayed value now measures deliveries, not people.
CREATE OR REPLACE VIEW erafield_private.workshop_catalogue AS
SELECT p.scenario_id,p.owner_id,p.creator_username,p.version_id,p.ordinal,p.title,p.package_bytes,
  p.first_published_at,p.updated_at,
  r.rating_count,r.average_rating,
  (coalesce(r.star_sum,0)::numeric+35)/(r.rating_count+10) AS weighted_rating,
  coalesce(t.downloads,0::bigint) AS verified_download_accounts,d.trending_download_accounts
FROM erafield_private.workshop_publications p
LEFT JOIN erafield_private.workshop_transfer_totals t ON t.scenario_id=p.scenario_id
CROSS JOIN LATERAL (
  SELECT count(*) AS rating_count,avg(w.stars) AS average_rating,sum(w.stars) AS star_sum
  FROM erafield_private.workshop_ratings w
  JOIN erafield_private.accounts a ON a.account_id=w.account_id AND a.status='active'
  WHERE w.scenario_id=p.scenario_id
) r
CROSS JOIN LATERAL (
  SELECT count(DISTINCT w.account_id) FILTER(WHERE w.recorded_at>statement_timestamp()-interval '720 hours') AS trending_download_accounts
  FROM erafield_private.workshop_download_receipts w
  JOIN erafield_private.accounts a ON a.account_id=w.account_id AND a.status='active'
  WHERE w.scenario_id=p.scenario_id
) d;
RESET ROLE;
COMMIT;
