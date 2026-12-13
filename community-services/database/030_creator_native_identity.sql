-- CP68D: bind new native creation identity, separate creator declaration
-- from historical reviewed QA evidence. No automatic adoption of legacy rows.
BEGIN;
ALTER TABLE erafield_private.creator_sources ADD COLUMN native_source_id uuid
 CHECK(native_source_id IS NULL OR native_source_id<>'00000000-0000-0000-0000-000000000000');
CREATE UNIQUE INDEX creator_native_identity ON erafield_private.creator_sources(owner_id,native_source_id) WHERE native_source_id IS NOT NULL;
ALTER TABLE erafield_private.creator_source_attempts ALTER COLUMN review_evidence_sha256 DROP NOT NULL;
ALTER TABLE erafield_private.creator_source_attempts ADD COLUMN submission_evidence_sha256 text COLLATE "C"
 CHECK(submission_evidence_sha256 IS NULL OR (submission_evidence_sha256 ~ '^[0-9a-f]{64}$' AND char_length(submission_evidence_sha256)=64));
ALTER TABLE erafield_private.creator_source_attempts ADD CONSTRAINT creator_evidence_kind CHECK((review_evidence_sha256 IS NULL)<>(submission_evidence_sha256 IS NULL));
CREATE OR REPLACE FUNCTION erafield_private.guard_creator_source_attempt() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IMMUTABLE_CREATOR_ATTEMPT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.publication_reservations r WHERE r.reservation_id=NEW.reservation_id AND r.owner_id=NEW.owner_id AND r.scenario_id=NEW.scenario_id AND r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp()) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_ATTEMPT_RESERVATION_MISMATCH';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.creator_sources c WHERE c.scenario_id=NEW.scenario_id AND c.owner_id=NEW.owner_id AND c.profile_id=NEW.profile_id AND c.local_scenario_id=NEW.local_scenario_id AND (c.native_source_id IS NULL)=(NEW.submission_evidence_sha256 IS NULL)) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='CREATOR_EVIDENCE_KIND_MISMATCH';
 END IF;
 RETURN NEW;
END; $$;
COMMIT;
