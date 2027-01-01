-- Apply once after the Community staff upgrades. Keep the existing signature,
-- session checks, grants and account lock for ordinary player operations.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
BEGIN
 IF session_user<>'postgres' OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid='erafield_private.social_lock_player(uuid,bigint)'::regprocedure
   AND proowner='erafield_migration_owner'::regrole AND prosecdef AND provolatile='v'
   AND md5(replace(prosrc,chr(13),''))='2b914795f4d6c23d17ae13d549ac9bec'
 ) THEN RAISE EXCEPTION 'Unexpected social account lock predecessor'; END IF;
END;$pre$;

-- Staff roles are also player accounts. This lock does not authorize staff
-- actions. Ownership, publication restrictions and staff MFA remain separate.
CREATE OR REPLACE FUNCTION erafield_private.social_lock_player(actor uuid,revision bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_REQUIRES_READ_COMMITTED';
 END IF;
 PERFORM 1 FROM erafield_private.accounts a WHERE a.account_id=actor
 AND a.role IN ('player','moderator','administrator')
 AND a.status='active' AND a.governance_revision=revision FOR UPDATE;
 RETURN FOUND;
END;$body$;
RESET ROLE;
COMMIT;
