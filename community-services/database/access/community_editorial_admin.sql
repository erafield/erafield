-- Apply after community_editorial.sql. Existing placements and verification
-- history are untouched. Only an administrator may curate their own scenario.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
BEGIN
 IF session_user<>'postgres' OR EXISTS (
  SELECT 1 FROM (VALUES
   ('erafield_private.community_editorial(uuid,jsonb)', 'ae856697586684d58c31a02167050605'),
   ('erafield_private.schedule_featured(uuid,uuid,uuid,uuid,integer,timestamptz,timestamptz,text)', '9db8e952048f67cd334e11cf6e46cc5c'),
   ('erafield_private.lock_featured_staff(uuid)', '253429e0114b75bb1b1a7fc92f9a72bb')
  ) AS expected(signature,body_hash)
  LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
  WHERE p.proowner IS DISTINCT FROM 'erafield_migration_owner'::regrole
     OR p.prosecdef OR md5(replace(p.prosrc,chr(13),'')) IS DISTINCT FROM expected.body_hash
 ) THEN RAISE EXCEPTION 'Unexpected Community editorial predecessor'; END IF;
END;$pre$;

CREATE OR REPLACE FUNCTION erafield_private.schedule_featured(actor_key uuid,request_key uuid,target_id uuid,target_version uuid,
  slot_key integer,start_time timestamptz,end_time timestamptz,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.featured_assignments%ROWTYPE; target_owner uuid; at_time timestamptz; result uuid;
BEGIN
  PERFORM erafield_private.lock_featured_staff(actor_key);
  SELECT * INTO old FROM erafield_private.featured_assignments WHERE actor_id=actor_key AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.scenario_id,old.version_id,old.slot,old.starts_at,old.ends_at,old.reason)
      IS DISTINCT FROM ROW(target_id,target_version,slot_key,start_time,end_time,decision_reason) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN old.assignment_id;
  END IF;
  at_time:=clock_timestamp();
  IF start_time IS NULL OR end_time IS NULL OR NOT isfinite(start_time) OR NOT isfinite(end_time)
    OR start_time<at_time-interval '24 hours' OR start_time>at_time+interval '2160 hours'
    OR end_time<=at_time OR end_time<=start_time OR end_time>start_time+interval '720 hours'
    OR slot_key IS NULL OR slot_key NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_FEATURED_WINDOW';
  END IF;
  SELECT owner_id INTO target_owner FROM erafield_private.scenarios WHERE scenario_id=target_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=target_id AND version_id=target_version) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_VERSION_NOT_PUBLIC';
  END IF;
  -- lock_featured_staff has already locked this account for the transaction.
  IF target_owner=actor_key AND NOT EXISTS (
    SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND role='administrator'
  ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SELF_FEATURE_DENIED'; END IF;
  IF EXISTS(
    SELECT 1 FROM erafield_private.featured_assignments f
    WHERE (f.slot=slot_key OR f.scenario_id=target_id)
      AND f.starts_at<end_time AND start_time<f.ends_at
      AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id)
  ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_WINDOW_OVERLAP'; END IF;
  INSERT INTO erafield_private.featured_assignments(actor_id,request_id,scenario_id,version_id,slot,starts_at,ends_at,reason)
    VALUES(actor_key,request_key,target_id,target_version,slot_key,start_time,end_time,decision_reason)
    RETURNING assignment_id INTO result;
  RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION erafield_private.community_editorial(actor uuid,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $edit$
DECLARE
 op text:=p->>'operation'; sid uuid:=(p#>>'{target,scenarioId}')::uuid; vid uuid:=(p#>>'{target,versionId}')::uuid;
 rid uuid:=(p->>'requestId')::uuid; expected uuid:=(p->>'expectedId')::uuid;
 owner_key uuid; current_feature uuid; current_verification uuid; until_time timestamptz;
 slot_key integer; instant timestamptz; result uuid;
BEGIN
 IF op NOT IN ('editorial','feature','unfeature','verify','unverify')
 OR p#>>'{target,kind}' IS DISTINCT FROM 'scenario' OR (op<>'editorial' AND
  (p->>'reason' IS NULL OR char_length(btrim(p->>'reason')) NOT BETWEEN 1 AND 1000 OR p->>'reason' ~ '[[:cntrl:]]'))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_EDITORIAL'; END IF;
 -- Same lock order as schedule_featured, including writers in other sessions.
 PERFORM erafield_private.lock_featured_staff(actor);
 SELECT owner_id INTO owner_key FROM erafield_private.scenarios WHERE scenario_id=sid FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications
   WHERE scenario_id=sid AND version_id=vid)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_SCENARIO'; END IF;
 IF actor=owner_key AND NOT EXISTS (
  SELECT 1 FROM erafield_private.accounts WHERE account_id=actor AND role='administrator'
 ) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CONFLICT_OF_INTEREST'; END IF;
 instant:=clock_timestamp();
 SELECT f.assignment_id,f.ends_at INTO current_feature,until_time FROM erafield_private.featured_assignments f
 WHERE f.scenario_id=sid AND f.starts_at<=instant AND f.ends_at>instant
 AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id);
 SELECT CASE WHEN b.verified THEN b.event_id END INTO current_verification
 FROM erafield_private.scenario_verification_events b WHERE b.scenario_id=sid AND b.version_id=vid ORDER BY b.seq DESC LIMIT 1;
 IF op='editorial' THEN
  RETURN jsonb_build_object('featuredId',current_feature,'featuredUntil',until_time,'verifiedId',current_verification);
 ELSIF op='feature' THEN
  IF current_feature IS NOT NULL OR expected IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_FEATURE'; END IF;
  SELECT s INTO slot_key FROM generate_series(1,5) AS s
  WHERE NOT EXISTS(SELECT 1 FROM erafield_private.featured_assignments f
   WHERE (f.slot=s OR f.scenario_id=sid) AND f.starts_at<instant+interval '720 hours' AND f.ends_at>instant
   AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id))
  ORDER BY s LIMIT 1;
  IF slot_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_CONFLICT'; END IF;
  result:=erafield_private.schedule_featured(actor,rid,sid,vid,slot_key,instant,instant+interval '720 hours',p->>'reason');
 ELSIF op='unfeature' THEN
  IF current_feature IS NULL OR expected IS DISTINCT FROM current_feature
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_FEATURE'; END IF;
  result:=erafield_private.cancel_featured(actor,rid,current_feature,p->>'reason');
 ELSE
  IF expected IS DISTINCT FROM current_verification OR (op='verify')<>(current_verification IS NULL)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_VERIFICATION'; END IF;
  INSERT INTO erafield_private.scenario_verification_events(scenario_id,version_id,verified,actor_id,request_id)
  VALUES(sid,vid,op='verify',actor,rid) RETURNING event_id INTO result;
 END IF;
 RETURN jsonb_build_object('eventId',result);
END;$edit$;
REVOKE ALL ON FUNCTION erafield_private.community_editorial(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
RESET ROLE;
COMMIT;
