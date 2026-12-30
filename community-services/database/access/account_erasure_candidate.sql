-- Offline operator candidate. Apply separately on a reviewed database.
-- No service grants, auth schema writes, trigger changes or public entry point.
BEGIN;
SET LOCAL ROLE erafield_migration_owner;
SET LOCAL search_path = pg_catalog, pg_temp;

-- Deliberately no FK into accounts. An otherwise unreferenced profile can go.
CREATE TABLE erafield_private.account_erasure_cases (
  request_id uuid PRIMARY KEY CHECK (request_id <> '00000000-0000-0000-0000-000000000000'),
  account_id uuid UNIQUE NOT NULL,
  review_digest text NOT NULL CHECK (review_digest ~ '^[0-9a-f]{64}$'),
  target_digest text NOT NULL CHECK (target_digest ~ '^[0-9a-f]{64}$'),
  frozen_digest text NOT NULL CHECK (frozen_digest ~ '^[0-9a-f]{64}$'),
  storage_digest text NOT NULL CHECK (storage_digest ~ '^[0-9a-f]{64}$'),
  keep_history boolean NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  app_removed_at timestamptz CHECK (app_removed_at >= queued_at)
);
ALTER TABLE erafield_private.account_erasure_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.account_erasure_cases FROM PUBLIC, anon, authenticated, service_role;

-- 005's ordinary completion path requires an active player. Never reactivate a
-- closed account to settle its outstanding queue. Require the exact case,
-- disabled player, campaign tombstone, revision and pending reclamation.
CREATE FUNCTION erafield_private.settle_erasure_revision(
  case_key uuid, actor_key uuid, revision_key uuid, absence_digest text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM erafield_private.accounts a
    JOIN erafield_private.account_erasure_cases e USING (account_id)
    WHERE a.account_id=actor_key AND a.status='disabled' AND a.role='player'
      AND e.request_id=case_key AND e.app_removed_at IS NULL
    FOR UPDATE OF a,e;
  IF NOT FOUND OR absence_digest IS NULL OR absence_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERASURE_CASE_REQUIRED';
  END IF;
  UPDATE erafield_private.cloud_reclamations r
    SET completed_at=clock_timestamp(), absence_receipt_sha256=absence_digest
    FROM erafield_private.cloud_campaign_deletions c
    JOIN erafield_private.cloud_revisions v USING (owner_id,campaign_id)
    WHERE v.owner_id=actor_key AND v.revision_id=revision_key
      AND (r.owner_id,r.campaign_id,r.revision_id)=(v.owner_id,v.campaign_id,v.revision_id)
      AND r.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'ERASURE_QUEUE_MISMATCH'; END IF;
END; $$;
REVOKE ALL ON FUNCTION erafield_private.settle_erasure_revision(uuid,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
