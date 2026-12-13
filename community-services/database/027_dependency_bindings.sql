-- Exact diagnostic dependency binding. Not a publication admission.
BEGIN;
CREATE TABLE erafield_private.runtime_default_profiles(
 profile_sha256 text COLLATE "C" PRIMARY KEY CHECK(char_length(profile_sha256)=64 AND profile_sha256 ~ '^[a-f0-9]{64}$'),
 profile_json text NOT NULL CHECK(octet_length(profile_json) BETWEEN 1 AND 32768),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(profile_sha256=encode(sha256(convert_to(profile_json,'UTF8')),'hex')),
 CHECK((profile_json::jsonb->>'schema') IS NOT DISTINCT FROM 'erafield-runtime-default-profile/1'),
 CHECK((profile_json::jsonb->>'target') IS NOT DISTINCT FROM 'desktop-nondefault-import')
);
CREATE TABLE erafield_private.scenario_dependency_bindings(
 binding_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scenario_id uuid NOT NULL,
 version_id uuid NOT NULL UNIQUE,
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 profile_sha256 text COLLATE "C" NOT NULL REFERENCES erafield_private.runtime_default_profiles(profile_sha256),
 package_sha256 text COLLATE "C" NOT NULL CHECK(char_length(package_sha256)=64 AND package_sha256 ~ '^[a-f0-9]{64}$'),
 package_bytes integer NOT NULL CHECK(package_bytes BETWEEN 1 AND 50000000),
 plan_sha256 text COLLATE "C" NOT NULL CHECK(char_length(plan_sha256)=64 AND plan_sha256 ~ '^[a-f0-9]{64}$'),
 plan_json text NOT NULL CHECK(octet_length(plan_json) BETWEEN 1 AND 131072),
 asset_digests text[] NOT NULL CHECK(cardinality(asset_digests)<=77),
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_versions(scenario_id,version_id),
 CHECK(plan_sha256=encode(sha256(convert_to(plan_json,'UTF8')),'hex'))
);
CREATE INDEX dependency_binding_digests ON erafield_private.scenario_dependency_bindings USING gin(asset_digests);
CREATE TRIGGER runtime_profile_immutable BEFORE UPDATE OR DELETE ON erafield_private.runtime_default_profiles FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER dependency_binding_immutable BEFORE UPDATE OR DELETE ON erafield_private.scenario_dependency_bindings FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();

-- Trusted caller MUST re-inspect actual archive and local bytes; SQL cannot
-- prove that a digest assertion came from a file, or exhaust native references.
CREATE FUNCTION erafield_private.record_scenario_dependency_binding(actor_key uuid,scenario_key uuid,version_key uuid,profile_key text,plan_key text,plan_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE v erafield_private.scenario_versions%ROWTYPE; old erafield_private.scenario_dependency_bindings%ROWTYPE;
 profile jsonb; p jsonb; d jsonb; rule jsonb; t jsonb; a jsonb; r record; digests text[]:=ARRAY[]::text[]; asset_key text; result uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=scenario_key AND owner_id=actor_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_SCENARIO_NOT_OWNED'; END IF;
 SELECT * INTO v FROM erafield_private.scenario_versions WHERE scenario_id=scenario_key AND version_id=version_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_VERSION_NOT_FOUND'; END IF;
 SELECT profile_json::jsonb INTO profile FROM erafield_private.runtime_default_profiles WHERE profile_sha256=profile_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_PROFILE_NOT_REGISTERED'; END IF;
 IF plan_text IS NULL OR octet_length(plan_text) NOT BETWEEN 1 AND 131072 OR plan_key IS DISTINCT FROM encode(sha256(convert_to(plan_text,'UTF8')),'hex') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_PLAN_DIGEST_MISMATCH'; END IF;
 p:=plan_text::jsonb;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_PLAN'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p))<>10
 OR p->>'schema' IS DISTINCT FROM 'erafield-runtime-dependency-plan/1'
 OR p->>'packageSha256' IS DISTINCT FROM v.package_sha256 OR p->'packageBytes' IS DISTINCT FROM to_jsonb(v.package_bytes)
 OR p->>'profileSha256' IS DISTINCT FROM profile_key OR p->'declaredReferencesByteChecked' IS DISTINCT FROM 'true'::jsonb
 OR p->'dependenciesVerified' IS DISTINCT FROM 'false'::jsonb OR p->'admissionAllowed' IS DISTINCT FROM 'false'::jsonb
 OR p->'unsupported' IS DISTINCT FROM '[]'::jsonb OR jsonb_typeof(p->'defaults') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'tiled') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_PLAN'; END IF;
 IF jsonb_array_length(p->'defaults')>13 OR jsonb_array_length(p->'tiled')>64 OR
 (SELECT count(DISTINCT e->>'slot') FROM jsonb_array_elements(p->'defaults') e)<>jsonb_array_length(p->'defaults') OR
 (SELECT count(DISTINCT e->'requirement'->>'slot') FROM jsonb_array_elements(p->'tiled') e)<>jsonb_array_length(p->'tiled')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_PLAN'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p->'defaults') LOOP
  rule:=profile->'slots'->(d->>'slot');a:=d->'asset';
  IF rule IS NULL OR d->>'rule' IS DISTINCT FROM rule->>'kind' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_DEFAULT_MISMATCH'; END IF;
  IF rule->>'kind'='absent-override' THEN
   IF d->>'status' IS DISTINCT FROM 'absent-override' OR a IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_DEFAULT_MISMATCH'; END IF;
  ELSE
   IF d->>'status' IS DISTINCT FROM 'byte-match' OR a->>'status' IS DISTINCT FROM 'byte-match' OR a->>'sha256' IS DISTINCT FROM rule->>'sha256'
   OR a->'bytes' IS DISTINCT FROM rule->'bytes' OR a->>'kind' IS DISTINCT FROM rule->>'kind'
   OR a->>'formatCheck' IS DISTINCT FROM (CASE rule->>'kind' WHEN 'pmtiles' THEN 'pmtiles-v3-header-only' WHEN 'palette-json' THEN 'rgb-json-shape' WHEN 'regions-geojson' THEN 'geojson-bytes-only' ELSE 'unsupported' END)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_DEFAULT_MISMATCH'; END IF;
   digests:=array_append(digests,a->>'sha256');
  END IF;
 END LOOP;
 FOR t IN SELECT value FROM jsonb_array_elements(p->'tiled') LOOP
  a:=t->'asset';
  IF t->>'status' IS DISTINCT FROM 'byte-match' OR a->>'status' IS DISTINCT FROM 'byte-match' OR a->>'kind' IS DISTINCT FROM 'tiled-map' OR a->>'formatCheck' IS DISTINCT FROM 'pmtiles-v3-header-only'
  OR a->>'sha256' IS DISTINCT FROM t->'registry'->>'sha256' OR a->'bytes' IS DISTINCT FROM t->'registry'->'bytes' OR a->>'sha256' IS NULL
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_TILED_MISMATCH'; END IF;
  digests:=array_append(digests,a->>'sha256');
 END LOOP;
 IF EXISTS(SELECT 1 FROM unnest(digests) x WHERE x IS NULL OR char_length(x)<>64 OR x !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_PLAN'; END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),ARRAY[]::text[]) INTO digests FROM unnest(digests) x;
 -- Existing asset row lock fences concurrent FK revocation inserts.
 -- A separate status read still checks revocations after the binding commits.
 PERFORM 1 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY(digests) ORDER BY asset_sha256 FOR UPDATE;
 IF EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations WHERE asset_sha256=ANY(digests)) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_REVOKED'; END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(p->'tiled') LOOP
  IF t->'requirement'->>'kind'='named' THEN
   SELECT * INTO r FROM erafield_private.resolve_tiled_dependency(t->'requirement'->>'id',(t->'requirement'->>'version')::bigint,NULL);
  ELSIF t->'requirement'->>'kind'='hash' THEN
   SELECT * INTO r FROM erafield_private.resolve_tiled_dependency(NULL,NULL,t->'requirement'->>'sha256');
  ELSE RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DEPENDENCY_SELECTOR'; END IF;
  IF NOT FOUND OR t->'registry' IS DISTINCT FROM jsonb_build_object('sha256',r.asset_sha256,'bytes',r.asset_bytes,'technicalSha256',r.technical_sha256,'policySha256',r.policy_sha256,'storageSha256',r.storage_sha256)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_REGISTRY_CHANGED'; END IF;
 END LOOP;
 SELECT * INTO old FROM erafield_private.scenario_dependency_bindings WHERE version_id=version_key;
 IF FOUND THEN
  IF ROW(old.scenario_id,old.owner_id,old.profile_sha256,old.package_sha256,old.package_bytes,old.plan_sha256,old.plan_json,old.asset_digests)
  IS DISTINCT FROM ROW(scenario_key,actor_key,profile_key,v.package_sha256,v.package_bytes,plan_key,plan_text,digests)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DEPENDENCY_BINDING_CONFLICT'; END IF;
  RETURN old.binding_id;
 END IF;
 INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests)
 VALUES(scenario_key,version_key,actor_key,profile_key,v.package_sha256,v.package_bytes,plan_key,plan_text,digests) RETURNING binding_id INTO result;
 RETURN result;
END; $$;
CREATE FUNCTION erafield_private.scenario_dependency_binding_status(scenario_key uuid,version_key uuid)
RETURNS TABLE(binding_id uuid,profile_sha256 text,plan_sha256 text,status text)
LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT b.binding_id,b.profile_sha256,b.plan_sha256,CASE WHEN EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=ANY(b.asset_digests)) THEN 'revoked-dependency' ELSE 'diagnostic-bound' END
 FROM erafield_private.scenario_dependency_bindings b WHERE b.scenario_id=scenario_key AND b.version_id=version_key;
$$;
ALTER TABLE erafield_private.runtime_default_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.scenario_dependency_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.runtime_default_profiles,erafield_private.scenario_dependency_bindings FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.record_scenario_dependency_binding(uuid,uuid,uuid,text,text,text),erafield_private.scenario_dependency_binding_status(uuid,uuid) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.runtime_default_profiles,erafield_private.scenario_dependency_bindings FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.record_scenario_dependency_binding(uuid,uuid,uuid,text,text,text),erafield_private.scenario_dependency_binding_status(uuid,uuid) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
