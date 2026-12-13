-- CP68C: private candidate creator-source identity and exact consent ledger.
-- Trusted QA writer only; not a deployed service, source UUID or rights grant.
BEGIN;
CREATE TABLE erafield_private.creator_sources (
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
 profile_id uuid NOT NULL CHECK(profile_id<>'00000000-0000-0000-0000-000000000000'),
 local_scenario_id text COLLATE "C" NOT NULL CHECK(char_length(local_scenario_id) BETWEEN 1 AND 256 AND local_scenario_id ~ '^[a-z0-9][a-z0-9-]*$' AND local_scenario_id !~ '[^a-z0-9-]' AND local_scenario_id NOT IN('default','modern-day-classic') AND local_scenario_id NOT LIKE 'workshop-%'),
 scenario_id uuid NOT NULL UNIQUE REFERENCES erafield_private.scenarios(scenario_id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,profile_id,local_scenario_id),
 UNIQUE(owner_id,profile_id,local_scenario_id,scenario_id)
);
CREATE TABLE erafield_private.creator_source_attempts (
 reservation_id uuid PRIMARY KEY REFERENCES erafield_private.publication_reservations(reservation_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 profile_id uuid NOT NULL,
 local_scenario_id text COLLATE "C" NOT NULL,
 scenario_id uuid NOT NULL,
 review_id uuid NOT NULL CHECK(review_id<>'00000000-0000-0000-0000-000000000000'),
 review_evidence_sha256 text COLLATE "C" NOT NULL CHECK(review_evidence_sha256 ~ '^[0-9a-f]{64}$' AND char_length(review_evidence_sha256)=64),
 local_projection_sha256 text COLLATE "C" NOT NULL CHECK(local_projection_sha256 ~ '^[0-9a-f]{64}$' AND char_length(local_projection_sha256)=64),
 license_declaration_sha256 text COLLATE "C" NOT NULL CHECK(license_declaration_sha256 ~ '^[0-9a-f]{64}$' AND char_length(license_declaration_sha256)=64),
 license_notice_sha256 text COLLATE "C" NOT NULL CHECK(license_notice_sha256 ~ '^[0-9a-f]{64}$' AND char_length(license_notice_sha256)=64),
 FOREIGN KEY(owner_id,profile_id,local_scenario_id,scenario_id) REFERENCES erafield_private.creator_sources(owner_id,profile_id,local_scenario_id,scenario_id) ON DELETE RESTRICT
);
CREATE INDEX creator_attempt_source ON erafield_private.creator_source_attempts(owner_id,profile_id,local_scenario_id);
CREATE FUNCTION erafield_private.guard_creator_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CREATOR_SOURCE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.scenarios s WHERE s.scenario_id=NEW.scenario_id AND s.owner_id=NEW.owner_id AND s.visibility='draft') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_SOURCE_OWNER_MISMATCH';
 END IF;
 NEW.created_at:=clock_timestamp();
 RETURN NEW;
END; $$;
CREATE FUNCTION erafield_private.guard_creator_source_attempt() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CREATOR_ATTEMPT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.publication_reservations r WHERE r.reservation_id=NEW.reservation_id AND r.owner_id=NEW.owner_id AND r.scenario_id=NEW.scenario_id AND r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_ATTEMPT_RESERVATION_MISMATCH';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER creator_source_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.creator_sources FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_creator_source();
CREATE TRIGGER creator_source_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.creator_source_attempts FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_creator_source_attempt();
ALTER TABLE erafield_private.creator_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.creator_source_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.creator_sources,erafield_private.creator_source_attempts FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.guard_creator_source(),erafield_private.guard_creator_source_attempt() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.creator_sources,erafield_private.creator_source_attempts FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.guard_creator_source(),erafield_private.guard_creator_source_attempt() FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
