-- Optional, after community_discord_titles.sql. Applies only to new decisions.
-- No additional roles, reader privileges or historical updates.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>'postgres' OR EXISTS (
  SELECT 1 FROM (VALUES
   ('erafield_private.community_admin_audit()', 'erafield_migration_owner',false,'61c28f3a6023e0f0de4383e89905061d'),
   ('erafield_private.capture_discord_feed()', 'erafield_migration_owner',true,'b745aa90a0b137284992c114958d888f'),
   ('erafield_private.capture_discord_editorial()', 'erafield_migration_owner',false,'68537e6c1b3199e0a950f35f0e701206'),
   ('erafield_discord_bridge.perform_action(jsonb)', 'postgres',true,'8e83e3875ad39f3845e1499353c9a769')
  ) AS expected(signature,owner_name,definer,body_hash)
  LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
  WHERE p.proowner IS DISTINCT FROM expected.owner_name::regrole
     OR p.prosecdef IS DISTINCT FROM expected.definer
     OR md5(replace(p.prosrc,chr(13),'')) IS DISTINCT FROM expected.body_hash
 ) THEN RAISE EXCEPTION 'Missing or changed Discord reasons predecessor'; END IF;
END;$guard$;
SET LOCAL ROLE erafield_migration_owner;
-- Set the optional default separately so prior appointments never acquire
-- a reason. The operator sets it locally for one transaction (see bot README).
ALTER TABLE erafield_private.community_admin_history
 ADD COLUMN reason text CHECK(reason IS NULL OR
  (char_length(reason) BETWEEN 1 AND 1000 AND reason !~ '[[:cntrl:]]'));
ALTER TABLE erafield_private.community_admin_history
 ALTER COLUMN reason SET DEFAULT nullif(btrim(current_setting('erafield.admin_reason',true)),'');
ALTER TABLE erafield_private.discord_feed
 ADD COLUMN decision_reason text CHECK(decision_reason IS NULL OR
  (event_type NOT IN ('report','appeal') AND char_length(decision_reason) BETWEEN 1 AND 1000));


CREATE OR REPLACE FUNCTION erafield_private.capture_discord_feed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET lock_timeout='1s' AS $f$
DECLARE action_key text; category_key text:='account'; case_key uuid; next_id bigint;
 badge_name text; decision_note text; target_key uuid; target_name text; actor_name text;
BEGIN
 IF TG_TABLE_SCHEMA<>'erafield_private' THEN RETURN NEW; END IF;
 CASE TG_TABLE_NAME
 WHEN 'community_admin_history' THEN
  action_key:=CASE WHEN NEW.new_role='administrator' THEN 'appoint_administrator' ELSE 'revoke_administrator' END;
 WHEN 'community_badge_events' THEN
  IF NEW.action='select' THEN RETURN NEW; END IF;
  action_key:='badge_'||NEW.action;
  badge_name:=NEW.badge_key;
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
 -- Only an operator or staff decision has a reason. Reports and appeals
 -- never supply names, explanations, evidence or reasons to the feed.
 IF action_key NOT IN ('report','appeal') THEN
  decision_note:=nullif(left(btrim(NEW.reason),1000),'');
  CASE TG_TABLE_NAME
   WHEN 'community_admin_history','community_badge_events' THEN target_key:=NEW.account_id;
   WHEN 'account_governance_events' THEN target_key:=NEW.target_id;
   WHEN 'account_sanction_reviews' THEN
    SELECT e.target_id INTO STRICT target_key FROM erafield_private.account_sanction_appeals a
     JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id WHERE a.appeal_id=case_key;
   WHEN 'content_decisions' THEN
    target_key:=NEW.affected_owner_id;
    IF target_key IS NULL THEN
     SELECT owner_id INTO target_key FROM erafield_private.community_content_reports WHERE report_id=case_key AND kind=category_key;
    END IF;
   WHEN 'workshop_review_decisions' THEN
    SELECT v.author_id INTO STRICT target_key FROM erafield_private.workshop_review_reports r
     JOIN erafield_private.workshop_review_revisions v USING(revision_id) WHERE r.report_id=case_key;
   WHEN 'community_rulings' THEN target_key:=NEW.owner_id;
   WHEN 'content_reinstatements','content_appeal_reviews' THEN
    SELECT d.affected_owner_id INTO STRICT target_key FROM erafield_private.content_appeals a
     JOIN erafield_private.content_decisions d USING(decision_id) WHERE a.appeal_id=case_key;
   WHEN 'community_extra_reviews' THEN
    SELECT d.owner_id INTO STRICT target_key FROM erafield_private.community_extra_appeals a
     JOIN erafield_private.community_rulings d USING(decision_id) WHERE a.appeal_id=case_key;
   ELSE NULL;
  END CASE;
  SELECT username INTO target_name FROM erafield_private.accounts WHERE account_id=target_key;
  IF TG_TABLE_NAME='community_admin_history' THEN actor_name:='Supabase';
  ELSE SELECT username INTO actor_name FROM erafield_private.accounts WHERE account_id=NEW.actor_id;
  END IF;
 END IF;
 UPDATE erafield_private.discord_feed_clock SET last_id=last_id+1 WHERE singleton RETURNING last_id INTO STRICT next_id;
 INSERT INTO erafield_private.discord_feed(id,event_type,category,case_id,target_label,actor_label,badge_key,decision_reason)
  VALUES(next_id,action_key,category_key,case_key,target_name,actor_name,badge_name,decision_note);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 -- No network or bot dependency on the game transaction. Retain the native
 -- ledger on local projection failure and emit only a constant operator alert.
 RAISE WARNING 'Discord projection failed. Reconcile from the private audit ledger.';
 RETURN NEW;
END;$f$;

CREATE OR REPLACE FUNCTION erafield_private.capture_discord_editorial() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp SET lock_timeout='1s' AS $feed$
DECLARE creator text; staff text; next_id bigint; label text; version_number integer;
BEGIN
 SELECT a.username,p.title,p.ordinal INTO STRICT creator,label,version_number
 FROM erafield_private.scenario_versions v
 JOIN erafield_private.scenarios s USING(scenario_id)
 JOIN erafield_private.accounts a ON a.account_id=s.owner_id
 LEFT JOIN erafield_private.workshop_distributable_publications p ON p.version_id=v.version_id AND p.scenario_id=v.scenario_id
 WHERE v.version_id=NEW.target_id;
 SELECT username INTO STRICT staff FROM erafield_private.accounts WHERE account_id=NEW.actor_id;
 UPDATE erafield_private.discord_feed_clock SET last_id=last_id+1 WHERE singleton RETURNING last_id INTO STRICT next_id;
 INSERT INTO erafield_private.discord_feed(id,event_type,category,case_id,target_label,actor_label,scenario_title,scenario_ordinal,decision_reason)
 VALUES(next_id,NEW.operation,'scenario',NEW.target_id,creator,staff,label,version_number,nullif(left(btrim(NEW.reason),1000),''));
 RETURN NEW;
END;$feed$;

RESET ROLE;

CREATE OR REPLACE FUNCTION erafield_discord_bridge.perform_action(p jsonb) RETURNS jsonb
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
    'type',q.event_type,'category',q.category,'caseId',q.case_id,
    'scenarioTitle',q.scenario_title,'scenarioOrdinal',q.scenario_ordinal,
    'decisionReason',CASE WHEN q.event_type NOT IN ('report','appeal') THEN q.decision_reason END,
    'badge',CASE WHEN q.event_type IN ('badge_award','badge_revoke') THEN q.badge_key END,
    'targetUsername',CASE WHEN q.event_type NOT IN ('report','appeal') THEN q.target_label END,
    'actorUsername',CASE WHEN q.event_type NOT IN ('report','appeal') THEN q.actor_label END,
    'createdAt',to_char(q.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) ORDER BY q.id),'[]') INTO items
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
   'qaTester',member.qa_tester,'displayed',member.displayed,
   'staffRole',CASE WHEN member.role IN ('moderator','administrator') THEN member.role END);
 END IF;
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_DISCORD_QUERY';
END;$f$;

DO $verify$
DECLARE
 lo oid:='erafield_discord_login'::regrole; grp oid:='erafield_discord_reader'::regrole;
 bridge oid:='erafield_discord_bridge'::regnamespace; owner_id oid:='erafield_migration_owner'::regrole;
 admin_id oid:='postgres'::regrole; entry oid:='erafield_discord_bridge.perform_action(jsonb)'::regprocedure;
 capture oid:='erafield_private.capture_discord_feed()'::regprocedure;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE oid IN(lo,grp) AND
  ((rolcanlogin AND oid=grp) OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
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
