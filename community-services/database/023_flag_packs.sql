-- Candidate scenario-scoped flag collections. No archive extraction, rights
-- verification, public route or native apply. All writers remain private.
BEGIN;
CREATE TABLE erafield_private.flag_packs(
 pack_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 scenario_id uuid NOT NULL REFERENCES erafield_private.scenarios(scenario_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(pack_id,scenario_id)
);
CREATE INDEX flag_packs_scenario ON erafield_private.flag_packs(scenario_id);
CREATE TABLE erafield_private.flag_pack_versions(
 pack_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 pack_id uuid NOT NULL REFERENCES erafield_private.flag_packs(pack_id),
 scenario_id uuid NOT NULL,
 scenario_version_id uuid NOT NULL,
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 ordinal integer NOT NULL CHECK(ordinal>0),
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160 AND btrim(title)<>'' AND title !~ '[[:cntrl:]]'),
 flag_ids uuid[] NOT NULL CHECK(cardinality(flag_ids) BETWEEN 1 AND 128),
 policy_sha256 text COLLATE "C" NOT NULL CHECK(char_length(policy_sha256)=64 AND policy_sha256 ~ '^[a-f0-9]{64}$'),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(pack_id,scenario_id) REFERENCES erafield_private.flag_packs(pack_id,scenario_id),
 FOREIGN KEY(scenario_id,scenario_version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 UNIQUE(pack_id,ordinal),UNIQUE(pack_id,request_id)
);
CREATE TABLE erafield_private.flag_pack_withdrawals(
 pack_id uuid PRIMARY KEY REFERENCES erafield_private.flag_packs(pack_id),
 owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 withdrawn_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER flag_pack_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_packs FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_pack_version_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_pack_versions FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_pack_withdrawal_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_pack_withdrawals FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();

-- Trusted admission adapter only: scenario owner, immutable ordered member IDs,
-- exact current admitted scenario, expected current pack version CAS.
CREATE FUNCTION erafield_private.publish_flag_pack(actor_key uuid,pack_key uuid,request_key uuid,scenario_key uuid,version_key uuid,expected_pack_version uuid,pack_title text,members uuid[],policy_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE p erafield_private.flag_packs%ROWTYPE; old erafield_private.flag_pack_versions%ROWTYPE; current_v erafield_private.flag_pack_versions%ROWTYPE; result uuid; member uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 IF pack_key IS NULL OR pack_key='00000000-0000-0000-0000-000000000000' OR request_key IS NULL OR request_key='00000000-0000-0000-0000-000000000000'
 OR members IS NULL OR array_ndims(members) IS DISTINCT FROM 1 OR array_lower(members,1) IS DISTINCT FROM 1 OR cardinality(members) NOT BETWEEN 1 AND 128
 OR EXISTS(SELECT 1 FROM unnest(members) x WHERE x IS NULL OR x='00000000-0000-0000-0000-000000000000')
 OR cardinality(members)<>(SELECT count(DISTINCT x) FROM unnest(members) x) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_PACK_MEMBERS'; END IF;
 PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=scenario_key AND owner_id=actor_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_SCENARIO_NOT_OWNED'; END IF;
 SELECT * INTO p FROM erafield_private.flag_packs WHERE pack_id=pack_key FOR UPDATE;
 IF FOUND THEN
  IF p.owner_id<>actor_key OR p.scenario_id<>scenario_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_NOT_OWNED'; END IF;
  SELECT * INTO old FROM erafield_private.flag_pack_versions WHERE pack_id=pack_key AND request_id=request_key;
  IF FOUND THEN
   IF ROW(old.scenario_id,old.scenario_version_id,old.title,old.flag_ids,old.policy_sha256)
   IS DISTINCT FROM ROW(scenario_key,version_key,pack_title,members,policy_digest)
   OR expected_pack_version IS DISTINCT FROM (SELECT pv.pack_version_id FROM erafield_private.flag_pack_versions pv WHERE pv.pack_id=pack_key AND pv.ordinal=old.ordinal-1)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
   RETURN old.pack_version_id;
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals WHERE pack_id=pack_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_WITHDRAWN'; END IF;
  SELECT * INTO current_v FROM erafield_private.flag_pack_versions WHERE pack_id=pack_key ORDER BY ordinal DESC LIMIT 1;
  IF NOT FOUND OR current_v.pack_version_id IS DISTINCT FROM expected_pack_version THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_VERSION_CONFLICT'; END IF;
 ELSE
  IF expected_pack_version IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_VERSION_CONFLICT'; END IF;
  IF (SELECT count(*) FROM erafield_private.flag_packs WHERE owner_id=actor_key)>=20 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_LIMIT'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=scenario_key AND version_id=version_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_SCENARIO_NOT_CURRENT'; END IF;
 IF (SELECT count(*) FROM erafield_private.flag_pack_versions v JOIN erafield_private.flag_packs fp USING(pack_id) WHERE fp.owner_id=actor_key AND v.published_at>clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_RATE_LIMIT'; END IF;
 -- Stable member lock order; prevents publication racing flag moderation.
 FOR member IN SELECT x FROM unnest(members) x ORDER BY x LOOP
  PERFORM 1 FROM erafield_private.community_flags WHERE flag_id=member FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=member) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_MEMBER_NOT_PUBLIC'; END IF;
 END LOOP;
 IF p.pack_id IS NULL THEN INSERT INTO erafield_private.flag_packs(pack_id,owner_id,scenario_id) VALUES(pack_key,actor_key,scenario_key); END IF;
 INSERT INTO erafield_private.flag_pack_versions(pack_id,scenario_id,scenario_version_id,request_id,ordinal,title,flag_ids,policy_sha256)
 VALUES(pack_key,scenario_key,version_key,request_key,coalesce(current_v.ordinal,0)+1,pack_title,members,policy_digest) RETURNING pack_version_id INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION erafield_private.withdraw_flag_pack(actor_key uuid,pack_key uuid,request_key uuid,expected_pack_version uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE prior erafield_private.flag_pack_withdrawals%ROWTYPE;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,false);
 IF request_key IS NULL OR request_key='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_PACK_REQUEST'; END IF;
 PERFORM 1 FROM erafield_private.flag_packs WHERE pack_id=pack_key AND owner_id=actor_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_NOT_OWNED'; END IF;
 SELECT * INTO prior FROM erafield_private.flag_pack_withdrawals WHERE pack_id=pack_key;
 IF FOUND THEN
  IF prior.request_id IS DISTINCT FROM request_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_WITHDRAWN'; END IF;
  IF expected_pack_version IS DISTINCT FROM (SELECT pack_version_id FROM erafield_private.flag_pack_versions WHERE pack_id=pack_key ORDER BY ordinal DESC LIMIT 1) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN;
 END IF;
 IF expected_pack_version IS NULL OR expected_pack_version IS DISTINCT FROM (SELECT pack_version_id FROM erafield_private.flag_pack_versions WHERE pack_id=pack_key ORDER BY ordinal DESC LIMIT 1) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_PACK_VERSION_CONFLICT'; END IF;
 INSERT INTO erafield_private.flag_pack_withdrawals(pack_id,owner_id,request_id) VALUES(pack_key,actor_key,request_key);
END; $$;

-- Never fall back to an older pack when current members or scenario disappear.
CREATE VIEW erafield_private.flag_pack_catalogue AS
SELECT p.pack_id,v.pack_version_id,p.scenario_id,v.scenario_version_id,p.owner_id,a.username AS creator_username,v.ordinal,v.title,cardinality(v.flag_ids) AS flag_count,v.published_at
FROM erafield_private.flag_packs p JOIN erafield_private.accounts a ON a.account_id=p.owner_id
 JOIN LATERAL (SELECT x.* FROM erafield_private.flag_pack_versions x WHERE x.pack_id=p.pack_id ORDER BY x.ordinal DESC LIMIT 1) v ON true
 JOIN erafield_private.workshop_publications s ON s.scenario_id=p.scenario_id AND s.version_id=v.scenario_version_id AND s.owner_id=p.owner_id
WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=p.pack_id)
 AND NOT EXISTS(SELECT 1 FROM unnest(v.flag_ids) id WHERE NOT EXISTS(SELECT 1 FROM erafield_private.flag_catalogue f WHERE f.flag_id=id));
CREATE FUNCTION erafield_private.list_flag_packs(scenario_key uuid,version_key uuid,page_limit integer DEFAULT 24)
RETURNS SETOF erafield_private.flag_pack_catalogue LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF scenario_key IS NULL OR version_key IS NULL OR page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FLAG_PACK_QUERY'; END IF;
 RETURN QUERY SELECT c.* FROM erafield_private.flag_pack_catalogue c WHERE c.scenario_id=scenario_key AND c.scenario_version_id=version_key ORDER BY c.published_at DESC,c.pack_id LIMIT page_limit;
END; $$;
CREATE FUNCTION erafield_private.flag_pack_members(pack_key uuid,pack_version_key uuid,scenario_key uuid,version_key uuid)
RETURNS TABLE(member_ordinal bigint,flag_id uuid,asset_sha256 text,image_bytes integer,media_type text,width_px integer,height_px integer)
LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT m.member_ordinal,f.flag_id,f.asset_sha256,f.image_bytes,f.media_type,f.width_px,f.height_px
 FROM erafield_private.flag_pack_catalogue c JOIN erafield_private.flag_pack_versions v USING(pack_version_id)
 CROSS JOIN LATERAL unnest(v.flag_ids) WITH ORDINALITY m(id,member_ordinal)
 JOIN erafield_private.flag_catalogue f ON f.flag_id=m.id
 WHERE c.pack_id=pack_key AND c.pack_version_id=pack_version_key AND c.scenario_id=scenario_key AND c.scenario_version_id=version_key ORDER BY m.member_ordinal;
$$;
ALTER TABLE erafield_private.flag_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_pack_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_pack_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.flag_packs,erafield_private.flag_pack_versions,erafield_private.flag_pack_withdrawals,erafield_private.flag_pack_catalogue FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.publish_flag_pack(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid[],text),erafield_private.withdraw_flag_pack(uuid,uuid,uuid,uuid),erafield_private.list_flag_packs(uuid,uuid,integer),erafield_private.flag_pack_members(uuid,uuid,uuid,uuid) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.flag_packs,erafield_private.flag_pack_versions,erafield_private.flag_pack_withdrawals,erafield_private.flag_pack_catalogue FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.publish_flag_pack(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid[],text),erafield_private.withdraw_flag_pack(uuid,uuid,uuid,uuid),erafield_private.list_flag_packs(uuid,uuid,integer),erafield_private.flag_pack_members(uuid,uuid,uuid,uuid) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
