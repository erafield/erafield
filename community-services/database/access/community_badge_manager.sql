-- Apply once after community_directory.sql and community_badge_catalog.sql.
-- Cosmetic identities never confer staff authority. The three historical keys
-- are permanent (in particular, closed_beta_tester participates in role sync).
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL ROLE erafield_migration_owner;
DO $pre$
BEGIN
 IF session_user<>'postgres' OR NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE oid='erafield_private.community_dispatch(uuid,bigint,boolean,boolean,jsonb)'::regprocedure
   AND proowner='erafield_migration_owner'::regrole AND prosecdef
   AND md5(replace(prosrc,chr(13),''))='d7a5207a95e183720daabc9b0036b71c'
 ) OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='erafield_private.community_badge_events'::regclass
  AND conname='community_changed_badge')
 THEN RAISE EXCEPTION 'Missing or changed badge manager predecessor'; END IF;
END;$pre$;

CREATE FUNCTION erafield_private.community_badge_key(k text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $f$
 SELECT k IN ('developer','verified_designer','closed_beta_tester') OR k COLLATE "C" ~ '^custom_[0-9a-f]{32}$'
$f$;

-- History remains independently valid after an item leaves the catalogue.
CREATE OR REPLACE FUNCTION erafield_private.community_cosmetics(items text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $f$
 SELECT cardinality(items)<=32 AND (cardinality(items)=0 OR (array_ndims(items)=1 AND array_lower(items,1)=1))
 AND cardinality(items)=(SELECT count(DISTINCT value) FROM unnest(items) AS u(value)
  WHERE erafield_private.community_badge_key(value))
$f$;
ALTER TABLE erafield_private.community_badge_events
 DROP CONSTRAINT community_changed_badge,
 ADD CONSTRAINT community_changed_badge CHECK(badge_key IS NULL OR
  (erafield_private.community_badge_key(badge_key) AND
  ((action='award' AND badge_key=ANY(earned)) OR (action='revoke' AND NOT badge_key=ANY(earned)))));
CREATE INDEX community_badge_membership_history ON erafield_private.community_badge_events
 (coalesce(badge_key,'closed_beta_tester'),created_at DESC,event_id DESC) WHERE action IN ('award','revoke');

-- Lock this one row for metadata writes. Membership writes share the lock
-- after locking the participants, so deletion never races a new award.
CREATE TABLE erafield_private.community_badge_clock (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision bigint NOT NULL CHECK(revision>0)
);
INSERT INTO erafield_private.community_badge_clock(revision) VALUES(1);
CREATE TABLE erafield_private.community_badges (
 badge_key text PRIMARY KEY CHECK(erafield_private.community_badge_key(badge_key)),
 name text NOT NULL CHECK(char_length(name) BETWEEN 3 AND 40 AND btrim(name)=name AND name !~ '[[:cntrl:]]'),
 description text NOT NULL CHECK(description='' OR
  (char_length(description)<=240 AND description ~ '[^[:space:]]' AND description !~ '[[:cntrl:]]')),
 color text NOT NULL CHECK(color COLLATE "C" ~ '^#[a-f0-9]{6}$'),
 priority integer NOT NULL CHECK(priority BETWEEN 0 AND 999),
 retired boolean NOT NULL DEFAULT false,
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 art_id uuid UNIQUE,
 image text CHECK(octet_length(image) BETWEEN 76 AND 12288),
 CHECK((art_id IS NULL)=(image IS NULL)),
 CHECK(image IS NOT NULL OR badge_key IN ('developer','verified_designer','closed_beta_tester'))
);
CREATE UNIQUE INDEX community_badge_names ON erafield_private.community_badges(lower(name));
INSERT INTO erafield_private.community_badges(badge_key,name,description,color,priority) VALUES
 ('developer','Developer','','#8fefd1',300),
 ('verified_designer','Verified Designer','','#dfc4ff',200),
 ('closed_beta_tester','Closed Beta Tester','','#ffb6a4',100);

-- Only live membership is materialized. Deleting a custom item removes its
-- artwork and memberships atomically, without rewriting historical snapshots.
CREATE TABLE erafield_private.community_badge_holders (
 badge_key text NOT NULL REFERENCES erafield_private.community_badges(badge_key) ON DELETE CASCADE,
 account_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 PRIMARY KEY(badge_key,account_id)
);
INSERT INTO erafield_private.community_badge_holders(badge_key,account_id)
 SELECT unnest(earned),account_id FROM (
  SELECT DISTINCT ON(account_id) account_id,earned FROM erafield_private.community_badge_events
  ORDER BY account_id,revision DESC
 ) latest;

CREATE FUNCTION erafield_private.project_badge_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF NEW.badge_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
 IF NEW.action='award' THEN
  INSERT INTO erafield_private.community_badge_holders(badge_key,account_id) VALUES(NEW.badge_key,NEW.account_id);
 ELSE
  DELETE FROM erafield_private.community_badge_holders WHERE badge_key=NEW.badge_key AND account_id=NEW.account_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION'; END IF;
 END IF;
 RETURN NEW;
END;$f$;
CREATE TRIGGER project_badge_membership AFTER INSERT ON erafield_private.community_badge_events
 FOR EACH ROW WHEN(NEW.action IN ('award','revoke')) EXECUTE FUNCTION erafield_private.project_badge_membership();

-- Store metadata decisions once. The existing immutable membership ledger
-- already contains each grant and revocation, including pre-catalogue grants.
CREATE TABLE erafield_private.community_badge_changes (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES erafield_private.accounts(account_id),
 request_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('create','edit','retire','restore','delete')),
 badge_key text NOT NULL CHECK(erafield_private.community_badge_key(badge_key)),
 badge_name text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 500 AND reason ~ '[^[:space:]]' AND reason !~ '[[:cntrl:]]'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(actor_id,request_id), UNIQUE(badge_key,revision)
);
CREATE INDEX community_badge_metadata_history ON erafield_private.community_badge_changes(badge_key,created_at DESC,event_id DESC);
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON erafield_private.community_badge_changes
 FOR EACH ROW EXECUTE FUNCTION erafield_private.guard_cloud_immutable();
CREATE VIEW erafield_private.community_badge_history AS
 SELECT badge_key,event_id,action,actor_id,NULL::uuid AS account_id,reason,created_at FROM erafield_private.community_badge_changes
 UNION ALL
 SELECT coalesce(badge_key,'closed_beta_tester'),event_id,action,actor_id,account_id,reason,created_at
 FROM erafield_private.community_badge_events WHERE action IN ('award','revoke');

ALTER TABLE erafield_private.community_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.community_badge_holders ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.community_badge_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE erafield_private.community_badge_clock ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erafield_private.community_badges,erafield_private.community_badge_holders,
 erafield_private.community_badge_changes,erafield_private.community_badge_clock,erafield_private.community_badge_history
 FROM PUBLIC,anon,authenticated,service_role;

-- v1 clients have a fixed whitelist. Opt-in clients can resolve custom keys
-- separately from small account/indicator results. Retired keys stay valid.
CREATE FUNCTION erafield_private.community_live_badges(keys text[],dynamic boolean) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 SELECT ARRAY(SELECT u.k FROM unnest(keys) WITH ORDINALITY AS u(k,ord)
  WHERE u.k IN ('developer','verified_designer','closed_beta_tester')
   OR (dynamic AND EXISTS(SELECT 1 FROM erafield_private.community_badges b WHERE b.badge_key=u.k))
  ORDER BY u.ord)
$f$;

-- Read-only catalogue discovery never includes recipient identities or counts.
-- The dispatcher requires an assured administrator for manage=true and history.
CREATE FUNCTION erafield_private.community_badge_read(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation'; k text:=p->>'badge'; management boolean:=p->'manage'='true'::jsonb;
 boundary uuid; instant timestamptz; items jsonb; result jsonb;
BEGIN
 IF op='badgeCatalog' THEN
  IF jsonb_typeof(p->'manage') IS DISTINCT FROM 'boolean' OR p-'operation'-'manage'<>'{}'::jsonb
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  WITH holder_counts AS MATERIALIZED (
   SELECT h.badge_key,count(*) AS total FROM erafield_private.community_badge_holders h
   JOIN erafield_private.accounts a USING(account_id)
   WHERE management AND a.status IN ('active','banned') GROUP BY h.badge_key
  )
  SELECT jsonb_build_object('revision',c.revision::text,'items',(
   SELECT jsonb_agg(jsonb_build_object('key',b.badge_key,'name',b.name,'description',b.description,
    'color',b.color,'priority',b.priority,'retired',b.retired,'artId',b.art_id,'revision',b.revision::text)
    ||CASE WHEN management THEN jsonb_build_object('holders',coalesce(h.total,0))
      ELSE '{}'::jsonb END ORDER BY b.priority DESC,b.badge_key)
   FROM erafield_private.community_badges b LEFT JOIN holder_counts h USING(badge_key)
  )) INTO STRICT result FROM erafield_private.community_badge_clock c;
  RETURN result;
 ELSIF op='badgeArt' THEN
  SELECT jsonb_build_object('image',image) INTO result FROM erafield_private.community_badges
  WHERE art_id=(p->>'artId')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
  RETURN result;
 ELSIF op='badgeHistory' AND erafield_private.community_badge_key(k) THEN
  boundary:=(p->>'afterId')::uuid;
  IF boundary IS NOT NULL THEN
   SELECT created_at INTO instant FROM erafield_private.community_badge_history WHERE badge_key=k AND event_id=boundary;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  END IF;
  WITH page AS MATERIALIZED (
   SELECT * FROM erafield_private.community_badge_history WHERE badge_key=k
    AND (boundary IS NULL OR (created_at,event_id)<(instant,boundary))
   ORDER BY created_at DESC,event_id DESC LIMIT 26
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',e.event_id,'action',e.action,
   'actorId',e.actor_id,'actorUsername',staff.username,'accountId',e.account_id,'username',recipient.username,
   'reason',e.reason,'createdAt',e.created_at) ORDER BY e.created_at DESC,e.event_id DESC),'[]')
  INTO items FROM page e
   LEFT JOIN erafield_private.accounts staff ON staff.account_id=e.actor_id AND staff.status IN ('active','banned')
   LEFT JOIN erafield_private.accounts recipient ON recipient.account_id=e.account_id AND recipient.status IN ('active','banned');
  RETURN jsonb_build_object('items',items-25,'next',CASE WHEN jsonb_array_length(items)>25 THEN items->24->>'eventId' END);
 END IF;
 RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID';
END;$f$;

CREATE FUNCTION erafield_private.community_badge_manage(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 cmd text:=p->>'action'; k text:=p->>'badge'; label text:=p->>'name'; png text:=p->>'image'; bytes bytea;
 b erafield_private.community_badges%ROWTYPE; event_key uuid;
BEGIN
 PERFORM 1 FROM erafield_private.community_badge_clock WHERE singleton FOR UPDATE;
 IF cmd='create' THEN
  IF p->'badge' IS DISTINCT FROM 'null'::jsonb OR p->>'revision' IS DISTINCT FROM '0' OR png IS NULL
    OR (SELECT count(*) FROM erafield_private.community_badges)>=32
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION'; END IF;
  k:='custom_'||replace(gen_random_uuid()::text,'-','');
 ELSE
  SELECT * INTO b FROM erafield_private.community_badges WHERE badge_key=k;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
  IF p->>'revision' IS DISTINCT FROM b.revision::text
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_BADGE_TARGET'; END IF;
 END IF;
 IF cmd IN ('create','edit') THEN
  IF jsonb_typeof(p->'name') IS DISTINCT FROM 'string' OR jsonb_typeof(p->'description') IS DISTINCT FROM 'string'
   OR jsonb_typeof(p->'color') IS DISTINCT FROM 'string' OR jsonb_typeof(p->'priority') IS DISTINCT FROM 'number'
   OR NOT p?'image' OR jsonb_typeof(p->'image') NOT IN ('string','null')
   OR p->>'priority' !~ '^[0-9]{1,3}$'
   OR label !~ '[^[:space:]]' OR label ~ '^[[:space:]]|[[:space:]]$'
   OR lower(regexp_replace(normalize(label,NFKC),U&'[[:space:]\00AD\200B-\200F\202A-\202E\2060-\206F\FEFF]','','g'))
      IN ('administrator','moderator')
   OR label||(p->>'description') ~ U&'[\202A-\202E\2066-\2069\FFFD]'
   OR EXISTS(SELECT 1 FROM erafield_private.community_badges WHERE lower(name)=lower(label) AND badge_key<>k)
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  IF png IS NOT NULL THEN
   -- The service validates the full PNG. Bound storage here too, require
   -- canonical base64 and check the PNG signature, 64x64 IHDR and IEND.
   bytes:=decode(png,'base64');
   IF octet_length(png)>12288 OR png<>replace(encode(bytes,'base64'),chr(10),'')
    OR substring(bytes FROM 1 FOR 24)<>decode('89504e470d0a1a0a0000000d494844520000004000000040','hex')
    OR substring(bytes FROM octet_length(bytes)-11)<>decode('0000000049454e44ae426082','hex')
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
   b.art_id:=gen_random_uuid(); b.image:=png;
  END IF;
  IF cmd='create' THEN
   INSERT INTO erafield_private.community_badges(badge_key,name,description,color,priority,art_id,image)
    VALUES(k,label,p->>'description',p->>'color',(p->>'priority')::integer,b.art_id,b.image) RETURNING * INTO b;
  ELSE
   UPDATE erafield_private.community_badges SET name=label,description=p->>'description',color=p->>'color',
    priority=(p->>'priority')::integer,art_id=b.art_id,image=b.image,revision=revision+1 WHERE badge_key=k RETURNING * INTO b;
  END IF;
 ELSIF (cmd='retire' AND NOT b.retired) OR (cmd='restore' AND b.retired) THEN
  UPDATE erafield_private.community_badges SET retired=(cmd='retire'),revision=revision+1 WHERE badge_key=k RETURNING * INTO b;
 ELSIF cmd='delete' AND b.retired AND left(k,7)='custom_' THEN
  DELETE FROM erafield_private.community_badges WHERE badge_key=k;
  b.revision:=b.revision+1;
 ELSE
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION';
 END IF;
 UPDATE erafield_private.community_badge_clock SET revision=revision+1 WHERE singleton;
 INSERT INTO erafield_private.community_badge_changes(actor_id,request_id,action,badge_key,badge_name,revision,reason)
  VALUES(actor,(p->>'requestId')::uuid,cmd,k,b.name,b.revision,p->>'reason') RETURNING event_id INTO event_key;
 RETURN jsonb_build_object('eventId',event_key);
END;$f$;

-- Called after locking every affected account in canonical order. An invalid
-- member or stale state aborts the whole request, including feed entries.
CREATE FUNCTION erafield_private.community_badge_membership(actor uuid,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation'; cmd text:=p->>'action'; k text:=p->>'badge'; target uuid; targets uuid[];
 b erafield_private.community_badge_events%ROWTYPE; item erafield_private.community_badges%ROWTYPE;
 choices text[]; request_key uuid:=(p->>'requestId')::uuid; event_key uuid;
BEGIN
 PERFORM 1 FROM erafield_private.community_badge_clock WHERE singleton FOR SHARE;
 IF op='selectBadges' THEN
  targets:=ARRAY[actor]; cmd:='select'; k:=NULL;
 ELSE
  SELECT * INTO item FROM erafield_private.community_badges WHERE badge_key=k;
  IF NOT FOUND OR (item.retired AND cmd='award') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
  IF op='badgeBatch' THEN
   IF p->>'revision' IS DISTINCT FROM item.revision::text
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_BADGE_TARGET'; END IF;
   targets:=ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p->'accountIds'));
   IF cardinality(targets) NOT BETWEEN 1 AND 25 OR cardinality(targets)<>(SELECT count(DISTINCT id) FROM unnest(targets) id)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
  ELSE
   targets:=ARRAY[(p->>'accountId')::uuid];
  END IF;
  IF actor=ANY(targets) OR cardinality(targets)<>(SELECT count(*) FROM erafield_private.accounts
    WHERE account_id=ANY(targets) AND status='active')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
 END IF;
 FOREACH target IN ARRAY targets LOOP
  SELECT * INTO b FROM erafield_private.community_badge_events WHERE account_id=target ORDER BY revision DESC LIMIT 1;
  IF op<>'badgeBatch' AND p->>'revision' IS DISTINCT FROM coalesce(b.revision,0)::text
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='STALE_BADGE_TARGET'; END IF;
  b.earned:=erafield_private.community_live_badges(b.earned,true);
  b.displayed:=erafield_private.community_live_badges(b.displayed,true);
  IF op='selectBadges' THEN
   IF jsonb_typeof(p->'badges') IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED'; END IF;
   choices:=ARRAY(SELECT jsonb_array_elements_text(p->'badges'));
   IF p->'badgeCatalog' IS DISTINCT FROM 'true'::jsonb THEN
    -- Older clients cannot see custom keys and must not clear them.
    IF NOT choices <@ ARRAY['developer','verified_designer','closed_beta_tester']
    THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED'; END IF;
    choices:=choices||ARRAY(SELECT id FROM unnest(b.displayed) id WHERE left(id,7)='custom_');
   END IF;
   IF NOT erafield_private.community_cosmetics(choices) OR NOT choices <@ b.earned
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='BADGE_NOT_EARNED'; END IF;
   b.displayed:=choices;
  ELSIF cmd='award' AND NOT k=ANY(b.earned) THEN
   b.earned:=array_append(b.earned,k);
  ELSIF cmd='revoke' AND k=ANY(b.earned) THEN
   b.earned:=array_remove(b.earned,k); b.displayed:=array_remove(b.displayed,k);
  ELSE
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_ACTION';
  END IF;
  INSERT INTO erafield_private.community_badge_events(actor_id,request_id,account_id,revision,action,earned,displayed,reason,badge_key)
   VALUES(actor,request_key,target,coalesce(b.revision,0)+1,cmd,b.earned,b.displayed,p->>'reason',k)
   RETURNING event_id INTO event_key;
  -- One client receipt covers the batch. The membership ledger requires
  -- a unique request ID for each additional account.
  request_key:=gen_random_uuid();
 END LOOP;
 RETURN jsonb_build_object('eventId',event_key);
END;$f$;

REVOKE ALL ON FUNCTION erafield_private.community_badge_key(text),erafield_private.project_badge_membership(),
 erafield_private.community_live_badges(text[],boolean),erafield_private.community_badge_read(jsonb),
 erafield_private.community_badge_manage(uuid,jsonb),erafield_private.community_badge_membership(uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Resolve the bounded receipt page in one query. Content decisions use only
-- their stored public title, never reporter identity, preview or explanation.
CREATE FUNCTION erafield_private.community_audit_labels() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 WITH page AS MATERIALIZED (
  SELECT operation,actor_id,request_id,recorded_at,target_id,reason,receipt
  FROM erafield_private.community_receipts WHERE operation IN ('feature','unfeature','verify','unverify',
   'decide','direct','reviewAppeal','govern','badge','sanctionReview','badgeManage','badgeBatch')
  ORDER BY recorded_at DESC,actor_id,request_id LIMIT 50
 ), enriched AS (
  SELECT p.*,staff.username AS staff_name,
   CASE
    WHEN p.operation IN ('feature','unfeature','verify','unverify') THEN coalesce(edit.title,v.title)
    WHEN p.operation IN ('decide','direct','reviewAppeal') THEN ruling.target->>'title'
    WHEN p.operation='badgeManage' THEN change.badge_name
    WHEN p.operation='badgeBatch' THEN coalesce(label.badge_name,CASE membership.badge_key
      WHEN 'developer' THEN 'Developer' WHEN 'verified_designer' THEN 'Verified Designer'
      WHEN 'closed_beta_tester' THEN 'Closed Beta Tester' END)
    ELSE subject.username
   END AS subject_name,
   CASE
    WHEN p.operation IN ('feature','unfeature','verify','unverify') THEN p.operation
    WHEN p.operation IN ('decide','direct') THEN ruling.outcome
    WHEN p.operation='reviewAppeal' THEN p.receipt->>'outcome'
    WHEN p.operation='govern' THEN governance.action
    WHEN p.operation='sanctionReview' THEN sanction.outcome
    WHEN p.operation='badgeManage' THEN change.action
    ELSE membership.action
   END AS detail_action
  FROM page p
  LEFT JOIN erafield_private.accounts staff ON staff.account_id=p.actor_id AND staff.status IN ('active','banned')
  LEFT JOIN erafield_private.scenario_versions v ON p.operation IN ('feature','unfeature','verify','unverify')
   AND v.version_id=p.target_id
  LEFT JOIN LATERAL (
   SELECT x.title FROM erafield_private.workshop_listing_edits x
   WHERE x.scenario_id=v.scenario_id AND x.version_id=v.version_id AND x.edited_at<=p.recorded_at
   ORDER BY x.revision DESC LIMIT 1
  ) edit ON true
  LEFT JOIN erafield_private.community_appeal_status appeal ON p.operation='reviewAppeal' AND appeal.appeal_id=p.target_id
  LEFT JOIN erafield_private.community_rulings ruling ON ruling.decision_id=CASE
   WHEN p.operation IN ('decide','direct') THEN (p.receipt->>'decisionId')::uuid ELSE appeal.decision_id END
  LEFT JOIN erafield_private.account_governance_events governance ON p.operation='govern'
   AND governance.event_id=(p.receipt->>'eventId')::uuid
  LEFT JOIN erafield_private.account_sanction_reviews sanction ON p.operation='sanctionReview' AND sanction.appeal_id=p.target_id
  LEFT JOIN erafield_private.account_sanction_appeals original ON original.appeal_id=sanction.appeal_id
  LEFT JOIN erafield_private.accounts subject ON subject.account_id=CASE
   WHEN p.operation IN ('govern','badge') THEN p.target_id ELSE original.appellant_id END AND subject.status IN ('active','banned')
  LEFT JOIN erafield_private.community_badge_changes change ON p.operation='badgeManage'
   AND change.actor_id=p.actor_id AND change.request_id=p.request_id
  LEFT JOIN erafield_private.community_badge_events membership ON p.operation IN ('badge','badgeBatch')
   AND membership.actor_id=p.actor_id AND membership.request_id=p.request_id
  LEFT JOIN LATERAL (
   SELECT x.badge_name FROM erafield_private.community_badge_changes x
   WHERE p.operation='badgeBatch' AND x.badge_key=membership.badge_key AND x.created_at<=p.recorded_at
   ORDER BY x.created_at DESC,x.event_id DESC LIMIT 1
  ) label ON true
 ), labels AS (
  SELECT row_number() OVER (ORDER BY recorded_at DESC,actor_id,request_id) AS n,
   jsonb_build_object('operation',operation,'actorId',actor_id,'requestId',request_id,'createdAt',recorded_at,
    'targetId',target_id,'reason',reason,'actorUsername',staff_name,'detailAction',detail_action,
    'subjectName',nullif(btrim(left(btrim(regexp_replace(subject_name,
      U&'[[:cntrl:]\202A-\202E\2066-\2069\FFFD]',' ','g')),160)),'')) AS item
  FROM enriched
 ), bounded AS (
  SELECT n,item,sum(octet_length(item::text)+2) OVER (ORDER BY n) AS bytes FROM labels
 )
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY n),'[]')) FROM bounded WHERE bytes<=244900
$f$;
REVOKE ALL ON FUNCTION erafield_private.community_audit_labels() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION erafield_private.community_dispatch(actor uuid,revision bigint,assured boolean,fresh boolean,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE
 op text:=p->>'operation';
 dynamic boolean:=coalesce(p->'badgeCatalog'='true'::jsonb,false);
 badge_admin boolean:=op IN ('badge','badgeManage','badgeBatch','badgeHolders','badgeHistory')
  OR (op='badgeCatalog' AND coalesce(p->'manage'='true'::jsonb,false));
 privileged boolean:=badge_admin OR op IN ('directory','editorial','feature','unfeature','verify','unverify','prepareRestore','queue','decide','direct','appeals','reviewAppeal','account','govern','sanctionQueue','sanctionReview','audit');
 write_op boolean:=op IN ('badgeManage','badgeBatch','feature','unfeature','verify','unverify','report','decide','direct','appeal','reviewAppeal','govern','badge','selectBadges','sanctionAppeal','sanctionReview');
 who erafield_private.accounts%ROWTYPE;
 term text; cursor_key text;
 rid uuid; fingerprint bytea; old erafield_private.community_receipts%ROWTYPE; v jsonb; target uuid;
BEGIN
 IF op IS NULL OR NOT (privileged OR op IN ('badgeCatalog','badgeArt','self','indicators','report','notices','appeal','selectBadges','sanctionAppeal','receipt'))
 OR jsonb_typeof(p)<>'object' OR octet_length(p::text)>16384
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
 IF op='badgeManage' AND (
   (p-ARRAY['operation','action','badge','revision','requestId','reason']-
     CASE WHEN p->>'action' IN ('create','edit') THEN ARRAY['name','description','color','priority','image']
          ELSE ARRAY[]::text[] END)<>'{}'::jsonb)
 OR op='badgeBatch' AND p-ARRAY['operation','action','badge','revision','requestId','reason','accountIds']<>'{}'::jsonb
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
 IF op='badgeBatch' AND (jsonb_typeof(p->'accountIds') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p->'accountIds') NOT BETWEEN 1 AND 25)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
 IF op IN ('badgeManage','badgeBatch','badge') AND (
    jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR p->>'reason' !~ '[^[:space:]]' OR p->>'reason' ~ '[[:cntrl:]]'
    OR char_length(p->>'reason')>CASE WHEN op='badge' THEN 1000 ELSE 500 END
    OR jsonb_typeof(p->'revision') IS DISTINCT FROM 'string')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_GOVERNANCE_REQUEST'; END IF;
 IF privileged THEN
  IF assured IS NOT TRUE THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_FORBIDDEN'; END IF;
  IF op IN ('account','govern','badge') THEN
   PERFORM 1 FROM erafield_private.accounts WHERE account_id IN (actor,(p->>'accountId')::uuid) ORDER BY account_id FOR UPDATE;
  ELSIF op='badgeBatch' THEN
   PERFORM 1 FROM erafield_private.accounts WHERE account_id=ANY(
    ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p->'accountIds'))||actor) ORDER BY account_id FOR UPDATE;
  ELSIF op='sanctionReview' THEN
   -- Lock both participants in the same order as account governance.
   PERFORM 1 FROM erafield_private.accounts WHERE account_id=actor OR account_id=(
    SELECT appellant_id FROM erafield_private.account_sanction_appeals WHERE appeal_id=(p->>'appealId')::uuid
   ) ORDER BY account_id FOR UPDATE;
  END IF;
  PERFORM erafield_private.lock_moderation_staff(actor);
 ELSE
  PERFORM erafield_private.lock_cloud_account(actor);
 END IF;
 SELECT * INTO STRICT who FROM erafield_private.accounts WHERE account_id=actor;
 IF who.governance_revision IS DISTINCT FROM revision THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='SESSION_INVALID'; END IF;
 IF (badge_admin OR (op='govern' AND p->>'action' IN ('appoint_moderator','revoke_moderator','ban'))) AND who.role<>'administrator'
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='ADMIN_REQUIRED'; END IF;
 IF op='sanctionAppeal' AND (fresh IS NOT TRUE OR who.role<>'player')
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='RECOVERY_REAUTH_REQUIRED'; END IF;
 IF op='prepareRestore' THEN
  RETURN erafield_private.community_restore_target(actor,(p->>'appealId')::uuid);
 END IF;
 IF op='receipt' THEN
  RETURN jsonb_build_object('recorded',EXISTS(SELECT 1 FROM erafield_private.community_receipts
   WHERE actor_id=actor AND request_id=(p->>'originalId')::uuid));
 END IF;
 IF write_op THEN
  rid:=(p->>'requestId')::uuid;
  IF rid IS NULL OR rid='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  fingerprint:=sha256(convert_to((p-'restoreEvidence')::text,'UTF8'));
  SELECT * INTO old FROM erafield_private.community_receipts WHERE actor_id=actor AND request_id=rid;
  IF FOUND THEN
   IF old.request_digest<>fingerprint THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='IDEMPOTENCY_CONFLICT'; END IF;
   RETURN old.receipt;
  END IF;
 END IF;
 IF op IN ('directory','badgeHolders') THEN
  -- Canonical usernames have a unique C-collation index. No client-supplied
  -- limit or offset. Treat underscores literally in substring searches.
  IF op='badgeHolders' AND NOT EXISTS(SELECT 1 FROM erafield_private.community_badges WHERE badge_key=p->>'badge')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='INVALID_BADGE_TARGET'; END IF;
  IF NOT (p ?& ARRAY['query','after']) OR (p-'operation'-'query'-'after'-(CASE WHEN op='directory' THEN 'badgeCatalog' ELSE 'badge' END))<>'{}'::jsonb
    OR jsonb_typeof(p->'query')<>'string' OR jsonb_typeof(p->'after') NOT IN ('string','null')
  THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  term:=p->>'query';
  cursor_key:=p->>'after';
  IF term COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   target:=term::uuid;
   IF target='00000000-0000-0000-0000-000000000000' OR cursor_key IS NOT NULL
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  ELSE
   IF term COLLATE "C" !~ '^[A-Za-z0-9_]{0,24}$'
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
   term:=lower(term COLLATE "C");
   IF cursor_key IS NOT NULL AND (cursor_key COLLATE "C" !~ '^[a-z0-9][a-z0-9_]{1,22}[a-z0-9]$'
      OR strpos(cursor_key,term)=0)
   THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID'; END IF;
  END IF;
  -- Disabled profiles include account-erasure tombstones. Do not list
  -- these even on an exact-ID lookup. Only fetch badges for visible rows.
  WITH matches AS MATERIALIZED (
   SELECT a.username_key,a.account_id,a.username,a.role,a.status,a.publishing_restricted_until
   FROM erafield_private.accounts a
   WHERE a.status IN ('active','banned') AND a.username_key>coalesce(cursor_key,'') COLLATE "C"
    AND (target IS NULL AND (term='' OR strpos(a.username_key,term)>0) OR a.account_id=target)
    AND (op='directory' OR EXISTS(SELECT 1 FROM erafield_private.community_badge_holders h
      WHERE h.account_id=a.account_id AND h.badge_key=p->>'badge'))
   ORDER BY a.username_key LIMIT 26
  ), page AS (SELECT * FROM matches ORDER BY username_key LIMIT 25)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'accountId',a.account_id,'username',a.username)||CASE WHEN op='directory' THEN jsonb_build_object(
   'role',a.role,'status',a.status,'until',a.publishing_restricted_until,
   'badges',erafield_private.community_live_badges(b.earned,dynamic)) ELSE jsonb_build_object('status',a.status) END
   ORDER BY a.username_key),'[]'::jsonb),
   'next',CASE WHEN (SELECT count(*) FROM matches)>25 THEN max(a.username_key) END)
  INTO v FROM page a LEFT JOIN LATERAL (
   SELECT e.earned FROM erafield_private.community_badge_events e
   WHERE op='directory' AND e.account_id=a.account_id ORDER BY e.revision DESC LIMIT 1
  ) b ON true;
 ELSIF op IN ('badgeCatalog','badgeArt','badgeHistory') THEN
  v:=erafield_private.community_badge_read(p);
 ELSIF op='badgeManage' THEN
  v:=erafield_private.community_badge_manage(actor,p);
 ELSIF op IN ('badge','badgeBatch','selectBadges') THEN
  v:=erafield_private.community_badge_membership(actor,p);
 ELSIF op='audit' AND dynamic THEN
  v:=erafield_private.community_audit_labels();
 ELSIF op='audit' THEN
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb)) INTO v FROM (
   SELECT operation,actor_id AS "actorId",request_id AS "requestId",recorded_at AS "createdAt",target_id AS "targetId",reason
   FROM erafield_private.community_receipts WHERE operation IN ('feature','unfeature','verify','unverify','decide','direct','reviewAppeal','govern','badge','sanctionReview')
   ORDER BY recorded_at DESC,actor_id,request_id LIMIT 50) d;
 ELSIF op IN ('editorial','feature','unfeature','verify','unverify') THEN
  v:=erafield_private.community_editorial(actor,p);
 ELSIF op IN ('queue','decide','direct','appeals','reviewAppeal','report','notices','appeal') THEN
  IF op='reviewAppeal' AND p->>'outcome'='restore' AND p?'restoreEvidence' THEN
   PERFORM erafield_private.community_record_check(actor,(p->>'appealId')::uuid,p->'restoreEvidence');
  END IF;
  v:=erafield_private.community_content(actor,p-'restoreEvidence');
 ELSE
  v:=erafield_private.community_governance(actor,p);
  IF op='account' THEN
   v:=v||jsonb_build_object('badges',erafield_private.community_live_badges(
     ARRAY(SELECT jsonb_array_elements_text(v->'badges')),dynamic));
  ELSIF op='indicators' THEN
   SELECT jsonb_build_object('items',coalesce(jsonb_agg(item||jsonb_build_object('displayed',
    erafield_private.community_live_badges(ARRAY(SELECT jsonb_array_elements_text(item->'displayed')),dynamic))
    ORDER BY ord),'[]')) INTO v FROM jsonb_array_elements(v->'items') WITH ORDINALITY AS i(item,ord);
  END IF;
  IF op='self' THEN
   -- Resolve the earned, displayed and catalogue revisions from one snapshot.
   SELECT v||jsonb_build_object(
     'badges',erafield_private.community_live_badges(ARRAY(SELECT jsonb_array_elements_text(v->'badges')),dynamic),
     'displayed',erafield_private.community_live_badges(ARRAY(SELECT jsonb_array_elements_text(v->'displayed')),dynamic))
    ||CASE WHEN dynamic THEN jsonb_build_object('catalogRevision',c.revision::text) ELSE '{}'::jsonb END
   INTO STRICT v FROM erafield_private.community_badge_clock c;
   IF p->'staffSetup'='true'::jsonb THEN
    v:=v||jsonb_build_object('staffSetup',who.role IN ('moderator','administrator') AND assured IS FALSE);
   END IF;
   IF assured IS NOT TRUE OR who.role NOT IN ('administrator','moderator')
   THEN v:=v||jsonb_build_object('role',NULL); END IF;
   IF fresh IS NOT TRUE OR who.role<>'player' THEN v:=v||jsonb_build_object('sanctions','[]'::jsonb); END IF;
  END IF;
 END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR octet_length(v::text)>245000 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='COMMUNITY_INVALID_RESULT'; END IF;
 IF write_op THEN
  target:=coalesce(p->>'accountId',p->>'reportId',p->>'appealId',p->>'decisionId',p->>'eventId',
    p#>>'{target,revisionId}',p#>>'{target,versionId}',p#>>'{target,flagId}',p#>>'{target,packId}')::uuid;
  INSERT INTO erafield_private.community_receipts(actor_id,request_id,operation,target_id,reason,request_digest,receipt)
  VALUES(actor,rid,op,target,CASE WHEN privileged THEN p->>'reason' END,fingerprint,v);
 END IF;
 IF privileged THEN PERFORM erafield_private.lock_moderation_staff(actor); END IF;
 RETURN v;
END;$f$;
RESET ROLE;
COMMIT;
