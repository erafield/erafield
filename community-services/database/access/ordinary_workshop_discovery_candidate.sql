-- Optional successor to ordinary_workshop_publication_artwork_candidate.sql.
-- Keep the existing public projection, owner and grants. No stored results.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_private.finalize_ordinary_with_cover(uuid,uuid,text,integer,text,text,jsonb)') IS NULL
 OR to_regclass('erafield_private.workshop_listing_heads') IS NULL
 OR to_regclass('erafield_private.workshop_distributable_catalogue') IS NULL
 THEN RAISE EXCEPTION 'Unexpected discovery predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;

-- Both views resolve publication history. An unrestricted join can repeat
-- that work for every pair of rows. Check only the current exact identity.
-- Eligibility, including revocation, still comes from the canonical view.
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_catalogue AS
 SELECT c.* FROM erafield_private.workshop_classified_catalogue c
 JOIN LATERAL (
  SELECT 1 FROM erafield_private.workshop_distributable_publications p
  WHERE p.scenario_id = c.scenario_id AND p.version_id = c.version_id
  LIMIT 1
 ) AS eligible ON true;

RESET ROLE;
COMMIT;
