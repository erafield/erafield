-- erafield E001: candidate explicit cloud resolution and two-phase reclamation.
-- No actual object deletion, automatic committed-save pruning or runtime grants.
BEGIN;
CREATE TABLE erafield_private.cloud_resolutions (
  owner_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  expected_head uuid NOT NULL,
  alternate_revision uuid NOT NULL,
  selected_revision uuid NOT NULL,
  resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id,request_id),
  CHECK(expected_head<>alternate_revision AND selected_revision IN(expected_head,alternate_revision)),
  FOREIGN KEY(owner_id,campaign_id,expected_head) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id),
  FOREIGN KEY(owner_id,campaign_id,alternate_revision) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id)
);
CREATE TABLE erafield_private.cloud_campaign_deletions (
  owner_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  expected_head uuid,
  expected_revision_count bigint NOT NULL CHECK(expected_revision_count>=0),
  expected_receipt_count bigint NOT NULL CHECK(expected_receipt_count BETWEEN 0 AND expected_revision_count),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id,campaign_id),
  UNIQUE(owner_id,request_id),
  FOREIGN KEY(owner_id,campaign_id) REFERENCES erafield_private.cloud_campaigns(owner_id,campaign_id),
  FOREIGN KEY(owner_id,campaign_id,expected_head) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id)
);
CREATE TABLE erafield_private.cloud_reclamations (
  revision_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  reason text NOT NULL CHECK(reason IN('expired_pending','confirmed_revision','confirmed_campaign')),
  request_id uuid,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  absence_receipt_sha256 text COLLATE "C" CHECK(absence_receipt_sha256 ~ '^[0-9a-f]{64}$' AND char_length(absence_receipt_sha256)=64),
  CHECK((reason='expired_pending')=(request_id IS NULL)),
  CHECK(request_id IS NULL OR request_id<>'00000000-0000-0000-0000-000000000000'),
  CHECK((completed_at IS NULL)=(absence_receipt_sha256 IS NULL)),
  CHECK(completed_at IS NULL OR completed_at>=requested_at),
  FOREIGN KEY(owner_id,campaign_id,revision_id) REFERENCES erafield_private.cloud_revisions(owner_id,campaign_id,revision_id)
);
CREATE UNIQUE INDEX cloud_revision_delete_request_unique ON erafield_private.cloud_reclamations(owner_id,request_id)
WHERE reason='confirmed_revision';
CREATE TRIGGER cloud_resolution_immutable BEFORE UPDATE OR DELETE ON erafield_private.cloud_resolutions
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER cloud_campaign_deletion_immutable BEFORE UPDATE OR DELETE ON erafield_private.cloud_campaign_deletions
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE FUNCTION erafield_private.guard_cloud_reclamation() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_RECLAMATION_RETENTION'; END IF;
  IF ROW(NEW.revision_id,NEW.owner_id,NEW.campaign_id,NEW.reason,NEW.request_id,NEW.requested_at)
    IS DISTINCT FROM ROW(OLD.revision_id,OLD.owner_id,OLD.campaign_id,OLD.reason,OLD.request_id,OLD.requested_at)
    OR OLD.completed_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLOUD_RECLAMATION';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER cloud_reclamation_guard BEFORE UPDATE OR DELETE ON erafield_private.cloud_reclamations
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_reclamation();

-- Owner lock serializes quota, head changes and cleanup decisions. The future
-- cleanup worker also uses this order; no object-store operation occurs in SQL.
CREATE FUNCTION erafield_private.cloud_charged_bytes(actor_id uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
  SELECT coalesce(sum(r.save_bytes),0) FROM erafield_private.cloud_revisions r
  WHERE r.owner_id=actor_id AND NOT EXISTS (
    SELECT 1 FROM erafield_private.cloud_reclamations d WHERE d.revision_id=r.revision_id AND d.completed_at IS NOT NULL
  )
$$;

CREATE FUNCTION erafield_private.resolve_cloud_conflict(actor_id uuid,campaign_key uuid,request_key uuid,
  expected_id uuid,alternate_id uuid,selected_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE c erafield_private.cloud_campaigns%ROWTYPE; old erafield_private.cloud_resolutions%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=campaign_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_NOT_FOUND'; END IF;
  SELECT * INTO old FROM erafield_private.cloud_resolutions WHERE owner_id=actor_id AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.campaign_id,old.expected_head,old.alternate_revision,old.selected_revision) IS DISTINCT FROM ROW(campaign_key,expected_id,alternate_id,selected_id) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN old.selected_revision;
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND campaign_id=campaign_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_DELETED';
  END IF;
  IF expected_id IS NULL OR c.head_revision_id IS DISTINCT FROM expected_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_CLOUD_HEAD'; END IF;
  IF alternate_id IS NULL OR alternate_id=expected_id OR selected_id IS NULL OR selected_id NOT IN(expected_id,alternate_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONFLICT_SELECTION';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.cloud_revision_receipts WHERE owner_id=actor_id AND campaign_id=campaign_key AND revision_id=alternate_id)
     OR EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE revision_id IN(expected_id,alternate_id)) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_UNAVAILABLE';
  END IF;
  INSERT INTO erafield_private.cloud_resolutions(owner_id,campaign_id,request_id,expected_head,alternate_revision,selected_revision)
    VALUES(actor_id,campaign_key,request_key,expected_id,alternate_id,selected_id);
  UPDATE erafield_private.cloud_campaigns SET head_revision_id=selected_id WHERE owner_id=actor_id AND campaign_id=campaign_key;
  RETURN selected_id;
END; $$;

-- Only an expired uncommitted reservation may be queued without user consent.
-- This does not release quota or delete bytes.
CREATE FUNCTION erafield_private.queue_expired_cloud_reservation(actor_id uuid,revision_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.cloud_revisions%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO r FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND revision_id=revision_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_FOUND'; END IF;
  PERFORM 1 FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=r.campaign_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_revision_receipts WHERE revision_id=revision_key)
    OR r.expires_at>clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_NOT_EXPIRED_PENDING'; END IF;
  INSERT INTO erafield_private.cloud_reclamations(revision_id,owner_id,campaign_id,reason)
    VALUES(revision_key,actor_id,r.campaign_id,'expired_pending') ON CONFLICT(revision_id) DO NOTHING;
  RETURN revision_key;
END; $$;

-- Explicit owner-confirmed deletion of a NONHEAD committed revision. It may
-- discard a conflict only by explicit selection, never via automatic pruning.
-- Confirmation must be authenticated and bound to this exact request by API.
CREATE FUNCTION erafield_private.request_cloud_revision_deletion(actor_id uuid,revision_key uuid,request_key uuid,confirmed boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.cloud_revisions%ROWTYPE; c erafield_private.cloud_campaigns%ROWTYPE; old erafield_private.cloud_reclamations%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF confirmed IS DISTINCT FROM true OR request_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CONFIRMATION_REQUIRED'; END IF;
  SELECT * INTO r FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND revision_id=revision_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_FOUND'; END IF;
  SELECT * INTO STRICT c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=r.campaign_id FOR UPDATE;
  SELECT * INTO old FROM erafield_private.cloud_reclamations WHERE owner_id=actor_id AND request_id=request_key AND reason='confirmed_revision';
  IF FOUND THEN
    IF old.revision_id<>revision_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
    RETURN revision_key;
  END IF;
  IF c.head_revision_id=revision_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_HEAD_PROTECTED'; END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.cloud_revision_receipts WHERE revision_id=revision_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_COMMITTED';
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE revision_id=revision_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_RECLAMATION_EXISTS';
  END IF;
  INSERT INTO erafield_private.cloud_reclamations(revision_id,owner_id,campaign_id,reason,request_id)
    VALUES(revision_key,actor_id,r.campaign_id,'confirmed_revision',request_key);
  RETURN revision_key;
END; $$;

-- Whole-campaign deletion is a tombstone, not destructive metadata removal.
-- Expected head guards stale confirmation; caller must also present a complete
-- preview of current conflict/pending revisions before obtaining confirmation.
CREATE FUNCTION erafield_private.request_cloud_campaign_deletion(actor_id uuid,campaign_key uuid,request_key uuid,expected_id uuid,expected_revisions bigint,expected_receipts bigint,confirmed boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE c erafield_private.cloud_campaigns%ROWTYPE; old erafield_private.cloud_campaign_deletions%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF confirmed IS DISTINCT FROM true OR request_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CONFIRMATION_REQUIRED'; END IF;
  SELECT * INTO c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=campaign_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_NOT_FOUND'; END IF;
  SELECT * INTO old FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.campaign_id,old.expected_head,old.expected_revision_count,old.expected_receipt_count) IS DISTINCT FROM ROW(campaign_key,expected_id,expected_revisions,expected_receipts) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
    RETURN campaign_key;
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND campaign_id=campaign_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_DELETED';
  END IF;
  IF c.head_revision_id IS DISTINCT FROM expected_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_CLOUD_HEAD'; END IF;
  IF expected_revisions IS DISTINCT FROM (SELECT count(*) FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND campaign_id=campaign_key)
    OR expected_receipts IS DISTINCT FROM (SELECT count(*) FROM erafield_private.cloud_revision_receipts WHERE owner_id=actor_id AND campaign_id=campaign_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_CLOUD_DELETION_PREVIEW';
  END IF;
  INSERT INTO erafield_private.cloud_campaign_deletions(owner_id,campaign_id,request_id,expected_head,expected_revision_count,expected_receipt_count)
    VALUES(actor_id,campaign_key,request_key,expected_id,expected_revisions,expected_receipts);
  INSERT INTO erafield_private.cloud_reclamations(revision_id,owner_id,campaign_id,reason,request_id)
    SELECT revision_id,owner_id,campaign_id,'confirmed_campaign',request_key FROM erafield_private.cloud_revisions
    WHERE owner_id=actor_id AND campaign_id=campaign_key ON CONFLICT(revision_id) DO NOTHING;
  RETURN campaign_key;
END; $$;

-- Trusted cleanup writer ONLY. A digest is an assertion, not independent proof.
-- Writer must verify exact immutable key, no object, and no outstanding upload
-- authority/inflight writer (including retries); never call from client data.
CREATE FUNCTION erafield_private.complete_cloud_reclamation(actor_id uuid,revision_key uuid,absence_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE d erafield_private.cloud_reclamations%ROWTYPE; c erafield_private.cloud_campaigns%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO d FROM erafield_private.cloud_reclamations WHERE owner_id=actor_id AND revision_id=revision_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_RECLAMATION_NOT_FOUND'; END IF;
  SELECT * INTO STRICT c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=d.campaign_id FOR UPDATE;
  IF d.completed_at IS NOT NULL THEN
    IF d.absence_receipt_sha256 IS DISTINCT FROM absence_digest THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
    RETURN revision_key;
  END IF;
  IF c.head_revision_id=revision_key AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND campaign_id=d.campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_HEAD_PROTECTED';
  END IF;
  UPDATE erafield_private.cloud_reclamations SET completed_at=clock_timestamp(),absence_receipt_sha256=absence_digest WHERE revision_id=revision_key;
  RETURN revision_key;
END; $$;

-- Replaced reservation/finalization entry points follow below.
CREATE OR REPLACE FUNCTION erafield_private.reserve_cloud_revision(actor_id uuid, campaign_key uuid, request_key uuid,
  base_id uuid, digest text, bytes integer, schema_version integer, game_build text,
  dependency text, scenario_key uuid, scenario_version_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.cloud_revisions%ROWTYPE; used bigint; result uuid; at_time timestamptz;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND campaign_id=campaign_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_DELETED';
  END IF;
  SELECT * INTO old FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.campaign_id,old.base_revision_id,old.save_sha256,old.save_bytes,old.save_schema_version,old.game_version,old.dependency_kind,old.scenario_id,old.scenario_version_id)
      IS DISTINCT FROM ROW(campaign_key,base_id,digest,bytes,schema_version,game_build,dependency,scenario_key,scenario_version_key) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    IF EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE revision_id=old.revision_id) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_UNAVAILABLE';
    END IF;
    RETURN old.revision_id;
  END IF;
  IF bytes IS NULL OR bytes<1 OR bytes>50000000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_SIZE_LIMIT'; END IF;
  used:=erafield_private.cloud_charged_bytes(actor_id);
  IF used+bytes>50000000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_QUOTA_EXCEEDED'; END IF;
  INSERT INTO erafield_private.cloud_campaigns(owner_id,campaign_id) VALUES(actor_id,campaign_key) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=campaign_key FOR UPDATE;
  at_time:=clock_timestamp();
  INSERT INTO erafield_private.cloud_revisions(owner_id,campaign_id,request_id,base_revision_id,save_sha256,save_bytes,save_schema_version,game_version,dependency_kind,scenario_id,scenario_version_id,reserved_at,expires_at)
  VALUES(actor_id,campaign_key,request_key,base_id,digest,bytes,schema_version,game_build,dependency,scenario_key,scenario_version_key,at_time,at_time+interval '30 minutes')
  RETURNING revision_id INTO result;
  RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION erafield_private.finalize_cloud_revision(actor_id uuid, revision_key uuid, actual_digest text, actual_bytes integer, validation_digest text, storage_digest text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.cloud_revisions%ROWTYPE; c erafield_private.cloud_campaigns%ROWTYPE;
  old erafield_private.cloud_revision_receipts%ROWTYPE; result text; at_time timestamptz;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO r FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND revision_id=revision_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_FOUND'; END IF;
  SELECT * INTO STRICT c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=r.campaign_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=actor_id AND campaign_id=r.campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_DELETED';
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE revision_id=revision_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_UNAVAILABLE';
  END IF;
  IF r.save_sha256 IS DISTINCT FROM actual_digest OR r.save_bytes IS DISTINCT FROM actual_bytes THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_INTEGRITY_MISMATCH';
  END IF;
  SELECT * INTO old FROM erafield_private.cloud_revision_receipts WHERE revision_id=revision_key;
  IF FOUND THEN
    IF old.validation_sha256 IS DISTINCT FROM validation_digest OR old.storage_sha256 IS DISTINCT FROM storage_digest THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN old.outcome;
  END IF;
  at_time:=clock_timestamp();
  IF r.expires_at<=at_time THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_RESERVATION_EXPIRED'; END IF;
  result:=CASE WHEN c.head_revision_id IS NOT DISTINCT FROM r.base_revision_id THEN 'advanced' ELSE 'conflict' END;
  INSERT INTO erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id,validation_sha256,storage_sha256,outcome,finalized_at)
  VALUES(actor_id,r.campaign_id,revision_key,validation_digest,storage_digest,result,at_time);
  IF result='advanced' THEN
    UPDATE erafield_private.cloud_campaigns SET head_revision_id=revision_key WHERE owner_id=actor_id AND campaign_id=r.campaign_id;
  END IF;
  RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION erafield_private.guard_cloud_campaign() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DELETION_UNIMPLEMENTED'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.head_revision_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CAMPAIGN_MUST_START_EMPTY'; END IF;
    NEW.created_at:=clock_timestamp(); RETURN NEW;
  END IF;
  IF ROW(NEW.owner_id,NEW.campaign_id,NEW.created_at) IS DISTINCT FROM ROW(OLD.owner_id,OLD.campaign_id,OLD.created_at)
    OR (OLD.head_revision_id IS NOT NULL AND NEW.head_revision_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLOUD_CAMPAIGN';
  END IF;
  IF NEW.head_revision_id IS DISTINCT FROM OLD.head_revision_id THEN
    IF EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions WHERE owner_id=OLD.owner_id AND campaign_id=OLD.campaign_id) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_CAMPAIGN_DELETED';
    END IF;
    IF EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE revision_id=NEW.head_revision_id) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_UNAVAILABLE';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

ALTER TABLE erafield_private.cloud_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.cloud_campaign_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.cloud_reclamations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
    END IF;
  END LOOP;
END; $$;
COMMIT;
