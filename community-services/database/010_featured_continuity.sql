-- Owner correction: feature stable scenario identity, retain original reviewed version in audit.
BEGIN;
CREATE OR REPLACE VIEW erafield_private.workshop_featured AS
SELECT c.*,f.slot AS featured_slot,f.starts_at AS featured_starts_at,f.ends_at AS featured_ends_at
FROM erafield_private.featured_assignments f
JOIN erafield_private.workshop_classified_catalogue c ON c.scenario_id=f.scenario_id
WHERE f.starts_at<=statement_timestamp() AND statement_timestamp()<f.ends_at
  AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id);
REVOKE ALL ON erafield_private.workshop_featured FROM PUBLIC;
COMMIT;
