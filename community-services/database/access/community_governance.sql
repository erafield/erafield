-- After 001..032 and the public flag collection catalogue. Only the authenticated
-- Community bridge may call this entry point. Its trusted transaction verifies
-- the session, MFA and request replay, and persists the private activity log.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL ROLE erafield_migration_owner;


-- Application authority belongs to the account record. Discord membership and
-- optional delivery records carry no authority. Preserve the native checks for
-- identity, active status, staff role, conflict, revision and target state.
CREATE OR REPLACE FUNCTION erafield_private.lock_moderation_staff(actor_key uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_key);
 IF NOT EXISTS(SELECT 1 FROM erafield_private.accounts WHERE account_id=actor_key AND role IN('moderator','administrator')) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_REQUIRED'; END IF;
END; $$;
CREATE OR REPLACE FUNCTION erafield_private.apply_account_governance(actor_key uuid,request_key uuid,target_key uuid,action_key text,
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

-- Administrator role transitions are only available to the database operator.
-- This private trigger records the transition even when no bot is installed.
CREATE TABLE erafield_private.community_admin_history(
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 previous_role text NOT NULL,
 new_role text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(previous_role<>new_role AND 'administrator' IN(previous_role,new_role))
);
ALTER TABLE erafield_private.community_admin_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.community_admin_history FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.community_admin_history
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE FUNCTION erafield_private.community_admin_audit() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF session_user<>'postgres' OR current_user NOT IN('postgres','erafield_migration_owner') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='DATABASE_OPERATOR_REQUIRED';
 END IF;
 IF NEW.role='administrator' AND (NEW.status<>'active' OR NEW.publishing_restricted_until>clock_timestamp()) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STAFF_TARGET_INELIGIBLE';
 END IF;
 PERFORM pg_advisory_xact_lock(41013,61013);
 IF OLD.role='administrator' AND NOT EXISTS(SELECT 1 FROM erafield_private.accounts
   WHERE account_id<>OLD.account_id AND status='active' AND role='administrator') THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='LAST_ADMINISTRATOR';
 END IF;
 INSERT INTO erafield_private.community_admin_history(account_id,previous_role,new_role)
 VALUES(NEW.account_id,OLD.role,NEW.role);
 RETURN NEW;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.community_admin_audit() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER community_admin_audit AFTER UPDATE OF role ON erafield_private.accounts
 FOR EACH ROW WHEN(NEW.role IS DISTINCT FROM OLD.role AND (NEW.role='administrator' OR OLD.role='administrator'))
 EXECUTE FUNCTION erafield_private.community_admin_audit();

-- A badge event is a complete snapshot for one account. The separate sequence
-- prevents a stale selection (or a revoke after a re-award) from being accepted.
-- No role, account status or session revision is changed by a cosmetic action.
CREATE TABLE erafield_private.community_badge_events (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 revision bigint NOT NULL CHECK(revision>0),
 action text NOT NULL CHECK(action IN ('award','revoke','select')),
 earned text[] NOT NULL CHECK(earned IN ('{}','{closed_beta_tester}')),
 displayed text[] NOT NULL CHECK(displayed IN ('{}','{closed_beta_tester}') AND displayed <@ earned),
 reason text CHECK(char_length(reason) BETWEEN 1 AND 1000 AND reason ~ '[^[:space:]]' AND reason !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id), UNIQUE(account_id,revision),
 CHECK((action='select')=(actor_id=account_id) AND (action='select')=(reason IS NULL))
);
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.community_badge_events
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
ALTER TABLE erafield_private.community_badge_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.community_badge_events FROM PUBLIC,anon,authenticated,service_role;

-- Resolve only public content. Return the requested public identifier, never
-- the account behind a review, and do not infer identity from display names.
CREATE FUNCTION erafield_private.community_public_owners(plural text,ids uuid[])
RETURNS TABLE(item_id uuid,owner_id uuid) LANGUAGE plpgsql STABLE
SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 CASE plural
  WHEN 'accountIds' THEN RETURN QUERY SELECT id,id FROM unnest(ids) id;
  WHEN 'scenarioIds' THEN RETURN QUERY
   SELECT p.scenario_id,p.owner_id FROM erafield_private.workshop_distributable_publications p
    WHERE p.scenario_id=ANY(ids);
  WHEN 'revisionIds' THEN RETURN QUERY
   SELECT v.revision_id,r.author_id FROM erafield_private.workshop_visible_reviews v
    JOIN erafield_private.workshop_review_revisions r USING(revision_id) WHERE v.revision_id=ANY(ids);
  WHEN 'flagIds' THEN RETURN QUERY
   SELECT f.flag_id,f.owner_id FROM erafield_private.flag_catalogue f WHERE f.flag_id=ANY(ids);
  WHEN 'packIds' THEN RETURN QUERY
   SELECT p.pack_id,p.owner_id FROM erafield_private.public_flag_packs p
    WHERE p.pack_id=ANY(ids) AND p.withdrawn_at IS NULL
    AND EXISTS(SELECT 1 FROM erafield_private.flag_catalogue f WHERE f.flag_id=ANY(p.members)
     AND f.owner_id=p.owner_id AND f.pack_memberships @> jsonb_build_array(jsonb_build_object('id',p.pack_id)));
 END CASE;
END; $f$;
REVOKE ALL ON FUNCTION erafield_private.community_public_owners(text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION erafield_private.community_indicators(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $f$
DECLARE plural text; singular text; ids uuid[]; result jsonb;
BEGIN
 SELECT min(k) INTO plural FROM jsonb_object_keys(payload) k
 WHERE k IN ('accountIds','scenarioIds','flagIds','packIds','revisionIds') HAVING count(*)=1;
 IF plural IS NULL OR jsonb_typeof(payload->plural) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_INDICATOR_REQUEST';
 END IF;
 singular:=left(plural,-1);
 IF jsonb_array_length(payload->plural) NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_INDICATOR_REQUEST';
 END IF;
 SELECT array_agg(DISTINCT value::uuid) INTO ids FROM jsonb_array_elements_text(payload->plural);
 IF array_position(ids,NULL) IS NOT NULL THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_INDICATOR_REQUEST';
 END IF;

 WITH visible AS (
  SELECT * FROM erafield_private.community_public_owners(plural,ids)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(singular,v.item_id,'displayed',coalesce(b.displayed,'{}'),
  'staffRole',CASE WHEN a.role IN ('moderator','administrator')
    THEN a.role END) ORDER BY v.item_id),'[]') INTO result
 FROM visible v JOIN erafield_private.accounts a ON a.account_id=v.owner_id AND a.status='active'
 LEFT JOIN LATERAL (
  SELECT displayed FROM erafield_private.community_badge_events WHERE account_id=a.account_id ORDER BY revision DESC LIMIT 1
 ) b ON true;
 RETURN jsonb_build_object('items',result);
END; $f$;
REVOKE ALL ON FUNCTION erafield_private.community_indicators(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION erafield_private.community_governance(actor uuid,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=payload->>'operation'; action_key text:=payload->>'action';
 request_key uuid:=(payload->>'requestId')::uuid; reason_text text:=payload->>'reason';
 target uuid; t erafield_private.accounts%ROWTYPE; staff_role text;
 b erafield_private.community_badge_events%ROWTYPE;
 result jsonb; notices jsonb; sanctions jsonb:='[]'; event_key uuid;
BEGIN
 IF op IN ('account','govern','badge') THEN
  target:=(payload->>'accountId')::uuid;
 ELSIF op='sanctionReview' THEN
  SELECT appellant_id INTO target FROM erafield_private.account_sanction_appeals WHERE appeal_id=(payload->>'appealId')::uuid;
 ELSE
  target:=actor;
 END IF;
 -- Use the same lock order and account checks as the native procedures.
 IF op IN ('account','govern','badge','sanctionQueue','sanctionReview') THEN
  PERFORM 1 FROM erafield_private.accounts WHERE account_id IN(actor,target) ORDER BY account_id FOR UPDATE;
  PERFORM erafield_private.lock_moderation_staff(actor);
  SELECT role INTO STRICT staff_role FROM erafield_private.accounts WHERE account_id=actor;
  IF op='badge' AND staff_role IS DISTINCT FROM 'administrator' THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMIN_REQUIRED';
  END IF;
 ELSIF op IN ('indicators','self','selectBadges','sanctionAppeal') THEN
  PERFORM erafield_private.lock_cloud_account(actor);
 ELSE
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_GOVERNANCE_OPERATION';
 END IF;

 IF op='indicators' THEN
  RETURN erafield_private.community_indicators(payload);
 ELSIF op='sanctionQueue' THEN
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO result FROM (
   SELECT a.appeal_id AS "appealId",a.appellant_id AS "accountId",e.action,e.reason,a.explanation,e.new_restriction AS until
   FROM erafield_private.account_sanction_appeals a
   JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id
   JOIN erafield_private.accounts t1 ON t1.account_id=a.appellant_id AND t1.governance_revision=a.sanction_revision
   WHERE actor NOT IN(e.actor_id,a.appellant_id) AND (e.action<>'ban' OR staff_role='administrator')
    AND NOT EXISTS(SELECT 1 FROM erafield_private.account_sanction_reviews r WHERE r.appeal_id=a.appeal_id)
    AND erafield_private.sanction_matches_current(a.appellant_id,e.event_id)
   -- Bound worst-case UTF-8 output under the shared response limit.
   ORDER BY a.created_at,a.appeal_id LIMIT 16
  ) x;
  RETURN jsonb_build_object('items',result);
 END IF;

 IF op IN ('self','account','govern','badge','selectBadges') THEN
  SELECT * INTO t FROM erafield_private.accounts WHERE account_id=target;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ACCOUNT_NOT_FOUND'; END IF;
  SELECT * INTO b FROM erafield_private.community_badge_events WHERE account_id=target ORDER BY revision DESC LIMIT 1;
  result:=jsonb_build_object('accountId',target,'role',t.role,'badgeRevision',coalesce(b.revision,0)::text,
    'badges',coalesce(b.earned,'{}'));
 END IF;
 IF op='account' THEN
  RETURN result||jsonb_build_object('username',t.username,'status',t.status,'revision',t.governance_revision::text,
    'until',t.publishing_restricted_until);
 ELSIF op='self' THEN
  -- Owner-bound notices only. Do not expose appellant text, staff IDs or
  -- recovery evidence through the normal Community session.
  SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO notices FROM (
   SELECT e.event_id AS "eventId",e.action,e.reason,e.new_restriction AS until,e.recorded_at AS "recordedAt"
   FROM erafield_private.list_account_governance_notices(actor,16) e
  ) x;
  IF t.role='player' THEN
   WITH owned AS (
    SELECT e.event_id,e.new_revision,e.action,e.reason,e.new_restriction,
     erafield_private.sanction_matches_current(actor,e.event_id) AS effective
    FROM erafield_private.account_governance_events e
    JOIN erafield_private.account_governance_notices n USING(event_id)
    WHERE e.target_id=actor AND n.recipient_id=actor AND e.action IN ('restrict_publishing','ban')
   ), episodes AS (
    SELECT event_id,new_revision AS rev FROM owned
    UNION SELECT event_id,t.governance_revision FROM owned WHERE effective
    UNION SELECT sanction_event_id,sanction_revision FROM erafield_private.account_sanction_appeals WHERE appellant_id=actor
   )
   SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') INTO sanctions FROM (
    SELECT e.event_id AS "eventId",v.rev::text AS revision,e.action,e.reason,e.new_restriction AS until,
     (e.effective AND v.rev=t.governance_revision) AS "current",a.appeal_id AS "appealId",r.outcome,r.reason AS "reviewReason"
    FROM owned e JOIN episodes v USING(event_id)
    LEFT JOIN erafield_private.account_sanction_appeals a ON a.sanction_event_id=e.event_id AND a.sanction_revision=v.rev AND a.appellant_id=actor
    LEFT JOIN erafield_private.account_sanction_reviews r USING(appeal_id)
    ORDER BY v.rev DESC LIMIT 16
   ) x;
  END IF;
  RETURN result||jsonb_build_object('notices',notices,'sanctions',sanctions,'displayed',coalesce(b.displayed,'{}'));
 END IF;

 IF request_key IS NULL OR (op<>'selectBadges' AND (jsonb_typeof(payload->'reason') IS DISTINCT FROM 'string'
   OR char_length(reason_text) NOT BETWEEN 1 AND 1000 OR reason_text !~ '[^[:space:]]' OR reason_text ~ '[[:cntrl:]]')) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_GOVERNANCE_REQUEST';
 END IF;
 IF op='govern' THEN
  -- Native action allowlist never changes an administrator or creates one.
  -- No bootstrap or last-administrator removal is possible here.
  event_key:=erafield_private.apply_account_governance(actor,request_key,target,action_key,t.role,t.status,
    t.publishing_restricted_until,(payload->>'revision')::bigint,(payload->>'days')::integer,reason_text);
 ELSIF op='sanctionAppeal' THEN
  -- The bridge additionally requires a recent server-verified login.
  event_key:=erafield_private.submit_account_sanction_appeal(actor,request_key,(payload->>'eventId')::uuid,
    (payload->>'revision')::bigint,reason_text);
 ELSIF op='sanctionReview' THEN
  -- Never accept a revocation receipt from a client. Without an independently
  -- verified receipt the native procedure refuses to reverse a permanent ban.
  event_key:=erafield_private.review_account_sanction_appeal(actor,request_key,(payload->>'appealId')::uuid,
    payload->>'outcome',reason_text,NULL);
 ELSE
  IF (payload->>'revision') IS DISTINCT FROM coalesce(b.revision,0)::text THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_BADGE_TARGET';
  END IF;
  IF op='badge' THEN
   IF t.status<>'active' OR actor=target OR (payload->>'badge') IS DISTINCT FROM 'closed_beta_tester' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET';
   END IF;
   IF action_key='award' AND coalesce(cardinality(b.earned),0)=0 THEN
    b.earned:=ARRAY['closed_beta_tester'];
   ELSIF action_key='revoke' AND cardinality(b.earned)=1 THEN
    b.earned:='{}';
   ELSE
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION';
   END IF;
   -- Revocation also clears visibility. A re-award requires fresh consent.
   b.displayed:='{}';
  ELSE
   action_key:='select';
   IF payload->'badges'='[]'::jsonb THEN
    b.displayed:='{}';
   ELSIF payload->'badges'='["closed_beta_tester"]'::jsonb AND b.earned=ARRAY['closed_beta_tester'] THEN
    b.displayed:=b.earned;
   ELSE
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED';
   END IF;
  END IF;
  INSERT INTO erafield_private.community_badge_events(actor_id,request_id,account_id,revision,action,earned,displayed,reason)
   VALUES(actor,request_key,target,coalesce(b.revision,0)+1,action_key,coalesce(b.earned,'{}'),b.displayed,reason_text)
   RETURNING event_id INTO event_key;
 END IF;
 RETURN jsonb_build_object('eventId',event_key);
END; $f$;
REVOKE ALL ON FUNCTION erafield_private.community_governance(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_private.community_governance(uuid,jsonb) TO postgres;
COMMIT;
