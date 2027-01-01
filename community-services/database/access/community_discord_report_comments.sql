-- Optional, after community_discord_reports.sql. No historical writes or cursor changes.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
 IF session_user<>'postgres' OR current_user<>'postgres' OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('erafield_discord_bridge.perform_action(jsonb)')
    AND proowner='postgres'::regrole AND prosecdef AND provolatile='s'
    AND proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    AND md5(replace(prosrc,chr(13),''))='ab8bb58abc101e79bf7979724101cf1e'
 ) THEN RAISE EXCEPTION 'Missing or changed Discord report comments predecessor'; END IF;
END;$guard$;

SET LOCAL ROLE erafield_migration_owner;
-- Match the reported version, including its Workshop title at report time.
-- Mask the reporter's current username and common identifiers here. The bot
-- receives no reporter columns or raw text for use in its own identity checks.
-- Only validated ASCII usernames can become a literal regexp pattern.
CREATE OR REPLACE VIEW erafield_private.discord_report_details AS
 SELECT r.report_id,r.kind,r.category,
  CASE r.kind WHEN 'flag' THEN f.title WHEN 'pack' THEN p.title ELSE coalesce(e.title,v.title) END AS title,
  v.ordinal,a.username AS creator,
  CASE WHEN reporter.username ~ '^[A-Za-z0-9_]{3,24}$' THEN
   nullif(btrim(regexp_replace(
    regexp_replace(
     regexp_replace(
      regexp_replace(normalize(r.explanation,NFKC),U&'[\00AD\200B-\200F\202A-\202E\2060-\206F\FEFF]','','g'),
      '[^[:space:]]*(@|https?://|www\.|discord\.gg/|[0-9a-f]{8}(-[0-9a-f]{4}){3}[0-9a-f]{12}|[0-9a-f]{32,})[^[:space:]]*',
      '[redacted]','gi'),
     '[+]?[0-9]([ ().-]*[0-9]){6,}','[redacted]','g'),
    reporter.username,'[redacted]','gi')),'')
  END AS reporter_comment
 FROM erafield_private.community_content_reports r
 LEFT JOIN erafield_private.scenario_versions v ON v.scenario_id=r.scenario_id AND v.version_id=r.version_id
 LEFT JOIN LATERAL (
  SELECT x.title FROM erafield_private.workshop_listing_edits x
  WHERE x.scenario_id=v.scenario_id AND x.version_id=v.version_id AND x.edited_at<=r.created_at
  ORDER BY x.revision DESC LIMIT 1
 ) e ON true
 LEFT JOIN erafield_private.community_flags f ON f.flag_id=r.flag_id
 LEFT JOIN erafield_private.public_pack_reports p ON p.report_id=r.report_id AND p.pack_id=r.pack_id
 LEFT JOIN erafield_private.accounts a ON a.account_id=r.owner_id AND a.account_id<>r.reporter_id
 LEFT JOIN erafield_private.accounts reporter ON reporter.account_id=r.reporter_id
 WHERE r.reporter_id IS NOT NULL AND r.category IN ('rights','metadata','content','harassment','spam','other');
REVOKE ALL ON erafield_private.discord_report_details FROM PUBLIC,anon,authenticated,service_role,
 erafield_discord_login,erafield_discord_reader;
GRANT SELECT ON erafield_private.discord_report_details TO postgres;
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
    'reportDetails',CASE WHEN q.event_type='report' THEN (
     SELECT jsonb_build_object('title',d.title,'version',d.ordinal,'creator',d.creator,'category',d.category,
      'comment',d.reporter_comment)
     FROM erafield_private.discord_report_details d WHERE d.report_id=q.case_id AND d.kind=q.category
    ) END,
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
    ('discord_feed_clock','discord_feed','discord_linkable_accounts','discord_workload','discord_report_details')
   AND a.grantee<>owner_id AND (a.grantee<>admin_id OR a.privilege_type<>'SELECT' OR a.is_grantable OR c.relname='discord_feed_clock')))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN('erafield_private.discord_feed_clock'::regclass,'erafield_private.discord_feed'::regclass)
   AND (NOT c.relrowsecurity OR c.relforcerowsecurity OR c.relowner<>owner_id))
 OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace IN(bridge,'erafield_private'::regnamespace,'auth'::regnamespace)
   AND c.relkind IN('r','v','m','p','f') AND (has_table_privilege(lo,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(lo,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
 THEN RAISE EXCEPTION 'Unexpected Discord reader privileges'; END IF;
END;$verify$;
COMMIT;
