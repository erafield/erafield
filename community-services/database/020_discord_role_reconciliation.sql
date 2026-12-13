-- Candidate private desired-state reconciliation reads. No external writes or grants.
BEGIN;
CREATE FUNCTION erafield_private.read_discord_role_target(target_key uuid)
RETURNS TABLE(account_id uuid,discord_subject text,governance_revision text,observation_sequence text,desired_role text)
LANGUAGE sql VOLATILE SET search_path=pg_catalog,erafield_private AS $$
 SELECT a.account_id,l.discord_subject,a.governance_revision::text,
 coalesce(o.sequence_no,0)::text,
 CASE WHEN a.status='active' AND a.role IN('moderator','administrator')
 AND o.member_present AND o.observed_at<=statement_timestamp()
 AND o.observed_at>statement_timestamp()-interval '24 hours' THEN a.role ELSE 'none' END
 FROM erafield_private.accounts a JOIN erafield_private.staff_discord_links l USING(account_id)
 LEFT JOIN LATERAL (
 SELECT x.sequence_no,x.member_present,x.observed_at FROM erafield_private.staff_discord_observations x
 WHERE x.account_id=a.account_id ORDER BY x.sequence_no DESC LIMIT 1
 ) o ON true WHERE a.account_id=target_key
$$;
-- Keyset sweep over *all linked* accounts (including revoked, banned, stale
-- evidence). Intents alone do not catch expiry or externally altered roles.
CREATE FUNCTION erafield_private.list_discord_role_targets(after_key uuid DEFAULT NULL,page_limit integer DEFAULT 24)
RETURNS TABLE(account_id uuid)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF page_limit IS NULL OR page_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_ROLE_SWEEP_LIMIT'; END IF;
 RETURN QUERY SELECT l.account_id FROM erafield_private.staff_discord_links l
 WHERE after_key IS NULL OR l.account_id>after_key ORDER BY l.account_id LIMIT page_limit;
END; $$;
REVOKE ALL ON FUNCTION erafield_private.read_discord_role_target(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.list_discord_role_targets(uuid,integer) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.read_discord_role_target(uuid), erafield_private.list_discord_role_targets(uuid,integer) FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
