-- Ordinary Workshop successor to content_writer_candidate and production_delivery_candidate.
-- Not the suspended independent-review migrations. Existing legacy admissions and
-- cloud dependency bindings remain intact. An ordinary admission row represents
-- only a committed file, never a technical, policy or geographic review.
BEGIN;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regprocedure('erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,text,text,text,text,text)') IS NULL
 OR to_regprocedure('erafield_production_delivery.scenario(uuid,uuid)') IS NULL
 OR to_regclass('erafield_private.workshop_review_evidence') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='erafield_private.scenario_admissions'::regclass AND tgname='require_workshop_review_lanes')
 THEN RAISE EXCEPTION 'Unexpected ordinary Workshop predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;

ALTER TABLE erafield_private.scenario_versions ADD COLUMN media_type text NOT NULL DEFAULT 'application/zip' CHECK(media_type IN('application/zip','application/json')),
 ADD COLUMN description text NOT NULL DEFAULT '' CHECK(char_length(description)<=4000),
 ADD COLUMN ordinary_file boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT ordinary_file_metadata CHECK(ordinary_file OR (media_type='application/zip' AND description=''));
ALTER TABLE erafield_private.scenario_admissions ALTER COLUMN validation_receipt_sha256 DROP NOT NULL,
 ALTER COLUMN policy_receipt_sha256 DROP NOT NULL,
 ADD COLUMN admission_kind text NOT NULL DEFAULT 'legacy-reviewed',
 ADD CONSTRAINT file_commit_kind CHECK((admission_kind='legacy-reviewed' AND validation_receipt_sha256 IS NOT NULL AND policy_receipt_sha256 IS NOT NULL) OR
 (admission_kind='ordinary-file' AND validation_receipt_sha256 IS NULL AND policy_receipt_sha256 IS NULL));
-- Keep existing FK/immutable admission guard, but explicitly distinguish
-- ordinary committed files from historical reviewed admissions.
CREATE FUNCTION erafield_private.guard_ordinary_file_commit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM erafield_private.scenario_versions v WHERE v.scenario_id=NEW.scenario_id AND v.version_id=NEW.version_id AND v.ordinary_file=(NEW.admission_kind='ordinary-file'))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FILE_COMMIT_KIND'; END IF;
 RETURN NEW;
END;$f$;
CREATE TRIGGER ordinary_file_commit_guard BEFORE INSERT ON erafield_private.scenario_admissions FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_ordinary_file_commit();

-- Optional category for ordinary versions only. Legacy classification rules remain.
ALTER TABLE erafield_private.workshop_classifications DROP CONSTRAINT workshop_classifications_categories_check;
ALTER TABLE erafield_private.workshop_classifications ADD CONSTRAINT workshop_classifications_categories_check CHECK(cardinality(categories) BETWEEN 0 AND 4);
CREATE OR REPLACE FUNCTION erafield_private.guard_workshop_classification() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE item text;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLASSIFICATION'; END IF;
 IF (cardinality(NEW.categories)=0 AND NOT EXISTS(SELECT 1 FROM erafield_private.scenario_versions v WHERE v.version_id=NEW.version_id AND v.ordinary_file))
 OR coalesce(array_ndims(NEW.categories),1)<>1 OR coalesce(array_ndims(NEW.tags),1)<>1
 OR coalesce(array_lower(NEW.categories,1),1)<>1 OR coalesce(array_lower(NEW.tags,1),1)<>1 THEN
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CLASSIFICATION_ARRAY'; END IF;
 FOREACH item IN ARRAY NEW.categories LOOP
  IF item IS NULL OR item NOT IN ('historical','alternate-history','fictional','modern-day') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATEGORY'; END IF;
 END LOOP;
 FOREACH item IN ARRAY NEW.tags LOOP
  IF item IS NULL OR char_length(item) NOT BETWEEN 2 AND 32 OR item COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR item COLLATE "C" ~ '[^a-z0-9-]' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_TAG'; END IF;
 END LOOP;
 IF cardinality(NEW.categories)<>(SELECT count(DISTINCT x COLLATE "C") FROM unnest(NEW.categories) x) OR cardinality(NEW.tags)<>(SELECT count(DISTINCT x COLLATE "C") FROM unnest(NEW.tags) x) THEN
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DUPLICATE_CLASSIFICATION'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.scenario_admissions WHERE version_id=NEW.version_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLASSIFICATION_ALREADY_ADMITTED'; END IF;
 NEW.categories:=ARRAY(SELECT x FROM unnest(NEW.categories) x ORDER BY x COLLATE "C");
 NEW.tags:=ARRAY(SELECT x FROM unnest(NEW.tags) x ORDER BY x COLLATE "C");
 NEW.created_at:=clock_timestamp();RETURN NEW;
END; $$;

-- Existing reservation ledger and version store, no fake creator source/review IDs.
CREATE OR REPLACE FUNCTION erafield_private.content_workshop_attempt(actor uuid,k uuid,by_request boolean)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('ownerId',r.owner_id,'reservationId',r.reservation_id,'requestId',r.request_id,
 'scenarioId',r.scenario_id,'versionId',r.version_id,'expectedVersionId',r.expected_id,'kind',r.kind,
 'title',v.title,'description',v.description,'sha256',v.package_sha256,'bytes',v.package_bytes,'mediaType',v.media_type,
 'categories',w.categories,'tags',w.tags,'rightsAcknowledged',true,
 'finalized',r.finalized_at IS NOT NULL,'live',r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp(),
 'cancelled',r.cancelled_at IS NOT NULL,'visibility',s.visibility,'currentVersionId',s.current_version_id)
 FROM erafield_private.publication_reservations r
 JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 JOIN erafield_private.workshop_classifications w USING(scenario_id,version_id)
 WHERE r.owner_id=actor AND s.owner_id=actor AND v.ordinary_file
 AND (CASE WHEN by_request THEN r.request_id=k ELSE r.reservation_id=k END)
$f$;
CREATE OR REPLACE FUNCTION erafield_private.content_reserve_workshop(actor uuid,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE old jsonb; target erafield_private.scenarios%ROWTYPE; sid uuid;vid uuid;rid uuid;expected uuid; n integer; cats text[]; tags text[];
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(m))<>11
 OR NOT(m ?& ARRAY['requestId','scenarioId','expectedVersionId','title','description','sha256','bytes','mediaType','categories','tags','rightsAcknowledged'])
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
 RETURN erafield_private.content_workshop_attempt(actor,rid,false);
END;$f$;
CREATE FUNCTION erafield_private.content_finalize_ordinary_workshop(actor uuid,k uuid,actual_sha text,actual_bytes integer,actual_media text,storage_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r jsonb; sid uuid;vid uuid; prior erafield_private.scenario_admissions%ROWTYPE;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 r:=erafield_private.content_workshop_attempt(actor,k,false);
 IF r IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_NOT_FOUND'; END IF;
 sid:=(r->>'scenarioId')::uuid;vid:=(r->>'versionId')::uuid;
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 PERFORM 1 FROM erafield_private.publication_reservations WHERE reservation_id=k FOR UPDATE;
 r:=erafield_private.content_workshop_attempt(actor,k,false);
 IF ROW(actual_sha,actual_bytes,actual_media) IS DISTINCT FROM ROW(r->>'sha256',(r->>'bytes')::integer,r->>'mediaType')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PACKAGE_IDENTITY_MISMATCH'; END IF;
 IF storage_key IS NULL OR storage_key !~ '^[0-9a-f]{64}$' OR char_length(storage_key)<>64 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_EVIDENCE'; END IF;
 IF (r->>'finalized')::boolean THEN
  SELECT * INTO STRICT prior FROM erafield_private.scenario_admissions WHERE version_id=vid;
  IF prior.admission_kind<>'ordinary-file' OR prior.storage_receipt_sha256<>storage_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMISSION_RECEIPT_CONFLICT'; END IF;
  RETURN r;
 END IF;
 IF NOT (r->>'live')::boolean OR r->>'visibility' NOT IN('draft','published') OR r->>'currentVersionId' IS DISTINCT FROM r->>'expectedVersionId'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_INACTIVE'; END IF;
 INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,storage_receipt_sha256,admission_kind)
 VALUES(sid,vid,storage_key,'ordinary-file');
 IF erafield_private.finalize_publication(actor,k) IS DISTINCT FROM vid THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_VERSION_MISMATCH'; END IF;
 RETURN erafield_private.content_workshop_attempt(actor,k,false);
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text),erafield_private.guard_ordinary_file_commit() FROM PUBLIC,anon,authenticated,service_role;

-- Only ordinary committed file rows bypass dependency certification. Legacy
-- reviewed versions continue to require their original nonrevoked binding.
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_publications AS
 SELECT p.* FROM erafield_private.workshop_publications p
 JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
 LEFT JOIN erafield_private.scenario_dependency_bindings b USING(scenario_id,version_id)
 WHERE a.admission_kind='ordinary-file' OR (a.admission_kind='legacy-reviewed' AND b.version_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_revocations r WHERE r.asset_sha256=ANY(b.asset_digests)));
CREATE OR REPLACE VIEW erafield_private.workshop_classified_catalogue AS
 SELECT c.*,coalesce(m.categories,ARRAY[]::text[]) AS categories,coalesce(m.tags,ARRAY[]::text[]) AS tags,
 v.description,v.package_sha256,v.media_type
 FROM erafield_private.workshop_catalogue c LEFT JOIN erafield_private.workshop_classifications m USING(scenario_id,version_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id);
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_catalogue AS
 SELECT c.* FROM erafield_private.workshop_classified_catalogue c JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id);
CREATE OR REPLACE VIEW erafield_private.workshop_distributable_featured AS
 SELECT f.*,v.description,v.package_sha256,v.media_type FROM erafield_private.workshop_featured f
 JOIN erafield_private.workshop_distributable_publications p USING(scenario_id,version_id) JOIN erafield_private.scenario_versions v USING(scenario_id,version_id);
-- Shared social/current delivery lock. Existing legacy asset lock remains.
CREATE OR REPLACE FUNCTION erafield_private.lock_workshop_review_target(s_id uuid,v_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE target_owner uuid; digests text[]; kind text;
BEGIN
 SELECT owner_id INTO target_owner FROM erafield_private.scenarios WHERE scenario_id=s_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 SELECT admission_kind INTO kind FROM erafield_private.scenario_admissions WHERE scenario_id=s_id AND version_id=v_id;
 IF kind IS DISTINCT FROM 'ordinary-file' THEN
  SELECT asset_digests INTO digests FROM erafield_private.scenario_dependency_bindings WHERE scenario_id=s_id AND version_id=v_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
  PERFORM 1 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY(digests) ORDER BY asset_sha256 FOR UPDATE;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications WHERE scenario_id=s_id AND version_id=v_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='REVIEW_VERSION_UNAVAILABLE'; END IF;
 RETURN target_owner;
END; $$;
CREATE OR REPLACE FUNCTION erafield_production_delivery.scenario(s_id uuid,v_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 BEGIN PERFORM erafield_private.lock_workshop_review_target(s_id,v_id);
 EXCEPTION WHEN check_violation THEN IF SQLERRM='REVIEW_VERSION_UNAVAILABLE' THEN RETURN NULL; ELSE RAISE;END IF;END;
 SELECT jsonb_build_object('scenarioId',p.scenario_id,'versionId',p.version_id,'sha256',v.package_sha256,'bytes',v.package_bytes,'mediaType',v.media_type)
 INTO result FROM erafield_private.workshop_distributable_publications p JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 WHERE p.scenario_id=s_id AND p.version_id=v_id;
 RETURN result;
END;$f$;
RESET ROLE;
-- Replace the former admission finalizer at the existing scoped bridge. No
-- additional writer privileges; old signature is deliberately unavailable.
DROP FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,text,text,text,text,text);
CREATE FUNCTION erafield_content_bridge.finalize_workshop(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,actual_sha text,actual_bytes integer,actual_media text,storage_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_finalize_ordinary_workshop(account_key,k,actual_sha,actual_bytes,actual_media,storage_key);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text) TO erafield_content_writer;
COMMIT;
