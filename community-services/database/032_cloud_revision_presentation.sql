-- CP69B: private presentation projection of an accepted cloud revision.
-- Trusted validated ingest only. No provider, client grants or object deletion.
BEGIN;
CREATE TABLE erafield_private.cloud_revision_presentations (
 owner_id uuid NOT NULL,
 campaign_id uuid NOT NULL,
 revision_id uuid PRIMARY KEY,
 save_sha256 text COLLATE "C" NOT NULL CHECK(char_length(save_sha256)=64 AND save_sha256 ~ '^[0-9a-f]{64}$'),
 save_bytes integer NOT NULL CHECK(save_bytes BETWEEN 1 AND 50000000),
 campaign_name text CHECK(campaign_name IS NULL OR (char_length(campaign_name) BETWEEN 1 AND 512 AND btrim(campaign_name)<>'' AND campaign_name !~ '[[:cntrl:]]')),
 scenario_name text CHECK(scenario_name IS NULL OR (char_length(scenario_name) BETWEEN 1 AND 512 AND btrim(scenario_name)<>'' AND scenario_name !~ '[[:cntrl:]]')),
 game_date text CHECK(game_date IS NULL OR (char_length(game_date) BETWEEN 1 AND 64 AND btrim(game_date)<>'' AND game_date !~ '[[:cntrl:]]')),
 game_round bigint CHECK(game_round BETWEEN 1 AND 9007199254740991),
 FOREIGN KEY(owner_id,campaign_id,revision_id) REFERENCES erafield_private.cloud_revision_receipts(owner_id,campaign_id,revision_id)
);
CREATE FUNCTION erafield_private.guard_cloud_presentation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CLOUD_PRESENTATION'; END IF;
 IF TG_OP='DELETE' THEN
  IF NOT EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations r WHERE r.revision_id=OLD.revision_id AND r.owner_id=OLD.owner_id AND r.campaign_id=OLD.campaign_id AND r.completed_at IS NOT NULL) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_PRESENTATION_RETAINED';
  END IF;
  RETURN OLD;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.cloud_revisions r WHERE r.owner_id=NEW.owner_id AND r.campaign_id=NEW.campaign_id AND r.revision_id=NEW.revision_id AND r.save_sha256=NEW.save_sha256 AND r.save_bytes=NEW.save_bytes)
  OR EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations r WHERE r.revision_id=NEW.revision_id)
  OR EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions c WHERE c.owner_id=NEW.owner_id AND c.campaign_id=NEW.campaign_id) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_PRESENTATION_BINDING';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER cloud_presentation_guard BEFORE INSERT OR UPDATE OR DELETE ON erafield_private.cloud_revision_presentations
FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_presentation();
CREATE FUNCTION erafield_private.record_cloud_presentation(actor_id uuid,revision_key uuid,digest text,bytes integer,cname text,sname text,gdate text,ground bigint)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE r erafield_private.cloud_revisions%ROWTYPE; old erafield_private.cloud_revision_presentations%ROWTYPE;
BEGIN
 PERFORM erafield_private.lock_cloud_account(actor_id);
 SELECT * INTO r FROM erafield_private.cloud_revisions WHERE owner_id=actor_id AND revision_id=revision_key;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM erafield_private.cloud_revision_receipts a WHERE a.revision_id=revision_key AND a.owner_id=actor_id)
  OR r.save_sha256 IS DISTINCT FROM digest OR r.save_bytes IS DISTINCT FROM bytes
  OR EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations d WHERE d.revision_id=revision_key)
  OR EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions c WHERE c.owner_id=actor_id AND c.campaign_id=r.campaign_id) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CLOUD_PRESENTATION_BINDING';
 END IF;
 SELECT * INTO old FROM erafield_private.cloud_revision_presentations WHERE revision_id=revision_key;
 IF FOUND THEN
  IF ROW(old.campaign_name,old.scenario_name,old.game_date,old.game_round) IS DISTINCT FROM ROW(cname,sname,gdate,ground) THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT';
  END IF;
  RETURN;
 END IF;
 INSERT INTO erafield_private.cloud_revision_presentations VALUES(actor_id,r.campaign_id,revision_key,digest,bytes,cname,sname,gdate,ground);
END; $$;
-- Delete display content with trusted reclamation completion; retain only the
-- existing immutable identity and receipt ledger, not the campaign labels.
CREATE FUNCTION erafield_private.purge_reclaimed_cloud_presentation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF NEW.completed_at IS NOT NULL THEN
  DELETE FROM erafield_private.cloud_revision_presentations WHERE owner_id=NEW.owner_id AND campaign_id=NEW.campaign_id AND revision_id=NEW.revision_id;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER cloud_presentation_reclaimed AFTER UPDATE OF completed_at ON erafield_private.cloud_reclamations
FOR EACH ROW EXECUTE FUNCTION erafield_private.purge_reclaimed_cloud_presentation();
ALTER TABLE erafield_private.cloud_revision_presentations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.cloud_revision_presentations FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.guard_cloud_presentation(),erafield_private.record_cloud_presentation(uuid,uuid,text,integer,text,text,text,bigint),erafield_private.purge_reclaimed_cloud_presentation() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.cloud_revision_presentations FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.guard_cloud_presentation(),erafield_private.record_cloud_presentation(uuid,uuid,text,integer,text,text,text,bigint),erafield_private.purge_reclaimed_cloud_presentation() FROM %I',r);
 END IF; END LOOP;
END; $$;
COMMIT;
