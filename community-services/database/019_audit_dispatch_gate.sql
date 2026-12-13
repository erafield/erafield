-- Candidate dispatcher gate. No live transport, enabling procedure or grants.
BEGIN;
CREATE TABLE erafield_private.community_dispatch_gate (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 paused_until timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO erafield_private.community_dispatch_gate(singleton) VALUES(true);
-- No historical external replay by default. Preserve queue state exactly.
CREATE TABLE erafield_private.community_dispatch_holds (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.community_audit_intents(event_id),
 reason text NOT NULL CHECK(reason='pre-dispatch-history'),
 held_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO erafield_private.community_dispatch_holds(event_id,reason)
 SELECT event_id,'pre-dispatch-history' FROM erafield_private.community_audit_intents;
CREATE TABLE erafield_private.community_dispatch_claims (
 lease_id uuid PRIMARY KEY REFERENCES erafield_private.moderation_delivery_attempts(lease_id)
);
CREATE TABLE erafield_private.community_dispatch_results (
 lease_id uuid PRIMARY KEY REFERENCES erafield_private.community_dispatch_claims(lease_id),
 retry_after_seconds integer CHECK(retry_after_seconds BETWEEN 1 AND 86400),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(lease_id) REFERENCES erafield_private.moderation_delivery_results(lease_id)
);
-- One active delivery at a time across fixed channel routes. This is a
-- conservative initial worker policy, not Discord's actual rate limit.
CREATE FUNCTION erafield_private.claim_community_dispatch()
RETURNS TABLE(event_id uuid,lease_id uuid,attempt_number integer,lease_until timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE g erafield_private.community_dispatch_gate%ROWTYPE; j erafield_private.moderation_delivery_jobs%ROWTYPE; token uuid; at_time timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_REQUIRES_READ_COMMITTED'; END IF;
 SELECT * INTO STRICT g FROM erafield_private.community_dispatch_gate WHERE singleton FOR UPDATE;
 IF NOT g.enabled THEN RETURN; END IF;
 SELECT * INTO j FROM erafield_private.moderation_delivery_jobs x WHERE x.state='leased' AND x.lease_until<=clock_timestamp()
 ORDER BY x.lease_until,x.event_id FOR UPDATE LIMIT 1;
 IF FOUND THEN
  PERFORM erafield_private.expire_moderation_delivery_lease(j.event_id);
  UPDATE erafield_private.community_dispatch_gate SET enabled=false WHERE singleton;
  RETURN;
 END IF;
 IF g.paused_until>clock_timestamp() OR EXISTS(SELECT 1 FROM erafield_private.moderation_delivery_jobs x WHERE x.state='leased') THEN RETURN; END IF;
 SELECT * INTO j FROM erafield_private.moderation_delivery_jobs x WHERE x.state='pending' AND x.available_at<=clock_timestamp() AND x.attempts<5
 AND NOT EXISTS(SELECT 1 FROM erafield_private.community_dispatch_holds h WHERE h.event_id=x.event_id)
 ORDER BY x.available_at,x.event_id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();at_time:=clock_timestamp();
 UPDATE erafield_private.moderation_delivery_jobs x SET state='leased',attempts=j.attempts+1,lease_id=token,lease_until=at_time+interval '2 minutes' WHERE x.event_id=j.event_id;
 INSERT INTO erafield_private.moderation_delivery_attempts(lease_id,event_id,attempt_number,claimed_at,lease_until)
 VALUES(token,j.event_id,j.attempts+1,at_time,at_time+interval '2 minutes');
 INSERT INTO erafield_private.community_dispatch_claims(lease_id) VALUES(token);
 RETURN QUERY SELECT j.event_id,token,j.attempts+1,at_time+interval '2 minutes';
END; $$;
CREATE FUNCTION erafield_private.read_community_dispatch(target_event uuid,token uuid)
RETURNS SETOF erafield_private.community_audit_projection
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE enabled_now boolean;
BEGIN
 SELECT enabled INTO STRICT enabled_now FROM erafield_private.community_dispatch_gate WHERE singleton FOR UPDATE;
 IF NOT enabled_now OR NOT EXISTS(SELECT 1 FROM erafield_private.community_dispatch_claims c WHERE c.lease_id=token)
 OR EXISTS(SELECT 1 FROM erafield_private.community_dispatch_holds h WHERE h.event_id=target_event) THEN
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISPATCH_NOT_AUTHORIZED'; END IF;
 RETURN QUERY SELECT * FROM erafield_private.read_claimed_community_audit(target_event,token);
END; $$;
-- Only this completion path for future dispatcher grants; legacy functions
-- remain ungranted and are retained for historical tests/privileged maintenance.
CREATE FUNCTION erafield_private.finish_community_dispatch(target_event uuid,token uuid,result_key text,external_message_id text DEFAULT NULL,retry_seconds integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.community_dispatch_results%ROWTYPE; prior erafield_private.moderation_delivery_results%ROWTYPE; result text; until_at timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_REQUIRES_READ_COMMITTED'; END IF;
 PERFORM 1 FROM erafield_private.community_dispatch_gate WHERE singleton FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.community_dispatch_claims c JOIN erafield_private.moderation_delivery_attempts a USING(lease_id)
 WHERE c.lease_id=token AND a.event_id=target_event) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISPATCH_LEASE_INVALID'; END IF;
 IF (result_key='retryable' AND (retry_seconds IS NULL OR retry_seconds NOT BETWEEN 1 AND 86400)) OR (result_key IS DISTINCT FROM 'retryable' AND retry_seconds IS NOT NULL) THEN
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISPATCH_RETRY_DELAY'; END IF;
 SELECT * INTO old FROM erafield_private.community_dispatch_results WHERE lease_id=token;
 IF FOUND THEN
  SELECT * INTO STRICT prior FROM erafield_private.moderation_delivery_results WHERE lease_id=token;
  IF ROW(prior.outcome,prior.message_id,old.retry_after_seconds) IS DISTINCT FROM ROW(result_key,external_message_id,retry_seconds) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISPATCH_RESULT_CONFLICT'; END IF;
  RETURN prior.outcome;
 END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.moderation_delivery_results WHERE lease_id=token) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISPATCH_LEASE_ALREADY_SETTLED'; END IF;
 result:=erafield_private.finish_moderation_delivery(target_event,token,result_key,external_message_id);
 INSERT INTO erafield_private.community_dispatch_results(lease_id,retry_after_seconds) VALUES(token,retry_seconds);
 IF result='retryable' THEN
  until_at:=clock_timestamp()+make_interval(secs=>retry_seconds);
  UPDATE erafield_private.community_dispatch_gate SET paused_until=greatest(paused_until,until_at) WHERE singleton;
  UPDATE erafield_private.moderation_delivery_jobs SET available_at=greatest(available_at,until_at) WHERE event_id=target_event AND state='pending';
 ELSIF result IN('uncertain','permanent_failure') THEN
  -- No automatic repeated invalid requests or ambiguous external effects.
  UPDATE erafield_private.community_dispatch_gate SET enabled=false WHERE singleton;
 END IF;
 RETURN result;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['community_dispatch_holds','community_dispatch_claims','community_dispatch_results'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['community_dispatch_gate','community_dispatch_holds','community_dispatch_claims','community_dispatch_results'] LOOP
 EXECUTE format('ALTER TABLE erafield_private.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
 REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
 REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
