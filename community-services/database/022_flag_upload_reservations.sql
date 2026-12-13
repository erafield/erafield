-- Committed intent before any external write; immutable completion.
-- Shared canonical digests are never automatically deleted by this migration.
BEGIN;
CREATE TABLE erafield_private.flag_upload_reservations(
 reservation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 governance_revision bigint NOT NULL CHECK(governance_revision>=0),
 metadata jsonb NOT NULL CHECK(jsonb_typeof(metadata)='object' AND octet_length(metadata::text)<=20000 AND (metadata->>'requestId')::uuid=request_id),
 asset_sha256 text COLLATE "C" NOT NULL CHECK(char_length(asset_sha256)=64 AND asset_sha256 ~ '^[a-f0-9]{64}$'),
 image_bytes integer NOT NULL CHECK(image_bytes BETWEEN 1 AND 2000000),
 width_px integer NOT NULL CHECK(width_px BETWEEN 1 AND 4096),
 height_px integer NOT NULL CHECK(height_px BETWEEN 1 AND 4096),
 validation_sha256 text COLLATE "C" NOT NULL CHECK(char_length(validation_sha256)=64 AND validation_sha256 ~ '^[a-f0-9]{64}$'),
 policy_sha256 text COLLATE "C" NOT NULL CHECK(char_length(policy_sha256)=64 AND policy_sha256 ~ '^[a-f0-9]{64}$'),
 reserved_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at=reserved_at+interval '30 minutes'),
 UNIQUE(owner_id,request_id),
 CHECK(width_px::bigint*height_px<=8000000)
);
CREATE INDEX flag_upload_owner_time ON erafield_private.flag_upload_reservations(owner_id,reserved_at);
CREATE INDEX flag_upload_digest ON erafield_private.flag_upload_reservations(asset_sha256);
CREATE TABLE erafield_private.flag_upload_completions(
 reservation_id uuid PRIMARY KEY REFERENCES erafield_private.flag_upload_reservations(reservation_id),
 flag_id uuid UNIQUE NOT NULL REFERENCES erafield_private.community_flags(flag_id),
 storage_sha256 text COLLATE "C" NOT NULL CHECK(char_length(storage_sha256)=64 AND storage_sha256 ~ '^[a-f0-9]{64}$'),
 completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER flag_upload_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_upload_reservations FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_upload_completion_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_upload_completions FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();

CREATE FUNCTION erafield_private.reserve_flag_upload(actor_key uuid,request_key uuid,revision_key bigint,meta jsonb,digest_key text,byte_count integer,w integer,h integer,validation_digest text,policy_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.flag_upload_reservations%ROWTYPE; result uuid; at_time timestamptz;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND governance_revision=revision_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_STALE_ACCOUNT'; END IF;
 SELECT * INTO old FROM erafield_private.flag_upload_reservations WHERE owner_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.governance_revision,old.metadata,old.asset_sha256,old.image_bytes,old.width_px,old.height_px,old.validation_sha256,old.policy_sha256)
   IS DISTINCT FROM ROW(revision_key,meta,digest_key,byte_count,w,h,validation_digest,policy_digest) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.flag_upload_completions WHERE reservation_id=old.reservation_id) AND old.expires_at<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_EXPIRED'; END IF;
  RETURN old.reservation_id;
 END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.community_flags WHERE owner_id=actor_key AND request_id=request_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_LEGACY_REQUEST'; END IF;
 -- Trusted API validates detailed metadata before reservation. Require exact
 -- field set here as well; publication still enforces the original schema.
 IF meta IS NULL OR jsonb_typeof(meta)<>'object' OR NOT (meta ?& ARRAY['requestId','subjectId','title','classification','flagType','governmentKey','validFromYear','validToYear','tags','attribution','sourceReference','licenseReference'])
 OR (SELECT count(*) FROM jsonb_object_keys(meta))<>12 OR meta->>'requestId' IS DISTINCT FROM request_key::text
 OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_subjects WHERE subject_id=(meta->>'subjectId')::uuid) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_UPLOAD_METADATA'; END IF;
 at_time:=clock_timestamp();
 IF (SELECT count(*) FROM erafield_private.flag_upload_reservations r WHERE r.owner_id=actor_key AND r.reserved_at>at_time-interval '24 hours')>=20
 OR (SELECT count(*) FROM erafield_private.flag_upload_reservations r WHERE r.owner_id=actor_key AND r.expires_at>at_time AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_upload_completions c WHERE c.reservation_id=r.reservation_id))>=5 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_CAPACITY'; END IF;
 IF (SELECT count(*) FROM erafield_private.community_flags WHERE owner_id=actor_key)>=100 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_METADATA_LIMIT'; END IF;
 INSERT INTO erafield_private.flag_upload_reservations(owner_id,request_id,governance_revision,metadata,asset_sha256,image_bytes,width_px,height_px,validation_sha256,policy_sha256,reserved_at,expires_at)
 VALUES(actor_key,request_key,revision_key,meta,digest_key,byte_count,w,h,validation_digest,policy_digest,at_time,at_time+interval '30 minutes') RETURNING reservation_id INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION erafield_private.finalize_flag_upload(actor_key uuid,reservation_key uuid,storage_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.flag_upload_reservations%ROWTYPE; c erafield_private.flag_upload_completions%ROWTYPE; asset erafield_private.flag_assets%ROWTYPE; v jsonb; result uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 SELECT * INTO r FROM erafield_private.flag_upload_reservations WHERE reservation_id=reservation_key AND owner_id=actor_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND governance_revision=r.governance_revision) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_STALE_ACCOUNT'; END IF;
 SELECT * INTO c FROM erafield_private.flag_upload_completions WHERE reservation_id=r.reservation_id;
 IF FOUND THEN
  IF c.storage_sha256 IS DISTINCT FROM storage_digest THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ASSET_RECEIPT_CONFLICT'; END IF;
  RETURN c.flag_id;
 END IF;
 IF r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_UPLOAD_EXPIRED'; END IF;
 INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256)
 VALUES(r.asset_sha256,r.image_bytes,'image/png',r.width_px,r.height_px,r.validation_sha256,storage_digest) ON CONFLICT(asset_sha256) DO NOTHING;
 SELECT * INTO STRICT asset FROM erafield_private.flag_assets WHERE asset_sha256=r.asset_sha256;
 IF ROW(asset.image_bytes,asset.media_type,asset.width_px,asset.height_px,asset.validation_sha256,asset.storage_sha256)
 IS DISTINCT FROM ROW(r.image_bytes,'image/png'::text,r.width_px,r.height_px,r.validation_sha256,storage_digest) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ASSET_RECEIPT_CONFLICT'; END IF;
 v:=r.metadata;
 result:=erafield_private.publish_community_flag(actor_key,r.request_id,(v->>'subjectId')::uuid,r.asset_sha256,v->>'title',v->>'classification',v->>'flagType',v->>'governmentKey',(v->>'validFromYear')::integer,(v->>'validToYear')::integer,ARRAY(SELECT jsonb_array_elements_text(v->'tags')),v->>'attribution',v->>'sourceReference',v->>'licenseReference',r.policy_sha256);
 INSERT INTO erafield_private.flag_upload_completions(reservation_id,flag_id,storage_sha256) VALUES(r.reservation_id,result,storage_digest);
 RETURN result;
END; $$;

-- Bounded, read-only advisory inventory, NOT proof of object presence or
-- absence. Even unlisted flags retain their asset. No destructive operation.
CREATE FUNCTION erafield_private.flag_upload_reconciliation(after_digest text DEFAULT NULL,page_limit integer DEFAULT 24)
RETURNS TABLE(asset_sha256 text,reservations bigint,live_reservations bigint,completed_reservations bigint,asset_registered boolean,disposition text,registered_bytes integer,registered_media_type text,registered_width integer,registered_height integer,validation_sha256 text,storage_sha256 text)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 OR (after_digest IS NOT NULL AND (char_length(after_digest)<>64 OR after_digest !~ '^[a-f0-9]{64}$')) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_RECONCILIATION_CURSOR'; END IF;
 RETURN QUERY WITH digests AS (
 SELECT d.digest FROM (
 SELECT r.asset_sha256 AS digest FROM erafield_private.flag_upload_reservations r WHERE after_digest IS NULL OR r.asset_sha256>after_digest COLLATE "C"
 UNION
 SELECT a.asset_sha256 FROM erafield_private.flag_assets a WHERE after_digest IS NULL OR a.asset_sha256>after_digest COLLATE "C"
 ) d ORDER BY d.digest LIMIT page_limit
 ), grouped AS (
 SELECT d.digest,count(r.reservation_id) AS total,count(r.reservation_id) FILTER(WHERE c.reservation_id IS NULL AND r.expires_at>statement_timestamp()) AS live,count(c.reservation_id) AS completed
 FROM digests d LEFT JOIN erafield_private.flag_upload_reservations r ON r.asset_sha256=d.digest LEFT JOIN erafield_private.flag_upload_completions c USING(reservation_id)
 GROUP BY d.digest
 ) SELECT g.digest,g.total,g.live,g.completed,a.asset_sha256 IS NOT NULL,
 CASE WHEN a.asset_sha256 IS NOT NULL THEN 'retain-registered' WHEN g.live>0 THEN 'retain-pending' ELSE 'review-unregistered' END,
 a.image_bytes,a.media_type,a.width_px,a.height_px,a.validation_sha256,a.storage_sha256
 FROM grouped g LEFT JOIN erafield_private.flag_assets a ON a.asset_sha256=g.digest ORDER BY g.digest;
END; $$;
ALTER TABLE erafield_private.flag_upload_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_upload_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
