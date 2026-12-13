-- Review provenance for exact native context associations. No automatic
-- extraction, historical truth assertion or public mapping writer.
BEGIN;
CREATE TABLE erafield_private.flag_context_proposals(
 proposal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 proposer_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 scenario_id uuid NOT NULL,
 version_id uuid NOT NULL,
 native_polity_key text COLLATE "C" NOT NULL CHECK(char_length(native_polity_key) BETWEEN 1 AND 256 AND btrim(native_polity_key)=native_polity_key AND native_polity_key !~ '[[:cntrl:]]'),
 government_context_key text COLLATE "C" NOT NULL CHECK(char_length(government_context_key) BETWEEN 2 AND 64 AND government_context_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND government_context_key !~ '[^a-z0-9-]'),
 expected_mapping_id uuid REFERENCES erafield_private.flag_context_mappings(mapping_id),
 subject_id uuid NOT NULL REFERENCES erafield_private.flag_subjects(subject_id),
 government_key text COLLATE "C" NOT NULL CHECK(char_length(government_key) BETWEEN 2 AND 64 AND government_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND government_key !~ '[^a-z0-9-]'),
 enabled boolean NOT NULL,
 native_evidence_sha256 text COLLATE "C" NOT NULL CHECK(char_length(native_evidence_sha256)=64 AND native_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(scenario_id,version_id) REFERENCES erafield_private.scenario_admissions(scenario_id,version_id),
 UNIQUE(proposer_id,request_id)
);
CREATE INDEX flag_context_proposals_actor_time ON erafield_private.flag_context_proposals(proposer_id,proposed_at);
CREATE TABLE erafield_private.flag_context_reviews(
 proposal_id uuid PRIMARY KEY REFERENCES erafield_private.flag_context_proposals(proposal_id),
 reviewer_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL CHECK(request_id<>'00000000-0000-0000-0000-000000000000'),
 outcome text NOT NULL CHECK(outcome IN('approve','reject')),
 proposal_sha256 text COLLATE "C" NOT NULL CHECK(char_length(proposal_sha256)=64 AND proposal_sha256 ~ '^[a-f0-9]{64}$'),
 evidence_sha256 text COLLATE "C" NOT NULL CHECK(char_length(evidence_sha256)=64 AND evidence_sha256 ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 mapping_id uuid UNIQUE REFERENCES erafield_private.flag_context_mappings(mapping_id),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(reviewer_id,request_id),
 CHECK((outcome='approve')=(mapping_id IS NOT NULL))
);
CREATE TRIGGER flag_context_proposal_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_context_proposals FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE TRIGGER flag_context_review_immutable BEFORE UPDATE OR DELETE ON erafield_private.flag_context_reviews FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE FUNCTION erafield_private.flag_context_proposal_digest(proposal_key uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('erafield-flag-context-proposal/1',proposal_id,proposer_id,request_id,scenario_id,version_id,native_polity_key,government_context_key,expected_mapping_id,subject_id,government_key,enabled,native_evidence_sha256,reason)::text,'UTF8')),'hex')
 FROM erafield_private.flag_context_proposals WHERE proposal_id=proposal_key;
$$;
CREATE FUNCTION erafield_private.propose_flag_context(actor_key uuid,request_key uuid,s_id uuid,v_id uuid,p_key text,g_context text,expected_id uuid,subject_key uuid,g_key text,enable_mapping boolean,native_digest text,proposal_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE old erafield_private.flag_context_proposals%ROWTYPE; s erafield_private.scenarios%ROWTYPE; m erafield_private.flag_context_mappings%ROWTYPE; result uuid;
BEGIN
 PERFORM erafield_private.lock_publishing_account(actor_key,true);
 SELECT * INTO s FROM erafield_private.scenarios WHERE scenario_id=s_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_NOT_CURRENT'; END IF;
 IF s.owner_id<>actor_key THEN PERFORM erafield_private.lock_moderation_staff(actor_key); END IF;
 SELECT * INTO old FROM erafield_private.flag_context_proposals WHERE proposer_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.scenario_id,old.version_id,old.native_polity_key,old.government_context_key,old.expected_mapping_id,old.subject_id,old.government_key,old.enabled,old.native_evidence_sha256,old.reason) IS DISTINCT FROM ROW(s_id,v_id,p_key,g_context,expected_id,subject_key,g_key,enable_mapping,native_digest,proposal_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.proposal_id;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=s_id AND version_id=v_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_NOT_CURRENT'; END IF;
 SELECT * INTO m FROM erafield_private.flag_context_mappings WHERE scenario_id=s_id AND version_id=v_id AND native_polity_key=p_key COLLATE "C" AND government_context_key=g_context COLLATE "C" ORDER BY revision DESC LIMIT 1;
 IF m.mapping_id IS DISTINCT FROM expected_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_STALE_PROPOSAL'; END IF;
 IF enable_mapping IS FALSE AND (m.mapping_id IS NULL OR NOT m.enabled OR m.subject_id IS DISTINCT FROM subject_key OR m.government_key IS DISTINCT FROM g_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_INVALID_DISABLE'; END IF;
 IF (SELECT count(*) FROM erafield_private.flag_context_proposals WHERE proposer_id=actor_key AND proposed_at>clock_timestamp()-interval '24 hours')>=20 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_PROPOSAL_LIMIT'; END IF;
 INSERT INTO erafield_private.flag_context_proposals(proposer_id,request_id,scenario_id,version_id,native_polity_key,government_context_key,expected_mapping_id,subject_id,government_key,enabled,native_evidence_sha256,reason)
 VALUES(actor_key,request_key,s_id,v_id,p_key,g_context,expected_id,subject_key,g_key,enable_mapping,native_digest,proposal_reason) RETURNING proposal_id INTO result;
 RETURN result;
END; $$;
CREATE FUNCTION erafield_private.review_flag_context(actor_key uuid,request_key uuid,proposal_key uuid,decision text,proposal_digest text,evidence_digest text,review_reason text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
DECLARE p erafield_private.flag_context_proposals%ROWTYPE; old erafield_private.flag_context_reviews%ROWTYPE; s erafield_private.scenarios%ROWTYPE; m erafield_private.flag_context_mappings%ROWTYPE; result uuid; binding text;
BEGIN
 PERFORM erafield_private.lock_moderation_staff(actor_key);
 SELECT * INTO old FROM erafield_private.flag_context_reviews WHERE reviewer_id=actor_key AND request_id=request_key;
 IF FOUND THEN
  IF ROW(old.proposal_id,old.outcome,old.proposal_sha256,old.evidence_sha256,old.reason) IS DISTINCT FROM ROW(proposal_key,decision,proposal_digest,evidence_digest,review_reason) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
  RETURN old.mapping_id;
 END IF;
 SELECT * INTO p FROM erafield_private.flag_context_proposals WHERE proposal_id=proposal_key;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_PROPOSAL_NOT_FOUND'; END IF;
 SELECT * INTO STRICT s FROM erafield_private.scenarios WHERE scenario_id=p.scenario_id FOR UPDATE;
 IF p.proposer_id=actor_key OR s.owner_id=actor_key THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_REVIEW_CONFLICT'; END IF;
 IF EXISTS(SELECT 1 FROM erafield_private.flag_context_reviews WHERE proposal_id=proposal_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_ALREADY_REVIEWED'; END IF;
 IF proposal_digest IS DISTINCT FROM erafield_private.flag_context_proposal_digest(proposal_key) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_PROPOSAL_DIGEST_MISMATCH'; END IF;
 IF decision='approve' THEN
  IF NOT EXISTS(SELECT 1 FROM erafield_private.workshop_publications WHERE scenario_id=p.scenario_id AND version_id=p.version_id) THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_NOT_CURRENT'; END IF;
  SELECT * INTO m FROM erafield_private.flag_context_mappings WHERE scenario_id=p.scenario_id AND version_id=p.version_id AND native_polity_key=p.native_polity_key AND government_context_key=p.government_context_key ORDER BY revision DESC LIMIT 1;
  IF m.mapping_id IS DISTINCT FROM p.expected_mapping_id THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='FLAG_CONTEXT_STALE_PROPOSAL'; END IF;
  binding:=encode(sha256(convert_to(jsonb_build_array('erafield-flag-context-review/1',proposal_digest,actor_key,request_key,decision,evidence_digest,review_reason)::text,'UTF8')),'hex');
  INSERT INTO erafield_private.flag_context_mappings(scenario_id,version_id,native_polity_key,government_context_key,revision,subject_id,government_key,enabled,review_sha256)
  VALUES(p.scenario_id,p.version_id,p.native_polity_key,p.government_context_key,coalesce(m.revision,0)+1,p.subject_id,p.government_key,p.enabled,binding) RETURNING mapping_id INTO result;
 END IF;
 INSERT INTO erafield_private.flag_context_reviews(proposal_id,reviewer_id,request_id,outcome,proposal_sha256,evidence_sha256,reason,mapping_id)
 VALUES(proposal_key,actor_key,request_key,decision,proposal_digest,evidence_digest,review_reason,result);
 RETURN result;
END; $$;
-- Only reviewed, current, exact mappings may enter a future selection adapter.
-- Legacy SQL-only mapping retrieval stays unchanged for historical QA.
CREATE FUNCTION erafield_private.reviewed_flag_candidates(s_id uuid,v_id uuid,m_id uuid,p_key text,g_context text,f_type text,at_year integer,page_limit integer DEFAULT 12)
RETURNS TABLE(flag_id uuid,asset_sha256 text,image_bytes integer,media_type text,width_px integer,height_px integer,valid_from_year integer,valid_to_year integer)
LANGUAGE sql STABLE SET search_path=pg_catalog,erafield_private AS $$
 SELECT c.* FROM erafield_private.mapped_flag_candidates(s_id,v_id,m_id,p_key,g_context,f_type,at_year,page_limit) c
 WHERE EXISTS(SELECT 1 FROM erafield_private.flag_context_reviews r JOIN erafield_private.flag_context_proposals p USING(proposal_id)
 JOIN erafield_private.flag_context_mappings m ON m.mapping_id=r.mapping_id
 WHERE r.mapping_id=m_id AND r.outcome='approve' AND r.proposal_sha256=erafield_private.flag_context_proposal_digest(p.proposal_id)
 AND m.review_sha256=encode(sha256(convert_to(jsonb_build_array('erafield-flag-context-review/1',r.proposal_sha256,r.reviewer_id,r.request_id,r.outcome,r.evidence_sha256,r.reason)::text,'UTF8')),'hex')
 AND ROW(m.scenario_id,m.version_id,m.native_polity_key,m.government_context_key,m.subject_id,m.government_key,m.enabled) IS NOT DISTINCT FROM ROW(p.scenario_id,p.version_id,p.native_polity_key,p.government_context_key,p.subject_id,p.government_key,p.enabled));
$$;
ALTER TABLE erafield_private.flag_context_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.flag_context_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.flag_context_proposals,erafield_private.flag_context_reviews FROM PUBLIC;
REVOKE ALL ON FUNCTION erafield_private.flag_context_proposal_digest(uuid),erafield_private.propose_flag_context(uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,boolean,text,text),erafield_private.review_flag_context(uuid,uuid,uuid,text,text,text,text),erafield_private.reviewed_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON erafield_private.flag_context_proposals,erafield_private.flag_context_reviews FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.flag_context_proposal_digest(uuid),erafield_private.propose_flag_context(uuid,uuid,uuid,uuid,text,text,uuid,uuid,text,boolean,text,text),erafield_private.review_flag_context(uuid,uuid,uuid,text,text,text,text),erafield_private.reviewed_flag_candidates(uuid,uuid,uuid,text,text,text,integer,integer) FROM %I',r);
 END IF; END LOOP;
END; $$;
-- The review and redacted audit intent commit together.
ALTER TABLE erafield_private.community_audit_intents ADD COLUMN context_review_id uuid UNIQUE REFERENCES erafield_private.flag_context_reviews(proposal_id);
ALTER TABLE erafield_private.community_audit_intents DROP CONSTRAINT community_audit_exact_source;
ALTER TABLE erafield_private.community_audit_intents ADD CONSTRAINT community_audit_exact_source CHECK(num_nonnulls(content_event_id,governance_event_id,appeal_review_id,reinstatement_event_id,sanction_review_event_id,publication_reservation_id,flag_publication_id,featured_assignment_id,featured_cancellation_id,pack_publication_id,pack_withdrawal_id,context_review_id)=1);
CREATE FUNCTION erafield_private.capture_flag_context_review_audit() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,erafield_private AS $$
BEGIN
 INSERT INTO erafield_private.community_audit_intents(context_review_id,created_at) VALUES(NEW.proposal_id,NEW.reviewed_at);
 RETURN NEW;
END; $$;
CREATE TRIGGER flag_context_review_audit AFTER INSERT ON erafield_private.flag_context_reviews FOR EACH ROW EXECUTE FUNCTION erafield_private.capture_flag_context_review_audit();
REVOKE ALL ON FUNCTION erafield_private.capture_flag_context_review_audit() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION erafield_private.capture_flag_context_review_audit() FROM %I',r); END IF;
 END LOOP;
END; $$;

CREATE OR REPLACE VIEW erafield_private.community_audit_projection AS
SELECT i.event_id,p.channel_key,'content-decision'::text AS event_kind,p.target_kind,p.target_id,p.version_id,p.outcome AS action,p.decided_at AS recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_moderation_projection p ON p.event_id=i.content_event_id
UNION ALL
SELECT i.event_id,p.channel_key,'account-governance','account',p.target_id,NULL::uuid,p.action,p.recorded_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.discord_account_governance_projection p ON p.event_id=i.governance_event_id
UNION ALL
SELECT i.event_id,'moderation-logs','appeal-review',CASE WHEN r.pack_id IS NOT NULL THEN 'flag-pack' WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(r.pack_id,r.flag_id,r.scenario_id),coalesce(r.pack_version_id,r.version_id),v.outcome,v.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.content_appeal_reviews v ON v.appeal_id=i.appeal_review_id
 JOIN erafield_private.content_appeals a ON a.appeal_id=v.appeal_id JOIN erafield_private.content_decisions d USING(decision_id) JOIN erafield_private.content_reports r USING(report_id)
UNION ALL
SELECT i.event_id,'moderation-logs','content-reinstatement',CASE WHEN e.pack_id IS NOT NULL THEN 'flag-pack' WHEN e.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END,
 coalesce(e.pack_id,e.flag_id,e.scenario_id),coalesce(e.pack_version_id,e.version_id),'reinstated',x.restored_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.content_reinstatements x ON x.event_id=i.reinstatement_event_id
 JOIN erafield_private.content_unlisting_epochs e USING(decision_id)
UNION ALL
SELECT i.event_id,'moderation-logs','sanction-appeal-review','account',a.appellant_id,NULL::uuid,e.action||':'||r.outcome,r.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.account_sanction_reviews r ON r.event_id=i.sanction_review_event_id
 JOIN erafield_private.account_sanction_appeals a ON a.appeal_id=r.appeal_id JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id
UNION ALL
SELECT i.event_id,'publication-logs','scenario-publication','scenario',p.scenario_id,p.version_id,p.kind,p.finalized_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.publication_reservations p ON p.reservation_id=i.publication_reservation_id
 JOIN erafield_private.scenario_admissions a USING(scenario_id,version_id)
 WHERE p.finalized_at IS NOT NULL AND p.cancelled_at IS NULL
UNION ALL
SELECT i.event_id,'publication-logs','flag-publication','flag',f.flag_id,NULL::uuid,'new',f.published_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.community_flags f ON f.flag_id=i.flag_publication_id
UNION ALL
SELECT i.event_id,'editorial-logs','featured-editorial','scenario',f.scenario_id,f.version_id,'scheduled',f.created_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.featured_assignments f ON f.assignment_id=i.featured_assignment_id
UNION ALL
SELECT i.event_id,'editorial-logs','featured-editorial','scenario',f.scenario_id,f.version_id,'cancelled',c.cancelled_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.featured_cancellations c ON c.assignment_id=i.featured_cancellation_id
 JOIN erafield_private.featured_assignments f USING(assignment_id)
UNION ALL
SELECT i.event_id,'publication-logs','flag-pack-publication','flag-pack',v.pack_id,v.pack_version_id,CASE WHEN v.ordinal=1 THEN 'new' ELSE 'update' END,v.published_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.flag_pack_versions v ON v.pack_version_id=i.pack_publication_id
UNION ALL
SELECT i.event_id,'publication-logs','flag-pack-publication','flag-pack',w.pack_id,v.pack_version_id,'withdrawn',w.withdrawn_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.flag_pack_withdrawals w ON w.pack_id=i.pack_withdrawal_id JOIN LATERAL(SELECT x.pack_version_id FROM erafield_private.flag_pack_versions x WHERE x.pack_id=w.pack_id ORDER BY x.ordinal DESC LIMIT 1) v ON true
UNION ALL
SELECT i.event_id,'editorial-logs','flag-context-review','scenario',p.scenario_id,p.version_id,CASE WHEN r.outcome='reject' THEN 'rejected' WHEN p.enabled THEN 'approved' ELSE 'disabled' END,r.reviewed_at
FROM erafield_private.community_audit_intents i JOIN erafield_private.flag_context_reviews r ON r.proposal_id=i.context_review_id JOIN erafield_private.flag_context_proposals p USING(proposal_id);

COMMIT;
