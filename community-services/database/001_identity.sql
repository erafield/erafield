-- erafield E001: private identity foundation. Candidate migration; no deployment.
-- Run as dedicated migration owner, never as a public/client-facing role.
-- No provider auth tables, email, password, token or session secrets.
BEGIN;
CREATE SCHEMA erafield_private;
REVOKE ALL ON SCHEMA erafield_private FROM PUBLIC;

CREATE TABLE erafield_private.accounts (
  account_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  username text COLLATE "C" NOT NULL,
  username_key text COLLATE "C" GENERATED ALWAYS AS (pg_catalog.lower(username COLLATE "C")) STORED,
  username_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  role text NOT NULL DEFAULT 'player',
  status text NOT NULL DEFAULT 'active',
  publishing_restricted_until timestamptz,
  CONSTRAINT account_nonzero_id CHECK (account_id <> '00000000-0000-0000-0000-000000000000'),
  CONSTRAINT username_format CHECK (
    pg_catalog.char_length(username) BETWEEN 3 AND 24
    AND username ~ '^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$'
    AND username !~ '[^A-Za-z0-9_]'
  ),
  CONSTRAINT username_reserved CHECK (username_key NOT IN
    ('admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined')),
  CONSTRAINT username_unique UNIQUE (username_key),
  CONSTRAINT account_role CHECK (role IN ('player','moderator','administrator')),
  CONSTRAINT account_status CHECK (status IN ('active','banned','disabled')),
  CONSTRAINT account_created_finite CHECK (pg_catalog.isfinite(created_at)),
  CONSTRAINT account_rename_finite CHECK (username_changed_at IS NULL OR pg_catalog.isfinite(username_changed_at)),
  CONSTRAINT account_restriction_finite CHECK (publishing_restricted_until IS NULL OR pg_catalog.isfinite(publishing_restricted_until))
);

-- A row lock acquired by UPDATE serializes competing renames of the same
-- account. Unique index serializes competing claims on the same canonical name.
-- No caller-supplied timestamp and no session timezone/calendar dependence.
CREATE FUNCTION erafield_private.guard_account_identity()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, erafield_private
AS $$
DECLARE
  now_at timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.username_changed_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='RENAME_TIMESTAMP_SERVER_OWNED';
    END IF;
    IF NEW.role <> 'player' OR NEW.status <> 'active' OR NEW.publishing_restricted_until IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='INVALID_INITIAL_ACCOUNT_STATE';
    END IF;
    NEW.created_at := now_at;
    RETURN NEW;
  END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='IMMUTABLE_ACCOUNT_IDENTITY';
  END IF;
  IF NEW.username_changed_at IS DISTINCT FROM OLD.username_changed_at THEN
    RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='RENAME_TIMESTAMP_SERVER_OWNED';
  END IF;
  IF NEW.username IS DISTINCT FROM OLD.username THEN
    IF OLD.status <> 'active' OR NEW.status <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='ACCOUNT_INACTIVE';
    END IF;
    IF OLD.username_changed_at IS NOT NULL AND now_at < OLD.username_changed_at + interval '720 hours' THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='USERNAME_COOLDOWN';
    END IF;
    NEW.username_changed_at := now_at;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER account_identity_guard BEFORE INSERT OR UPDATE ON erafield_private.accounts
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_account_identity();

CREATE TABLE erafield_private.identity_bindings (
  issuer text COLLATE "C" NOT NULL,
  provider_subject text COLLATE "C" NOT NULL,
  account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
  bound_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY (issuer, provider_subject),
  CONSTRAINT binding_issuer_length CHECK (pg_catalog.char_length(issuer) BETWEEN 1 AND 2048 AND issuer !~ '[[:cntrl:]]' AND pg_catalog.btrim(issuer) = issuer),
  CONSTRAINT binding_subject_length CHECK (pg_catalog.char_length(provider_subject) BETWEEN 1 AND 512 AND provider_subject !~ '[[:cntrl:]]' AND pg_catalog.btrim(provider_subject) = provider_subject),
  CONSTRAINT binding_timestamp_finite CHECK (pg_catalog.isfinite(bound_at))
);
CREATE INDEX identity_bindings_by_account ON erafield_private.identity_bindings(account_id);

-- Binding creation/deletion will require explicit verified provider workflows.
-- An UPDATE must never silently move a verified provider identity to another user.
CREATE FUNCTION erafield_private.guard_identity_binding()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, erafield_private
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.bound_at := pg_catalog.clock_timestamp();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='IMMUTABLE_IDENTITY_BINDING';
END;
$$;
CREATE TRIGGER identity_binding_guard BEFORE INSERT OR UPDATE ON erafield_private.identity_bindings
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_identity_binding();

-- No policies or client-facing grants yet. Owner/privileged maintenance is a
-- distinct trust boundary; RLS does not constrain a superuser/BYPASSRLS role.
ALTER TABLE erafield_private.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.identity_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA erafield_private REVOKE ALL ON TABLES FROM PUBLIC;
-- Function EXECUTE is globally granted to PUBLIC by default; per-schema
-- REVOKE cannot remove a global default. Explicit REVOKE above for current
-- functions; future migrations MUST explicitly revoke each new function.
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
