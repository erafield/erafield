-- Successor to ordinary_workshop_finalizer_acl_candidate.sql.
-- Immutable playable versions and original publication receipts are unchanged.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text)') IS NULL
 OR to_regclass('erafield_private.workshop_version_covers') IS NOT NULL
 THEN RAISE EXCEPTION 'Unexpected presentation predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.valid_workshop_cover(c jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $f$
DECLARE b bytea;
BEGIN
 IF c IS NULL THEN RETURN true; END IF;
 IF jsonb_typeof(c)<>'object' OR NOT(c ?& ARRAY['mediaType','sha256','width','height','base64']) OR (SELECT count(*) FROM jsonb_object_keys(c))<>5
 OR c->>'mediaType' IS DISTINCT FROM 'image/jpeg' OR coalesce(c->>'sha256','') !~ '^[0-9a-f]{64}$'
 OR coalesce(c->>'width','') !~ '^[1-9][0-9]{0,2}$' OR coalesce(c->>'height','') !~ '^[1-9][0-9]{0,2}$'
 OR char_length(coalesce(c->>'base64','')) NOT BETWEEN 4 AND 85336 OR (c->>'base64') !~ '^[A-Za-z0-9+/]+={0,2}$'
 THEN RETURN false; END IF;
 IF (c->>'width')::integer>640 OR (c->>'height')::integer>480 THEN RETURN false; END IF;
 b:=decode(c->>'base64','base64');
 RETURN octet_length(b) BETWEEN 4 AND 64000 AND substring(b FROM 1 FOR 2)=decode('ffd8','hex')
 AND substring(b FROM octet_length(b)-1 FOR 2)=decode('ffd9','hex')
 AND encode(sha256(b),'hex')=c->>'sha256' AND replace(encode(b,'base64'),E'\n','')=c->>'base64';
EXCEPTION WHEN OTHERS THEN RETURN false;
END;$f$;
CREATE TABLE erafield_private.workshop_version_covers(
 scenario_id uuid NOT NULL,version_id uuid PRIMARY KEY,
 cover jsonb NOT NULL CHECK(erafield_private.valid_workshop_cover(cover)),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id)
);
CREATE TABLE erafield_private.workshop_listing_edits(
 scenario_id uuid NOT NULL,version_id uuid NOT NULL,owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL,payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[0-9a-f]{64}$'),
 revision bigint NOT NULL CHECK(revision>0),title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 512),
 description text NOT NULL CHECK(char_length(description)<=4000),
 categories text[] NOT NULL CHECK(cardinality(categories)<=4),tags text[] NOT NULL CHECK(cardinality(tags)<=10),
 cover jsonb CHECK(erafield_private.valid_workshop_cover(cover)),edited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(version_id,revision),UNIQUE(owner_id,request_id),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id)
);
ALTER TABLE erafield_private.workshop_version_covers ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.workshop_listing_edits ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.workshop_version_covers FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.workshop_listing_edits FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE VIEW erafield_private.workshop_listing_heads AS SELECT DISTINCT ON(version_id) * FROM erafield_private.workshop_listing_edits ORDER BY version_id,revision DESC;
REVOKE ALL ON erafield_private.workshop_version_covers,erafield_private.workshop_listing_edits,erafield_private.workshop_listing_heads FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION erafield_private.finalize_ordinary_with_cover(actor uuid,k uuid,actual_sha text,actual_bytes integer,actual_media text,storage_key text,c jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE prior jsonb; result jsonb;
BEGIN
 IF NOT erafield_private.valid_workshop_cover(c) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_EVIDENCE'; END IF;
 PERFORM erafield_private.lock_publishing_account(actor,true);
 prior:=erafield_private.content_workshop_attempt(actor,k,false);
 result:=erafield_private.content_finalize_ordinary_workshop(actor,k,actual_sha,actual_bytes,actual_media,storage_key);
 IF NOT (prior->>'finalized')::boolean AND c IS NOT NULL THEN
  INSERT INTO erafield_private.workshop_version_covers(scenario_id,version_id,cover) VALUES((result->>'scenarioId')::uuid,(result->>'versionId')::uuid,c);
 END IF;
 RETURN result;
END;$f$;

CREATE FUNCTION erafield_private.workshop_own_listing(actor uuid,s_id uuid,v_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 SELECT jsonb_build_object('scenarioId',s.scenario_id,'versionId',v.version_id,'visibilityRevision',s.visibility_revision::text,
 'metadataRevision',coalesce(e.revision,0)::text,'title',coalesce(e.title,v.title),'description',coalesce(e.description,v.description),
 'categories',coalesce(e.categories,w.categories),'tags',coalesce(e.tags,w.tags),'cover',CASE WHEN e.revision IS NULL THEN c.cover ELSE e.cover END)
 INTO result FROM erafield_private.scenarios s JOIN erafield_private.scenario_versions v ON v.scenario_id=s.scenario_id AND v.version_id=s.current_version_id
 JOIN erafield_private.workshop_classifications w ON w.version_id=v.version_id
 LEFT JOIN erafield_private.workshop_listing_heads e ON e.version_id=v.version_id LEFT JOIN erafield_private.workshop_version_covers c ON c.version_id=v.version_id
 WHERE s.owner_id=actor AND s.scenario_id=s_id AND v.version_id=v_id AND s.visibility='published' AND v.ordinary_file;
 IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='OWN_PUBLICATION_NOT_FOUND'; END IF;
 RETURN result;
END;$f$;

CREATE FUNCTION erafield_private.workshop_edit_listing(actor uuid,m jsonb,c jsonb,payload text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE s erafield_private.scenarios%ROWTYPE; old erafield_private.workshop_listing_edits%ROWTYPE; base jsonb; cats text[]; tags text[];
 sid uuid:=(m->>'scenarioId')::uuid;vid uuid:=(m->>'versionId')::uuid;rid uuid:=(m->>'requestId')::uuid;next_rev bigint;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 SELECT * INTO old FROM erafield_private.workshop_listing_edits WHERE owner_id=actor AND request_id=rid;
 IF FOUND THEN
  IF old.payload_sha256 IS DISTINCT FROM payload OR old.scenario_id<>sid OR old.version_id<>vid THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN jsonb_build_object('requestId',rid,'scenarioId',sid,'versionId',vid,'metadataRevision',old.revision::text);
 END IF;
 SELECT * INTO s FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 IF NOT FOUND OR s.owner_id<>actor THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='OWN_PUBLICATION_NOT_FOUND'; END IF;
 base:=erafield_private.workshop_own_listing(actor,sid,vid);
 IF base->>'visibilityRevision' IS DISTINCT FROM m->>'visibilityRevision' OR base->>'metadataRevision' IS DISTINCT FROM m->>'metadataRevision'
 OR EXISTS(SELECT 1 FROM erafield_private.publication_reservations r WHERE r.scenario_id=sid AND r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp())
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_PUBLICATION_POINTER'; END IF;
 IF rid IS NULL OR rid='00000000-0000-0000-0000-000000000000' OR payload IS NULL OR payload !~ '^[0-9a-f]{64}$'
 OR jsonb_typeof(m->'title') IS DISTINCT FROM 'string' OR char_length(m->>'title') NOT BETWEEN 1 AND 512 OR btrim(m->>'title')<>m->>'title' OR m->>'title' ~ '[[:cntrl:]]'
 OR jsonb_typeof(m->'description') IS DISTINCT FROM 'string' OR char_length(m->>'description')>4000 OR btrim(m->>'description')<>m->>'description'
 OR jsonb_typeof(m->'categories') IS DISTINCT FROM 'array' OR jsonb_typeof(m->'tags') IS DISTINCT FROM 'array'
 OR m->'rightsAcknowledged' IS DISTINCT FROM 'true'::jsonb
 OR m->>'coverMode' IS NULL OR m->>'coverMode' NOT IN('keep','remove','replace')
 OR (m->>'coverMode'='replace') IS DISTINCT FROM (c IS NOT NULL) OR NOT erafield_private.valid_workshop_cover(c)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_METADATA'; END IF;
 cats:=ARRAY(SELECT x FROM jsonb_array_elements_text(m->'categories') x ORDER BY x COLLATE "C");
 tags:=ARRAY(SELECT x FROM jsonb_array_elements_text(m->'tags') x ORDER BY x COLLATE "C");
 IF cardinality(cats)>4 OR cardinality(tags)>10 OR EXISTS(SELECT 1 FROM unnest(cats) x WHERE x IS NULL OR x NOT IN('historical','alternate-history','fictional','modern-day'))
 OR EXISTS(SELECT 1 FROM unnest(tags) x WHERE x IS NULL OR char_length(x) NOT BETWEEN 2 AND 32 OR x COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$')
 OR cardinality(cats)<>(SELECT count(DISTINCT x) FROM unnest(cats) x) OR cardinality(tags)<>(SELECT count(DISTINCT x) FROM unnest(tags) x)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_METADATA'; END IF;
 next_rev:=(base->>'metadataRevision')::bigint+1;
 INSERT INTO erafield_private.workshop_listing_edits(scenario_id,version_id,owner_id,request_id,payload_sha256,revision,title,description,categories,tags,cover)
 VALUES(sid,vid,actor,rid,payload,next_rev,m->>'title',m->>'description',cats,tags,CASE WHEN m->>'coverMode'='keep' THEN nullif(base->'cover','null'::jsonb) ELSE c END);
 RETURN jsonb_build_object('requestId',rid,'scenarioId',sid,'versionId',vid,'metadataRevision',next_rev::text);
END;$f$;

-- Same view columns and order; only listing presentation is overlaid.
CREATE OR REPLACE VIEW erafield_private.workshop_publications AS
 SELECT s.scenario_id,s.owner_id,a.username AS creator_username,v.version_id,v.ordinal,coalesce(e.title,v.title) AS title,v.package_bytes,
 p.first_published_at,coalesce(e.edited_at,f.finalized_at) AS updated_at
 FROM erafield_private.scenarios s JOIN erafield_private.accounts a ON a.account_id=s.owner_id
 JOIN erafield_private.scenario_versions v ON v.scenario_id=s.scenario_id AND v.version_id=s.current_version_id
 JOIN erafield_private.publication_reservations f ON f.scenario_id=s.scenario_id AND f.version_id=v.version_id AND f.owner_id=s.owner_id AND f.finalized_at IS NOT NULL
 LEFT JOIN erafield_private.workshop_listing_heads e ON e.version_id=v.version_id
 JOIN LATERAL (SELECT min(r.finalized_at) AS first_published_at FROM erafield_private.publication_reservations r WHERE r.scenario_id=s.scenario_id AND r.owner_id=s.owner_id AND r.kind='new' AND r.finalized_at IS NOT NULL) p ON p.first_published_at IS NOT NULL
 WHERE s.visibility='published';
CREATE OR REPLACE VIEW erafield_private.workshop_classified_catalogue AS
 SELECT c.*,coalesce(e.categories,m.categories,ARRAY[]::text[]) AS categories,coalesce(e.tags,m.tags,ARRAY[]::text[]) AS tags,
 coalesce(e.description,v.description) AS description,v.package_sha256,v.media_type,
 CASE WHEN e.revision IS NULL THEN k.cover ELSE e.cover END AS cover
 FROM erafield_private.workshop_catalogue c LEFT JOIN erafield_private.workshop_classifications m USING(scenario_id,version_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 LEFT JOIN erafield_private.workshop_listing_heads e USING(version_id)
 LEFT JOIN erafield_private.workshop_version_covers k USING(version_id);
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_catalogue AS
 SELECT c.* FROM erafield_private.workshop_classified_catalogue c JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id);
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_featured AS
 SELECT f.*,coalesce(e.description,v.description) AS description,v.package_sha256,v.media_type FROM erafield_private.workshop_featured f
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id) JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 LEFT JOIN erafield_private.workshop_listing_heads e USING(version_id);
CREATE OR REPLACE FUNCTION erafield_private.workshop_own_page(actor uuid,after_id uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE cursor_time timestamptz; result jsonb;
BEGIN
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 IF after_id IS NOT NULL THEN
  SELECT s.created_at INTO cursor_time FROM erafield_private.scenarios s WHERE s.scenario_id=after_id AND s.owner_id=actor AND s.current_version_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('scenarioId',x.scenario_id,'versionId',x.current_version_id,'title',x.title,'ordinal',x.ordinal,'visibility',x.visibility,'visibilityRevision',x.visibility_revision::text,'distributable',x.distributable) ORDER BY x.created_at DESC,x.scenario_id DESC),'[]'::jsonb) INTO result
 FROM (SELECT s.*,coalesce(e.title,v.title) AS title,v.ordinal,EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=s.scenario_id AND p.version_id=s.current_version_id) AS distributable
 FROM erafield_private.scenarios s JOIN erafield_private.scenario_versions v ON v.scenario_id=s.scenario_id AND v.version_id=s.current_version_id
 LEFT JOIN erafield_private.workshop_listing_heads e ON e.version_id=v.version_id
 WHERE s.owner_id=actor AND (after_id IS NULL OR (s.created_at,s.scenario_id)<(cursor_time,after_id)) ORDER BY s.created_at DESC,s.scenario_id DESC LIMIT page_limit+1) x;
 RETURN result;
END;$f$;

REVOKE ALL ON FUNCTION erafield_private.valid_workshop_cover(jsonb),erafield_private.finalize_ordinary_with_cover(uuid,uuid,text,integer,text,text,jsonb),erafield_private.workshop_own_listing(uuid,uuid,uuid),erafield_private.workshop_edit_listing(uuid,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role,erafield_content_writer,erafield_social_writer;
GRANT EXECUTE ON FUNCTION erafield_private.finalize_ordinary_with_cover(uuid,uuid,text,integer,text,text,jsonb),erafield_private.workshop_own_listing(uuid,uuid,uuid),erafield_private.workshop_edit_listing(uuid,jsonb,jsonb,text) TO postgres;
RESET ROLE;

DROP FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text);
CREATE FUNCTION erafield_content_bridge.finalize_workshop(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,actual_sha text,actual_bytes integer,actual_media text,storage_key text,c jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.finalize_ordinary_with_cover(account_key,k,actual_sha,actual_bytes,actual_media,storage_key,nullif(c,'null'::jsonb));
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.own_listing(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,s_id uuid,v_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_own_listing(account_key,s_id,v_id);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.edit_listing(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,m jsonb,c jsonb,payload text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_edit_listing(account_key,m,nullif(c,'null'::jsonb),payload);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text,jsonb),erafield_social_bridge.own_listing(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid),erafield_social_bridge.edit_listing(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text,jsonb) TO erafield_content_writer;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.own_listing(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid),erafield_social_bridge.edit_listing(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb,jsonb,text) TO erafield_social_writer;
COMMIT;
