-- Candidate flag metadata registry. No image bytes, real admission or grants.
BEGIN;
-- Curated service identity, NOT a native campaign polity key or ISO code.
CREATE TABLE erafield_private.flag_subjects (
 subject_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject_key text COLLATE "C" UNIQUE NOT NULL CHECK(char_length(subject_key) BETWEEN 2 AND 80 AND subject_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND subject_key !~ '[^a-z0-9-]'),
 display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 160 AND btrim(display_name)<>'' AND display_name !~ '[[:cntrl:]]'),
 subject_kind text NOT NULL CHECK(subject_kind IN ('polity','institution','region','fictional'))
);
CREATE TABLE erafield_private.flag_assets (
 asset_sha256 text COLLATE "C" PRIMARY KEY CHECK(char_length(asset_sha256)=64 AND asset_sha256 ~ '^[a-f0-9]{64}$'),
 image_bytes integer NOT NULL CHECK(image_bytes BETWEEN 1 AND 2000000),
 media_type text NOT NULL CHECK(media_type IN ('image/png','image/webp')),
 width_px integer NOT NULL CHECK(width_px BETWEEN 1 AND 4096),
 height_px integer NOT NULL CHECK(height_px BETWEEN 1 AND 4096),
 object_key text COLLATE "C" GENERATED ALWAYS AS ('flag-assets/'||asset_sha256) STORED,
 validation_sha256 text COLLATE "C" NOT NULL CHECK(char_length(validation_sha256)=64 AND validation_sha256 ~ '^[a-f0-9]{64}$'),
 storage_sha256 text COLLATE "C" NOT NULL CHECK(char_length(storage_sha256)=64 AND storage_sha256 ~ '^[a-f0-9]{64}$'),
 CHECK(width_px::bigint*height_px<=8000000)
);
-- Immutable contributor metadata. Same image may have different legitimate
-- associations; image deduplication never merges metadata or copyright claims.
CREATE TABLE erafield_private.community_flags (
 flag_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 subject_id uuid NOT NULL REFERENCES erafield_private.flag_subjects(subject_id),
 asset_sha256 text COLLATE "C" NOT NULL REFERENCES erafield_private.flag_assets(asset_sha256),
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160 AND btrim(title)<>'' AND title !~ '[[:cntrl:]]'),
 classification text NOT NULL CHECK(classification IN ('historical','contemporary','alternate-history','fictional')),
 flag_type text NOT NULL CHECK(flag_type IN ('national','state','military','naval','governmental','regional','dynastic','institutional','other')),
 government_key text COLLATE "C" CHECK(char_length(government_key) BETWEEN 2 AND 64 AND government_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND government_key !~ '[^a-z0-9-]'),
 valid_from_year integer CHECK(valid_from_year BETWEEN 1 AND 9999),
 valid_to_year integer CHECK(valid_to_year BETWEEN 1 AND 9999),
 tags text[] NOT NULL CHECK(cardinality(tags) BETWEEN 3 AND 12),
 attribution text NOT NULL CHECK(char_length(attribution) BETWEEN 1 AND 1000 AND btrim(attribution)<>'' AND attribution !~ '[[:cntrl:]]'),
 source_reference text NOT NULL CHECK(char_length(source_reference) BETWEEN 1 AND 1000 AND btrim(source_reference)<>'' AND source_reference !~ '[[:cntrl:]]'),
 license_reference text NOT NULL CHECK(char_length(license_reference) BETWEEN 1 AND 200 AND btrim(license_reference)<>'' AND license_reference !~ '[[:cntrl:]]'),
 policy_sha256 text COLLATE "C" NOT NULL CHECK(char_length(policy_sha256)=64 AND policy_sha256 ~ '^[a-f0-9]{64}$'),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(owner_id,request_id),
 CHECK(valid_from_year IS NULL OR valid_to_year IS NULL OR valid_from_year<=valid_to_year)
);
CREATE TABLE erafield_private.flag_unlistings (
 flag_id uuid PRIMARY KEY REFERENCES erafield_private.community_flags(flag_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 unlisted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_flags_subject ON erafield_private.community_flags(subject_id,classification,flag_type,government_key);
CREATE INDEX community_flags_owner ON erafield_private.community_flags(owner_id);
CREATE INDEX community_flags_tags ON erafield_private.community_flags USING gin(tags);
CREATE FUNCTION erafield_private.guard_flag_metadata() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE item text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_FLAG_METADATA'; END IF;
 IF array_ndims(NEW.tags) IS DISTINCT FROM 1 OR array_lower(NEW.tags,1) IS DISTINCT FROM 1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_TAGS'; END IF;
 FOREACH item IN ARRAY NEW.tags LOOP
  IF item IS NULL OR char_length(item) NOT BETWEEN 2 AND 32 OR item COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR item COLLATE "C" ~ '[^a-z0-9-]' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_TAGS'; END IF;
 END LOOP;
 IF cardinality(NEW.tags)<>(SELECT count(DISTINCT x COLLATE "C") FROM unnest(NEW.tags) x) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DUPLICATE_FLAG_TAGS'; END IF;
 NEW.tags:=ARRAY(SELECT x FROM unnest(NEW.tags) x ORDER BY x COLLATE "C");
 NEW.published_at:=clock_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER flag_metadata_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.community_flags FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_flag_metadata();
CREATE TRIGGER flag_asset_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_assets FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_subject_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_subjects FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_unlisting_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_unlistings FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();

-- Trusted admission adapter only. Asset and policy digest assertions not
-- evidence by themselves. No real writer or upload authority yet.
CREATE FUNCTION erafield_private.publish_community_flag(actor_key uuid,request_key uuid,subject_key uuid,
 asset_digest text,flag_title text,class_key text,type_key text,gov_key text,from_year integer,to_year integer,
 tag_keys text[],credit text,source_ref text,license_ref text,policy_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.community_flags%ROWTYPE; result uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 IF tag_keys IS NULL OR array_ndims(tag_keys) IS DISTINCT FROM 1 OR array_lower(tag_keys,1) IS DISTINCT FROM 1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_TAGS'; END IF;
 SELECT * INTO old FROM erafield_private.community_flags WHERE owner_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.subject_id,old.asset_sha256,old.title,old.classification,old.flag_type,old.government_key,old.valid_from_year,old.valid_to_year,old.tags,old.attribution,old.source_reference,old.license_reference,old.policy_sha256)
   IS DISTINCT FROM ROW(subject_key,asset_digest,flag_title,class_key,type_key,gov_key,from_year,to_year,ARRAY(SELECT x FROM unnest(tag_keys) x ORDER BY x COLLATE "C"),credit,source_ref,license_ref,policy_digest) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.flag_id;
 END IF;
 -- Provisional metadata cap; separate physical upload/retention quotas unresolved.
 IF (SELECT count(*) FROM erafield_private.community_flags WHERE owner_id=actor_key)>=100 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_METADATA_LIMIT'; END IF;
 INSERT INTO erafield_private.community_flags(owner_id,request_id,subject_id,asset_sha256,title,classification,flag_type,government_key,valid_from_year,valid_to_year,tags,attribution,source_reference,license_reference,policy_sha256)
 VALUES(actor_key,request_key,subject_key,asset_digest,flag_title,class_key,type_key,gov_key,from_year,to_year,tag_keys,credit,source_ref,license_ref,policy_digest) RETURNING flag_id INTO result;
 RETURN result;
END; $$;

CREATE VIEW erafield_private.flag_catalogue AS
SELECT f.flag_id,f.owner_id,a.username AS creator_username,f.subject_id,s.subject_key,s.display_name AS subject_name,s.subject_kind,
 f.title,f.classification,f.flag_type,f.government_key,f.valid_from_year,f.valid_to_year,f.tags,f.attribution,f.source_reference,f.license_reference,
 b.asset_sha256,b.image_bytes,b.media_type,b.width_px,b.height_px,f.published_at
FROM erafield_private.community_flags f JOIN erafield_private.accounts a ON a.account_id=f.owner_id
 JOIN erafield_private.flag_subjects s USING(subject_id) JOIN erafield_private.flag_assets b USING(asset_sha256)
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=f.flag_id);
CREATE FUNCTION erafield_private.search_flags(term text DEFAULT '',subject_filter uuid DEFAULT NULL,class_filter text DEFAULT NULL,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.flag_catalogue LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF term IS NULL OR char_length(term)>128 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50
 OR (class_filter IS NOT NULL AND class_filter NOT IN('historical','contemporary','alternate-history','fictional')) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_QUERY'; END IF;
 RETURN QUERY SELECT c.* FROM erafield_private.flag_catalogue c
 WHERE (subject_filter IS NULL OR c.subject_id=subject_filter) AND (class_filter IS NULL OR c.classification=class_filter)
 AND (term='' OR strpos(lower(c.title),lower(term))>0 OR strpos(lower(c.subject_name),lower(term))>0 OR EXISTS(SELECT 1 FROM unnest(c.tags) t WHERE strpos(t,lower(term))>0))
 ORDER BY c.published_at DESC,c.flag_id LIMIT page_limit;
END; $$;
-- Conservative candidate retrieval ONLY. Exact service subject, government,
-- type and known inclusive CE-year interval. No fuzzy fallback, no write.
CREATE FUNCTION erafield_private.flag_selection_candidates(subject_filter uuid,gov_filter text,type_filter text,at_year integer,page_limit integer DEFAULT 12)
RETURNS SETOF erafield_private.flag_catalogue LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF subject_filter IS NULL OR gov_filter IS NULL OR char_length(gov_filter) NOT BETWEEN 2 AND 64 OR gov_filter COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR gov_filter COLLATE "C" ~ '[^a-z0-9-]'
 OR type_filter IS NULL OR type_filter NOT IN('national','state','military','naval','governmental','regional','dynastic','institutional','other')
 OR at_year IS NULL OR at_year NOT BETWEEN 1 AND 9999 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_SELECTION_QUERY'; END IF;
 RETURN QUERY SELECT c.* FROM erafield_private.flag_catalogue c WHERE c.subject_id=subject_filter AND c.government_key=gov_filter AND c.flag_type=type_filter
 AND c.subject_kind<>'fictional' AND c.classification IN('historical','contemporary') AND c.valid_from_year<=at_year AND c.valid_to_year>=at_year
 ORDER BY (c.valid_to_year-c.valid_from_year),c.flag_id LIMIT page_limit;
END; $$;
ALTER TABLE erafield_private.flag_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.community_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_unlistings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
