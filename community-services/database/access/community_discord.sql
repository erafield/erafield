-- Optional, separate post-/13 migration. No credentials or LOGIN activation.
-- No calls to Discord, role writes, appointments or game authorization changes.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $check$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres' OR current_database()<>'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls)
 OR to_regprocedure('erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)') IS NULL
 OR to_regclass('erafield_private.community_admin_history') IS NULL
 OR to_regclass('erafield_private.community_badge_events') IS NULL
 OR to_regclass('erafield_private.community_appeal_status') IS NULL
 OR to_regnamespace('erafield_discord_bridge') IS NOT NULL
 OR to_regrole('erafield_discord_login') IS NOT NULL OR to_regrole('erafield_discord_reader') IS NOT NULL
 OR NOT has_schema_privilege(current_user,'auth','USAGE')
 OR NOT has_schema_privilege(current_user,'erafield_private','USAGE')
 OR EXISTS(SELECT 1 FROM (VALUES
   ('auth.identities','provider,provider_id,user_id,identity_data'),
   ('auth.users','id,email_confirmed_at,deleted_at,banned_until,is_anonymous,is_sso_user,role,aud')
  ) required(rel,columns) CROSS JOIN LATERAL unnest(string_to_array(required.columns,',')) c(col)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass(required.rel)
   AND a.attname=c.col AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege(current_user,a.attrelid,a.attnum,'SELECT')))
 THEN RAISE EXCEPTION 'Missing or conflicting Discord reader predecessor'; END IF;
END;$check$;
CREATE ROLE erafield_discord_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE erafield_discord_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
GRANT erafield_discord_reader TO erafield_discord_login WITH INHERIT TRUE, SET FALSE, ADMIN FALSE;
CREATE SCHEMA erafield_discord_bridge AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA erafield_discord_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA erafield_discord_bridge TO erafield_discord_reader;

SET LOCAL ROLE erafield_migration_owner;
-- Fresh feed. A transactional counter serializes only local appenders, so a
-- high committed cursor cannot overtake an earlier uncommitted allocation.
CREATE TABLE erafield_private.discord_feed_clock(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), last_id bigint NOT NULL CHECK(last_id>=0)
);
INSERT INTO erafield_private.discord_feed_clock(last_id) VALUES(0);
CREATE TABLE erafield_private.discord_feed(
 id bigint PRIMARY KEY CHECK(id>0),
 event_type text NOT NULL CHECK(event_type IN(
  'report','appeal','remove','dismiss','direct_remove','uphold','restore','reverse',
  'appoint_moderator','revoke_moderator','restrict_publishing','lift_publishing','ban',
  'badge_award','badge_revoke','appoint_administrator','revoke_administrator')),
 category text NOT NULL CHECK(category IN('scenario','flag','review','pack','account')),
 case_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.discord_feed
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
ALTER TABLE erafield_private.discord_feed ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.discord_feed_clock ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.discord_feed,erafield_private.discord_feed_clock FROM PUBLIC,anon,authenticated,service_role;

-- Source-specific allowlist. Never serialize a source row, reporter, appeal
-- text, reason, account ID, provider ID, username, URL, evidence or asset key.
CREATE FUNCTION erafield_private.capture_discord_feed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='1s' AS $f$
DECLARE action_key text; category_key text:='account'; case_key uuid; next_id bigint;
BEGIN
 IF TG_TABLE_SCHEMA<>'erafield_private' THEN RETURN NEW; END IF;
 CASE TG_TABLE_NAME
 WHEN 'community_admin_history' THEN
  action_key:=CASE WHEN NEW.new_role='administrator' THEN 'appoint_administrator' ELSE 'revoke_administrator' END;
 WHEN 'community_badge_events' THEN
  IF NEW.action='select' THEN RETURN NEW; END IF;
  action_key:='badge_'||NEW.action;
 WHEN 'account_governance_events' THEN action_key:=NEW.action; case_key:=NEW.event_id;
 WHEN 'account_sanction_appeals' THEN action_key:='appeal'; case_key:=NEW.appeal_id;
 WHEN 'account_sanction_reviews' THEN action_key:=NEW.outcome; case_key:=NEW.appeal_id;
 WHEN 'content_reports','workshop_review_reports','public_pack_reports' THEN
  IF NEW.reporter_id IS NULL THEN RETURN NEW; END IF;
  action_key:='report'; case_key:=NEW.report_id;
  IF TG_TABLE_NAME='workshop_review_reports' THEN category_key:='review';
  ELSIF TG_TABLE_NAME='public_pack_reports' THEN category_key:='pack';
  ELSE category_key:=CASE WHEN NEW.scenario_id IS NOT NULL THEN 'scenario' WHEN NEW.flag_id IS NOT NULL THEN 'flag' ELSE 'pack' END;
  END IF;
 WHEN 'content_decisions' THEN
  SELECT CASE WHEN r.scenario_id IS NOT NULL THEN 'scenario' WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'pack' END,
   CASE WHEN NEW.outcome='dismiss' THEN 'dismiss' WHEN r.direct_staff IS NOT NULL THEN 'direct_remove' ELSE 'remove' END
   INTO STRICT category_key,action_key FROM erafield_private.content_reports r WHERE r.report_id=NEW.report_id;
  case_key:=NEW.report_id;
 WHEN 'workshop_review_decisions' THEN
  SELECT CASE WHEN NEW.outcome='dismiss' THEN 'dismiss' WHEN r.direct_staff IS NOT NULL THEN 'direct_remove' ELSE 'remove' END
   INTO STRICT action_key FROM erafield_private.workshop_review_reports r WHERE r.report_id=NEW.report_id;
  category_key:='review'; case_key:=NEW.report_id;
 WHEN 'community_rulings' THEN
  -- Native scenarios, individual flags and reviews already emitted a decision.
  IF NEW.target->>'kind' IS DISTINCT FROM 'pack' THEN RETURN NEW; END IF;
  category_key:='pack'; case_key:=NEW.report_id;
  action_key:=CASE WHEN NEW.reporter_id IS NULL THEN 'direct_remove' ELSE NEW.outcome END;
 WHEN 'content_appeals','content_appeal_reviews','content_reinstatements' THEN
  case_key:=NEW.appeal_id;
  IF TG_TABLE_NAME='content_appeals' THEN action_key:='appeal';
  ELSIF TG_TABLE_NAME='content_reinstatements' THEN action_key:='restore';
  ELSIF NEW.outcome='uphold' THEN action_key:='uphold';
  ELSE RETURN NEW; END IF;
  SELECT CASE WHEN r.scenario_id IS NOT NULL THEN 'scenario' WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'pack' END
   INTO STRICT category_key FROM erafield_private.content_appeals a JOIN erafield_private.content_decisions d USING(decision_id)
   JOIN erafield_private.content_reports r USING(report_id) WHERE a.appeal_id=case_key;
 WHEN 'community_extra_appeals','community_extra_reviews' THEN
  case_key:=NEW.appeal_id;
  IF TG_TABLE_NAME='community_extra_appeals' THEN action_key:='appeal'; ELSE action_key:=NEW.outcome; END IF;
  SELECT d.target->>'kind' INTO STRICT category_key FROM erafield_private.community_extra_appeals a
   JOIN erafield_private.community_rulings d USING(decision_id) WHERE a.appeal_id=case_key;
 ELSE RETURN NEW;
 END CASE;
 UPDATE erafield_private.discord_feed_clock SET last_id=last_id+1 WHERE singleton RETURNING last_id INTO STRICT next_id;
 INSERT INTO erafield_private.discord_feed(id,event_type,category,case_id) VALUES(next_id,action_key,category_key,case_key);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 -- No network or bot dependency on the game transaction. Retain the native
 -- ledger on local projection failure and emit only a constant operator alert.
 RAISE WARNING 'Discord projection failed. Reconcile from the private audit ledger.';
 RETURN NEW;
END;$f$;
REVOKE ALL ON FUNCTION erafield_private.capture_discord_feed() FROM PUBLIC,anon,authenticated,service_role;
DO $bind$
DECLARE source_name text;
BEGIN
 FOREACH source_name IN ARRAY ARRAY['content_reports','public_pack_reports','workshop_review_reports',
  'content_decisions','workshop_review_decisions','community_rulings','content_appeals','content_appeal_reviews',
  'content_reinstatements','community_extra_appeals','community_extra_reviews','account_governance_events',
  'account_sanction_appeals','account_sanction_reviews','community_badge_events','community_admin_history'] LOOP
  EXECUTE format('CREATE TRIGGER discord_feed_insert AFTER INSERT ON erafield_private.%I FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_discord_feed()',source_name);
 END LOOP;
END;$bind$;

-- Only active canonical game accounts. Multiple subjects for the same game
-- account are ambiguous. A badge selection never changes earned recognition.
CREATE VIEW erafield_private.discord_linkable_accounts AS
 SELECT b.provider_subject,a.username,a.role,
  coalesce('closed_beta_tester'=ANY(badge.earned),false) AS qa_tester,
  CASE WHEN 'closed_beta_tester'=ANY(badge.displayed) THEN ARRAY['closed_beta_tester'] ELSE ARRAY[]::text[] END AS displayed
 FROM erafield_private.identity_bindings b
 JOIN erafield_private.accounts a ON a.account_id=b.account_id AND a.status='active'
 LEFT JOIN LATERAL (SELECT e.earned,e.displayed FROM erafield_private.community_badge_events e
   WHERE e.account_id=b.account_id ORDER BY e.revision DESC LIMIT 1) badge ON true
 WHERE b.issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1'
 AND NOT EXISTS(SELECT 1 FROM erafield_private.identity_bindings alt
  WHERE alt.account_id=b.account_id AND alt.issuer=b.issuer AND alt.provider_subject<>b.provider_subject);

-- Global staff totals, not a bypass around case-specific access checks.
CREATE VIEW erafield_private.discord_workload AS
 SELECT (SELECT count(*) FROM erafield_private.community_content_reports x WHERE x.reporter_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM erafield_private.community_rulings d WHERE d.report_id=x.report_id)
  AND NOT EXISTS(SELECT 1 FROM erafield_private.content_decisions d WHERE d.report_id=x.report_id)
  AND NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_decisions d WHERE d.report_id=x.report_id)) AS reports,
 (SELECT count(*) FROM erafield_private.community_appeal_status WHERE reviewed_at IS NULL)
 + (SELECT count(*) FROM erafield_private.account_sanction_appeals a
    WHERE NOT EXISTS(SELECT 1 FROM erafield_private.account_sanction_reviews r WHERE r.appeal_id=a.appeal_id)) AS appeals;
REVOKE ALL ON erafield_private.discord_linkable_accounts,erafield_private.discord_workload FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON erafield_private.discord_linkable_accounts,erafield_private.discord_workload,erafield_private.discord_feed TO postgres;
RESET ROLE;

-- Identity facts come from the provider table, never display metadata, game
-- role mirrors or editable user metadata. Duplicate subjects deny both sides.
CREATE VIEW erafield_discord_bridge.linked AS
 SELECT i.provider_id COLLATE "C" AS discord_id,a.username,a.role,a.qa_tester,a.displayed
 FROM auth.identities i JOIN auth.users u ON u.id=i.user_id
 JOIN erafield_private.discord_linkable_accounts a ON a.provider_subject=u.id::text
 WHERE i.provider='discord' AND i.provider_id COLLATE "C" ~ '^[1-9][0-9]{16,19}$'
 AND (length(i.provider_id)<20 OR i.provider_id COLLATE "C"<='18446744073709551615')
 AND i.identity_data->'email_verified'='true'::jsonb AND btrim(i.identity_data->>'email')<>''
 AND (NOT (i.identity_data?'sub') OR i.identity_data->>'sub' IS NOT DISTINCT FROM i.provider_id)
 AND u.aud='authenticated' AND u.role='authenticated' AND u.deleted_at IS NULL
 AND u.is_anonymous IS FALSE AND u.is_sso_user IS FALSE
 AND u.email_confirmed_at IS NOT NULL AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at<=statement_timestamp()
 AND (u.banned_until IS NULL OR (isfinite(u.banned_until) AND u.banned_until<=statement_timestamp()))
 AND NOT EXISTS(SELECT 1 FROM auth.identities d WHERE d.provider='discord' AND d.user_id=i.user_id OFFSET 1)
 AND NOT EXISTS(SELECT 1 FROM auth.identities d WHERE d.provider='discord' AND d.provider_id=i.provider_id OFFSET 1);
REVOKE ALL ON erafield_discord_bridge.linked FROM PUBLIC,anon,authenticated,service_role,erafield_discord_reader,erafield_discord_login;

CREATE FUNCTION erafield_discord_bridge.perform_action(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE op text:=p->>'operation'; cursor_key text:=p->>'after'; target text:=p->>'discordId';
 count_limit integer; items jsonb; member erafield_discord_bridge.linked%ROWTYPE;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>512 THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY';
 END IF;
 IF op IN('roles','events') THEN
  IF p-ARRAY['operation','after','limit']<>'{}'::jsonb OR jsonb_typeof(p->'limit') IS DISTINCT FROM 'number'
   OR p->>'limit' !~ '^[1-9][0-9]{0,2}$' OR coalesce(jsonb_typeof(p->'after'),'null') NOT IN('null','string')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY'; END IF;
  count_limit:=(p->>'limit')::integer;
  IF op='roles' THEN
   IF count_limit>100 OR cursor_key !~ '^[1-9][0-9]{16,19}$'
    OR (length(cursor_key)=20 AND cursor_key COLLATE "C">'18446744073709551615')
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('discordId',q.discord_id,'verified',true,
    'moderator',q.role='moderator','qaTester',q.qa_tester) ORDER BY length(q.discord_id),q.discord_id),'[]') INTO items
   FROM (SELECT * FROM erafield_discord_bridge.linked
    WHERE cursor_key IS NULL OR (length(discord_id),discord_id)>(length(cursor_key),cursor_key COLLATE "C")
    ORDER BY length(discord_id),discord_id LIMIT count_limit+1) q;
  ELSE
   IF count_limit>25 OR cursor_key !~ '^(0|[1-9][0-9]{0,18})$'
    OR (length(cursor_key)=19 AND cursor_key COLLATE "C">'9223372036854775807')
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',q.id::text,'channel',
    CASE WHEN q.event_type IN('report','appeal') THEN 'reports' ELSE 'log' END,
    'type',q.event_type,'category',q.category,'caseId',q.case_id,'createdAt',to_char(q.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) ORDER BY q.id),'[]') INTO items
   FROM (SELECT * FROM erafield_private.discord_feed WHERE id>coalesce(cursor_key::bigint,0)
    ORDER BY id LIMIT count_limit+1) q;
  END IF;
  RETURN jsonb_build_object('items',items-count_limit,'next',CASE WHEN jsonb_array_length(items)>count_limit
   THEN items->(count_limit-1)->>(CASE WHEN op='roles' THEN 'discordId' ELSE 'id' END) END);
 ELSIF op IN('profile','summary') AND p-ARRAY['operation','discordId']='{}'::jsonb
  AND jsonb_typeof(p->'discordId')='string' AND target ~ '^[1-9][0-9]{16,19}$'
  AND (length(target)<20 OR target COLLATE "C"<='18446744073709551615') THEN
  SELECT * INTO member FROM erafield_discord_bridge.linked WHERE discord_id=target;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF op='summary' THEN
   IF member.role NOT IN('moderator','administrator') THEN RETURN NULL; END IF;
   RETURN (SELECT jsonb_build_object('reports',reports,'appeals',appeals) FROM erafield_private.discord_workload);
  END IF;
  RETURN jsonb_build_object('username',member.username,'verified',true,'moderator',member.role='moderator',
   'qaTester',member.qa_tester,'displayed',member.displayed);
 END IF;
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY';
END;$f$;
REVOKE ALL ON FUNCTION erafield_discord_bridge.perform_action(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION erafield_discord_bridge.perform_action(jsonb) TO erafield_discord_reader;

DO $verify$
DECLARE
 lo oid:='erafield_discord_login'::regrole; grp oid:='erafield_discord_reader'::regrole;
 bridge oid:='erafield_discord_bridge'::regnamespace; owner_id oid:='erafield_migration_owner'::regrole;
 admin_id oid:='postgres'::regrole; entry oid:='erafield_discord_bridge.perform_action(jsonb)'::regprocedure;
 capture oid:='erafield_private.capture_discord_feed()'::regprocedure;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid IN(lo,grp) AND
  (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 OR (SELECT rolconnlimit FROM pg_roles WHERE oid=lo)<>2
 OR (SELECT count(*) FROM pg_auth_members WHERE member IN(lo,grp))<>1
 OR NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=lo AND roleid=grp AND inherit_option AND NOT set_option AND NOT admin_option)
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid IN(lo,grp) AND member NOT IN(admin_id,lo))
 OR NOT pg_has_role(lo,grp,'USAGE') OR pg_has_role(lo,grp,'SET')
 OR NOT has_schema_privilege(lo,bridge,'USAGE') OR has_schema_privilege(lo,bridge,'CREATE')
 OR has_database_privilege(lo,current_database(),'CREATE')
 OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema'
   AND (has_schema_privilege(lo,n.oid,'CREATE') OR (n.nspname<>'public' AND n.oid<>bridge AND has_schema_privilege(lo,n.oid,'USAGE'))))
 OR NOT has_function_privilege(lo,entry,'EXECUTE')
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=entry AND proowner=admin_id AND prosecdef
   AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace=bridge AND oid<>entry)
 OR EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.oid=bridge
   AND a.grantee<>admin_id AND (a.grantee<>grp OR a.privilege_type<>'USAGE' OR a.is_grantable))
 OR EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE (p.oid=entry AND a.grantee<>admin_id AND (a.grantee<>grp OR a.is_grantable))
    OR (p.oid=capture AND a.grantee<>owner_id))
 OR EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE
  (c.relnamespace=bridge AND a.grantee<>admin_id)
  OR (c.relnamespace='erafield_private'::regnamespace AND c.relname IN
    ('discord_feed_clock','discord_feed','discord_linkable_accounts','discord_workload')
   AND a.grantee<>owner_id AND (a.grantee<>admin_id OR a.privilege_type<>'SELECT' OR a.is_grantable OR c.relname='discord_feed_clock')))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN('erafield_private.discord_feed_clock'::regclass,'erafield_private.discord_feed'::regclass)
   AND (NOT c.relrowsecurity OR c.relforcerowsecurity OR c.relowner<>owner_id))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN(bridge,'erafield_private'::regnamespace,'auth'::regnamespace)
   AND c.relkind IN('r','v','m','p','f') AND (has_table_privilege(lo,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(lo,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
 THEN RAISE EXCEPTION 'Unexpected Discord reader privileges'; END IF;
END;$verify$;
COMMIT;
