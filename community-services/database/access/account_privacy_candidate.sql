-- Explicit self-service application metadata export, no provider table reads/writes.
-- This is not a full legal access/erasure process, nor a staff data export grant.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regnamespace('erafield_account_privacy') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN('erafield_privacy_login','erafield_privacy_reader'))
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='erafield_session_bridge.read_current_binding(text,uuid,uuid)'::regprocedure
 AND proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
 AND encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex')='229d7b2a70d5c61e4a9732388ce5b1c96d3207e44ec0f6b475ddffaa0a636906')
 THEN RAISE EXCEPTION 'Unexpected privacy baseline';END IF;
END;$pre$;
SET LOCAL createrole_self_grant='set';
CREATE ROLE erafield_privacy_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_privacy_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_privacy_reader TO erafield_privacy_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_account_privacy AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_account_privacy FROM PUBLIC,anon,authenticated,service_role;
-- Exact application-owned columns; no auth tables, staff notes, evidence blobs,
-- storage paths, secrets or other participants' identifiers.
SET LOCAL ROLE erafield_migration_owner;
GRANT SELECT(account_id,username,created_at,username_changed_at,status,role,governance_revision,publishing_restricted_until) ON erafield_private.accounts TO postgres;
GRANT SELECT(owner_id,scenario_id,created_at,visibility,current_version_id) ON erafield_private.scenarios TO postgres;
GRANT SELECT(scenario_id,version_id,ordinal,title,package_sha256,package_bytes,created_at) ON erafield_private.scenario_versions TO postgres;
GRANT SELECT(owner_id,campaign_id,revision_id,base_revision_id,save_sha256,save_bytes,save_schema_version,game_version,dependency_kind,scenario_id,scenario_version_id,reserved_at) ON erafield_private.cloud_revisions TO postgres;
GRANT SELECT(revision_id,outcome,finalized_at) ON erafield_private.cloud_revision_receipts TO postgres;
GRANT SELECT(revision_id,reason,completed_at) ON erafield_private.cloud_reclamations TO postgres;
GRANT SELECT(owner_id,campaign_id,head_revision_id,created_at) ON erafield_private.cloud_campaigns TO postgres;
GRANT SELECT(owner_id,campaign_id) ON erafield_private.cloud_campaign_deletions TO postgres;
GRANT SELECT(account_id,scenario_id,stars,created_at,updated_at) ON erafield_private.workshop_ratings TO postgres;
GRANT SELECT(account_id,scenario_id,created_at) ON erafield_private.workshop_bookmarks TO postgres;
GRANT SELECT(account_id,receipt_id,scenario_id,version_id,recorded_at) ON erafield_private.workshop_download_receipts TO postgres;
GRANT SELECT(author_id,revision_id,scenario_id,reviewed_version_id,previous_revision_id,ordinal,body,created_at) ON erafield_private.workshop_review_revisions TO postgres;
GRANT SELECT(reporter_id,report_id,scenario_id,version_id,flag_id,category,explanation,created_at) ON erafield_private.content_reports TO postgres;
GRANT SELECT(reporter_id,report_id,revision_id,displayed_version_id,category,explanation,created_at) ON erafield_private.workshop_review_reports TO postgres;
GRANT SELECT(owner_id,flag_id,subject_id,asset_sha256,title,classification,flag_type,government_key,valid_from_year,valid_to_year,tags,attribution,source_reference,license_reference,published_at) ON erafield_private.community_flags TO postgres;
GRANT SELECT(appellant_id,appeal_id,sanction_event_id,sanction_revision,explanation,created_at) ON erafield_private.account_sanction_appeals TO postgres;
GRANT SELECT(account_id,request_id,operation,target_session,cutoff) ON erafield_private.application_session_revocations TO postgres;
GRANT SELECT(account_id,request_id,abandoned_at) ON erafield_private.application_session_abandonments TO postgres;
RESET ROLE;
CREATE FUNCTION erafield_account_privacy.export_page(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,expected_governance bigint,aal2 boolean,expires_epoch bigint,section_key text,after_key uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE output jsonb; page jsonb; next_id uuid; valid_cursor boolean;
BEGIN
 IF account_key IS NULL OR account_key='00000000-0000-0000-0000-000000000000'::uuid OR expected_governance IS NULL OR expected_governance<0 OR aal2 IS NULL
 OR expires_epoch IS NULL OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR expires_epoch>9007199254740
 OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF section_key IS NULL OR section_key NOT IN('profile','publications','campaigns','cloudRevisions','ratings','bookmarks','downloads','reviews','reports','reviewReports','flags','sanctionAppeals','sessionRevocations','sessionAbandonments')
 OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 OR after_key='00000000-0000-0000-0000-000000000000'::uuid OR (section_key='profile' AND after_key IS NOT NULL)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_PRIVACY_EXPORT';END IF;
 -- Current account row lock serializes own normal mutations. Each page is a
 -- current projection, not a retained snapshot spanning separate requests.
 PERFORM 1 FROM erafield_private.accounts a WHERE a.account_id=account_key AND a.status='active' AND a.governance_revision=expected_governance FOR UPDATE;
 IF NOT FOUND OR expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 -- Static bounded union. The section predicate selects exactly one branch.
 -- Never SELECT * from provider or application tables into an export.
 WITH selected AS (
  SELECT a.account_id AS id,jsonb_build_object('id',a.account_id,'username',a.username,'createdAt',a.created_at,'usernameChangedAt',a.username_changed_at,'status',a.status,'role',a.role,'publishingRestrictedUntil',a.publishing_restricted_until) AS item
  FROM erafield_private.accounts a WHERE section_key='profile' AND a.account_id=account_key
  UNION ALL
  SELECT v.version_id,jsonb_build_object('id',v.version_id,'scenarioId',v.scenario_id,'title',v.title,'ordinal',v.ordinal,'sha256',v.package_sha256,'bytes',v.package_bytes,'createdAt',v.created_at,'visibility',s.visibility,'current',coalesce(s.current_version_id=v.version_id,false))
  FROM erafield_private.scenario_versions v JOIN erafield_private.scenarios s USING(scenario_id) WHERE section_key='publications' AND s.owner_id=account_key
  UNION ALL
  SELECT c.campaign_id,jsonb_build_object('id',c.campaign_id,'headRevisionId',c.head_revision_id,'createdAt',c.created_at,'deletionRequested',d.campaign_id IS NOT NULL)
  FROM erafield_private.cloud_campaigns c LEFT JOIN erafield_private.cloud_campaign_deletions d USING(owner_id,campaign_id) WHERE section_key='campaigns' AND c.owner_id=account_key
  UNION ALL
  SELECT r.revision_id,jsonb_build_object('id',r.revision_id,'campaignId',r.campaign_id,'baseRevisionId',r.base_revision_id,'sha256',r.save_sha256,'bytes',r.save_bytes,'schemaVersion',r.save_schema_version,'gameVersion',r.game_version,'dependencyKind',r.dependency_kind,'scenarioId',r.scenario_id,'scenarioVersionId',r.scenario_version_id,'reservedAt',r.reserved_at,'outcome',c.outcome,'finalizedAt',c.finalized_at,'reclamationReason',d.reason,'reclaimedAt',d.completed_at)
  FROM erafield_private.cloud_revisions r LEFT JOIN erafield_private.cloud_revision_receipts c USING(revision_id) LEFT JOIN erafield_private.cloud_reclamations d USING(revision_id) WHERE section_key='cloudRevisions' AND r.owner_id=account_key
  UNION ALL
  SELECT r.scenario_id,jsonb_build_object('id',r.scenario_id,'stars',r.stars,'createdAt',r.created_at,'updatedAt',r.updated_at) FROM erafield_private.workshop_ratings r WHERE section_key='ratings' AND r.account_id=account_key
  UNION ALL
  SELECT r.scenario_id,jsonb_build_object('id',r.scenario_id,'createdAt',r.created_at) FROM erafield_private.workshop_bookmarks r WHERE section_key='bookmarks' AND r.account_id=account_key
  UNION ALL
  SELECT r.receipt_id,jsonb_build_object('id',r.receipt_id,'scenarioId',r.scenario_id,'versionId',r.version_id,'recordedAt',r.recorded_at) FROM erafield_private.workshop_download_receipts r WHERE section_key='downloads' AND r.account_id=account_key
  UNION ALL
  SELECT r.revision_id,jsonb_build_object('id',r.revision_id,'scenarioId',r.scenario_id,'reviewedVersionId',r.reviewed_version_id,'previousRevisionId',r.previous_revision_id,'ordinal',r.ordinal,'body',r.body,'createdAt',r.created_at) FROM erafield_private.workshop_review_revisions r WHERE section_key='reviews' AND r.author_id=account_key
  UNION ALL
  SELECT r.report_id,jsonb_build_object('id',r.report_id,'scenarioId',r.scenario_id,'versionId',r.version_id,'flagId',r.flag_id,'category',r.category,'explanation',r.explanation,'createdAt',r.created_at) FROM erafield_private.content_reports r WHERE section_key='reports' AND r.reporter_id=account_key
  UNION ALL
  SELECT r.report_id,jsonb_build_object('id',r.report_id,'revisionId',r.revision_id,'displayedVersionId',r.displayed_version_id,'category',r.category,'explanation',r.explanation,'createdAt',r.created_at) FROM erafield_private.workshop_review_reports r WHERE section_key='reviewReports' AND r.reporter_id=account_key
  UNION ALL
  SELECT r.flag_id,jsonb_build_object('id',r.flag_id,'subjectId',r.subject_id,'assetSha256',r.asset_sha256,'title',r.title,'classification',r.classification,'flagType',r.flag_type,'governmentKey',r.government_key,'validFromYear',r.valid_from_year,'validToYear',r.valid_to_year,'tags',r.tags,'attribution',r.attribution,'sourceReference',r.source_reference,'licenseReference',r.license_reference,'publishedAt',r.published_at) FROM erafield_private.community_flags r WHERE section_key='flags' AND r.owner_id=account_key
  UNION ALL
  SELECT r.appeal_id,jsonb_build_object('id',r.appeal_id,'sanctionEventId',r.sanction_event_id,'sanctionRevision',r.sanction_revision::text,'explanation',r.explanation,'createdAt',r.created_at) FROM erafield_private.account_sanction_appeals r WHERE section_key='sanctionAppeals' AND r.appellant_id=account_key
  UNION ALL
  SELECT r.request_id,jsonb_build_object('id',r.request_id,'operation',r.operation,'targetSessionId',r.target_session,'cutoff',r.cutoff) FROM erafield_private.application_session_revocations r WHERE section_key='sessionRevocations' AND r.account_id=account_key
  UNION ALL
  SELECT r.request_id,jsonb_build_object('id',r.request_id,'abandonedAt',r.abandoned_at) FROM erafield_private.application_session_abandonments r WHERE section_key='sessionAbandonments' AND r.account_id=account_key
 ), bounded AS (
  SELECT id,item FROM selected WHERE after_key IS NULL OR id>after_key ORDER BY id LIMIT page_limit+1
 ), returned AS (SELECT id,item FROM bounded ORDER BY id LIMIT page_limit)
 SELECT coalesce((SELECT jsonb_agg(item ORDER BY id) FROM returned),'[]'::jsonb),
 CASE WHEN (SELECT count(*) FROM bounded)>page_limit THEN (SELECT id FROM returned ORDER BY id DESC LIMIT 1) ELSE NULL END,
 after_key IS NULL OR EXISTS(SELECT 1 FROM selected WHERE id=after_key)
 INTO page,next_id,valid_cursor;
 IF NOT valid_cursor THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PRIVACY_CURSOR_STALE';END IF;
 IF section_key='profile' AND jsonb_array_length(page)<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID';END IF;
 IF expires_epoch<=extract(epoch FROM clock_timestamp()) OR NOT EXISTS(SELECT 1 FROM erafield_session_bridge.read_current_binding(issuer_key,subject_key,session_key) b WHERE b."accountId"=account_key AND b."governanceRevision"=expected_governance::text AND b."mfaCurrent"=aal2)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 output:=jsonb_build_object('schemaVersion',1,'accountId',account_key,'section',section_key,'items',page,'nextAfterId',next_id);
 IF octet_length(output::text)>524288 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PRIVACY_EXPORT_LIMIT';END IF;
 RETURN output;
END;$body$;
REVOKE ALL ON FUNCTION erafield_account_privacy.export_page(text,uuid,uuid,uuid,bigint,boolean,bigint,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_account_privacy TO erafield_privacy_reader;
GRANT EXECUTE ON FUNCTION erafield_account_privacy.export_page(text,uuid,uuid,uuid,bigint,boolean,bigint,text,uuid,integer) TO erafield_privacy_reader;
DO $verify$
DECLARE r oid:='erafield_privacy_login'::regrole;g oid:='erafield_privacy_reader'::regrole;n oid:='erafield_account_privacy'::regnamespace;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND rolconnlimit=2 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_database_privilege(r,current_database(),'CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>1
 OR has_schema_privilege(r,'erafield_private','USAGE,CREATE') OR has_schema_privilege(r,'auth','USAGE,CREATE')
 OR EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_account_login','erafield_session_login','erafield_session_control_login','erafield_content_login','erafield_staff_login') AND (has_schema_privilege(x.oid,n,'USAGE,CREATE') OR has_function_privilege(x.oid,'erafield_account_privacy.export_page(text,uuid,uuid,uuid,bigint,boolean,bigint,text,uuid,integer)'::regprocedure,'EXECUTE')))
 THEN RAISE EXCEPTION 'Unexpected privacy role';END IF;
END;$verify$;
COMMIT;
