-- erafield E001: candidate publication quota/reservation transaction layer.
-- No runtime grants, HTTP handler, actual upload or trusted admission writer.
BEGIN;
CREATE TABLE erafield_private.publication_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  max_published integer NOT NULL CHECK(max_published BETWEEN 1 AND 50),
  max_new_24h integer NOT NULL CHECK(max_new_24h BETWEEN 1 AND 5),
  max_updates_24h integer NOT NULL CHECK(max_updates_24h BETWEEN 1 AND 10),
  max_package_bytes integer NOT NULL CHECK(max_package_bytes BETWEEN 1 AND 50000000)
);
INSERT INTO erafield_private.publication_policy VALUES(true,50,5,10,50000000);
CREATE TABLE erafield_private.publication_reservations (
  reservation_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id) ON DELETE RESTRICT,
  request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
  scenario_id uuid NOT NULL,
  version_id uuid NOT NULL UNIQUE,
  expected_id uuid,
  kind text NOT NULL CHECK(kind IN ('new','update')),
  reserved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  finalized_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE(owner_id,request_id),
  FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_versions(scenario_id,version_id) ON DELETE RESTRICT,
  CHECK((kind='new')=(expected_id IS NULL)),
  CHECK(expires_at=reserved_at+interval '30 minutes'),
  CHECK(finalized_at IS NULL OR (finalized_at>=reserved_at AND finalized_at<expires_at)),
  CHECK(cancelled_at IS NULL OR cancelled_at>=reserved_at),
  CHECK(finalized_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX publication_owner_ledger ON erafield_private.publication_reservations(owner_id,kind,finalized_at,expires_at);
-- All paths lock account first, then scenario, then reservation. READ COMMITTED
-- required: subsequent statements need a fresh snapshot after lock acquisition.
CREATE FUNCTION erafield_private.lock_publishing_account(actor_id uuid, require_eligible boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE actor erafield_private.accounts%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_REQUIRES_READ_COMMITTED';
  END IF;
  SELECT * INTO actor FROM erafield_private.accounts WHERE account_id=actor_id FOR UPDATE;
  IF NOT FOUND OR actor.status<>'active' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_INACTIVE';
  END IF;
  IF require_eligible AND actor.publishing_restricted_until>clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLISHING_RESTRICTED';
  END IF;
END; $$;

CREATE FUNCTION erafield_private.check_publication_capacity(actor_id uuid, request_kind text, at_time timestamptz, include_pending boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE policy erafield_private.publication_policy%ROWTYPE; used bigint; pending bigint; cap integer;
BEGIN
  SELECT * INTO STRICT policy FROM erafield_private.publication_policy WHERE singleton FOR SHARE;
  cap:=CASE WHEN request_kind='new' THEN policy.max_new_24h ELSE policy.max_updates_24h END;
  SELECT count(*) INTO used FROM erafield_private.publication_reservations
    WHERE owner_id=actor_id AND kind=request_kind AND finalized_at>at_time-interval '24 hours';
  SELECT count(*) INTO pending FROM erafield_private.publication_reservations
    WHERE owner_id=actor_id AND kind=request_kind AND finalized_at IS NULL AND cancelled_at IS NULL AND expires_at>at_time;
  IF used + (CASE WHEN include_pending THEN pending ELSE 0 END) >= cap THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_RATE_LIMIT';
  END IF;
  IF request_kind='new' THEN
    SELECT count(*) INTO used FROM erafield_private.scenarios WHERE owner_id=actor_id AND visibility='published';
    IF used + (CASE WHEN include_pending THEN pending ELSE 0 END) >= policy.max_published THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLISHED_SCENARIO_LIMIT';
    END IF;
  END IF;
END; $$;

-- Existing immutable version metadata is staged before reservation; only its
-- declared digest/size is known here. Actual upload and admission remain gated.
CREATE FUNCTION erafield_private.reserve_publication(actor_id uuid, request_key uuid, target_id uuid, next_id uuid, expected_version uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE target erafield_private.scenarios%ROWTYPE; prior erafield_private.publication_reservations%ROWTYPE;
  v erafield_private.scenario_versions%ROWTYPE; policy erafield_private.publication_policy%ROWTYPE;
  now_at timestamptz; request_kind text; result uuid;
BEGIN
  PERFORM erafield_private.lock_publishing_account(actor_id,false);
  SELECT * INTO target FROM erafield_private.scenarios WHERE scenario_id=target_id FOR UPDATE;
  IF NOT FOUND OR target.owner_id<>actor_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NOT_OWNER'; END IF;
  SELECT * INTO prior FROM erafield_private.publication_reservations WHERE owner_id=actor_id AND request_id=request_key;
  IF FOUND THEN
    IF prior.scenario_id<>target_id OR prior.version_id IS DISTINCT FROM next_id OR prior.expected_id IS DISTINCT FROM expected_version THEN
      RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN prior.reservation_id;
  END IF;
  PERFORM erafield_private.lock_publishing_account(actor_id,true);
  IF target.visibility NOT IN ('draft','published') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_NOT_PUBLISHABLE'; END IF;
  IF target.current_version_id IS DISTINCT FROM expected_version THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_PUBLICATION_POINTER'; END IF;
  SELECT * INTO v FROM erafield_private.scenario_versions WHERE scenario_id=target_id AND version_id=next_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='VERSION_NOT_FOUND'; END IF;
  IF expected_version IS NOT NULL AND v.ordinal <= (SELECT ordinal FROM erafield_private.scenario_versions WHERE version_id=expected_version) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NONFORWARD_VERSION_TRANSITION';
  END IF;
  SELECT * INTO STRICT policy FROM erafield_private.publication_policy WHERE singleton FOR SHARE;
  IF v.package_bytes>policy.max_package_bytes THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PACKAGE_LIMIT'; END IF;
  now_at:=clock_timestamp();
  IF EXISTS(SELECT 1 FROM erafield_private.publication_reservations WHERE scenario_id=target_id AND finalized_at IS NULL AND cancelled_at IS NULL AND expires_at>now_at) THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SCENARIO_RESERVATION_ACTIVE';
  END IF;
  request_kind:=CASE WHEN expected_version IS NULL THEN 'new' ELSE 'update' END;
  PERFORM erafield_private.check_publication_capacity(actor_id,request_kind,now_at,true);
  INSERT INTO erafield_private.publication_reservations(owner_id,request_id,scenario_id,version_id,expected_id,kind,reserved_at,expires_at)
  VALUES(actor_id,request_key,target_id,next_id,expected_version,request_kind,now_at,now_at+interval '30 minutes') RETURNING reservation_id INTO result;
  RETURN result;
END; $$;

-- Rename the earlier pointer-only primitive: internal, never grant directly.
ALTER FUNCTION erafield_private.advance_scenario_publication(uuid,uuid,uuid,uuid) RENAME TO advance_scenario_pointer_internal;
CREATE FUNCTION erafield_private.finalize_publication(actor_id uuid, reservation_key uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.publication_reservations%ROWTYPE; now_at timestamptz; cap integer;
BEGIN
  PERFORM erafield_private.lock_publishing_account(actor_id,false);
  SELECT * INTO r FROM erafield_private.publication_reservations WHERE reservation_id=reservation_key AND owner_id=actor_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_NOT_FOUND'; END IF;
  PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=r.scenario_id FOR UPDATE;
  SELECT * INTO STRICT r FROM erafield_private.publication_reservations WHERE reservation_id=reservation_key FOR UPDATE;
  IF r.finalized_at IS NOT NULL THEN RETURN r.version_id; END IF;
  PERFORM erafield_private.lock_publishing_account(actor_id,true);
  SELECT max_package_bytes INTO STRICT cap FROM erafield_private.publication_policy WHERE singleton FOR SHARE;
  now_at:=clock_timestamp();
  IF r.cancelled_at IS NOT NULL OR r.expires_at<=now_at THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_INACTIVE'; END IF;
  IF (SELECT package_bytes FROM erafield_private.scenario_versions WHERE version_id=r.version_id)>cap THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PACKAGE_LIMIT';
  END IF;
  PERFORM erafield_private.check_publication_capacity(actor_id,r.kind,now_at,false);
  PERFORM erafield_private.advance_scenario_pointer_internal(actor_id,r.scenario_id,r.version_id,r.expected_id);
  -- The pointer and successful ledger event commit or roll back together.
  UPDATE erafield_private.publication_reservations SET finalized_at=now_at WHERE reservation_id=reservation_key;
  RETURN r.version_id;
END; $$;

CREATE FUNCTION erafield_private.cancel_publication(actor_id uuid, reservation_key uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.publication_reservations%ROWTYPE;
BEGIN
  PERFORM erafield_private.lock_publishing_account(actor_id,false);
  SELECT * INTO r FROM erafield_private.publication_reservations WHERE reservation_id=reservation_key AND owner_id=actor_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESERVATION_NOT_FOUND'; END IF;
  PERFORM 1 FROM erafield_private.scenarios WHERE scenario_id=r.scenario_id FOR UPDATE;
  SELECT * INTO STRICT r FROM erafield_private.publication_reservations WHERE reservation_id=reservation_key FOR UPDATE;
  IF r.finalized_at IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ALREADY_FINALIZED'; END IF;
  IF r.cancelled_at IS NULL THEN UPDATE erafield_private.publication_reservations SET cancelled_at=clock_timestamp() WHERE reservation_id=reservation_key; END IF;
END; $$;

-- Preserve ledger identity and terminal outcomes even for ordinary owner DML.
-- Privileged maintenance remains a separate trust boundary.
CREATE FUNCTION erafield_private.guard_publication_reservation() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,erafield_private AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='PUBLICATION_LEDGER_RETENTION'; END IF;
  IF ROW(NEW.reservation_id,NEW.owner_id,NEW.request_id,NEW.scenario_id,NEW.version_id,NEW.expected_id,NEW.kind,NEW.reserved_at,NEW.expires_at)
     IS DISTINCT FROM ROW(OLD.reservation_id,OLD.owner_id,OLD.request_id,OLD.scenario_id,OLD.version_id,OLD.expected_id,OLD.kind,OLD.reserved_at,OLD.expires_at)
     OR OLD.finalized_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_PUBLICATION_LEDGER';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER publication_reservation_guard BEFORE UPDATE OR DELETE ON erafield_private.publication_reservations
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_publication_reservation();

ALTER TABLE erafield_private.publication_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.publication_reservations ENABLE ROW LEVEL SECURITY;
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
