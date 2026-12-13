-- erafield E001: candidate editorial rotations. No grants or live staff auth.
BEGIN;
CREATE TABLE erafield_private.featured_schedule_lock (
  singleton boolean PRIMARY KEY CHECK(singleton)
);
INSERT INTO erafield_private.featured_schedule_lock VALUES(true);
CREATE TABLE erafield_private.featured_assignments (
  assignment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  scenario_id uuid NOT NULL,
  version_id uuid NOT NULL,
  slot integer NOT NULL CHECK(slot BETWEEN 1 AND 5),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id,request_id),
  CHECK(isfinite(starts_at) AND isfinite(ends_at) AND ends_at>starts_at AND ends_at<=starts_at+interval '720 hours'),
  FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id)
);
CREATE TABLE erafield_private.featured_cancellations (
  assignment_id uuid PRIMARY KEY REFERENCES erafield_private.featured_assignments(assignment_id),
  actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
  cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id,request_id)
);
CREATE FUNCTION erafield_private.guard_featured_history() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_FEATURED_HISTORY'; END IF;
  IF TG_TABLE_NAME='featured_assignments' THEN NEW.created_at:=clock_timestamp();
  ELSE NEW.cancelled_at:=clock_timestamp(); END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER featured_assignment_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.featured_assignments
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_featured_history();
CREATE TRIGGER featured_cancellation_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.featured_cancellations
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_featured_history();

-- DB role/status check, not session verification. Future verified server must
-- enforce MFA and derive actor ID, never trust caller claims.
CREATE FUNCTION erafield_private.lock_featured_staff(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE staff_role text;
BEGIN
  PERFORM erafield_private.lock_cloud_account(actor_key);
  SELECT role INTO staff_role FROM erafield_private.accounts WHERE account_id=actor_key;
  IF staff_role NOT IN ('moderator','administrator') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_REQUIRED'; END IF;
  -- Single scheduler lock serializes overlap checks between different actors.
  PERFORM 1 FROM erafield_private.featured_schedule_lock WHERE singleton FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_SCHEDULE_LOCK_MISSING'; END IF;
END; $$;

CREATE FUNCTION erafield_private.schedule_featured(actor_key uuid,request_key uuid,target_id uuid,target_version uuid,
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
  -- Provisional conflict-of-interest guard: no self-featuring, including admins.
  IF target_owner=actor_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SELF_FEATURE_DENIED'; END IF;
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
CREATE FUNCTION erafield_private.cancel_featured(actor_key uuid,request_key uuid,assignment_key uuid,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.featured_cancellations%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_featured_staff(actor_key);
  SELECT * INTO old FROM erafield_private.featured_cancellations WHERE actor_id=actor_key AND request_id=request_key;
  IF FOUND THEN
    IF ROW(old.assignment_id,old.reason) IS DISTINCT FROM ROW(assignment_key,decision_reason) THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN old.assignment_id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM erafield_private.featured_assignments WHERE assignment_id=assignment_key AND ends_at>clock_timestamp()) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_ASSIGNMENT_NOT_ACTIVE_OR_FUTURE';
  END IF;
  IF EXISTS(SELECT 1 FROM erafield_private.featured_cancellations WHERE assignment_id=assignment_key) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_ALREADY_CANCELLED';
  END IF;
  INSERT INTO erafield_private.featured_cancellations(assignment_id,actor_id,request_id,reason)
    VALUES(assignment_key,actor_key,request_key,decision_reason);
  RETURN assignment_key;
END; $$;

-- Only the reviewed version, never a silently substituted creator update.
-- Unlisted/withdrawn/unledgered publications disappear; no popularity fallback.
CREATE VIEW erafield_private.workshop_featured AS
SELECT c.*,f.slot AS featured_slot,f.starts_at AS featured_starts_at,f.ends_at AS featured_ends_at
FROM erafield_private.featured_assignments f
JOIN erafield_private.workshop_classified_catalogue c ON c.scenario_id=f.scenario_id AND c.version_id=f.version_id
WHERE f.starts_at<=statement_timestamp() AND statement_timestamp()<f.ends_at
  AND NOT EXISTS(SELECT 1 FROM erafield_private.featured_cancellations x WHERE x.assignment_id=f.assignment_id);
CREATE FUNCTION erafield_private.list_workshop_featured()
RETURNS SETOF erafield_private.workshop_featured
LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
  SELECT * FROM erafield_private.workshop_featured ORDER BY featured_slot,scenario_id
$$;

ALTER TABLE erafield_private.featured_schedule_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.featured_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.featured_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE pg_catalog.format('REVOKE ALL ON SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
      EXECUTE pg_catalog.format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
    END IF;
  END LOOP;
END; $$;
COMMIT;
