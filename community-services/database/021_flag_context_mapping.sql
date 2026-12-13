-- Candidate private context registry, no native mapping writer or automatic
-- application. Keys are supplied ONLY by a future trusted reviewed adapter.
BEGIN;
CREATE TABLE erafield_private.flag_context_mappings(
 mapping_id uuid PRIMARY KEY DEFAULT gen_random_uuid() CHECK(mapping_id<>'00000000-0000-0000-0000-000000000000'),
 scenario_id uuid NOT NULL,
 version_id uuid NOT NULL,
 native_polity_key text COLLATE "C" NOT NULL CHECK(char_length(native_polity_key) BETWEEN 1 AND 256 AND btrim(native_polity_key)=native_polity_key AND native_polity_key !~ '[[:cntrl:]]'),
 government_context_key text COLLATE "C" NOT NULL CHECK(char_length(government_context_key) BETWEEN 2 AND 64 AND government_context_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND government_context_key !~ '[^a-z0-9-]'),
 revision integer NOT NULL CHECK(revision>0),
 subject_id uuid NOT NULL REFERENCES erafield_private.flag_subjects(subject_id),
 government_key text COLLATE "C" NOT NULL CHECK(char_length(government_key) BETWEEN 2 AND 64 AND government_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND government_key !~ '[^a-z0-9-]'),
 enabled boolean NOT NULL,
 review_sha256 text COLLATE "C" NOT NULL CHECK(char_length(review_sha256)=64 AND review_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 UNIQUE(scenario_id,version_id,native_polity_key,government_context_key,revision)
);
CREATE TRIGGER flag_context_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_context_mappings FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
-- Serialize trusted insertions against scenario lifecycle; contiguous revision,
-- no backdated revision or silently resurrected revoked mapping.
CREATE FUNCTION erafield_private.guard_flag_context_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE prior integer;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_ISOLATION_REQUIRED'; END IF;
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=NEW.scenario_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=NEW.scenario_id AND version_id=NEW.version_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_NOT_CURRENT'; END IF;
 SELECT max(revision) INTO prior FROM erafield_private.flag_context_mappings WHERE scenario_id=NEW.scenario_id AND version_id=NEW.version_id AND native_polity_key=NEW.native_polity_key AND government_context_key=NEW.government_context_key;
 IF NEW.revision::bigint<>coalesce(prior,0)::bigint+1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_REVISION_MISMATCH'; END IF;
 NEW.created_at:=clock_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER flag_context_insert BEFORE INSERT ON erafield_private.flag_context_mappings FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_flag_context_insert();
-- Return identifiers and technical metadata only. Contributor prose is not
-- model instructions. This is eligibility retrieval, NOT history verification.
CREATE FUNCTION erafield_private.mapped_flag_candidates(s_id uuid,v_id uuid,m_id uuid,p_key text,g_context text,f_type text,at_year integer,page_limit integer DEFAULT 12)
RETURNS TABLE(flag_id uuid,asset_sha256 text,image_bytes integer,media_type text,width_px integer,height_px integer,valid_from_year integer,valid_to_year integer)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
DECLARE m erafield_private.flag_context_mappings%ROWTYPE;
BEGIN
 IF s_id IS NULL OR v_id IS NULL OR m_id IS NULL OR p_key IS NULL OR char_length(p_key) NOT BETWEEN 1 AND 256 OR g_context IS NULL OR char_length(g_context) NOT BETWEEN 2 AND 64
 OR f_type IS NULL OR f_type NOT IN('national','state','military','naval','governmental','regional','dynastic','institutional','other') OR at_year IS NULL OR at_year NOT BETWEEN 1 AND 9999 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_MAPPED_FLAG_QUERY'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications p WHERE p.scenario_id=s_id AND p.version_id=v_id) THEN RETURN; END IF;
 SELECT x.* INTO m FROM erafield_private.flag_context_mappings x WHERE x.scenario_id=s_id AND x.version_id=v_id AND x.native_polity_key=p_key COLLATE "C" AND x.government_context_key=g_context COLLATE "C" ORDER BY x.revision DESC LIMIT 1;
 IF NOT FOUND OR NOT m.enabled OR m.mapping_id<>m_id THEN RETURN; END IF;
 RETURN QUERY SELECT c.flag_id,c.asset_sha256,c.image_bytes,c.media_type,c.width_px,c.height_px,c.valid_from_year,c.valid_to_year
 FROM erafield_private.flag_selection_candidates(m.subject_id,m.government_key,f_type,at_year,page_limit) c;
END; $$;
ALTER TABLE erafield_private.flag_context_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.flag_context_mappings FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.guard_flag_context_insert(),erafield_private.mapped_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.flag_context_mappings FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.guard_flag_context_insert(),erafield_private.mapped_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
