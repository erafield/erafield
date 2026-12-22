-- Paired with deployment /12. Only the authenticated content writer gets the bridge.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR current_database()<>'postgres'
 OR to_regprocedure('erafield_private.portable_save(uuid,text,jsonb)') IS NULL
 OR (SELECT count(*) FROM pg_proc WHERE pronamespace='erafield_content_bridge'::regnamespace
 AND has_function_privilege('erafield_content_login',oid,'EXECUTE'))<>8
 THEN RAISE EXCEPTION 'Unexpected writer profile'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
INSERT INTO erafield_private.flag_subjects(subject_id,subject_key,display_name,subject_kind) VALUES
 ('c6bf56b4-30f0-477c-9b29-267db73f2301','custom-polity','Custom polity','polity'),
 ('c6bf56b4-30f0-477c-9b29-267db73f2302','custom-institution','Custom institution','institution'),
 ('c6bf56b4-30f0-477c-9b29-267db73f2303','custom-region','Custom region','region'),
 ('c6bf56b4-30f0-477c-9b29-267db73f2304','custom-fictional','Fictional subject','fictional');

CREATE FUNCTION erafield_private.flag_submission(account_key uuid,revision bigint,operation text,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE meta jsonb:=m->'metadata';
BEGIN
 IF operation='reserve' THEN
  IF meta->>'sourceReference' IS DISTINCT FROM 'Original work'
   OR coalesce(meta->>'licenseReference','') NOT IN ('CC BY 4.0','CC0 1.0')
   OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_subjects WHERE subject_id=(meta->>'subjectId')::uuid
   AND subject_key IN ('custom-polity','custom-institution','custom-region','custom-fictional'))
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA'; END IF;
  RETURN to_jsonb(erafield_private.reserve_flag_upload(account_key,(meta->>'requestId')::uuid,revision,meta,
   m->>'sha256',(m->>'bytes')::integer,(m->>'widthPx')::integer,(m->>'heightPx')::integer,m->>'validationSha256',m->>'policySha256'));
 ELSIF operation='commit' THEN
  RETURN to_jsonb(erafield_private.finalize_flag_upload(account_key,(m->>'reservationId')::uuid,m->>'storageSha256'));
 END IF;
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA';
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_content_bridge.flag_submission(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,
 operation text,m jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.flag_submission(account_key,revision,operation,m);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_content_bridge.flag_submission(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_content_bridge.flag_submission(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb)
 TO erafield_content_writer;
COMMIT;
