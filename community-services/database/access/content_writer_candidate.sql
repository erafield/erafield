-- erafield closed-alpha content writer candidate; disposable rehearsal only.
-- No original migration modified. No hosted install, credentials or activation.
BEGIN;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='erafield_private' AND nspowner='erafield_migration_owner'::regrole)
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('erafield_social_bridge.require_player_session(text,uuid,uuid,uuid,bigint,boolean,bigint)') AND proowner='postgres'::regrole AND NOT prosecdef AND provolatile='v' AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_content_writer','erafield_content_login'))
 OR to_regnamespace('erafield_content_bridge') IS NOT NULL
 THEN RAISE EXCEPTION 'Unexpected content writer administrative context'; END IF;
END;$pre$;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_content_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
SET LOCAL ROLE erafield_migration_owner;

CREATE FUNCTION erafield_private.content_workshop_attempt(actor uuid,k uuid,by_request boolean)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('ownerId',r.owner_id,'reservationId',r.reservation_id,'requestId',r.request_id,
 'scenarioId',r.scenario_id,'versionId',r.version_id,'expectedVersionId',r.expected_id,'kind',r.kind,
 'title',v.title,'sha256',v.package_sha256,'bytes',v.package_bytes,'categories',w.categories,'tags',w.tags,
 'profileId',a.profile_id,'localScenarioId',a.local_scenario_id,'nativeSourceId',c.native_source_id,
 'reviewId',a.review_id,'localProjectionSha256',a.local_projection_sha256,
 'licenseDeclarationSha256',a.license_declaration_sha256,'licenseNoticeSha256',a.license_notice_sha256,
 'submissionEvidenceSha256',a.submission_evidence_sha256,
 'finalized',r.finalized_at IS NOT NULL,'live',r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp(),
 'cancelled',r.cancelled_at IS NOT NULL,'visibility',s.visibility,'currentVersionId',s.current_version_id)
 FROM erafield_private.publication_reservations r
 JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.scenario_versions v USING(scenario_id,version_id)
 JOIN erafield_private.workshop_classifications w USING(scenario_id,version_id)
 JOIN erafield_private.creator_source_attempts a ON a.reservation_id=r.reservation_id
 JOIN erafield_private.creator_sources c ON c.scenario_id=r.scenario_id
 WHERE r.owner_id=actor AND c.owner_id=actor AND a.owner_id=actor AND c.native_source_id IS NOT NULL
 AND a.submission_evidence_sha256 IS NOT NULL
 AND (CASE WHEN by_request THEN r.request_id=k ELSE r.reservation_id=k END)
$f$;

CREATE FUNCTION erafield_private.content_reserve_workshop(actor uuid,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE old jsonb; source erafield_private.creator_sources%ROWTYPE; target erafield_private.scenarios%ROWTYPE;
 sid uuid; vid uuid; rid uuid; expected uuid; n integer; cats text[]; tags text[]; accepted uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(m))<>16
 OR NOT(m ?& ARRAY['requestId','scenarioId','expectedVersionId','title','sha256','bytes','categories','tags','profileId','localScenarioId','nativeSourceId','reviewId','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256','submissionEvidenceSha256'])
 OR jsonb_typeof(m->'categories') IS DISTINCT FROM 'array' OR jsonb_typeof(m->'tags') IS DISTINCT FROM 'array'
 OR m->>'requestId' IS NULL OR m->>'profileId' IS NULL OR m->>'nativeSourceId' IS NULL OR m->>'reviewId' IS NULL
 OR m->>'localScenarioId' IS NULL OR m->>'title' IS NULL OR btrim(m->>'title')<>m->>'title'
 OR m->>'sha256' IS NULL OR jsonb_typeof(m->'bytes') IS DISTINCT FROM 'number'
 OR (m->>'scenarioId' IS NULL)<>(m->>'expectedVersionId' IS NULL)
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256','submissionEvidenceSha256','sha256']) k
 WHERE m->>k IS NULL OR m->>k !~ '^[0-9a-f]{64}$' OR char_length(m->>k)<>64)
 OR '00000000-0000-0000-0000-000000000000'::uuid IN ((m->>'requestId')::uuid,(m->>'profileId')::uuid,(m->>'nativeSourceId')::uuid,(m->>'reviewId')::uuid,(m->>'scenarioId')::uuid,(m->>'expectedVersionId')::uuid)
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
 IF EXISTS(SELECT 1 FROM erafield_private.publication_reservations r WHERE r.owner_id=actor AND r.request_id=(m->>'requestId')::uuid) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_SOURCE_CONFLICT';
 END IF;
 SELECT * INTO source FROM erafield_private.creator_sources c WHERE c.owner_id=actor AND c.profile_id=(m->>'profileId')::uuid AND c.local_scenario_id=m->>'localScenarioId';
 IF FOUND THEN
  IF source.native_source_id IS DISTINCT FROM (m->>'nativeSourceId')::uuid THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_SOURCE_CONFLICT'; END IF;
  sid:=source.scenario_id;
  SELECT * INTO STRICT target FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
  SELECT r.version_id INTO accepted FROM erafield_private.creator_source_attempts a JOIN erafield_private.publication_reservations r USING(reservation_id)
   JOIN erafield_private.scenario_versions v ON v.version_id=r.version_id WHERE a.scenario_id=sid AND r.finalized_at IS NOT NULL ORDER BY v.ordinal DESC LIMIT 1;
  IF target.owner_id<>actor OR target.current_version_id IS DISTINCT FROM accepted OR target.current_version_id IS DISTINCT FROM expected
   OR (expected IS NULL AND (target.visibility<>'draft' OR m->>'scenarioId' IS NOT NULL))
   OR (expected IS NOT NULL AND (target.visibility<>'published' OR sid IS DISTINCT FROM (m->>'scenarioId')::uuid))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_SOURCE_CONFLICT'; END IF;
 ELSE
  IF expected IS NOT NULL OR EXISTS(SELECT 1 FROM erafield_private.creator_sources c WHERE c.owner_id=actor AND c.native_source_id=(m->>'nativeSourceId')::uuid)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_SOURCE_CONFLICT'; END IF;
  INSERT INTO erafield_private.scenarios(owner_id) VALUES(actor) RETURNING scenario_id INTO sid;
  INSERT INTO erafield_private.creator_sources(owner_id,profile_id,local_scenario_id,scenario_id,native_source_id)
  VALUES(actor,(m->>'profileId')::uuid,m->>'localScenarioId',sid,(m->>'nativeSourceId')::uuid);
 END IF;
 SELECT coalesce(max(ordinal),0)+1 INTO n FROM erafield_private.scenario_versions WHERE scenario_id=sid;
 INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes)
 VALUES(sid,n,m->>'title',m->>'sha256',(m->>'bytes')::integer) RETURNING version_id INTO vid;
 PERFORM erafield_private.stage_workshop_classification(actor,sid,vid,cats,tags);
 rid:=erafield_private.reserve_publication(actor,(m->>'requestId')::uuid,sid,vid,expected);
 INSERT INTO erafield_private.creator_source_attempts(reservation_id,owner_id,profile_id,local_scenario_id,scenario_id,review_id,
 review_evidence_sha256,local_projection_sha256,license_declaration_sha256,license_notice_sha256,submission_evidence_sha256)
 VALUES(rid,actor,(m->>'profileId')::uuid,m->>'localScenarioId',sid,(m->>'reviewId')::uuid,NULL,m->>'localProjectionSha256',
 m->>'licenseDeclarationSha256',m->>'licenseNoticeSha256',m->>'submissionEvidenceSha256');
 RETURN erafield_private.content_workshop_attempt(actor,rid,false);
END;$f$;

CREATE FUNCTION erafield_private.content_finalize_workshop(actor uuid,k uuid,profile_key text,plan_key text,plan_text text,
 validation_key text,policy_key text,storage_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r jsonb; sid uuid; vid uuid; old erafield_private.scenario_admissions%ROWTYPE;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,true);
 r:=erafield_private.content_workshop_attempt(actor,k,false);
 IF r IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_NOT_FOUND'; END IF;
 sid:=(r->>'scenarioId')::uuid;vid:=(r->>'versionId')::uuid;
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 PERFORM 1 FROM erafield_private.publication_reservations WHERE reservation_id=k FOR UPDATE;
 r:=erafield_private.content_workshop_attempt(actor,k,false);
 IF (r->>'finalized')::boolean THEN
  SELECT * INTO old FROM erafield_private.scenario_admissions WHERE version_id=vid;
  IF NOT FOUND OR ROW(old.scenario_id,old.validation_receipt_sha256,old.policy_receipt_sha256,old.storage_receipt_sha256)
   IS DISTINCT FROM ROW(sid,validation_key,policy_key,storage_key)
   OR NOT EXISTS(SELECT 1 FROM erafield_private.scenario_dependency_bindings b WHERE b.scenario_id=sid AND b.version_id=vid AND b.profile_sha256=profile_key AND b.plan_sha256=plan_key AND b.plan_json=plan_text)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMISSION_RECEIPT_CONFLICT'; END IF;
  RETURN r;
 END IF;
 IF NOT (r->>'live')::boolean OR r->>'visibility' NOT IN('draft','published') OR r->>'currentVersionId' IS DISTINCT FROM r->>'expectedVersionId'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_INACTIVE'; END IF;
 PERFORM erafield_private.record_scenario_dependency_binding(actor,sid,vid,profile_key,plan_key,plan_text);
 INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256)
 VALUES(sid,vid,validation_key,policy_key,storage_key) ON CONFLICT(version_id) DO NOTHING;
 SELECT * INTO STRICT old FROM erafield_private.scenario_admissions WHERE version_id=vid;
 IF ROW(old.scenario_id,old.validation_receipt_sha256,old.policy_receipt_sha256,old.storage_receipt_sha256)
 IS DISTINCT FROM ROW(sid,validation_key,policy_key,storage_key)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMISSION_RECEIPT_CONFLICT'; END IF;
 IF erafield_private.finalize_publication(actor,k) IS DISTINCT FROM vid THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_VERSION_MISMATCH'; END IF;
 RETURN erafield_private.content_workshop_attempt(actor,k,false);
END;$f$;

CREATE FUNCTION erafield_private.content_cloud_attempt(actor uuid,k uuid,by_request boolean)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('ownerId',r.owner_id,'requestId',r.request_id,'revisionId',r.revision_id,'campaignId',r.campaign_id,
 'baseRevisionId',r.base_revision_id,'saveSha256',r.save_sha256,'saveBytes',r.save_bytes,'saveSchemaVersion',r.save_schema_version,
 'gameVersion',r.game_version,'dependencyKind',r.dependency_kind,'scenarioId',r.scenario_id,'scenarioVersionId',r.scenario_version_id,
 'expiresAt',floor(extract(epoch FROM r.expires_at)*1000)::bigint,'live',r.expires_at>clock_timestamp() AND a.revision_id IS NULL AND d.revision_id IS NULL AND c.campaign_id IS NULL,
 'available',d.revision_id IS NULL AND c.campaign_id IS NULL,'outcome',a.outcome)
 FROM erafield_private.cloud_revisions r
 LEFT JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id)
 LEFT JOIN erafield_private.cloud_reclamations d USING(owner_id,campaign_id,revision_id)
 LEFT JOIN erafield_private.cloud_campaign_deletions c USING(owner_id,campaign_id)
 WHERE r.owner_id=actor AND (CASE WHEN by_request THEN r.request_id=k ELSE r.revision_id=k END)
$f$;

-- Reuse the canonical account -> scenario -> sorted dependency asset locks.
-- A continuation retains an exact committed historical pin, never a revoked one.
CREATE FUNCTION erafield_private.content_cloud_dependency(actor uuid,campaign uuid,base uuid,sid uuid,vid uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE b jsonb; s erafield_private.scenarios%ROWTYPE; v record; state text;
BEGIN
 IF base IS NOT NULL THEN
  b:=erafield_private.content_cloud_attempt(actor,base,false);
  IF b IS NULL OR NOT (b->>'available')::boolean OR b->>'outcome' IS NULL OR b->>'dependencyKind'<>'workshop'
   OR (b->>'campaignId')::uuid IS DISTINCT FROM campaign OR (b->>'scenarioId')::uuid IS DISTINCT FROM sid OR (b->>'scenarioVersionId')::uuid IS DISTINCT FROM vid
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_BASE_DEPENDENCY_MISMATCH'; END IF;
 END IF;
 SELECT * INTO s FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 IF NOT FOUND OR s.visibility<>'published' OR (base IS NULL AND s.current_version_id IS DISTINCT FROM vid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DEPENDENCY_UNAVAILABLE'; END IF;
 SELECT ver.package_sha256,ver.package_bytes,dep.asset_digests INTO v
 FROM erafield_private.scenario_versions ver JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
 JOIN erafield_private.scenario_dependency_bindings dep USING(scenario_id,version_id) WHERE ver.scenario_id=sid AND ver.version_id=vid;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DEPENDENCY_UNAVAILABLE'; END IF;
 PERFORM 1 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY(v.asset_digests) ORDER BY asset_sha256 FOR UPDATE;
 SELECT status INTO state FROM erafield_private.scenario_dependency_binding_status(sid,vid);
 IF state IS DISTINCT FROM 'diagnostic-bound' OR (base IS NULL AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=sid AND p.version_id=vid))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DEPENDENCY_UNAVAILABLE'; END IF;
 RETURN jsonb_build_object('scenarioId',sid,'versionId',vid,'sha256',v.package_sha256,'bytes',v.package_bytes,'base',b);
END;$f$;

CREATE FUNCTION erafield_private.content_reserve_cloud(actor uuid,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE id uuid; old jsonb;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor);
 IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(m))<>10
 OR NOT(m ?& ARRAY['requestId','campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'])
 OR m->>'requestId' IS NULL OR m->>'campaignId' IS NULL OR m->>'scenarioId' IS NULL OR m->>'scenarioVersionId' IS NULL
 OR m->>'dependencyKind' IS DISTINCT FROM 'workshop' OR m->'saveSchemaVersion' IS DISTINCT FROM '1'::jsonb
 OR m->>'gameVersion' IS NULL OR btrim(m->>'gameVersion')<>m->>'gameVersion'
 OR '00000000-0000-0000-0000-000000000000'::uuid IN ((m->>'requestId')::uuid,(m->>'campaignId')::uuid,(m->>'baseRevisionId')::uuid,(m->>'scenarioId')::uuid,(m->>'scenarioVersionId')::uuid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CONTENT_METADATA'; END IF;
 old:=erafield_private.content_cloud_attempt(actor,(m->>'requestId')::uuid,true);
 IF old IS NOT NULL THEN
  IF (old - ARRAY['ownerId','revisionId','expiresAt','live','available','outcome']::text[]) IS DISTINCT FROM m THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old;
 END IF;
 PERFORM erafield_private.content_cloud_dependency(actor,(m->>'campaignId')::uuid,(m->>'baseRevisionId')::uuid,(m->>'scenarioId')::uuid,(m->>'scenarioVersionId')::uuid);
 id:=erafield_private.reserve_cloud_revision(actor,(m->>'campaignId')::uuid,(m->>'requestId')::uuid,(m->>'baseRevisionId')::uuid,
 m->>'saveSha256',(m->>'saveBytes')::integer,1,m->>'gameVersion','workshop',(m->>'scenarioId')::uuid,(m->>'scenarioVersionId')::uuid);
 RETURN erafield_private.content_cloud_attempt(actor,id,false);
END;$f$;

CREATE FUNCTION erafield_private.content_finalize_cloud(actor uuid,k uuid,actual_digest text,actual_bytes integer,validation_key text,storage_key text,presentation jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r jsonb; result text;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor);
 r:=erafield_private.content_cloud_attempt(actor,k,false);
 IF r IS NULL OR NOT (r->>'available')::boolean THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REVISION_NOT_FOUND'; END IF;
 IF r->>'dependencyKind'<>'workshop' OR r->>'saveSchemaVersion'<>'1' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_DEPENDENCY_UNAVAILABLE'; END IF;
 IF r->>'outcome' IS NULL THEN
  IF NOT (r->>'live')::boolean THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_RESERVATION_EXPIRED'; END IF;
  PERFORM erafield_private.content_cloud_dependency(actor,(r->>'campaignId')::uuid,(r->>'baseRevisionId')::uuid,(r->>'scenarioId')::uuid,(r->>'scenarioVersionId')::uuid);
 END IF;
 IF jsonb_typeof(presentation) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(presentation))<>4 OR NOT (presentation ?& ARRAY['name','scenarioName','gameDate','round'])
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CLOUD_PRESENTATION'; END IF;
 result:=erafield_private.finalize_cloud_revision(actor,k,actual_digest,actual_bytes,validation_key,storage_key);
 PERFORM erafield_private.record_cloud_presentation(actor,k,actual_digest,actual_bytes,presentation->>'name',presentation->>'scenarioName',presentation->>'gameDate',(presentation->>'round')::bigint);
 IF result NOT IN ('advanced','conflict') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CLOUD_FINALIZATION'; END IF;
 RETURN erafield_private.content_cloud_attempt(actor,k,false);
END;$f$;

REVOKE ALL ON FUNCTION erafield_private.content_workshop_attempt(uuid,uuid,boolean),
 erafield_private.content_reserve_workshop(uuid,jsonb),
 erafield_private.content_finalize_workshop(uuid,uuid,text,text,text,text,text,text),
 erafield_private.content_cloud_attempt(uuid,uuid,boolean),
 erafield_private.content_cloud_dependency(uuid,uuid,uuid,uuid,uuid),
 erafield_private.content_reserve_cloud(uuid,jsonb),
 erafield_private.content_finalize_cloud(uuid,uuid,text,integer,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_content_writer;
GRANT EXECUTE ON FUNCTION erafield_private.content_workshop_attempt(uuid,uuid,boolean),
 erafield_private.content_reserve_workshop(uuid,jsonb),
 erafield_private.content_finalize_workshop(uuid,uuid,text,text,text,text,text,text),
 erafield_private.content_cloud_attempt(uuid,uuid,boolean),
 erafield_private.content_cloud_dependency(uuid,uuid,uuid,uuid,uuid),
 erafield_private.content_reserve_cloud(uuid,jsonb),
 erafield_private.content_finalize_cloud(uuid,uuid,text,integer,text,text,jsonb) TO postgres;
RESET ROLE;
CREATE SCHEMA erafield_content_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_content_bridge FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer;
CREATE FUNCTION erafield_content_bridge.workshop_attempt(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,by_request boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_workshop_attempt(account_key,k,by_request);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.reserve_workshop(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,m jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_reserve_workshop(account_key,m);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.finalize_workshop(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,profile_key text,plan_key text,plan_text text,validation_key text,policy_key text,storage_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_finalize_workshop(account_key,k,profile_key,plan_key,plan_text,validation_key,policy_key,storage_key);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.cloud_attempt(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,by_request boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_cloud_attempt(account_key,k,by_request);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.cloud_dependency(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,campaign uuid,base uuid,sid uuid,vid uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_cloud_dependency(account_key,campaign,base,sid,vid);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.reserve_cloud(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,m jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_reserve_cloud(account_key,m);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_content_bridge.finalize_cloud(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,k uuid,actual_digest text,actual_bytes integer,validation_key text,storage_key text,presentation jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.content_finalize_cloud(account_key,k,actual_digest,actual_bytes,validation_key,storage_key,presentation);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_content_bridge FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_content_writer;
GRANT USAGE ON SCHEMA erafield_content_bridge TO erafield_content_writer;
GRANT EXECUTE ON FUNCTION erafield_content_bridge.workshop_attempt(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean),
 erafield_content_bridge.reserve_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb),
 erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,text,text,text,text,text),
 erafield_content_bridge.cloud_attempt(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean),
 erafield_content_bridge.cloud_dependency(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid),
 erafield_content_bridge.reserve_cloud(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb),
 erafield_content_bridge.finalize_cloud(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text,jsonb) TO erafield_content_writer;
CREATE ROLE erafield_content_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_content_writer TO erafield_content_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
DO $verify$
DECLARE r oid:='erafield_content_login'::regrole; g oid:='erafield_content_writer'::regrole; n oid:='erafield_content_bridge'::regnamespace; x record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'public','CREATE')
 OR EXISTS(SELECT 1 FROM pg_namespace p WHERE p.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','auth') AND has_schema_privilege(r,p.oid,'USAGE,CREATE'))
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>7
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND
  (p.oid NOT IN('erafield_content_bridge.workshop_attempt(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean)'::regprocedure,'erafield_content_bridge.reserve_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'erafield_content_bridge.finalize_workshop(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,text,text,text,text,text)'::regprocedure,'erafield_content_bridge.cloud_attempt(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,boolean)'::regprocedure,'erafield_content_bridge.cloud_dependency(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid)'::regprocedure,'erafield_content_bridge.reserve_cloud(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure,'erafield_content_bridge.finalize_cloud(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,text,integer,text,text,jsonb)'::regprocedure) OR p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace p ON p.oid=c.relnamespace WHERE p.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','erafield_content_bridge','auth') AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','auth') AND has_function_privilege(r,p.oid,'EXECUTE') AND NOT(ns.nspname='auth' AND p.proname IN('email','jwt','role','uid') AND p.pronargs=0 AND p.prokind='f' AND NOT has_schema_privilege(r,ns.oid,'USAGE,CREATE')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee IN(r,g) AND a.privilege_type='EXECUTE')))
 THEN RAISE EXCEPTION 'Unexpected content writer privilege'; END IF;
 FOR x IN SELECT oid,rolname FROM pg_roles WHERE rolname IN('anon','authenticated','service_role','erafield_catalogue_reader','erafield_session_reader','erafield_catalogue_login','erafield_session_login','erafield_social_writer','erafield_social_login','erafield_migration_owner') LOOP
  IF has_schema_privilege(x.oid,n,'USAGE,CREATE') OR pg_has_role(x.oid,g,'MEMBER')
   OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(x.oid,p.oid,'EXECUTE'))
  THEN RAISE EXCEPTION 'Unexpected content bridge access for %',x.rolname; END IF;
 END LOOP;
 -- No broad ambient exemptions. Exact prior hosted RLS trigger fingerprint only.
 IF EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_private','erafield_session_bridge','erafield_social_bridge','erafield_content_bridge') AND nspname !~ '^pg_'),
 usable AS (SELECT * FROM ns WHERE has_schema_privilege(r,oid,'USAGE'))
 SELECT 1 FROM ns WHERE has_schema_privilege(r,oid,'CREATE')
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_class c ON c.relnamespace=u.oid WHERE CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_proc p ON p.pronamespace=u.oid WHERE has_function_privilege(r,p.oid,'EXECUTE') AND NOT(
 u.nspname='public' AND p.proname='rls_auto_enable' AND p.pronargs=0
 AND p.proowner='postgres'::regrole AND p.prorettype='event_trigger'::regtype AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
 AND encode(sha256(convert_to(rtrim(replace(pg_get_functiondef(p.oid),E'\r\n',E'\n'),E'\n'),'UTF8')),'hex')='57b81bdc0f5e5d17d43f1c935b82ff2b14b2f83bf46a06f58310d1d5f6b9be1b'
 AND (SELECT count(*) FROM pg_event_trigger e WHERE e.evtfoid=p.oid)=1
 AND EXISTS(SELECT 1 FROM pg_event_trigger e WHERE e.evtfoid=p.oid AND e.evtname='ensure_rls' AND e.evtevent='ddl_command_end' AND e.evtenabled='O' AND cardinality(e.evttags)=3 AND e.evttags @> ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO'])
 )
 UNION ALL SELECT 1 FROM pg_foreign_server f WHERE has_server_privilege(r,f.oid,'USAGE')
 UNION ALL SELECT 1 FROM pg_database d WHERE d.datallowconn AND NOT d.datistemplate AND d.datname<>current_database() AND has_database_privilege(r,d.oid,'CONNECT')
 ) THEN RAISE EXCEPTION 'Unexpected ambient content writer access'; END IF;
END;$verify$;
SET LOCAL ROLE erafield_content_writer;
DO $probe$ BEGIN
 BEGIN PERFORM erafield_content_bridge.workshop_attempt(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.reserve_workshop(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.finalize_workshop(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.cloud_attempt(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.cloud_dependency(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.reserve_cloud(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
 BEGIN PERFORM erafield_content_bridge.finalize_cloud(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);RAISE EXCEPTION 'Missing session rejection';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'SESSION_INVALID' THEN RAISE;END IF;END;
END;$probe$;
RESET ROLE;
COMMIT;
