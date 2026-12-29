-- One-time upgrade after Community /13. Preserve immutable badge history.
-- Staff insignia are projected from account roles, never from this catalogue.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
DECLARE c record; changed integer:=0;
BEGIN
 IF session_user<>'postgres' OR NOT EXISTS(
  SELECT 1 FROM pg_proc WHERE oid='erafield_private.community_governance(uuid,jsonb)'::regprocedure
   AND proowner='erafield_migration_owner'::regrole AND prosecdef
   AND md5(replace(prosrc,chr(13),''))='57c1c742e426f740781569a12f7e884a')
 THEN RAISE EXCEPTION 'Missing or changed Community /13 predecessor'; END IF;
 -- Column check names can vary between installs. Require the two legacy lists.
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='erafield_private.community_badge_events'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%closed_beta_tester%'
  AND conname IN ('community_badge_events_earned_check','community_badge_events_displayed_check','community_badge_events_check') LOOP
  EXECUTE format('ALTER TABLE erafield_private.community_badge_events DROP CONSTRAINT %I',c.conname);
  changed:=changed+1;
 END LOOP;
 IF changed<>2 THEN RAISE EXCEPTION 'Missing or changed badge checks'; END IF;
END;$pre$;

CREATE FUNCTION erafield_private.community_cosmetics(items text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $f$
 SELECT cardinality(items)<=3 AND (cardinality(items)=0 OR (array_ndims(items)=1 AND array_lower(items,1)=1))
 AND items <@ ARRAY['developer','verified_designer','closed_beta_tester']
 AND cardinality(items)=(SELECT count(DISTINCT value) FROM unnest(items) AS u(value))
$f$;
REVOKE ALL ON FUNCTION erafield_private.community_cosmetics(text[]) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE erafield_private.community_badge_events
 ADD COLUMN badge_key text,
 ADD CONSTRAINT community_earned_catalog CHECK(erafield_private.community_cosmetics(earned)),
 ADD CONSTRAINT community_display_catalog CHECK(erafield_private.community_cosmetics(displayed) AND displayed <@ earned),
 ADD CONSTRAINT community_changed_badge CHECK(badge_key IS NULL OR
  (badge_key IN ('developer','verified_designer','closed_beta_tester') AND
  ((action='award' AND badge_key=ANY(earned)) OR (action='revoke' AND NOT badge_key=ANY(earned)))));

CREATE OR REPLACE FUNCTION erafield_private.community_governance(actor uuid,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=payload->>'operation'; action_key text:=payload->>'action';
 request_key uuid:=(payload->>'requestId')::uuid; reason_text text:=payload->>'reason';
 target uuid; t erafield_private.accounts%ROWTYPE; staff_role text;
 b erafield_private.community_badge_events%ROWTYPE;
 badge_key text; choices text[];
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
  b.earned:=coalesce(b.earned,'{}');
  b.displayed:=coalesce(b.displayed,'{}');
  IF op='badge' THEN
   badge_key:=payload->>'badge';
   IF t.status<>'active' OR actor=target OR badge_key IS NULL
      OR badge_key NOT IN ('developer','verified_designer','closed_beta_tester') THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET';
   END IF;
   IF action_key='award' AND NOT badge_key=ANY(b.earned) THEN
    b.earned:=array_append(b.earned,badge_key);
   ELSIF action_key='revoke' AND badge_key=ANY(b.earned) THEN
    b.earned:=array_remove(b.earned,badge_key);
    b.displayed:=array_remove(b.displayed,badge_key);
   ELSE
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION';
   END IF;
  ELSE
   action_key:='select';
   IF jsonb_typeof(payload->'badges') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED';
   END IF;
   choices:=ARRAY(SELECT jsonb_array_elements_text(payload->'badges'));
   IF NOT erafield_private.community_cosmetics(choices) OR NOT choices <@ b.earned THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED';
   END IF;
   b.displayed:=choices;
  END IF;
  INSERT INTO erafield_private.community_badge_events(actor_id,request_id,account_id,revision,action,earned,displayed,reason,badge_key)
   VALUES(actor,request_key,target,coalesce(b.revision,0)+1,action_key,b.earned,b.displayed,reason_text,badge_key)
   RETURNING event_id INTO event_key;
 END IF;
 RETURN jsonb_build_object('eventId',event_key);
END; $f$;
RESET ROLE;
COMMIT;
