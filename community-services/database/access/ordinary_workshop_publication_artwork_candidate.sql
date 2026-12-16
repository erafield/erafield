-- Successor to ordinary_workshop_presentation_candidate.sql. Additive private
-- reservation-bound artwork; no changes to existing packages or public roles.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regclass('erafield_private.workshop_version_covers') IS NULL
 OR to_regprocedure('erafield_private.finalize_ordinary_with_cover(uuid,uuid,text,integer,text,text,jsonb)') IS NULL
 OR to_regclass('erafield_private.workshop_publication_artwork') IS NOT NULL
 THEN RAISE EXCEPTION 'Unexpected publication artwork predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.valid_workshop_artwork_input(v text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $f$
DECLARE b bytea;
BEGIN
 IF v IS NULL OR char_length(v) NOT BETWEEN 4 AND 85336 OR v !~ '^[A-Za-z0-9+/]+={0,2}$' THEN RETURN false; END IF;
 b:=decode(v,'base64');
 RETURN octet_length(b) BETWEEN 4 AND 64000 AND substring(b FROM 1 FOR 2)=decode('ffd8','hex')
 AND substring(b FROM octet_length(b)-1 FOR 2)=decode('ffd9','hex') AND replace(encode(b,'base64'),E'\n','')=v;
EXCEPTION WHEN OTHERS THEN RETURN false;
END;$f$;
CREATE TABLE erafield_private.workshop_publication_artwork(
 reservation_id uuid PRIMARY KEY REFERENCES erafield_private.publication_reservations(reservation_id) ON DELETE RESTRICT,
 cover_base64 text NOT NULL CHECK(erafield_private.valid_workshop_artwork_input(cover_base64))
);
ALTER TABLE erafield_private.workshop_publication_artwork ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.workshop_publication_artwork FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
REVOKE ALL ON erafield_private.workshop_publication_artwork FROM PUBLIC,anon,authenticated,service_role,erafield_content_writer,erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_private.valid_workshop_artwork_input(text) FROM PUBLIC,anon,authenticated,service_role,erafield_content_writer,erafield_social_writer;
CREATE OR REPLACE FUNCTION erafield_private.content_workshop_attempt(actor uuid,k uuid,by_request boolean)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('ownerId',r.owner_id,'reservationId',r.reservation_id,'requestId',r.request_id,
 'scenarioId',r.scenario_id,'versionId',r.version_id,'expectedVersionId',r.expected_id,'kind',r.kind,
 'title',v.title,'description',v.description,'sha256',v.package_sha256,'bytes',v.package_bytes,'mediaType',v.media_type,
 'categories',w.categories,'tags',w.tags,'rightsAcknowledged',true,
 'finalized',r.finalized_at IS NOT NULL,'live',r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp(),
 'cancelled',r.cancelled_at IS NOT NULL,'visibility',s.visibility,'currentVersionId',s.current_version_id) || CASE WHEN c.reservation_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('coverBase64',c.cover_base64) END
 FROM erafield_private.publication_reservations r
 JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 JOIN erafield_private.workshop_classifications w USING(scenario_id,version_id)
 LEFT JOIN erafield_private.workshop_publication_artwork c USING(reservation_id)
 WHERE r.owner_id=actor AND s.owner_id=actor AND v.ordinary_file
 AND (CASE WHEN by_request THEN r.request_id=k ELSE r.reservation_id=k END)
$f$;
CREATE OR REPLACE FUNCTION erafield_private.content_reserve_workshop(actor uuid,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE old jsonb; target erafield_private.scenarios%ROWTYPE; sid uuid;vid uuid;rid uuid;expected uuid; n integer; cats text[]; tags text[];
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(m))<>(CASE WHEN m ? 'coverBase64' THEN 12 ELSE 11 END)
 OR NOT(m ?& ARRAY['requestId','scenarioId','expectedVersionId','title','description','sha256','bytes','mediaType','categories','tags','rightsAcknowledged'])
 OR (m ? 'coverBase64' AND (jsonb_typeof(m->'coverBase64') IS DISTINCT FROM 'string' OR NOT erafield_private.valid_workshop_artwork_input(m->>'coverBase64')))
 OR jsonb_typeof(m->'categories') IS DISTINCT FROM 'array' OR jsonb_typeof(m->'tags') IS DISTINCT FROM 'array'
 OR m->'rightsAcknowledged' IS DISTINCT FROM 'true'::jsonb
 OR m->>'requestId' IS NULL OR m->>'requestId'='00000000-0000-0000-0000-000000000000'
 OR jsonb_typeof(m->'title') IS DISTINCT FROM 'string' OR btrim(m->>'title')<>m->>'title'
 OR jsonb_typeof(m->'description') IS DISTINCT FROM 'string' OR char_length(m->>'description')>4000
 OR m->>'sha256' IS NULL OR m->>'sha256' !~ '^[0-9a-f]{64}$' OR char_length(m->>'sha256')<>64
 OR jsonb_typeof(m->'bytes') IS DISTINCT FROM 'number' OR m->>'bytes' !~ '^[1-9][0-9]{0,7}$' OR (m->>'bytes')::integer>50000000
 OR m->>'mediaType' IS NULL OR m->>'mediaType' NOT IN('application/zip','application/json')
 OR (m->>'scenarioId' IS NULL)<>(m->>'expectedVersionId' IS NULL)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(m->'categories') x WHERE jsonb_typeof(x)<>'string')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(m->'tags') x WHERE jsonb_typeof(x)<>'string')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_METADATA'; END IF;
 cats:=ARRAY(SELECT x FROM jsonb_array_elements_text(m->'categories') x ORDER BY x COLLATE "C");
 tags:=ARRAY(SELECT x FROM jsonb_array_elements_text(m->'tags') x ORDER BY x COLLATE "C");
 m:=m||jsonb_build_object('categories',cats,'tags',tags);
 expected:=(m->>'expectedVersionId')::uuid;
 old:=erafield_private.content_workshop_attempt(actor,(m->>'requestId')::uuid,true);
 IF old IS NOT NULL THEN
  IF ((old - ARRAY['ownerId','reservationId','versionId','kind','finalized','live','cancelled','visibility','currentVersionId']::text[]) ||
      jsonb_build_object('scenarioId',CASE WHEN old->>'kind'='new' THEN NULL ELSE old->>'scenarioId' END)) IS DISTINCT FROM m
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old;
 END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.publication_reservations r WHERE r.owner_id=actor AND r.request_id=(m->>'requestId')::uuid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 IF expected IS NULL THEN INSERT INTO erafield_private.scenarios(owner_id) VALUES(actor) RETURNING scenario_id INTO sid;
 ELSE
  sid:=(m->>'scenarioId')::uuid;
  SELECT * INTO target FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
  IF NOT FOUND OR target.owner_id<>actor THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NOT_OWNER'; END IF;
  IF target.visibility<>'published' OR target.current_version_id IS DISTINCT FROM expected THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_PUBLICATION_POINTER'; END IF;
 END IF;
 SELECT coalesce(max(ordinal),0)+1 INTO n FROM erafield_private.scenario_versions WHERE scenario_id=sid;
 INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes,media_type,description,ordinary_file)
 VALUES(sid,n,m->>'title',m->>'sha256',(m->>'bytes')::integer,m->>'mediaType',m->>'description',true) RETURNING version_id INTO vid;
 PERFORM erafield_private.stage_workshop_classification(actor,sid,vid,cats,tags);
 rid:=erafield_private.reserve_publication(actor,(m->>'requestId')::uuid,sid,vid,expected);
 IF m ? 'coverBase64' THEN INSERT INTO erafield_private.workshop_publication_artwork(reservation_id,cover_base64) VALUES(rid,m->>'coverBase64'); END IF;
 RETURN erafield_private.content_workshop_attempt(actor,rid,false);
END;$f$;
CREATE OR REPLACE FUNCTION erafield_private.finalize_ordinary_with_cover(actor uuid,k uuid,actual_sha text,actual_bytes integer,actual_media text,storage_key text,c jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE prior jsonb; result jsonb;
BEGIN
 IF NOT erafield_private.valid_workshop_cover(c) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_EVIDENCE'; END IF;
 PERFORM erafield_private.lock_publishing_account(actor,true);
 prior:=erafield_private.content_workshop_attempt(actor,k,false);
 IF prior ? 'coverBase64' AND NOT (prior->>'finalized')::boolean AND c IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_EVIDENCE'; END IF;
 result:=erafield_private.content_finalize_ordinary_workshop(actor,k,actual_sha,actual_bytes,actual_media,storage_key);
 IF NOT (prior->>'finalized')::boolean AND c IS NOT NULL THEN
  INSERT INTO erafield_private.workshop_version_covers(scenario_id,version_id,cover) VALUES((result->>'scenarioId')::uuid,(result->>'versionId')::uuid,c);
 END IF;
 RETURN result;
END;$f$;


RESET ROLE;
COMMIT;
