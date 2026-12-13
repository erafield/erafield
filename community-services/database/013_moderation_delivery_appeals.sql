-- Candidate delivery state machine and appeal intake/review. No Discord I/O.
BEGIN;
CREATE TABLE erafield_private.moderation_delivery_jobs (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.moderation_delivery_intents(event_id),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','leased','delivered','dead_letter','uncertain')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_id uuid,
 lease_until timestamptz,
 CHECK((state='leased')=(lease_id IS NOT NULL AND lease_until IS NOT NULL)),
 CHECK(state='leased' OR (lease_id IS NULL AND lease_until IS NULL))
);
CREATE TABLE erafield_private.moderation_delivery_attempts (
 lease_id uuid PRIMARY KEY,
 event_id uuid NOT NULL REFERENCES erafield_private.moderation_delivery_jobs(event_id),
 attempt_number integer NOT NULL CHECK(attempt_number BETWEEN 1 AND 5),
 claimed_at timestamptz NOT NULL,
 lease_until timestamptz NOT NULL,
 UNIQUE(event_id,attempt_number),
 CHECK(lease_until=claimed_at+interval '2 minutes')
);
CREATE TABLE erafield_private.moderation_delivery_results (
 lease_id uuid PRIMARY KEY REFERENCES erafield_private.moderation_delivery_attempts(lease_id),
 outcome text NOT NULL CHECK(outcome IN('delivered','retryable','permanent_failure','uncertain')),
 result_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- Discord snowflake, never an arbitrary external URL or exception text.
 message_id text COLLATE "C" CHECK(char_length(message_id) BETWEEN 17 AND 20 AND message_id ~ '^[0-9]+$' AND message_id !~ '[^0-9]'),
 CHECK((outcome='delivered')=(message_id IS NOT NULL))
);
CREATE INDEX moderation_delivery_ready ON erafield_private.moderation_delivery_jobs(state,available_at,event_id);
CREATE FUNCTION erafield_private.enqueue_moderation_delivery() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN INSERT INTO erafield_private.moderation_delivery_jobs(event_id) VALUES(NEW.event_id); RETURN NEW; END; $$;
CREATE TRIGGER moderation_delivery_enqueue AFTER INSERT ON erafield_private.moderation_delivery_intents
FOR EACH ROW EXECUTE FUNCTION erafield_private.enqueue_moderation_delivery();
INSERT INTO erafield_private.moderation_delivery_jobs(event_id) SELECT event_id FROM erafield_private.moderation_delivery_intents;

-- Only trusted future dispatcher, not a moderator or user-facing endpoint.
-- Expired leases are ambiguous: a message might have been sent. Quarantine
-- rather than blindly retrying and duplicating external effects.
CREATE FUNCTION erafield_private.expire_moderation_delivery_lease(target_event uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE j erafield_private.moderation_delivery_jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM erafield_private.moderation_delivery_jobs WHERE event_id=target_event FOR UPDATE;
 IF NOT FOUND OR j.state<>'leased' OR j.lease_until>clock_timestamp() THEN RETURN false; END IF;
 INSERT INTO erafield_private.moderation_delivery_results(lease_id,outcome) VALUES(j.lease_id,'uncertain');
 UPDATE erafield_private.moderation_delivery_jobs SET state='uncertain',lease_id=NULL,lease_until=NULL WHERE event_id=target_event;
 RETURN true;
END; $$;
CREATE FUNCTION erafield_private.claim_moderation_delivery()
RETURNS TABLE(event_id uuid,lease_id uuid,attempt_number integer,lease_until timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE j erafield_private.moderation_delivery_jobs%ROWTYPE; token uuid; at_time timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_REQUIRES_READ_COMMITTED'; END IF;
 SELECT * INTO j FROM erafield_private.moderation_delivery_jobs x WHERE x.state='pending' AND x.available_at<=clock_timestamp() AND x.attempts<5
 ORDER BY x.available_at,x.event_id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 token:=gen_random_uuid();at_time:=clock_timestamp();
 UPDATE erafield_private.moderation_delivery_jobs x SET state='leased',attempts=j.attempts+1,lease_id=token,lease_until=at_time+interval '2 minutes' WHERE x.event_id=j.event_id;
 INSERT INTO erafield_private.moderation_delivery_attempts(lease_id,event_id,attempt_number,claimed_at,lease_until)
 VALUES(token,j.event_id,j.attempts+1,at_time,at_time+interval '2 minutes');
 RETURN QUERY SELECT j.event_id,token,j.attempts+1,at_time+interval '2 minutes';
END; $$;
CREATE FUNCTION erafield_private.finish_moderation_delivery(target_event uuid,token uuid,result_key text,external_message_id text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE j erafield_private.moderation_delivery_jobs%ROWTYPE; a erafield_private.moderation_delivery_attempts%ROWTYPE; old erafield_private.moderation_delivery_results%ROWTYPE; next_state text;
BEGIN
 SELECT * INTO j FROM erafield_private.moderation_delivery_jobs WHERE event_id=target_event FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_NOT_FOUND'; END IF;
 SELECT * INTO a FROM erafield_private.moderation_delivery_attempts WHERE lease_id=token AND event_id=target_event;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_LEASE_INVALID'; END IF;
 SELECT * INTO old FROM erafield_private.moderation_delivery_results WHERE lease_id=token;
 IF FOUND THEN
 IF ROW(old.outcome,old.message_id) IS DISTINCT FROM ROW(result_key,external_message_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_RESULT_CONFLICT'; END IF;
 RETURN old.outcome;
 END IF;
 IF j.state<>'leased' OR j.lease_id IS DISTINCT FROM token OR j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DELIVERY_LEASE_INVALID'; END IF;
 IF result_key IS NULL OR result_key NOT IN('delivered','retryable','permanent_failure','uncertain') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DELIVERY_RESULT'; END IF;
 INSERT INTO erafield_private.moderation_delivery_results(lease_id,outcome,message_id) VALUES(token,result_key,external_message_id);
 next_state:=CASE WHEN result_key='delivered' THEN 'delivered' WHEN result_key='uncertain' THEN 'uncertain'
 WHEN result_key='retryable' AND j.attempts<5 THEN 'pending' ELSE 'dead_letter' END;
 UPDATE erafield_private.moderation_delivery_jobs SET state=next_state,lease_id=NULL,lease_until=NULL,
 available_at=CASE WHEN next_state='pending' THEN clock_timestamp()+make_interval(secs=>60*power(2,j.attempts-1)) ELSE available_at END WHERE event_id=target_event;
 RETURN result_key;
END; $$;

-- Appeal intake and independent review. Recommendation does not restore content:
-- scenario restoration needs an explicit quota/visibility/re-admission policy.
CREATE TABLE erafield_private.content_appeals (
 appeal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 decision_id uuid UNIQUE NOT NULL REFERENCES erafield_private.content_decisions(decision_id),
 appellant_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 explanation text NOT NULL CHECK(char_length(explanation) BETWEEN 1 AND 2000 AND btrim(explanation)<>'' AND explanation !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(appellant_id,request_id)
);
CREATE TABLE erafield_private.content_appeal_reviews (
 appeal_id uuid PRIMARY KEY REFERENCES erafield_private.content_appeals(appeal_id),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 outcome text NOT NULL CHECK(outcome IN('uphold','recommend_reinstatement')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id)
);
CREATE FUNCTION erafield_private.submit_content_appeal(actor_key uuid,request_key uuid,decision_key uuid,explanation_text text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.content_appeals%ROWTYPE; result uuid;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 SELECT * INTO old FROM erafield_private.content_appeals WHERE appellant_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.decision_id,old.explanation) IS DISTINCT FROM ROW(decision_key,explanation_text) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.appeal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.content_decisions WHERE decision_id=decision_key AND affected_owner_id=actor_key AND outcome='unlist') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_NOT_ELIGIBLE'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.content_appeals WHERE decision_id=decision_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_ALREADY_EXISTS'; END IF;
 INSERT INTO erafield_private.content_appeals(decision_id,appellant_id,request_id,explanation) VALUES(decision_key,actor_key,request_key,explanation_text) RETURNING appeal_id INTO result;
 RETURN result;
END; $$;
CREATE FUNCTION erafield_private.review_content_appeal(actor_key uuid,request_key uuid,appeal_key uuid,review_outcome text,review_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE a erafield_private.content_appeals%ROWTYPE; d erafield_private.content_decisions%ROWTYPE; reporter uuid; old erafield_private.content_appeal_reviews%ROWTYPE;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO old FROM erafield_private.content_appeal_reviews WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.appeal_id,old.outcome,old.reason) IS DISTINCT FROM ROW(appeal_key,review_outcome,review_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.appeal_id; END IF;
 SELECT * INTO a FROM erafield_private.content_appeals WHERE appeal_id=appeal_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_NOT_FOUND'; END IF;
 SELECT * INTO STRICT d FROM erafield_private.content_decisions WHERE decision_id=a.decision_id;
 SELECT reporter_id INTO STRICT reporter FROM erafield_private.content_reports WHERE report_id=d.report_id;
 IF actor_key IN(a.appellant_id,d.actor_id,reporter) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_CONFLICT_OF_INTEREST'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.content_appeal_reviews WHERE appeal_id=appeal_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='APPEAL_ALREADY_REVIEWED'; END IF;
 INSERT INTO erafield_private.content_appeal_reviews(appeal_id,actor_id,request_id,outcome,reason) VALUES(appeal_key,actor_key,request_key,review_outcome,review_reason);
 RETURN appeal_key;
END; $$;
CREATE FUNCTION erafield_private.list_content_appeals(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(appeal_id uuid,decision_id uuid,explanation text,created_at timestamptz,review_outcome text,review_reason text,reviewed_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_APPEAL_QUERY'; END IF;
 RETURN QUERY SELECT a.appeal_id,a.decision_id,a.explanation,a.created_at,r.outcome,r.reason,r.reviewed_at
 FROM erafield_private.content_appeals a LEFT JOIN erafield_private.content_appeal_reviews r USING(appeal_id)
 WHERE a.appellant_id=actor_key ORDER BY a.created_at DESC,a.appeal_id LIMIT page_limit;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['moderation_delivery_attempts','moderation_delivery_results','content_appeals','content_appeal_reviews'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['moderation_delivery_jobs','moderation_delivery_attempts','moderation_delivery_results','content_appeals','content_appeal_reviews'] LOOP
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
