-- erafield E001: candidate classification and private bookmarks.
-- Version-scoped immutable metadata; taxonomy and limits provisional.
BEGIN;
CREATE TABLE erafield_private.workshop_classifications (
  version_id uuid PRIMARY KEY,
  scenario_id uuid NOT NULL,
  categories text[] NOT NULL,
  tags text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_versions(scenario_id,version_id) ON DELETE RESTRICT,
  CHECK(cardinality(categories) BETWEEN 1 AND 4),
  CHECK(cardinality(tags) BETWEEN 0 AND 10)
);
CREATE FUNCTION erafield_private.guard_workshop_classification() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE item text;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLASSIFICATION'; END IF;
  IF array_ndims(NEW.categories) IS DISTINCT FROM 1 OR coalesce(array_ndims(NEW.tags),1)<>1
    OR array_lower(NEW.categories,1) IS DISTINCT FROM 1 OR coalesce(array_lower(NEW.tags,1),1)<>1 THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CLASSIFICATION_ARRAY';
  END IF;
  FOREACH item IN ARRAY NEW.categories LOOP
    IF item IS NULL OR item NOT IN ('historical','alternate-history','fictional','modern-day') THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATEGORY';
    END IF;
  END LOOP;
  FOREACH item IN ARRAY NEW.tags LOOP
    IF item IS NULL OR char_length(item) NOT BETWEEN 2 AND 32
       OR item COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR item COLLATE "C" ~ '[^a-z0-9-]' THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_TAG';
    END IF;
  END LOOP;
  IF cardinality(NEW.categories)<>(SELECT count(DISTINCT x COLLATE "C") FROM unnest(NEW.categories) x)
    OR cardinality(NEW.tags)<>(SELECT count(DISTINCT x COLLATE "C") FROM unnest(NEW.tags) x) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DUPLICATE_CLASSIFICATION';
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.scenario_admissions WHERE version_id=NEW.version_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLASSIFICATION_ALREADY_ADMITTED';
  END IF;
  NEW.categories:=ARRAY(SELECT x FROM unnest(NEW.categories) x ORDER BY x COLLATE "C");
  NEW.tags:=ARRAY(SELECT x FROM unnest(NEW.tags) x ORDER BY x COLLATE "C");
  NEW.created_at:=clock_timestamp();
  RETURN NEW;
END; $$;
CREATE TRIGGER workshop_classification_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.workshop_classifications
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_workshop_classification();
CREATE INDEX workshop_classification_categories ON erafield_private.workshop_classifications USING gin(categories);
CREATE INDEX workshop_classification_tags ON erafield_private.workshop_classifications USING gin(tags);

CREATE FUNCTION erafield_private.stage_workshop_classification(actor_id uuid,target_id uuid,target_version uuid,category_keys text[],tag_keys text[])
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE owner uuid; old erafield_private.workshop_classifications%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_publishing_account(actor_id,true);
  SELECT owner_id INTO owner FROM erafield_private.scenarios WHERE scenario_id=target_id AND visibility IN ('draft','published') FOR UPDATE;
  IF NOT FOUND OR owner<>actor_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLASSIFICATION_NOT_OWNER_OR_UNAVAILABLE'; END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.scenario_versions WHERE scenario_id=target_id AND version_id=target_version) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='VERSION_NOT_FOUND';
  END IF;
  -- Validate new arrays before normalizing; no silent normalization of malformed inputs.
  IF category_keys IS NULL OR tag_keys IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CLASSIFICATION_ARRAY'; END IF;
  SELECT * INTO old FROM erafield_private.workshop_classifications WHERE version_id=target_version;
  IF FOUND THEN
    IF old.categories IS DISTINCT FROM ARRAY(SELECT x FROM unnest(category_keys) x ORDER BY x COLLATE "C")
      OR old.tags IS DISTINCT FROM ARRAY(SELECT x FROM unnest(tag_keys) x ORDER BY x COLLATE "C")
      OR array_ndims(category_keys) IS DISTINCT FROM 1 OR coalesce(array_ndims(tag_keys),1)<>1
      OR array_lower(category_keys,1) IS DISTINCT FROM 1 OR coalesce(array_lower(tag_keys,1),1)<>1 THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLASSIFICATION';
    END IF;
    RETURN target_version;
  END IF;
  INSERT INTO erafield_private.workshop_classifications(version_id,scenario_id,categories,tags)
    VALUES(target_version,target_id,category_keys,tag_keys);
  RETURN target_version;
END; $$;

CREATE TABLE erafield_private.workshop_bookmarks (
  account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
  scenario_id uuid NOT NULL REFERENCES erafield_private.scenarios(scenario_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(account_id,scenario_id)
);
CREATE FUNCTION erafield_private.set_workshop_bookmark(actor_id uuid,target_id uuid,enabled boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF enabled IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BOOKMARK_STATE'; END IF;
  -- Removing one's bookmark remains possible after unlisting.
  IF NOT enabled THEN
    DELETE FROM erafield_private.workshop_bookmarks WHERE account_id=actor_id AND scenario_id=target_id;
    RETURN false;
  END IF;
  PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=target_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=target_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_NOT_PUBLIC';
  END IF;
  INSERT INTO erafield_private.workshop_bookmarks(account_id,scenario_id) VALUES(actor_id,target_id) ON CONFLICT DO NOTHING;
  RETURN true;
END; $$;

-- Existing catalogue contract preserved for earlier callers; new explicit
-- projection adds classification of the current finalized version only.
CREATE VIEW erafield_private.workshop_classified_catalogue AS
SELECT c.*,coalesce(m.categories,ARRAY[]::text[]) AS categories,coalesce(m.tags,ARRAY[]::text[]) AS tags
FROM erafield_private.workshop_catalogue c
LEFT JOIN erafield_private.workshop_classifications m ON m.scenario_id=c.scenario_id AND m.version_id=c.version_id;

CREATE FUNCTION erafield_private.search_workshop(sort_key text,search_text text DEFAULT '',category_key text DEFAULT NULL,tag_key text DEFAULT NULL,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF sort_key IS NULL OR sort_key NOT IN('new','updated','top_rated','trending','most_downloaded')
    OR search_text IS NULL OR char_length(search_text)>128 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50
    OR (category_key IS NOT NULL AND category_key NOT IN('historical','alternate-history','fictional','modern-day'))
    OR (tag_key IS NOT NULL AND (char_length(tag_key) NOT BETWEEN 2 AND 32 OR tag_key COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR tag_key COLLATE "C" ~ '[^a-z0-9-]')) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';
  END IF;
  RETURN QUERY SELECT c.* FROM erafield_private.workshop_classified_catalogue c
    WHERE (search_text='' OR strpos(lower(c.title),lower(search_text))>0 OR strpos(lower(c.creator_username),lower(search_text))>0
      OR EXISTS(SELECT 1 FROM unnest(c.tags) t WHERE strpos(t,lower(search_text))>0))
      AND (category_key IS NULL OR category_key=ANY(c.categories))
      AND (tag_key IS NULL OR tag_key=ANY(c.tags))
      AND (sort_key<>'top_rated' OR c.rating_count>0)
      AND (sort_key<>'trending' OR c.trending_download_accounts>0)
      AND (sort_key<>'most_downloaded' OR c.verified_download_accounts>0)
    ORDER BY
      CASE WHEN sort_key='top_rated' THEN c.weighted_rating END DESC NULLS LAST,
      CASE WHEN sort_key='top_rated' THEN c.rating_count END DESC NULLS LAST,
      CASE WHEN sort_key='trending' THEN c.trending_download_accounts END DESC NULLS LAST,
      CASE WHEN sort_key='most_downloaded' THEN c.verified_download_accounts END DESC NULLS LAST,
      CASE WHEN sort_key='updated' THEN c.updated_at END DESC NULLS LAST,
      c.first_published_at DESC,c.scenario_id
    LIMIT page_limit;
END; $$;

CREATE FUNCTION erafield_private.list_workshop_bookmarks(actor_id uuid,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_id);
  IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY'; END IF;
  RETURN QUERY SELECT c.* FROM erafield_private.workshop_bookmarks b
    JOIN erafield_private.workshop_classified_catalogue c USING(scenario_id)
    WHERE b.account_id=actor_id ORDER BY b.created_at DESC,b.scenario_id LIMIT page_limit;
END; $$;

ALTER TABLE erafield_private.workshop_classifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.workshop_bookmarks ENABLE ROW LEVEL SECURITY;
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
