-- CP49: opt-in distribution projections, not a production release grant.
BEGIN;
CREATE VIEW erafield_private.workshop_distributable_publications AS
 SELECT p.* FROM erafield_private.workshop_publications p
 JOIN erafield_private.scenario_dependency_bindings b USING(scenario_id,version_id)
 WHERE NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=ANY(b.asset_digests));

CREATE VIEW erafield_private.workshop_distributable_catalogue AS
 SELECT c.* FROM erafield_private.workshop_classified_catalogue c
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id);

CREATE VIEW erafield_private.workshop_distributable_featured AS
 SELECT f.* FROM erafield_private.workshop_featured f
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id);

-- Same literal filters, sort semantics and hard limits as migration 008.
-- Apply the visibility predicate BEFORE sorting/limit. Legacy reads retained.
CREATE FUNCTION erafield_private.search_distributable_workshop(sort_key text,search_text text DEFAULT '',category_key text DEFAULT NULL,tag_key text DEFAULT NULL,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF sort_key IS NULL OR sort_key NOT IN('new','updated','top_rated','trending','most_downloaded')
  OR search_text IS NULL OR char_length(search_text)>128 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50
  OR (category_key IS NOT NULL AND category_key NOT IN('historical','alternate-history','fictional','modern-day'))
  OR (tag_key IS NOT NULL AND (char_length(tag_key) NOT BETWEEN 2 AND 32 OR tag_key COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR tag_key COLLATE "C" ~ '[^a-z0-9-]')) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';
 END IF;
 RETURN QUERY SELECT c.* FROM erafield_private.workshop_distributable_catalogue c
 WHERE (search_text='' OR strpos(lower(c.title),lower(search_text))>0 OR strpos(lower(c.creator_username),lower(search_text))>0
   OR EXISTS(SELECT 1 FROM unnest(c.tags) t WHERE strpos(t,lower(search_text))>0))
   AND (category_key IS NULL OR category_key=ANY(c.categories))
   AND (tag_key IS NULL OR tag_key=ANY(c.tags))
   AND (sort_key<>'top_rated' OR c.rating_count>0)
   AND (sort_key<>'trending' OR c.trending_download_accounts>0)
   AND (sort_key<>'most_downloaded' OR c.verified_download_accounts>0)
 ORDER BY CASE WHEN sort_key='top_rated' THEN c.weighted_rating END DESC NULLS LAST,
  CASE WHEN sort_key='top_rated' THEN c.rating_count END DESC NULLS LAST,
  CASE WHEN sort_key='trending' THEN c.trending_download_accounts END DESC NULLS LAST,
  CASE WHEN sort_key='most_downloaded' THEN c.verified_download_accounts END DESC NULLS LAST,
  CASE WHEN sort_key='updated' THEN c.updated_at END DESC NULLS LAST,
  c.first_published_at DESC,c.scenario_id
 LIMIT page_limit;
END; $$;

CREATE FUNCTION erafield_private.list_distributable_workshop_bookmarks(actor_id uuid,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.workshop_classified_catalogue
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_id);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY'; END IF;
 RETURN QUERY SELECT c.* FROM erafield_private.workshop_bookmarks b
 JOIN erafield_private.workshop_distributable_catalogue c USING(scenario_id)
 WHERE b.account_id=actor_id ORDER BY b.created_at DESC,b.scenario_id LIMIT page_limit;
END; $$;
REVOKE ALL ON erafield_private.workshop_distributable_publications,erafield_private.workshop_distributable_catalogue,erafield_private.workshop_distributable_featured FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.search_distributable_workshop(text,text,text,text,integer),erafield_private.list_distributable_workshop_bookmarks(uuid,integer) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.workshop_distributable_publications,erafield_private.workshop_distributable_catalogue,erafield_private.workshop_distributable_featured FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.search_distributable_workshop(text,text,text,text,integer),erafield_private.list_distributable_workshop_bookmarks(uuid,integer) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
