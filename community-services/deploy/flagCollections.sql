-- Apply after flagDiscovery.sql. The existing session bridge remains the sole writer.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL ROLE erafield_migration_owner;
CREATE TABLE erafield_private.flag_withdrawals (
 flag_id uuid PRIMARY KEY REFERENCES erafield_private.community_flags(flag_id),
 replacement_id uuid UNIQUE REFERENCES erafield_private.community_flags(flag_id),
 withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.flag_edit_targets (
 reservation_id uuid PRIMARY KEY REFERENCES erafield_private.flag_upload_reservations(reservation_id),
 flag_id uuid NOT NULL REFERENCES erafield_private.community_flags(flag_id)
);
CREATE TABLE erafield_private.public_flag_packs (
 pack_id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
 members uuid[] NOT NULL CHECK(cardinality(members) BETWEEN 1 AND 128),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 withdrawn_at timestamptz
);
CREATE INDEX flag_pack_creator ON erafield_private.public_flag_packs(owner_id) WHERE withdrawn_at IS NULL;
ALTER TABLE erafield_private.flag_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_edit_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.public_flag_packs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.flag_withdrawals, erafield_private.flag_edit_targets, erafield_private.public_flag_packs FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE VIEW erafield_private.flag_catalogue AS
SELECT f.flag_id,f.owner_id,a.username AS creator_username,f.subject_id,s.subject_key,s.display_name AS subject_name,s.subject_kind,
 f.title,f.classification,f.flag_type,f.government_key,f.valid_from_year,f.valid_to_year,f.tags,f.attribution,f.source_reference,f.license_reference,
 b.asset_sha256,b.image_bytes,b.media_type,b.width_px,b.height_px,f.published_at,
 ctx.details AS flag_context,stat.downloads,stat.votes,stat.score,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.pack_id,'title',p.title,'position',array_position(p.members,f.flag_id),'created',p.created_at))
 FROM erafield_private.public_flag_packs p WHERE p.owner_id=f.owner_id AND p.withdrawn_at IS NULL AND f.flag_id=ANY(p.members)), '[]'::jsonb) AS pack_memberships
FROM erafield_private.community_flags f JOIN erafield_private.accounts a ON a.account_id=f.owner_id
 JOIN erafield_private.flag_subjects s USING(subject_id) JOIN erafield_private.flag_assets b USING(asset_sha256)
 LEFT JOIN erafield_private.flag_upload_completions c ON c.flag_id=f.flag_id
 LEFT JOIN erafield_private.flag_contexts ctx ON ctx.reservation_id=c.reservation_id
 CROSS JOIN LATERAL (
  SELECT count(*) FILTER(WHERE saved)::integer AS downloads,count(rating)::integer AS votes,
         round(avg(rating),2)::float8 AS score
  FROM erafield_private.flag_activity WHERE flag_id=f.flag_id
 ) stat
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_withdrawals w WHERE w.flag_id=f.flag_id)
 AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_unlistings u WHERE u.flag_id=f.flag_id AND NOT EXISTS(
 SELECT 1 FROM erafield_private.content_unlisting_epochs e JOIN erafield_private.content_reinstatements x USING(decision_id) WHERE e.flag_unlisting_id=u.unlisting_id
));


ALTER FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) RENAME TO flag_submission_v2;
CREATE FUNCTION erafield_private.flag_submission(account_key uuid,revision bigint,operation text,m jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE k uuid; original uuid; target uuid; ids uuid[]; result jsonb;
BEGIN
 IF operation='activity' THEN
  RETURN erafield_private.flag_submission_v2(account_key,revision,operation,m);
 END IF;
 PERFORM erafield_private.lock_publishing_account(account_key,true);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=account_key AND governance_revision=revision)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_STALE_ACCOUNT'; END IF;

 IF operation='withdraw' THEN
  k:=(m->>'flagId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.community_flags WHERE flag_id=k AND owner_id=account_key)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_NOT_OWNED'; END IF;
  INSERT INTO erafield_private.flag_withdrawals(flag_id) VALUES(k) ON CONFLICT DO NOTHING;
  -- Retire empty packs without touching temporarily moderated members.
  UPDATE erafield_private.public_flag_packs p SET withdrawn_at=clock_timestamp()
   WHERE p.owner_id=account_key AND p.withdrawn_at IS NULL AND k=ANY(p.members)
   AND NOT EXISTS(SELECT 1 FROM unnest(p.members) AS member(id)
    WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_withdrawals w WHERE w.flag_id=member.id));
  RETURN to_jsonb(k);
 ELSIF operation='withdraw-pack' THEN
  k:=(m->>'packId')::uuid;
  UPDATE erafield_private.public_flag_packs SET withdrawn_at=coalesce(withdrawn_at,clock_timestamp())
   WHERE pack_id=k AND owner_id=account_key;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_NOT_OWNED'; END IF;
  RETURN to_jsonb(k);
 ELSIF operation='publish-pack' THEN
  k:=(m->>'packId')::uuid;
  ids:=ARRAY(SELECT jsonb_array_elements_text(m->'flagIds')::uuid);
  IF cardinality(ids) NOT BETWEEN 1 AND 128 OR cardinality(ids)<>(SELECT count(*) FROM erafield_private.flag_catalogue WHERE owner_id=account_key AND flag_id=ANY(ids))
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_NOT_OWNED'; END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.public_flag_packs WHERE pack_id=k AND owner_id=account_key AND title=m->>'title' AND members=ids AND withdrawn_at IS NULL)
  THEN RETURN to_jsonb(k); END IF;
  IF (SELECT count(*) FROM erafield_private.public_flag_packs WHERE owner_id=account_key AND withdrawn_at IS NULL)>=32
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_METADATA_LIMIT'; END IF;
  INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members) VALUES(k,account_key,m->>'title',ids)
   ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN to_jsonb(k);
 END IF;

 -- Keep immutable publication and storage receipts. Link a revision only
 -- after its new asset was verified. The old listing stays live until then.
 IF operation IN ('reserve','reserve-edit') THEN
  original:=(m->>'replaces')::uuid;
  IF (operation='reserve-edit') IS DISTINCT FROM (original IS NOT NULL)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA'; END IF;
  operation:='reserve';
  -- A retried upload cannot acquire a replacement target after reservation.
  IF EXISTS(SELECT 1 FROM erafield_private.flag_upload_reservations r
    LEFT JOIN erafield_private.flag_edit_targets t USING(reservation_id)
    WHERE r.owner_id=account_key AND r.request_id=(m->'metadata'->>'requestId')::uuid
     AND t.flag_id IS DISTINCT FROM original)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  IF coalesce(length(btrim(m->'context'->>'description')),0)=0 OR coalesce(jsonb_array_length(m->'context'->'countries'),0)=0
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA'; END IF;
  IF original IS NOT NULL AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=original AND owner_id=account_key)
   AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_upload_reservations r JOIN erafield_private.flag_edit_targets t USING(reservation_id)
     JOIN erafield_private.flag_upload_completions c USING(reservation_id)
     WHERE r.owner_id=account_key AND r.request_id=(m->'metadata'->>'requestId')::uuid AND t.flag_id=original)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_NOT_OWNED'; END IF;
 END IF;
 result:=erafield_private.flag_submission_v2(account_key,revision,operation,m);
 k:=(result#>>'{}')::uuid;
 IF operation='reserve' THEN
  IF original IS NOT NULL THEN
   INSERT INTO erafield_private.flag_edit_targets(reservation_id,flag_id) VALUES(k,original) ON CONFLICT DO NOTHING;
  END IF;
  IF original IS DISTINCT FROM (SELECT flag_id FROM erafield_private.flag_edit_targets WHERE reservation_id=k)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 ELSIF operation='commit' THEN
  SELECT flag_id INTO target FROM erafield_private.flag_edit_targets WHERE reservation_id=(m->>'reservationId')::uuid;
  IF target IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM erafield_private.flag_withdrawals WHERE flag_id=target AND replacement_id=k) THEN RETURN result; END IF;
   IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=target AND owner_id=account_key)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_NOT_OWNED'; END IF;
   INSERT INTO erafield_private.flag_withdrawals(flag_id,replacement_id) VALUES(target,k);
   UPDATE erafield_private.public_flag_packs SET members=array_replace(members,target,k)
    WHERE owner_id=account_key AND withdrawn_at IS NULL AND target=ANY(members);
  END IF;
 END IF;
 RETURN result;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.flag_submission(uuid,bigint,text,jsonb) TO postgres;
RESET ROLE;
COMMIT;
