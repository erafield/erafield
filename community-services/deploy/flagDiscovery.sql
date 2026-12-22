-- Apply after flagPublishing.sql. Preserve the visibility rules from 015_content_reinstatement.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL ROLE erafield_migration_owner;
CREATE TABLE erafield_private.flag_contexts (
 reservation_id uuid PRIMARY KEY REFERENCES erafield_private.flag_upload_reservations(reservation_id),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object' AND octet_length(details::text)<=16000
   AND details ?& ARRAY['countries','aliases','ideologies','description','usage']
   AND jsonb_array_length(details->'countries') BETWEEN 0 AND 6
   AND jsonb_array_length(details->'aliases') BETWEEN 0 AND 12
   AND jsonb_array_length(details->'ideologies') BETWEEN 0 AND 8)
);
CREATE TABLE erafield_private.flag_activity (
 flag_id uuid NOT NULL REFERENCES erafield_private.community_flags(flag_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 saved boolean NOT NULL DEFAULT false, rating smallint CHECK(rating BETWEEN 1 AND 5),
 PRIMARY KEY(flag_id,actor_id)
);
REVOKE ALL ON erafield_private.flag_contexts, erafield_private.flag_activity FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE erafield_private.flag_contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_activity ENABLE ROW LEVEL SECURITY;

-- Keep the restricted reader's existing projection and ACL. Never expose a voter ID.
CREATE OR REPLACE VIEW erafield_private.flag_catalogue AS
SELECT f.flag_id,f.owner_id,a.username AS creator_username,f.subject_id,s.subject_key,s.display_name AS subject_name,s.subject_kind,
 f.title,f.classification,f.flag_type,f.government_key,f.valid_from_year,f.valid_to_year,f.tags,f.attribution,f.source_reference,f.license_reference,
 b.asset_sha256,b.image_bytes,b.media_type,b.width_px,b.height_px,f.published_at,
 ctx.details AS flag_context,stat.downloads,stat.votes,stat.score
FROM erafield_private.community_flags f JOIN erafield_private.accounts a ON a.account_id=f.owner_id
 JOIN erafield_private.flag_subjects s USING(subject_id) JOIN erafield_private.flag_assets b USING(asset_sha256)
 LEFT JOIN erafield_private.flag_upload_completions c ON c.flag_id=f.flag_id
 LEFT JOIN erafield_private.flag_contexts ctx ON ctx.reservation_id=c.reservation_id
 CROSS JOIN LATERAL (
  SELECT count(*) FILTER(WHERE saved)::integer AS downloads,count(rating)::integer AS votes,
         round(avg(rating),2)::float8 AS score
  FROM erafield_private.flag_activity WHERE flag_id=f.flag_id
 ) stat
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=f.flag_id AND NOT EXISTS(
 SELECT 1 FROM erafield_private.content_unlisting_epochs e JOIN erafield_private.content_reinstatements x USING(decision_id) WHERE e.flag_unlisting_id=u.unlisting_id
));

ALTER FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) RENAME TO flag_submission_v1;
CREATE FUNCTION erafield_private.flag_submission(account_key uuid,revision bigint,operation text,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result jsonb; k uuid; value integer;
BEGIN
 IF operation='activity' THEN
  k:=(m->>'flagId')::uuid;
  PERFORM erafield_private.lock_publishing_account(account_key,false);
  IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=account_key AND governance_revision=revision)
    OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=k AND owner_id<>account_key)
    OR coalesce(m->>'action','') NOT IN ('save','rate') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA';
  END IF;
  IF m->>'action'='rate' THEN
   value:=(m->>'rating')::int;
   IF value IS NULL OR value NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Invalid rating'; END IF;
  END IF;
  INSERT INTO erafield_private.flag_activity AS old(flag_id,actor_id,saved,rating)
   VALUES(k,account_key,value IS NULL,value)
   ON CONFLICT(flag_id,actor_id) DO UPDATE SET saved=old.saved OR excluded.saved,rating=coalesce(excluded.rating,old.rating);
  RETURN to_jsonb(k);
 END IF;
 result:=erafield_private.flag_submission_v1(account_key,revision,operation,m);
 IF operation='reserve' AND m ? 'context' THEN
  k:=(result#>>'{}')::uuid;
  INSERT INTO erafield_private.flag_contexts(reservation_id,details) VALUES(k,m->'context') ON CONFLICT DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_contexts WHERE reservation_id=k AND details=m->'context') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
  END IF;
 END IF;
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) TO postgres;
RESET ROLE;
COMMIT;
