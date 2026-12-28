-- Apply with the matching /11 service only. The content login checks exact grants.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
DO $pre$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regclass('erafield_private.workshop_transfer_totals') IS NULL
 THEN RAISE EXCEPTION 'Unexpected cloud predecessor'; END IF;
END;$pre$;
SET LOCAL ROLE erafield_migration_owner;
CREATE FUNCTION erafield_private.portable_save(
 account_key uuid,
 operation text,m jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 result jsonb;
 k uuid;
 campaign uuid;
 parent uuid;
 r erafield_private.cloud_revisions%ROWTYPE;
 p jsonb;
 outcome text;
BEGIN
 PERFORM erafield_private.lock_cloud_account(account_key);
 IF operation='list' THEN
  SELECT jsonb_build_object('used',erafield_private.cloud_charged_bytes(account_key),
    'revisions',coalesce(jsonb_agg(item ORDER BY stamp DESC),'[]'::jsonb)) INTO result
  FROM (
   SELECT a.finalized_at stamp,jsonb_build_object('revisionId',v.revision_id,'campaignId',v.campaign_id,
     'baseRevisionId',v.base_revision_id,'sha256',v.save_sha256,'bytes',v.save_bytes,
     'current',c.head_revision_id=v.revision_id,'createdAt',a.finalized_at,
     'name',d.campaign_name,'scenario',d.scenario_name,'date',d.game_date,'round',d.game_round) item
   FROM erafield_private.cloud_revisions v
   JOIN erafield_private.cloud_campaigns c USING(owner_id,campaign_id)
   JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id)
   JOIN erafield_private.cloud_revision_presentations d USING(owner_id,campaign_id,revision_id)
   WHERE v.owner_id=account_key AND v.dependency_kind='embedded' AND v.save_schema_version=2
    AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations x WHERE x.revision_id=v.revision_id)
    AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions x WHERE x.owner_id=account_key AND x.campaign_id=v.campaign_id)
   ORDER BY a.finalized_at DESC LIMIT 1000
  ) available;
 ELSIF operation='reserve' THEN
  campaign:=(m->>'campaignId')::uuid;
  parent:=(m->>'baseRevisionId')::uuid;
  IF parent IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM erafield_private.cloud_revision_receipts a
    JOIN erafield_private.cloud_revisions v USING(owner_id,campaign_id,revision_id)
    WHERE a.owner_id=account_key AND a.campaign_id=campaign AND a.revision_id=parent
     AND v.dependency_kind='embedded' AND v.save_schema_version=2
     AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations x WHERE x.revision_id=parent)
  ) THEN RAISE EXCEPTION 'INVALID_CLOUD_BASE'; END IF;
  k:=erafield_private.reserve_cloud_revision(account_key,campaign,(m->>'requestId')::uuid,
    parent,m->>'sha256',(m->>'bytes')::integer,2,m->>'gameVersion','embedded',NULL,NULL);
  SELECT * INTO STRICT r FROM erafield_private.cloud_revisions WHERE revision_id=k AND owner_id=account_key;
  SELECT a.outcome INTO outcome FROM erafield_private.cloud_revision_receipts a WHERE a.revision_id=k;
  result:=jsonb_build_object('revisionId',k,'outcome',outcome,'expiresAt',floor(extract(epoch from r.expires_at)*1000));

 ELSIF operation='commit' THEN
  k:=(m->>'revisionId')::uuid;
  SELECT * INTO STRICT r FROM erafield_private.cloud_revisions WHERE revision_id=k AND owner_id=account_key
    AND dependency_kind='embedded' AND save_schema_version=2;
  outcome:=erafield_private.finalize_cloud_revision(account_key,k,m->>'sha256',(m->>'bytes')::integer,
    m->>'validationSha256',m->>'storageSha256');
  p:=m->'presentation';
  PERFORM erafield_private.record_cloud_presentation(account_key,k,r.save_sha256,r.save_bytes,
    p->>'name',p->>'scenarioName',p->>'gameDate',(p->>'round')::bigint);
  result:=jsonb_build_object('revisionId',k,'outcome',outcome);
 ELSE RAISE EXCEPTION 'INVALID_CLOUD_OPERATION';
 END IF;
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.portable_save(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.portable_save(uuid,text,jsonb) TO postgres;
RESET ROLE;

CREATE FUNCTION erafield_content_bridge.portable_save(
 issuer_key text,subject_key uuid,session_key uuid,account_key uuid,revision bigint,aal2 boolean,expires_epoch bigint,
 operation text,m jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb;
BEGIN
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 result:=erafield_private.portable_save(account_key,operation,m);
 PERFORM erafield_social_bridge.require_player_session(issuer_key,subject_key,session_key,account_key,revision,aal2,expires_epoch);
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_content_bridge.portable_save(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_content_bridge.portable_save(text,uuid,uuid,uuid,bigint,boolean,bigint,text,jsonb)
 TO erafield_content_writer;
COMMIT;
