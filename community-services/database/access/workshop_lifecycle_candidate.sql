-- Workshop lifecycle successor. Requires the reviewed versioned-social upgrade.
-- No activation, provider mutation, or alteration of previous migration bytes.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
DECLARE r oid:='erafield_social_login'::regrole; g oid:='erafield_social_writer'::regrole; n oid:='erafield_social_bridge'::regnamespace;
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regclass('erafield_private.scenario_withdrawals') IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=r AND NOT rolcanlogin AND rolconnlimit=2 AND NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE oid=g AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT count(*) FROM pg_auth_members WHERE member=r)<>1 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=g)
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r AND roleid=g AND inherit_option AND NOT set_option AND NOT admin_option)
 OR NOT pg_has_role(r,g,'USAGE') OR pg_has_role(r,g,'SET')
 OR NOT has_schema_privilege(r,n,'USAGE') OR has_schema_privilege(r,n,'CREATE')
 OR has_schema_privilege(r,'auth','USAGE,CREATE') OR has_schema_privilege(r,'erafield_private','USAGE,CREATE')
 OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>6
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND
 (((p.oid=ANY(ARRAY[to_regprocedure('erafield_social_bridge.get_current_state(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid)'),to_regprocedure('erafield_social_bridge.rate_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,integer)'),to_regprocedure('erafield_social_bridge.bookmark_current(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,boolean)'),to_regprocedure('erafield_social_bridge.remove_bookmark(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid)'),to_regprocedure('erafield_social_bridge.list_bookmarks(text,uuid,uuid,uuid,bigint,boolean,bigint,integer)'),to_regprocedure('erafield_social_bridge.submit_report(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text)')])) IS NOT TRUE)
 OR p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 THEN RAISE EXCEPTION 'Unexpected versioned social baseline'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE TABLE erafield_private.scenario_withdrawals(
 scenario_id uuid PRIMARY KEY REFERENCES erafield_private.scenarios(scenario_id),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 version_id uuid NOT NULL,
 prior_visibility_revision bigint NOT NULL CHECK(prior_visibility_revision>=0),
 withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(owner_id,request_id),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id)
);
ALTER TABLE erafield_private.scenario_withdrawals ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.scenario_withdrawals FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
REVOKE ALL ON erafield_private.scenario_withdrawals FROM PUBLIC,anon,authenticated,service_role;

-- Exact currently distributable scenario, bounded keyset page. Reviews retain
-- their reviewed version and are not rewritten when a new version goes live.
CREATE FUNCTION erafield_private.workshop_review_page(s_id uuid,v_id uuid,after_id uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE cursor_time timestamptz; result jsonb;
BEGIN
 IF s_id IS NULL OR v_id IS NULL OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=s_id AND p.version_id=v_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC';END IF;
 IF after_id IS NOT NULL THEN
  -- Historical cursor survives a review edit/hide, but never crosses scenario.
  SELECT r.created_at INTO cursor_time FROM erafield_private.workshop_review_revisions r WHERE r.scenario_id=s_id AND r.revision_id=after_id AND r.body IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revisionId',x.revision_id,'reviewedVersionId',x.reviewed_version_id,'reviewedVersionOrdinal',x.reviewed_version_ordinal,'authorUsername',x.author_username,'body',x.body,'createdAt',x.created_at) ORDER BY x.created_at DESC,x.revision_id DESC),'[]'::jsonb) INTO result
 FROM (SELECT * FROM erafield_private.workshop_visible_reviews r WHERE r.scenario_id=s_id AND (after_id IS NULL OR (r.created_at,r.revision_id)<(cursor_time,after_id)) ORDER BY r.created_at DESC,r.revision_id DESC LIMIT page_limit+1) x;
 RETURN result;
END;$f$;

CREATE FUNCTION erafield_private.workshop_own_review(actor uuid,s_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r erafield_private.workshop_review_revisions%ROWTYPE; held boolean;
BEGIN
 SELECT * INTO r FROM erafield_private.workshop_review_heads h WHERE h.scenario_id=s_id AND h.author_id=actor;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions x JOIN erafield_private.workshop_review_reports z USING(revision_id) JOIN erafield_private.workshop_review_decisions d USING(report_id) WHERE x.scenario_id=s_id AND x.author_id=actor AND d.outcome='hide') INTO held;
 RETURN jsonb_build_object('revisionId',r.revision_id,'reviewedVersionId',r.reviewed_version_id,'body',r.body,'moderationHeld',held);
END;$f$;

-- Owner-only version history, including hidden/withdrawn publications. No
-- storage key, provider ID, raw policy receipt or another owner's metadata.
CREATE FUNCTION erafield_private.workshop_own_page(actor uuid,after_id uuid,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE cursor_time timestamptz; result jsonb;
BEGIN
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 IF after_id IS NOT NULL THEN
  SELECT s.created_at INTO cursor_time FROM erafield_private.scenarios s WHERE s.scenario_id=after_id AND s.owner_id=actor AND s.current_version_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('scenarioId',x.scenario_id,'versionId',x.current_version_id,'title',x.title,'ordinal',x.ordinal,'visibility',x.visibility,'visibilityRevision',x.visibility_revision::text,'distributable',x.distributable) ORDER BY x.created_at DESC,x.scenario_id DESC),'[]'::jsonb) INTO result
 FROM (SELECT s.*,v.title,v.ordinal,EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications p WHERE p.scenario_id=s.scenario_id AND p.version_id=s.current_version_id) AS distributable
 FROM erafield_private.scenarios s JOIN erafield_private.scenario_versions v ON v.scenario_id=s.scenario_id AND v.version_id=s.current_version_id
 WHERE s.owner_id=actor AND (after_id IS NULL OR (s.created_at,s.scenario_id)<(cursor_time,after_id)) ORDER BY s.created_at DESC,s.scenario_id DESC LIMIT page_limit+1) x;
 RETURN result;
END;$f$;

CREATE FUNCTION erafield_private.workshop_own_versions(actor uuid,s_id uuid,before_ordinal integer,page_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 25 OR before_ordinal IS NOT NULL AND before_ordinal<=1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_CATALOGUE_QUERY';END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.scenarios s WHERE s.scenario_id=s_id AND s.owner_id=actor AND s.current_version_id IS NOT NULL) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='OWN_PUBLICATION_NOT_FOUND';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('versionId',x.version_id,'ordinal',x.ordinal,'title',x.title,'bytes',x.package_bytes,'publishedAt',x.finalized_at,'current',x.is_current) ORDER BY x.ordinal DESC),'[]'::jsonb) INTO result
 FROM (SELECT v.version_id,v.ordinal,v.title,v.package_bytes,r.finalized_at,s.current_version_id=v.version_id AS is_current
 FROM erafield_private.scenario_versions v JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.publication_reservations r ON r.scenario_id=v.scenario_id AND r.version_id=v.version_id AND r.owner_id=actor AND r.finalized_at IS NOT NULL
 JOIN erafield_private.scenario_admissions a ON a.scenario_id=v.scenario_id AND a.version_id=v.version_id
 WHERE v.scenario_id=s_id AND s.owner_id=actor AND (before_ordinal IS NULL OR v.ordinal<before_ordinal) ORDER BY v.ordinal DESC LIMIT page_limit+1) x;
 RETURN result;
END;$f$;

CREATE FUNCTION erafield_private.workshop_withdraw(actor uuid,request_key uuid,s_id uuid,v_id uuid,expected_revision bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE previous erafield_private.scenario_withdrawals%ROWTYPE; s erafield_private.scenarios%ROWTYPE; at_time timestamptz;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor,false);
 IF request_key IS NULL OR request_key='00000000-0000-0000-0000-000000000000' OR expected_revision IS NULL OR expected_revision<0 OR s_id IS NULL OR v_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_WITHDRAWAL';END IF;
 SELECT * INTO previous FROM erafield_private.scenario_withdrawals WHERE owner_id=actor AND request_id=request_key;
 IF FOUND THEN
  IF ROW(previous.scenario_id,previous.version_id,previous.prior_visibility_revision) IS DISTINCT FROM ROW(s_id,v_id,expected_revision) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';END IF;
  RETURN jsonb_build_object('requestId',request_key,'scenarioId',s_id,'versionId',v_id,'visibility','withdrawn','visibilityRevision',(expected_revision+1)::text);
 END IF;
 SELECT * INTO s FROM erafield_private.scenarios WHERE scenario_id=s_id AND owner_id=actor FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='OWN_PUBLICATION_NOT_FOUND';END IF;
 IF s.visibility<>'published' OR s.current_version_id IS DISTINCT FROM v_id OR s.visibility_revision<>expected_revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_PUBLICATION_POINTER';END IF;
 -- Withdrawal and cancellation commit together. Existing admitted versions,
 -- creator bindings and cloud dependency snapshots remain retained.
 at_time:=clock_timestamp();
 UPDATE erafield_private.publication_reservations SET cancelled_at=at_time WHERE scenario_id=s_id AND owner_id=actor AND finalized_at IS NULL AND cancelled_at IS NULL;
 UPDATE erafield_private.scenarios SET visibility='withdrawn' WHERE scenario_id=s_id;
 INSERT INTO erafield_private.scenario_withdrawals(scenario_id,owner_id,request_id,version_id,prior_visibility_revision,withdrawn_at) VALUES(s_id,actor,request_key,v_id,expected_revision,at_time);
 RETURN jsonb_build_object('requestId',request_key,'scenarioId',s_id,'versionId',v_id,'visibility','withdrawn','visibilityRevision',(expected_revision+1)::text);
END;$f$;

CREATE FUNCTION erafield_private.workshop_write_review(actor uuid,request_key uuid,s_id uuid,v_id uuid,expected uuid,review_body text) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ SELECT erafield_private.write_workshop_review(actor,request_key,s_id,v_id,expected,review_body) $f$;
CREATE FUNCTION erafield_private.workshop_report_review(actor uuid,request_key uuid,s_id uuid,v_id uuid,revision_key uuid,category_key text,explanation_text text) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ SELECT erafield_private.report_workshop_review(actor,request_key,s_id,v_id,revision_key,category_key,explanation_text) $f$;
REVOKE ALL ON FUNCTION erafield_private.workshop_write_review(uuid,uuid,uuid,uuid,uuid,text),erafield_private.workshop_report_review(uuid,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role,erafield_social_writer,erafield_social_login;
REVOKE ALL ON FUNCTION erafield_private.workshop_review_page(uuid,uuid,uuid,integer),erafield_private.workshop_own_review(uuid,uuid),erafield_private.workshop_own_page(uuid,uuid,integer),erafield_private.workshop_own_versions(uuid,uuid,integer,integer),erafield_private.workshop_withdraw(uuid,uuid,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_private.workshop_review_page(uuid,uuid,uuid,integer),erafield_private.workshop_own_review(uuid,uuid),erafield_private.workshop_own_page(uuid,uuid,integer),erafield_private.workshop_own_versions(uuid,uuid,integer,integer),erafield_private.workshop_withdraw(uuid,uuid,uuid,uuid,bigint),erafield_private.workshop_write_review(uuid,uuid,uuid,uuid,uuid,text),erafield_private.workshop_report_review(uuid,uuid,uuid,uuid,uuid,text,text) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_social_bridge.review_page(s_id uuid,v_id uuid,after_id uuid,page_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$ SELECT erafield_private.workshop_review_page(s_id,v_id,after_id,page_limit) $f$;
CREATE FUNCTION erafield_social_bridge.own_review(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,s_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_own_review(account_key,s_id);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.write_review(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,request_key uuid,s_id uuid,v_id uuid,expected uuid,review_body text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result uuid;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_write_review(account_key,request_key,s_id,v_id,expected,review_body);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.report_review(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,request_key uuid,s_id uuid,v_id uuid,revision_key uuid,category_key text,explanation_text text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result uuid;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_report_review(account_key,request_key,s_id,v_id,revision_key,category_key,explanation_text);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.own_publications(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,after_id uuid,page_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_own_page(account_key,after_id,page_limit);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.own_versions(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,s_id uuid,before_ordinal integer,page_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_own_versions(account_key,s_id,before_ordinal,page_limit);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
CREATE FUNCTION erafield_social_bridge.withdraw_publication(issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,request_key uuid,s_id uuid,v_id uuid,expected_revision bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.workshop_withdraw(account_key,request_key,s_id,v_id,expected_revision);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_social_bridge.review_page(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.review_page(uuid,uuid,uuid,integer) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.own_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.own_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.write_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.write_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.report_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.report_review(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,uuid,text,text) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.own_publications(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.own_publications(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.own_versions(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.own_versions(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,integer,integer) TO erafield_social_writer;
REVOKE ALL ON FUNCTION erafield_social_bridge.withdraw_publication(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role,erafield_catalogue_reader,erafield_session_reader,erafield_social_writer,erafield_social_login;
GRANT EXECUTE ON FUNCTION erafield_social_bridge.withdraw_publication(text,uuid,uuid,uuid,bigint,boolean,bigint,uuid,uuid,uuid,bigint) TO erafield_social_writer;
DO $verify$
DECLARE r oid:='erafield_social_login'::regrole;g oid:='erafield_social_writer'::regrole;n oid:='erafield_social_bridge'::regnamespace;
BEGIN
 IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE'))<>13
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(r,p.oid,'EXECUTE') AND (p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']))
 OR EXISTS(SELECT 1 FROM pg_roles x WHERE x.rolname IN('anon','authenticated','service_role','erafield_catalogue_login','erafield_session_login','erafield_content_login','erafield_account_login') AND (has_schema_privilege(x.oid,n,'USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n AND has_function_privilege(x.oid,p.oid,'EXECUTE'))))
 OR EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace='erafield_private'::regnamespace AND has_function_privilege(r,p.oid,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN(n,'erafield_private'::regnamespace,'auth'::regnamespace) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'Unexpected Workshop lifecycle access';END IF;
END;$verify$;
COMMIT;
