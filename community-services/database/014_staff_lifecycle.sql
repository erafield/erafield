-- Candidate private staff/account governance. No real Discord/OAuth/MFA or grants.
BEGIN;
-- Explicit verified linking must be performed by a trusted future identity adapter.
-- One immutable binding per account/Discord subject. No silent identity transfer.
CREATE TABLE erafield_private.staff_discord_links (
 account_id uuid PRIMARY KEY REFERENCES erafield_private.accounts(account_id),
 discord_subject text COLLATE "C" UNIQUE NOT NULL CHECK(char_length(discord_subject) BETWEEN 17 AND 20 AND discord_subject ~ '^[1-9][0-9]+$' AND discord_subject !~ '[^0-9]'),
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.staff_discord_observations (
 observation_id uuid PRIMARY KEY CHECK(observation_id<>'00000000-0000-0000-0000-000000000000'),
 account_id uuid NOT NULL REFERENCES erafield_private.staff_discord_links(account_id),
 sequence_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 member_present boolean NOT NULL,
 evidence_sha256 text COLLATE "C" NOT NULL CHECK(char_length(evidence_sha256)=64 AND evidence_sha256 ~ '^[0-9a-f]{64}$'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX staff_discord_observations_account ON erafield_private.staff_discord_observations(account_id,sequence_no DESC);
CREATE TRIGGER discord_link_immutable BEFORE UPDATE OR DELETE ON erafield_private.staff_discord_links FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER discord_observation_immutable BEFORE UPDATE OR DELETE ON erafield_private.staff_discord_observations FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE FUNCTION erafield_private.record_staff_discord_observation(target_key uuid,subject_key text,observation_key uuid,present boolean,evidence_digest text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.staff_discord_observations%ROWTYPE; linked text;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='GOVERNANCE_REQUIRES_READ_COMMITTED'; END IF;
 PERFORM 1 FROM erafield_private.accounts WHERE account_id=target_key FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_NOT_FOUND'; END IF;
 SELECT discord_subject INTO linked FROM erafield_private.staff_discord_links WHERE account_id=target_key;
 IF FOUND AND linked IS DISTINCT FROM subject_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISCORD_BINDING_CONFLICT'; END IF;
 SELECT * INTO old FROM erafield_private.staff_discord_observations WHERE observation_id=observation_key;
 IF FOUND THEN
 IF ROW(old.account_id,old.member_present,old.evidence_sha256) IS DISTINCT FROM ROW(target_key,present,evidence_digest) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN observation_key; END IF;
 IF linked IS NULL THEN
  -- Initial link requires positive verified membership and explicit linking flow.
  IF present IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='DISCORD_INITIAL_LINK_REQUIRED'; END IF;
  INSERT INTO erafield_private.staff_discord_links(account_id,discord_subject) VALUES(target_key,subject_key);
 END IF;
 INSERT INTO erafield_private.staff_discord_observations(observation_id,account_id,member_present,evidence_sha256)
 VALUES(observation_key,target_key,present,evidence_digest);
 RETURN observation_key;
END; $$;
CREATE FUNCTION erafield_private.staff_discord_current(target_key uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=pg_catalog,erafield_private AS $$
 SELECT coalesce((SELECT o.member_present AND o.observed_at<=clock_timestamp() AND o.observed_at>clock_timestamp()-interval '24 hours'
 FROM erafield_private.staff_discord_observations o WHERE o.account_id=target_key ORDER BY o.sequence_no DESC LIMIT 1),false)
$$;

-- Strengthen existing paths, including Featured; no role implied by linking.
CREATE OR REPLACE FUNCTION erafield_private.lock_moderation_staff(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND role IN('moderator','administrator')) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_REQUIRED'; END IF;
 IF NOT erafield_private.staff_discord_current(actor_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_DISCORD_REQUIRED'; END IF;
END; $$;
CREATE OR REPLACE FUNCTION erafield_private.lock_featured_staff(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 PERFORM 1 FROM erafield_private.featured_schedule_lock WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FEATURED_SCHEDULE_LOCK_MISSING'; END IF;
END; $$;
-- Server-owned monotonic revision protects stale decisions even after ABA
-- transitions (player -> moderator -> player).
ALTER TABLE erafield_private.accounts ADD COLUMN governance_revision bigint NOT NULL DEFAULT 0 CHECK(governance_revision>=0);
CREATE FUNCTION erafield_private.guard_governance_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.governance_revision<>0 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='GOVERNANCE_REVISION_SERVER_OWNED'; END IF;
 ELSE
  IF NEW.governance_revision IS DISTINCT FROM OLD.governance_revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='GOVERNANCE_REVISION_SERVER_OWNED'; END IF;
  IF ROW(NEW.role,NEW.status,NEW.publishing_restricted_until) IS DISTINCT FROM ROW(OLD.role,OLD.status,OLD.publishing_restricted_until) THEN NEW.governance_revision:=OLD.governance_revision+1; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER governance_revision_guard BEFORE INSERT OR UPDATE ON erafield_private.accounts FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_governance_revision();
CREATE TABLE erafield_private.account_governance_events (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 target_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 action text NOT NULL CHECK(action IN('appoint_moderator','revoke_moderator','restrict_publishing','lift_publishing','ban')),
 old_role text NOT NULL,new_role text NOT NULL,old_status text NOT NULL,new_status text NOT NULL,
 old_revision bigint NOT NULL CHECK(old_revision>=0),new_revision bigint NOT NULL CHECK(new_revision=old_revision+1),
 old_restriction timestamptz,new_restriction timestamptz,
 duration_days integer,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id), CHECK(actor_id<>target_id)
);
CREATE TABLE erafield_private.account_governance_notices (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.account_governance_events(event_id),
 recipient_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erafield_private.account_governance_delivery_intents (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.account_governance_events(event_id),
 channel_key text NOT NULL CHECK(channel_key IN('staff-logs','moderation-logs')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Sync intent is not authorization to apply stale roles. Dispatcher must
-- re-read desired state immediately before external effect and reconcile after.
CREATE TABLE erafield_private.discord_role_sync_intents (
 event_id uuid PRIMARY KEY REFERENCES erafield_private.account_governance_events(event_id),
 account_id uuid NOT NULL REFERENCES erafield_private.staff_discord_links(account_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION erafield_private.apply_account_governance(actor_key uuid,request_key uuid,target_key uuid,action_key text,
 expected_role text,expected_status text,expected_restriction timestamptz,expected_revision bigint,days integer,decision_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE a erafield_private.accounts%ROWTYPE; t erafield_private.accounts%ROWTYPE; old erafield_private.account_governance_events%ROWTYPE;
 role_after text; status_after text; restriction_after timestamptz; at_time timestamptz; result uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='GOVERNANCE_REQUIRES_READ_COMMITTED'; END IF;
 IF actor_key IS NULL OR target_key IS NULL OR actor_key=target_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='GOVERNANCE_SELF_OR_INVALID_TARGET'; END IF;
 -- Stable lock order for two-account decisions, never acquire target before actor in a different order.
 PERFORM 1 FROM erafield_private.accounts WHERE account_id IN(actor_key,target_key) ORDER BY account_id FOR UPDATE;
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO STRICT a FROM erafield_private.accounts WHERE account_id=actor_key;
 IF action_key IS NULL OR action_key NOT IN('appoint_moderator','revoke_moderator','restrict_publishing','lift_publishing','ban') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_GOVERNANCE_ACTION'; END IF;
 IF action_key IN('appoint_moderator','revoke_moderator','ban') AND a.role<>'administrator' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMIN_REQUIRED'; END IF;
 SELECT * INTO old FROM erafield_private.account_governance_events WHERE actor_id=actor_key AND request_id=request_key;
 IF FOUND THEN
 IF ROW(old.target_id,old.action,old.old_role,old.old_status,old.old_restriction,old.old_revision,old.duration_days,old.reason) IS DISTINCT FROM ROW(target_key,action_key,expected_role,expected_status,expected_restriction,expected_revision,days,decision_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
 RETURN old.event_id; END IF;
 SELECT * INTO t FROM erafield_private.accounts WHERE account_id=target_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_NOT_FOUND'; END IF;
 IF ROW(t.role,t.status,t.publishing_restricted_until,t.governance_revision) IS DISTINCT FROM ROW(expected_role,expected_status,expected_restriction,expected_revision) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_GOVERNANCE_TARGET'; END IF;
 at_time:=clock_timestamp();role_after:=t.role;status_after:=t.status;restriction_after:=t.publishing_restricted_until;
 IF action_key<>'restrict_publishing' AND days IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_RESTRICTION_DURATION'; END IF;
 IF action_key='appoint_moderator' THEN
  IF t.role<>'player' OR t.status<>'active' OR t.publishing_restricted_until>at_time THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_TARGET_INELIGIBLE'; END IF;
  IF NOT erafield_private.staff_discord_current(target_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TARGET_DISCORD_REQUIRED'; END IF;
  role_after:='moderator';
 ELSIF action_key='revoke_moderator' THEN
  IF t.role<>'moderator' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_TARGET_INELIGIBLE'; END IF;
  role_after:='player'; -- revoke regardless of target's Discord availability
 ELSE
  -- No sanctions against staff via player procedures. Admin bootstrap/recovery separate.
  IF t.role<>'player' OR t.status<>'active' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SANCTION_TARGET_INELIGIBLE'; END IF;
  IF action_key='restrict_publishing' THEN
   IF days IS NULL OR days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_RESTRICTION_DURATION'; END IF;
   restriction_after:=at_time+make_interval(hours=>24*days);
   IF t.publishing_restricted_until>=restriction_after THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RESTRICTION_NOT_EXTENDED'; END IF;
  ELSIF action_key='lift_publishing' THEN
   IF t.publishing_restricted_until IS NULL OR t.publishing_restricted_until<=at_time THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='NO_ACTIVE_RESTRICTION'; END IF;
   restriction_after:=NULL;
  ELSE status_after:='banned'; END IF;
 END IF;
 UPDATE erafield_private.accounts SET role=role_after,status=status_after,publishing_restricted_until=restriction_after WHERE account_id=target_key;
 INSERT INTO erafield_private.account_governance_events(actor_id,target_id,request_id,action,old_role,new_role,old_status,new_status,old_revision,new_revision,old_restriction,new_restriction,duration_days,reason)
 VALUES(actor_key,target_key,request_key,action_key,t.role,role_after,t.status,status_after,t.governance_revision,t.governance_revision+1,t.publishing_restricted_until,restriction_after,days,decision_reason) RETURNING event_id INTO result;
 INSERT INTO erafield_private.account_governance_notices(event_id,recipient_id) VALUES(result,target_key);
 INSERT INTO erafield_private.account_governance_delivery_intents(event_id,channel_key) VALUES(result,CASE WHEN action_key IN('appoint_moderator','revoke_moderator') THEN 'staff-logs' ELSE 'moderation-logs' END);
 IF action_key IN('appoint_moderator','revoke_moderator') AND EXISTS(SELECT 1 FROM erafield_private.staff_discord_links WHERE account_id=target_key) THEN
 INSERT INTO erafield_private.discord_role_sync_intents(event_id,account_id) VALUES(result,target_key); END IF;
 RETURN result;
END; $$;
-- Current desired roles, never infer authority from a Discord server role.
CREATE VIEW erafield_private.discord_staff_desired_roles AS
SELECT l.account_id,l.discord_subject,CASE WHEN a.status='active' AND erafield_private.staff_discord_current(a.account_id) AND a.role IN('moderator','administrator') THEN a.role ELSE 'none' END AS desired_role
FROM erafield_private.staff_discord_links l JOIN erafield_private.accounts a USING(account_id);
CREATE VIEW erafield_private.discord_account_governance_projection AS
SELECT i.event_id,i.channel_key,e.action,e.target_id,e.new_role,e.new_status,e.new_restriction,e.recorded_at
FROM erafield_private.account_governance_delivery_intents i JOIN erafield_private.account_governance_events e USING(event_id);
-- Notices for active recipients only; banned access/appeals require a separate
-- restricted authenticated recovery surface. Never expose raw table.
CREATE FUNCTION erafield_private.list_account_governance_notices(actor_key uuid,page_limit integer DEFAULT 24)
RETURNS TABLE(event_id uuid,action text,reason text,new_restriction timestamptz,recorded_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_NOTICE_QUERY'; END IF;
 RETURN QUERY SELECT e.event_id,e.action,e.reason,e.new_restriction,e.recorded_at FROM erafield_private.account_governance_notices n JOIN erafield_private.account_governance_events e USING(event_id) WHERE n.recipient_id=actor_key ORDER BY e.recorded_at DESC,e.event_id LIMIT page_limit;
END; $$;
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['account_governance_events','account_governance_notices','account_governance_delivery_intents','discord_role_sync_intents'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable()',t); END LOOP;
 FOREACH t IN ARRAY ARRAY['staff_discord_links','staff_discord_observations','account_governance_events','account_governance_notices','account_governance_delivery_intents','discord_role_sync_intents'] LOOP
 EXECUTE format('ALTER TABLE erafield_private.%I ENABLE ROW LEVEL SECURITY',t); END LOOP;
 REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM PUBLIC;
 REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM PUBLIC;
 REVOKE ALL ON ALL SEQUENCES IN SCHEMA erafield_private FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA erafield_private FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA erafield_private FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
