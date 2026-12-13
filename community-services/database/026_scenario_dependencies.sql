-- Private immutable resource registry; no acquisition or provider grants.
-- A trusted approval receipt is an assertion, not proof of actual bytes/rights.
BEGIN;
CREATE TABLE erafield_private.scenario_dependency_assets(
 asset_sha256 text COLLATE "C" PRIMARY KEY CHECK(char_length(asset_sha256)=64 AND asset_sha256 ~ '^[a-f0-9]{64}$'),
 asset_kind text NOT NULL CHECK(asset_kind='tiled-map'),
 asset_bytes bigint NOT NULL CHECK(asset_bytes BETWEEN 1 AND 10000000000),
 technical_sha256 text COLLATE "C" NOT NULL CHECK(char_length(technical_sha256)=64 AND technical_sha256 ~ '^[a-f0-9]{64}$'),
 policy_sha256 text COLLATE "C" NOT NULL CHECK(char_length(policy_sha256)=64 AND policy_sha256 ~ '^[a-f0-9]{64}$'),
 storage_sha256 text COLLATE "C" NOT NULL CHECK(char_length(storage_sha256)=64 AND storage_sha256 ~ '^[a-f0-9]{64}$'),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.scenario_tiled_names(
 map_key text COLLATE "C" NOT NULL CHECK(char_length(map_key) BETWEEN 1 AND 64 AND map_key ~ '^[a-z0-9][a-z0-9-]*$' AND map_key !~ '[^a-z0-9-]'),
 map_version bigint NOT NULL CHECK(map_version BETWEEN 1 AND 9007199254740991),
 asset_sha256 text COLLATE "C" NOT NULL REFERENCES erafield_private.scenario_dependency_assets(asset_sha256),
 PRIMARY KEY(map_key,map_version)
);
CREATE TABLE erafield_private.scenario_dependency_revocations(
 asset_sha256 text COLLATE "C" PRIMARY KEY REFERENCES erafield_private.scenario_dependency_assets(asset_sha256),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 evidence_sha256 text COLLATE "C" NOT NULL CHECK(char_length(evidence_sha256)=64 AND evidence_sha256 ~ '^[a-f0-9]{64}$'),
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER dependency_assets_immutable BEFORE UPDATE OR DELETE ON erafield_private.scenario_dependency_assets FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER dependency_names_immutable BEFORE UPDATE OR DELETE ON erafield_private.scenario_tiled_names FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER dependency_revocations_immutable BEFORE UPDATE OR DELETE ON erafield_private.scenario_dependency_revocations FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
-- Exact either/or selector. No latest version, URL, alias normalization or
-- fallback. Registry presence says nothing about current object availability.
CREATE FUNCTION erafield_private.resolve_tiled_dependency(name_key text,version_key bigint,hash_key text)
RETURNS TABLE(asset_sha256 text,asset_kind text,asset_bytes bigint,technical_sha256 text,policy_sha256 text,storage_sha256 text)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF NOT coalesce((name_key IS NOT NULL AND char_length(name_key) BETWEEN 1 AND 64 AND name_key ~ '^[a-z0-9][a-z0-9-]*$' AND name_key !~ '[^a-z0-9-]' AND version_key BETWEEN 1 AND 9007199254740991 AND hash_key IS NULL)
 OR (name_key IS NULL AND version_key IS NULL AND hash_key IS NOT NULL AND char_length(hash_key)=64 AND hash_key ~ '^[a-f0-9]{64}$'),false)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_SELECTOR'; END IF;
 RETURN QUERY SELECT a.asset_sha256,a.asset_kind,a.asset_bytes,a.technical_sha256,a.policy_sha256,a.storage_sha256
 FROM erafield_private.scenario_dependency_assets a
 WHERE a.asset_kind='tiled-map' AND a.asset_sha256=CASE WHEN hash_key IS NOT NULL THEN hash_key COLLATE "C" ELSE
 (SELECT n.asset_sha256 FROM erafield_private.scenario_tiled_names n WHERE n.map_key=name_key COLLATE "C" AND n.map_version=version_key) END
 AND NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=a.asset_sha256);
END; $$;
ALTER TABLE erafield_private.scenario_dependency_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.scenario_tiled_names ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.scenario_dependency_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.scenario_dependency_assets,erafield_private.scenario_tiled_names,erafield_private.scenario_dependency_revocations FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.resolve_tiled_dependency(text,bigint,text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.scenario_dependency_assets,erafield_private.scenario_tiled_names,erafield_private.scenario_dependency_revocations FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.resolve_tiled_dependency(text,bigint,text) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
