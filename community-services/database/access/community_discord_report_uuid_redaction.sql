-- Apply once after community_discord_report_comments.sql. No data or cursor writes.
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
    AND md5(replace(prosrc,chr(13),''))='a695f2c472da142db9d7549a6bc75b6c'
 ) THEN RAISE EXCEPTION 'Missing or changed Discord report comments predecessor'; END IF;
END;$guard$;

SET LOCAL ROLE erafield_migration_owner;
DO $patch$
DECLARE
 target constant regclass := 'erafield_private.discord_report_details'::regclass;
 original constant text := pg_get_viewdef(target);
 -- Keep masking the legacy three-hyphen form as well as standard UUIDs.
 expected constant text := replace(original,
   '[0-9a-f]{8}(-[0-9a-f]{4}){3}[0-9a-f]{12}',
   '[0-9a-f]{8}(-[0-9a-f]{4}){3}-?[0-9a-f]{12}');
BEGIN
 IF expected IS NOT DISTINCT FROM original OR NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid=target AND relkind='v' AND relowner=current_user::regrole
 ) THEN RAISE EXCEPTION 'Missing or changed Discord report view predecessor'; END IF;

 -- Mask the complete token before the phone filter can split a numeric UUID.
 CREATE OR REPLACE VIEW erafield_private.discord_report_details AS
  SELECT r.report_id,r.kind,r.category,
   CASE r.kind WHEN 'flag' THEN f.title WHEN 'pack' THEN p.title ELSE coalesce(e.title,v.title) END AS title,
   v.ordinal,a.username AS creator,
   CASE WHEN reporter.username ~ '^[A-Za-z0-9_]{3,24}$' THEN
    nullif(btrim(regexp_replace(
     regexp_replace(
      regexp_replace(
       regexp_replace(normalize(r.explanation,NFKC),U&'[\00AD\200B-\200F\202A-\202E\2060-\206F\FEFF]','','g'),
       '[^[:space:]]*(@|https?://|www\.|discord\.gg/|[0-9a-f]{8}(-[0-9a-f]{4}){3}-?[0-9a-f]{12}|[0-9a-f]{32,})[^[:space:]]*',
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

 -- Preserve the entire existing query apart from the one pattern above.
 IF pg_get_viewdef(target) IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'Unexpected Discord report view change';
 END IF;
END;$patch$;
RESET ROLE;
COMMIT;
