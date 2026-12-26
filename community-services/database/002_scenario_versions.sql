-- erafield E001: candidate scenario/version persistence. PRIVATE, not deployable.
-- Migration owner only. Future trusted admission writer and quota-aware service
-- procedures must be separately reviewed. No runtime grants or object access.
BEGIN;
CREATE TABLE erafield_private.scenarios (
  scenario_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  visibility text NOT NULL DEFAULT 'draft',
  current_version_id uuid,
  CONSTRAINT scenario_nonzero_id CHECK(scenario_id <> '00000000-0000-0000-0000-000000000000'),
  CONSTRAINT scenario_visibility CHECK(visibility IN ('draft','published','withdrawn','unlisted')),
  CONSTRAINT scenario_pointer_shape CHECK((visibility='draft')=(current_version_id IS NULL))
);
CREATE INDEX scenarios_by_owner ON erafield_private.scenarios(owner_id);

CREATE TABLE erafield_private.scenario_versions (
  version_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES erafield_private.scenarios(scenario_id) ON DELETE RESTRICT,
  ordinal integer NOT NULL CHECK(ordinal>0),
  title text NOT NULL CHECK(pg_catalog.char_length(title) BETWEEN 1 AND 512 AND pg_catalog.btrim(title)<>'' AND title !~ '[[:cntrl:]]'),
  package_sha256 text COLLATE "C" NOT NULL CHECK(package_sha256 ~ '^[0-9a-f]{64}$' AND pg_catalog.char_length(package_sha256)=64),
  package_bytes integer NOT NULL CHECK(package_bytes BETWEEN 1 AND 50000000),
  object_key text COLLATE "C" GENERATED ALWAYS AS ('scenario-packages/' || scenario_id::text || '/' || version_id::text || '/package.zip') STORED,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT version_nonzero_id CHECK(version_id <> '00000000-0000-0000-0000-000000000000'),
  UNIQUE(scenario_id,ordinal),
  UNIQUE(scenario_id,version_id),
  UNIQUE(object_key)
);

-- A record represents a future trusted admission writer's assertion that
-- full validation, rights/policy checks and durable object binding passed.
-- SQL alone cannot verify these facts. Never populate from client input or
-- partial validation receipts. No production writer exists in this increment.
CREATE TABLE erafield_private.scenario_admissions (
  scenario_id uuid NOT NULL,
  version_id uuid PRIMARY KEY,
  validation_receipt_sha256 text COLLATE "C" NOT NULL CHECK(validation_receipt_sha256 ~ '^[0-9a-f]{64}$' AND pg_catalog.char_length(validation_receipt_sha256)=64),
  policy_receipt_sha256 text COLLATE "C" NOT NULL CHECK(policy_receipt_sha256 ~ '^[0-9a-f]{64}$' AND pg_catalog.char_length(policy_receipt_sha256)=64),
  storage_receipt_sha256 text COLLATE "C" NOT NULL CHECK(storage_receipt_sha256 ~ '^[0-9a-f]{64}$' AND pg_catalog.char_length(storage_receipt_sha256)=64),
  admitted_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  UNIQUE(scenario_id,version_id),
  FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_versions(scenario_id,version_id) ON DELETE RESTRICT
);
ALTER TABLE erafield_private.scenarios ADD CONSTRAINT scenario_current_admitted
  FOREIGN KEY(scenario_id,current_version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id) ON DELETE RESTRICT;

CREATE FUNCTION erafield_private.guard_scenario_identity() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.visibility<>'draft' OR NEW.current_version_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_MUST_START_DRAFT';
    END IF;
    NEW.created_at:=pg_catalog.clock_timestamp();
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_RETENTION_REQUIRED';
  END IF;
  IF NEW.scenario_id IS DISTINCT FROM OLD.scenario_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_SCENARIO_IDENTITY';
  END IF;
  IF OLD.visibility='draft' AND NEW.visibility NOT IN ('draft','published') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DRAFT_MUST_BE_PUBLISHED_FIRST';
  END IF;
  -- No restoration/republication flow for withdrawn/unlisted scenarios yet.
  IF OLD.visibility IN ('withdrawn','unlisted') AND
     (NEW.visibility IS DISTINCT FROM OLD.visibility OR NEW.current_version_id IS DISTINCT FROM OLD.current_version_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_REPUBLICATION_UNIMPLEMENTED';
  END IF;
  IF OLD.visibility='published' AND NEW.visibility='draft' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_CANNOT_RETURN_TO_DRAFT';
  END IF;
  IF NEW.current_version_id IS DISTINCT FROM OLD.current_version_id AND OLD.current_version_id IS NOT NULL THEN
    IF NEW.visibility<>'published' OR NOT EXISTS (
      SELECT 1 FROM erafield_private.scenario_versions n
      JOIN erafield_private.scenario_versions o ON o.scenario_id=n.scenario_id
      WHERE n.scenario_id=OLD.scenario_id AND n.version_id=NEW.current_version_id
        AND o.version_id=OLD.current_version_id AND n.ordinal>o.ordinal
    ) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NONFORWARD_VERSION_TRANSITION';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER scenario_identity_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.scenarios
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_scenario_identity();

CREATE FUNCTION erafield_private.guard_scenario_version() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_SCENARIO_VERSION';
  END IF;
  NEW.created_at:=pg_catalog.clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER scenario_version_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.scenario_versions
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_scenario_version();

CREATE FUNCTION erafield_private.guard_scenario_admission() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_ADMISSION_RECEIPT';
  END IF;
  NEW.admitted_at:=pg_catalog.clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER scenario_admission_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.scenario_admissions
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_scenario_admission();

-- OWNER-ONLY prototype transition; actor_id MUST be derived from a future
-- verified server principal. Do not grant execution or use in an HTTP route.
-- Quotas, audit, idempotency/reservation ledger and actual trusted admission
-- writer are mandatory BEFORE any production publication entry point.
CREATE FUNCTION erafield_private.advance_scenario_publication(
  actor_id uuid, target_id uuid, next_id uuid, expected_id uuid
) RETURNS uuid LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
DECLARE
  actor erafield_private.accounts%ROWTYPE;
  target erafield_private.scenarios%ROWTYPE;
  next_ordinal integer;
  prior_ordinal integer;
BEGIN
  SELECT * INTO actor FROM erafield_private.accounts WHERE account_id=actor_id FOR UPDATE;
  IF NOT FOUND OR actor.status<>'active' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_INACTIVE';
  END IF;
  IF actor.publishing_restricted_until IS NOT NULL AND actor.publishing_restricted_until>pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLISHING_RESTRICTED';
  END IF;
  SELECT * INTO target FROM erafield_private.scenarios WHERE scenario_id=target_id FOR UPDATE;
  IF NOT FOUND OR target.owner_id<>actor_id THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NOT_OWNER';
  END IF;
  IF target.visibility NOT IN ('draft','published') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_NOT_PUBLISHABLE';
  END IF;
  IF target.current_version_id IS DISTINCT FROM expected_id THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_PUBLICATION_POINTER';
  END IF;
  SELECT v.ordinal INTO next_ordinal FROM erafield_private.scenario_versions v
    JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
    WHERE v.scenario_id=target_id AND v.version_id=next_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='VERSION_NOT_ADMITTED';
  END IF;
  IF expected_id IS NOT NULL THEN
    SELECT ordinal INTO prior_ordinal FROM erafield_private.scenario_versions WHERE version_id=expected_id;
    IF next_ordinal<=prior_ordinal THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NONFORWARD_VERSION_TRANSITION';
    END IF;
  END IF;
  UPDATE erafield_private.scenarios SET visibility='published',current_version_id=next_id WHERE scenario_id=target_id;
  RETURN next_id;
END;
$$;

ALTER TABLE erafield_private.scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.scenario_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.scenario_admissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
    END IF;
  END LOOP;
END;
$$;
COMMIT;
