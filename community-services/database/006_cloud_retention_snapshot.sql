-- erafield E001: candidate read-only retention snapshot, not an API or deletion.
-- No grants. Future authenticated server must derive actor from trusted identity.
BEGIN;
CREATE FUNCTION erafield_private.cloud_retention_snapshot(actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE result jsonb;
BEGIN
  -- Same account lock used by reserve/finalize/resolve/reclamation. Snapshot
  -- is coherent at capture, not a lease; recheck under lock before any action.
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF (SELECT count(*) FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id)>10000
    OR (SELECT count(*) FROM erafield_private.cloud_revisions WHERE owner_id=actor_id)>10000 THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RETENTION_SNAPSHOT_LIMIT';
  END IF;
  SELECT jsonb_build_object(
    'ownerId',actor_id,
    'chargedBytes',erafield_private.cloud_charged_bytes(actor_id),
    'campaigns',coalesce((
      SELECT jsonb_agg(jsonb_build_object('ownerId',c.owner_id,'campaignId',c.campaign_id,
        'headRevisionId',c.head_revision_id,'deleted',d.campaign_id IS NOT NULL) ORDER BY c.campaign_id)
      FROM erafield_private.cloud_campaigns c
      LEFT JOIN erafield_private.cloud_campaign_deletions d USING(owner_id,campaign_id)
      WHERE c.owner_id=actor_id
    ),'[]'::jsonb),
    'revisions',coalesce((
      SELECT jsonb_agg(jsonb_build_object('ownerId',r.owner_id,'campaignId',r.campaign_id,'revisionId',r.revision_id,
        'baseRevisionId',r.base_revision_id,'bytes',r.save_bytes,'sha256',r.save_sha256,
        'state',CASE WHEN d.completed_at IS NOT NULL THEN 'reclaimed' WHEN d.revision_id IS NOT NULL THEN 'queued'
          WHEN a.revision_id IS NOT NULL THEN 'committed' ELSE 'pending' END,
        'wasCommitted',a.revision_id IS NOT NULL) ORDER BY r.revision_id)
      FROM erafield_private.cloud_revisions r
      LEFT JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id)
      LEFT JOIN erafield_private.cloud_reclamations d USING(owner_id,campaign_id,revision_id)
      WHERE r.owner_id=actor_id
    ),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END; $$;
REVOKE ALL ON FUNCTION erafield_private.cloud_retention_snapshot(uuid) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION erafield_private.cloud_retention_snapshot(uuid) FROM %I',r);
    END IF;
  END LOOP;
END; $$;
COMMIT;
