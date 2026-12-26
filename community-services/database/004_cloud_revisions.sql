-- erafield E001: candidate private cloud-save metadata. No runtime grants.
-- Trusted server functions only; no client-supplied identity or validation proof.
BEGIN;
CREATE TABLE erafield_private.cloud_campaigns (
  owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
  campaign_id uuid NOT NULL CHECK(campaign_id<>'00000000-0000-0000-0000-000000000000'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  head_revision_id uuid,
  PRIMARY KEY(owner_id,campaign_id)
);
CREATE TABLE erafield_private.cloud_revisions (
  revision_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  base_revision_id uuid,
  save_sha256 text COLLATE "C" NOT NULL CHECK(save_sha256 ~ '^[0-9a-f]{64}$' AND char_length(save_sha256)=64),
  save_bytes integer NOT NULL CHECK(save_bytes BETWEEN 1 AND 50000000),
  save_schema_version integer NOT NULL CHECK(save_schema_version>0),
  game_version text NOT NULL CHECK(char_length(game_version) BETWEEN 1 AND 128 AND btrim(game_version)<>'' AND game_version !~ '[[:cntrl:]]'),
  dependency_kind text NOT NULL CHECK(dependency_kind IN ('workshop','embedded')),
  scenario_id uuid,
  scenario_version_id uuid,
  reserved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at=reserved_at+interval '30 minutes'),
  object_key text COLLATE "C" GENERATED ALWAYS AS ('private-saves/'||owner_id::text||'/'||campaign_id::text||'/'||revision_id::text||'/save.zip') STORED,
  UNIQUE(owner_id,request_id),
  UNIQUE(owner_id,campaign_id,revision_id),
  UNIQUE(object_key),
  FOREIGN KEY(owner_id,campaign_id) REFERENCES erafield_private.cloud_campaigns(owner_id,campaign_id) ON DELETE RESTRICT,
  FOREIGN KEY(scenario_id,scenario_version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id) ON DELETE RESTRICT,
  CHECK((dependency_kind='workshop' AND scenario_id IS NOT NULL AND scenario_version_id IS NOT NULL)
    OR (dependency_kind='embedded' AND scenario_id IS NULL AND scenario_version_id IS NULL))
);
-- Trusted future writer asserts sanitized payload, integrity and durable object
-- verification. Digests alone are not proof; synthetic receipts in tests only.
CREATE TABLE erafield_private.cloud_revision_receipts (
  owner_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  revision_id uuid PRIMARY KEY,
  validation_sha256 text COLLATE "C" NOT NULL CHECK(validation_sha256 ~ '^[0-9a-f]{64}$' AND char_length(validation_sha256)=64),
  storage_sha256 text COLLATE "C" NOT NULL CHECK(storage_sha256 ~ '^[0-9a-f]{64}$' AND char_length(storage_sha256)=64),
  outcome text NOT NULL CHECK(outcome IN ('advanced','conflict')),
  finalized_at timestamptz NOT NULL,
  UNIQUE(owner_id,campaign_id,revision_id),
  FOREIGN KEY(owner_id,campaign_id,revision_id) REFERENCES erafield_private.cloud_revisions(owner_id,campaign_id,revision_id) ON DELETE RESTRICT
);
ALTER TABLE erafield_private.cloud_revisions ADD CONSTRAINT cloud_base_committed
  FOREIGN KEY(owner_id,campaign_id,base_revision_id) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id) ON DELETE RESTRICT;
ALTER TABLE erafield_private.cloud_campaigns ADD CONSTRAINT cloud_head_committed
  FOREIGN KEY(owner_id,campaign_id,head_revision_id) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id) ON DELETE RESTRICT;

-- Pending reservations remain charged even after expiry until a future trusted
-- cleanup worker proves object absence and revokes upload authority. No release
-- function in this increment. All committed revisions are retained and charged.
CREATE INDEX cloud_revisions_owner ON erafield_private.cloud_revisions(owner_id);
CREATE FUNCTION erafield_private.guard_cloud_immutable() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLOUD_REVISION';
END; $$;
CREATE TRIGGER cloud_revision_immutable BEFORE UPDATE OR DELETE ON erafield_private.cloud_revisions
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER cloud_receipt_immutable BEFORE UPDATE OR DELETE ON erafield_private.cloud_revision_receipts
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE FUNCTION erafield_private.guard_cloud_campaign() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DELETION_UNIMPLEMENTED'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.head_revision_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CAMPAIGN_MUST_START_EMPTY'; END IF;
    NEW.created_at:=clock_timestamp();
    RETURN NEW;
  END IF;
  IF ROW(NEW.owner_id,NEW.campaign_id,NEW.created_at) IS DISTINCT FROM ROW(OLD.owner_id,OLD.campaign_id,OLD.created_at)
    OR (OLD.head_revision_id IS NOT NULL AND NEW.head_revision_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLOUD_CAMPAIGN';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER cloud_campaign_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.cloud_campaigns
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_campaign();

-- Separate from publishing eligibility: restricted creators can sync saves.
CREATE FUNCTION erafield_private.lock_cloud_account(actor_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE account_status text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT status INTO account_status FROM erafield_private.accounts WHERE account_id=actor_id FOR UPDATE;
  IF NOT FOUND OR account_status<>'active' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_INACTIVE'; END IF;
END; $$;
CREATE FUNCTION erafield_private.reserve_cloud_revision(actor_id uuid, campaign_key uuid, request_key uuid,
  base_id uuid, digest text, bytes integer, schema_version integer, game_build text,
  dependency text, scenario_key uuid, scenario_version_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.cloud_revisions%ROWTYPE; used bigint; result uuid; at_time timestamptz;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO old FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.campaign_id,old.base_revision_id,old.save_sha256,old.save_bytes,old.save_schema_version,old.game_version,old.dependency_kind,old.scenario_id,old.scenario_version_id)
      IS DISTINCT FROM ROW(campaign_key,base_id,digest,bytes,schema_version,game_build,dependency,scenario_key,scenario_version_key) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN old.revision_id;
  END IF;
  IF bytes IS NULL OR bytes<1 OR bytes>50000000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_SIZE_LIMIT'; END IF;
  SELECT coalesce(sum(save_bytes),0) INTO used FROM erafield_private.cloud_revisions WHERE owner_id=actor_id;
  IF used+bytes>50000000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_QUOTA_EXCEEDED'; END IF;
  INSERT INTO erafield_private.cloud_campaigns(owner_id,campaign_id) VALUES(actor_id,campaign_key) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=campaign_key FOR UPDATE;
  at_time:=clock_timestamp();
  INSERT INTO erafield_private.cloud_revisions(owner_id,campaign_id,request_id,base_revision_id,save_sha256,save_bytes,save_schema_version,game_version,dependency_kind,scenario_id,scenario_version_id,reserved_at,expires_at)
  VALUES(actor_id,campaign_key,request_key,base_id,digest,bytes,schema_version,game_build,dependency,scenario_key,scenario_version_key,at_time,at_time+interval '30 minutes')
  RETURNING revision_id INTO result;
  RETURN result;
END; $$;

-- Actual byte count/digest must match reservation; receipt arguments are from a
-- future trusted writer, not a client. No authentication or storage adapter yet.
CREATE FUNCTION erafield_private.finalize_cloud_revision(actor_id uuid, revision_key uuid, actual_digest text, actual_bytes integer, validation_digest text, storage_digest text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.cloud_revisions%ROWTYPE; c erafield_private.cloud_campaigns%ROWTYPE;
  old erafield_private.cloud_revision_receipts%ROWTYPE; result text; at_time timestamptz;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  SELECT * INTO r FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND revision_id=revision_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_FOUND'; END IF;
  SELECT * INTO STRICT c FROM erafield_private.cloud_campaigns WHERE owner_id=actor_id AND campaign_id=r.campaign_id FOR UPDATE;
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

ALTER TABLE erafield_private.cloud_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.cloud_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.cloud_revision_receipts ENABLE ROW LEVEL SECURITY;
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
