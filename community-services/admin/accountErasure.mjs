// Server-only, offline maintenance. Supply one dedicated pg Client, never a
// pool, and the project's trusted server-side Supabase client. See ACCOUNT_ERASURE.
import { randomUUID } from 'node:crypto';
import { uuid } from '../api/contentWriterContracts.mjs';
import { fingerprint, inspectSaves } from './accountErasureStorage.mjs';

const requireThat = (ok,code) => { if (!ok) throw Error(code); };
const q = async (db,sql,args=[]) => (await db.query(sql,args)).rows;
const removable = new Set(['identity_bindings','flag_activity','workshop_bookmarks','workshop_ratings',
  'application_session_revocations','application_session_abandonments']);
const history = new Set([
  'scenarios','publication_reservations','cloud_campaigns','flag_packs','flag_pack_withdrawals',
  'flag_upload_reservations','public_flag_packs','community_flags','creator_sources','scenario_dependency_bindings',
  'scenario_withdrawals','workshop_listing_edits','workshop_download_receipts',
  'workshop_review_revisions','workshop_review_reports','content_reports','moderation_notices',
  'content_appeals','appeal_outcome_notices','account_governance_notices','account_sanction_appeals',
  'flag_context_proposals','community_receipts','community_badge_events','public_pack_reports',
  'community_extra_appeals','community_rulings','content_decisions','account_governance_events',
]);

async function transaction(db,readOnly,fn) {
  await db.query('BEGIN ISOLATION LEVEL READ COMMITTED' + (readOnly ? ' READ ONLY' : ''));
  try {
    await db.query('SET LOCAL ROLE erafield_migration_owner');
    await db.query('SET LOCAL search_path=pg_catalog,pg_temp');
    await db.query("SET LOCAL lock_timeout='3s'");
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    const result = await fn();
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

// Derive references from this database, including optional access migrations.
// Only counts and row digests leave PostgreSQL. Unknown related data stops work.
async function dependencies(db,id) {
  const shape = await q(db,`SELECT n.nspname AS ns,t.relname AS rel,a.attname AS col,
      cardinality(k.conkey) AS width
    FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.conkey[1]
    WHERE k.contype='f' AND k.confrelid='erafield_private.accounts'::regclass
    ORDER BY n.nspname,t.relname,a.attname`);
  requireThat(shape.some(s=>s.rel==='identity_bindings') && shape.some(s=>s.rel==='cloud_campaigns'),
    'ERASURE_SCHEMA');
  const refs = [];
  for (const {ns,rel,col,width} of shape) {
    requireThat(ns==='erafield_private' && width===1 && [rel,col].every(x=>/^[a-z][a-z0-9_]*$/.test(x)),
      'ERASURE_SCHEMA');
    const [row] = await q(db,`SELECT count(*)::int AS n,
      encode(sha256(convert_to(string_agg(h,'' ORDER BY h),'UTF8')),'hex') AS stamp
      FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS h
            FROM erafield_private."${rel}" t WHERE "${col}"=$1) hits`,[id]);
    if (row.n) refs.push({rel,col,...row});
  }
  return refs;
}

async function frozenDigest(db,id,refs) {
  const [a] = await q(db,`SELECT encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') AS stamp
    FROM erafield_private.accounts a WHERE account_id=$1`,[id]);
  return fingerprint([a.stamp,refs]);
}

async function volumes(db,id) {
  const campaigns = await q(db,`SELECT c.campaign_id AS campaign,c.head_revision_id AS head,
      d.request_id AS deleted,count(v.revision_id)::int AS revisions,count(t.revision_id)::int AS receipts
    FROM erafield_private.cloud_campaigns c
    LEFT JOIN erafield_private.cloud_campaign_deletions d USING(owner_id,campaign_id)
    LEFT JOIN erafield_private.cloud_revisions v USING(owner_id,campaign_id)
    LEFT JOIN erafield_private.cloud_revision_receipts t USING(owner_id,campaign_id,revision_id)
    WHERE c.owner_id=$1 GROUP BY c.campaign_id,c.head_revision_id,d.request_id ORDER BY c.campaign_id`,[id]);
  const revisions = await q(db,`SELECT v.owner_id AS owner,v.campaign_id AS campaign,v.revision_id AS revision,
      v.object_key AS key,v.save_sha256 AS sha256,v.save_bytes AS bytes,t.revision_id IS NOT NULL AS committed,
      r.revision_id IS NOT NULL AS queued,r.completed_at IS NOT NULL AS done,d.request_id IS NOT NULL AS tombstone,
      t.revision_id IS NULL AND r.revision_id IS NULL AND v.expires_at>clock_timestamp() AS uploading
    FROM erafield_private.cloud_revisions v
    LEFT JOIN erafield_private.cloud_revision_receipts t USING(owner_id,campaign_id,revision_id)
    LEFT JOIN erafield_private.cloud_reclamations r USING(owner_id,campaign_id,revision_id)
    LEFT JOIN erafield_private.cloud_campaign_deletions d USING(owner_id,campaign_id)
    WHERE v.owner_id=$1 ORDER BY v.revision_id`,[id]);
  return {campaigns,revisions};
}

async function publications(db,id) {
  const scenarios = await q(db,`SELECT scenario_id,current_version_id,visibility_revision::text
    FROM erafield_private.scenarios WHERE owner_id=$1 AND visibility='published' ORDER BY scenario_id`,[id]);
  const packs = await q(db,`SELECT f.pack_id,(SELECT pack_version_id FROM erafield_private.flag_pack_versions
      WHERE pack_id=f.pack_id ORDER BY ordinal DESC LIMIT 1) AS version
    FROM erafield_private.flag_packs f WHERE f.owner_id=$1
      AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_pack_withdrawals w WHERE w.pack_id=f.pack_id)
    ORDER BY f.pack_id`,[id]);
  // Public creator collections have a separate lifecycle from scenario packs.
  const [schema] = await q(db,`SELECT
    to_regclass('erafield_private.public_flag_packs') IS NOT NULL AS packs,
    to_regclass('erafield_private.flag_withdrawals') IS NOT NULL AS withdrawals`);
  requireThat(schema.packs===schema.withdrawals,'ERASURE_INCOMPLETE_FLAG_SCHEMA');
  const publicPacks = schema.packs ? await q(db,`SELECT pack_id FROM erafield_private.public_flag_packs
    WHERE owner_id=$1 AND withdrawn_at IS NULL ORDER BY pack_id`,[id]) : [];
  const flags = schema.withdrawals ? await q(db,`SELECT f.flag_id FROM erafield_private.community_flags f
    WHERE f.owner_id=$1 AND NOT EXISTS (SELECT 1 FROM erafield_private.flag_withdrawals w
      WHERE w.flag_id=f.flag_id) ORDER BY f.flag_id`,[id]) : [];
  return {scenarios,packs,publicPacks,flags};
}

async function holds(db,id) {
  const [flags] = await q(db,`SELECT
    to_regclass('erafield_private.flag_withdrawals') IS NULL AND
      EXISTS(SELECT 1 FROM erafield_private.community_flags WHERE owner_id=$1) AS legacy_flag_review,
    EXISTS(SELECT 1 FROM erafield_private.flag_upload_reservations f WHERE f.owner_id=$1
      AND f.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM erafield_private.flag_upload_completions c
        WHERE c.reservation_id=f.reservation_id)) AS flag_upload,
    EXISTS(SELECT 1 FROM erafield_private.publication_reservations WHERE owner_id=$1 AND
      expires_at>clock_timestamp() AND finalized_at IS NULL AND cancelled_at IS NULL) AS workshop_upload,
    EXISTS(SELECT 1 FROM erafield_private.content_appeals c
      LEFT JOIN erafield_private.content_appeal_reviews r USING(appeal_id)
      WHERE c.appellant_id=$1 AND r.appeal_id IS NULL) AS content_appeal,
    EXISTS(SELECT 1 FROM erafield_private.account_sanction_appeals c
      LEFT JOIN erafield_private.account_sanction_reviews r USING(appeal_id)
      WHERE c.appellant_id=$1 AND r.appeal_id IS NULL) AS sanction_appeal,
    EXISTS(SELECT 1 FROM erafield_private.content_reports r
      LEFT JOIN erafield_private.content_decisions d USING(report_id)
      LEFT JOIN erafield_private.scenarios s ON s.scenario_id=r.scenario_id
      LEFT JOIN erafield_private.community_flags f ON f.flag_id=r.flag_id
      WHERE d.report_id IS NULL AND $1 IN(r.reporter_id,s.owner_id,f.owner_id)) AS open_report,
    EXISTS(SELECT 1 FROM erafield_private.workshop_review_reports r
      JOIN erafield_private.workshop_review_revisions v USING(revision_id)
      LEFT JOIN erafield_private.workshop_review_decisions d USING(report_id)
      WHERE d.report_id IS NULL AND $1 IN(r.reporter_id,v.author_id)) AS open_review`,[id]);
  const [reports] = await q(db,"SELECT to_regclass('erafield_private.public_pack_reports') IS NOT NULL AS installed");
  if (reports.installed) flags.open_collection_report = (await q(db,`SELECT 1 FROM erafield_private.public_pack_reports r
    JOIN erafield_private.public_flag_packs f USING(pack_id)
    LEFT JOIN erafield_private.community_rulings d USING(report_id)
    WHERE d.report_id IS NULL AND $1 IN(r.reporter_id,f.owner_id) LIMIT 1`,[id])).length>0;
  if (reports.installed) flags.community_appeal = (await q(db,`SELECT 1 FROM erafield_private.community_extra_appeals c
    LEFT JOIN erafield_private.community_extra_reviews r USING(appeal_id)
    WHERE c.appellant_id=$1 AND r.appeal_id IS NULL LIMIT 1`,[id])).length>0;
  return Object.keys(flags).filter(k=>flags[k]);
}

function target(ctx,request) {
  const {accountId,requestId,subject} = request;
  const issuer = ctx.supabase.supabaseUrl + '/auth/v1';
  requireThat(/^https:\/\/[a-z0-9]+\.supabase\.co\/auth\/v1$/.test(issuer)
    && ctx.supabase.auth.admin.url===issuer && [accountId,requestId,subject].every(uuid)
    && new Set([accountId,requestId,subject]).size===3,'ERASURE_TARGET');
  return {accountId,requestId,subject,issuer};
}

async function binding(db,t,lock) {
  const bindings = await q(db,`SELECT issuer,provider_subject FROM erafield_private.identity_bindings
    WHERE account_id=$1`+(lock?' FOR UPDATE':''),[t.accountId]);
  requireThat(bindings.length===1 && bindings[0].issuer===t.issuer
    && bindings[0].provider_subject===t.subject,'ERASURE_IDENTITY_MISMATCH');
}

async function authPresent(admin,subject) {
  const {data,error} = await admin.getUserById(subject);
  if (error?.status===404 && error.code==='user_not_found' && !data?.user) return false;
  requireThat(!error && data?.user?.id===subject && !data.user.deleted_at,'ERASURE_AUTH_UNVERIFIED');
  return true;
}

async function loadCase(db,t,lock) {
  const rows = await q(db,`SELECT * FROM erafield_private.account_erasure_cases
    WHERE account_id=$1 OR request_id=$2`+(lock?' FOR UPDATE':''),[t.accountId,t.requestId]);
  if (!rows.length) return null;
  requireThat(rows.length===1 && rows[0].request_id===t.requestId && rows[0].account_id===t.accountId
    && rows[0].target_digest===fingerprint(t),'ERASURE_CASE_CONFLICT');
  return rows[0];
}

async function inspect(ctx,t,lock) {
  const {db,privateRoot} = ctx, id = t.accountId;
  const [a] = await q(db,`SELECT role,status,governance_revision::text,
    publishing_restricted_until>clock_timestamp() AS restricted,
    username_changed_at+interval '720 hours'>clock_timestamp() AS cooldown,
    encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') AS stamp
    FROM erafield_private.accounts a WHERE account_id=$1`+(lock?' FOR UPDATE':''),[id]);
  requireThat(a?.status==='active' && a.role==='player' && !a.restricted,'ERASURE_REVIEW_ACCOUNT');
  await binding(db,t,lock);
  const refs = await dependencies(db,id);
  const {campaigns,revisions} = await volumes(db,id);
  const {scenarios,packs,publicPacks,flags} = await publications(db,id);
  const blockers = await holds(db,id);
  const retained = refs.filter(r=>!removable.has(r.rel));
  if (retained.length && a.cooldown) blockers.push('rename_cooldown');
  if (revisions.some(r=>r.uploading)) blockers.push('save_upload');
  if (packs.some(r=>!r.version)) blockers.push('incomplete_pack');
  for (const {rel,col} of retained) {
    if (!history.has(rel) || (['actor_id','reviewer_id','direct_staff'].includes(col)
        && rel!=='community_receipts')) blockers.push('review_'+rel);
  }
  requireThat(!blockers.length,'ERASURE_HOLD '+blockers.join(','));
  const storage = await inspectSaves(privateRoot,id,revisions,'preview');
  const review = fingerprint([t,a,refs,campaigns,revisions,scenarios,packs,publicPacks,flags,storage]);
  return {review,storage,campaigns,revisions,scenarios,packs,publicPacks,flags,refs,retained,governance:a.governance_revision};
}

export async function previewErasure(ctx,request) {
  const t = target(ctx,request);
  return transaction(ctx.db,true,async()=>{
    requireThat(!await loadCase(ctx.db,t,false),'ERASURE_CASE_EXISTS');
    const r = await inspect(ctx,t,false);
    return {
      requestId:t.requestId, review:r.review, campaigns:r.campaigns.length, revisions:r.revisions.length,
      withdrawals:r.scenarios.length, packWithdrawals:r.packs.length,
      publicCollections:r.publicPacks.length, flags:r.flags.length,
      references:r.refs.map(({rel,col,n})=>({table:rel,column:col,count:n,
        handling:removable.has(rel)?'remove':'review-retained-history'})),
      profile:r.retained.length?'disabled-pseudonym':'remove'
    };
  });
}

// The support verification and review record lives outside the game. No
// password, ticket transcript, email address or session token enters this job.
function authorize(t,approval) {
  const age = Date.now()-approval?.verifiedAt;
  requireThat(approval?.confirm===`ERASE ${t.accountId} FOR ${t.requestId}`
    && typeof approval.review==='string' && /^[a-f0-9]{64}$/.test(approval.review)
    && Number.isSafeInteger(approval.verifiedAt) && age>=0 && age<15*60_000
    && approval.ownershipVerified===true && approval.exportOffered===true
    && approval.retentionReviewed===true && approval.noHold===true
    && approval.writersDrained===true && approval.sessionsControlled===true,
    'ERASURE_APPROVAL_REQUIRED');
}

async function queue(ctx,t,approval) {
  const {db} = ctx, id = t.accountId;
  const job = await loadCase(db,t,true);
  if (job) {
    requireThat(job.review_digest===approval.review,'ERASURE_CASE_CONFLICT');
    return;
  }
  const plan = await inspect(ctx,t,true);
  requireThat(plan.review===approval.review,'ERASURE_STALE_PREVIEW');
  requireThat(await authPresent(ctx.supabase.auth.admin,t.subject),'ERASURE_AUTH_MISSING');
  authorize(t,approval);
  for (const s of plan.scenarios) {
    await q(db,'SELECT erafield_private.workshop_withdraw($1,$2,$3,$4,$5)',
      [id,randomUUID(),s.scenario_id,s.current_version_id,s.visibility_revision]);
  }
  for (const f of plan.packs) {
    await q(db,'SELECT erafield_private.withdraw_flag_pack($1,$2,$3,$4)',
      [id,f.pack_id,randomUUID(),f.version]);
  }
  for (const f of plan.publicPacks) {
    await q(db,"SELECT erafield_private.flag_submission($1,$2,'withdraw-pack',jsonb_build_object('packId',$3::uuid))",
      [id,plan.governance,f.pack_id]);
  }
  for (const f of plan.flags) {
    await q(db,"SELECT erafield_private.flag_submission($1,$2,'withdraw',jsonb_build_object('flagId',$3::uuid))",
      [id,plan.governance,f.flag_id]);
  }
  for (const c of plan.campaigns) {
    if (!c.deleted) await q(db,'SELECT erafield_private.request_cloud_campaign_deletion($1,$2,$3,$4,$5,$6,true)',
      [id,c.campaign,randomUUID(),c.head,c.revisions,c.receipts]);
  }
  const keep = plan.retained.length>0;
  if (keep) {
    const name = 'Closed_'+randomUUID().replaceAll('-','').slice(0,16);
    await q(db,'UPDATE erafield_private.accounts SET username=$2 WHERE account_id=$1',[id,name]);
  }
  await q(db,"UPDATE erafield_private.accounts SET status='disabled' WHERE account_id=$1",[id]);
  await q(db,`INSERT INTO erafield_private.account_erasure_cases
    (request_id,account_id,review_digest,target_digest,storage_digest,keep_history,frozen_digest)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[t.requestId,id,plan.review,fingerprint(t),plan.storage,keep,
      await frozenDigest(db,id,await dependencies(db,id))]);
}

async function verifyPrivate(ctx,t,job,mode) {
  const id = t.accountId, {db} = ctx;
  const {campaigns,revisions} = await volumes(db,id);
  requireThat(campaigns.every(c=>c.deleted) && revisions.every(r=>r.queued && r.tombstone
    && (mode==='resume' || r.done)),'ERASURE_QUEUE_MISMATCH');
  const {scenarios,packs,publicPacks,flags} = await publications(db,id);
  const listed = await q(db,'SELECT 1 FROM erafield_private.flag_catalogue WHERE owner_id=$1 LIMIT 1',[id]);
  requireThat(!scenarios.length && !packs.length && !publicPacks.length && !flags.length &&
    !listed.length && !(await holds(db,id)).length,
    'ERASURE_PUBLIC_OR_HELD');
  await inspectSaves(ctx.privateRoot,id,revisions,mode,job.storage_digest);
  if (mode==='resume') {
    for (const r of revisions) {
      if (!r.done) await q(db,'SELECT erafield_private.settle_erasure_revision($1,$2,$3,$4)',
        [t.requestId,id,r.revision,fingerprint(['verified-absent-v1',job.storage_digest,t.requestId,r.key])]);
    }
  }
  const [check] = await q(db,`SELECT
    EXISTS(SELECT 1 FROM erafield_private.cloud_revision_presentations WHERE owner_id=$1) AS labels,
    EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations WHERE owner_id=$1 AND completed_at IS NULL) AS pending,
    EXISTS(SELECT 1 FROM erafield_private.workshop_visible_reviews w
      JOIN erafield_private.workshop_review_revisions v USING(revision_id) WHERE v.author_id=$1) AS visible`,[id]);
  requireThat(!check.labels && !check.pending && !check.visible,'ERASURE_RESIDUE');
  return revisions.length;
}

async function verifyClosed(ctx,t,job) {
  const {db} = ctx, id = t.accountId;
  const [a] = await q(db,`SELECT status,role,username ~ '^Closed_[0-9a-f]{16}$' AS masked
    FROM erafield_private.accounts WHERE account_id=$1`,[id]);
  requireThat(job.keep_history ? a?.masked && a.status==='disabled' && a.role==='player' : !a,
    'ERASURE_PROFILE_RESTORED');
  const refs = await dependencies(db,id);
  requireThat(refs.every(x=>history.has(x.rel)) && (job.keep_history || !refs.length),
    'ERASURE_REFERENCES_RESTORED');
  const remaining = await q(db,`SELECT 1 FROM erafield_private.identity_bindings
    WHERE account_id=$1 OR (issuer=$2 AND provider_subject=$3)`,[id,t.issuer,t.subject]);
  requireThat(!remaining.length,'ERASURE_BINDING_RESTORED');
  const revisions = await verifyPrivate(ctx,t,job,'absent');
  requireThat(!await authPresent(ctx.supabase.auth.admin,t.subject),'ERASURE_AUTH_RESTORED');
  return {
    requestId:t.requestId, state:'application-removed-external-review-required',
    profile:job.keep_history?'disabled-pseudonym':'removed', verifiedAbsent:revisions,
    retained:refs.map(({rel,col,n})=>({table:rel,column:col,count:n}))
  };
}

async function finish(ctx,t,approval) {
  const {db} = ctx, id = t.accountId;
  const job = await loadCase(db,t,true);
  requireThat(job?.review_digest===approval.review,'ERASURE_CASE_CONFLICT');
  if (job.app_removed_at) return verifyClosed(ctx,t,job);
  const [a] = await q(db,`SELECT status,role FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE`,[id]);
  requireThat(a?.status==='disabled' && a.role==='player','ERASURE_NOT_FROZEN');
  await binding(db,t,true);
  const refs = await dependencies(db,id);
  requireThat(await frozenDigest(db,id,refs)===job.frozen_digest &&
    refs.every(r=>removable.has(r.rel) || (job.keep_history && history.has(r.rel))),
    'ERASURE_REFERENCES_CHANGED');
  authorize(t,approval);
  await verifyPrivate(ctx,t,job,'resume');

  // The disabled binding blocks profile recreation during an outage. Only drop
  // the binding after a definitive Admin API response for this exact subject.
  const admin = ctx.supabase.auth.admin;
  if (await authPresent(admin,t.subject)) {
    const {data,error} = await admin.deleteUser(t.subject,false);
    requireThat(!error && data?.user?.id===t.subject,'ERASURE_AUTH_DELETE_UNVERIFIED');
  }
  requireThat(!await authPresent(admin,t.subject),'ERASURE_AUTH_STILL_PRESENT');
  for (const table of removable) {
    if (table==='identity_bindings' || !refs.some(r=>r.rel===table)) continue;
    if (table==='flag_activity') await q(db,'DELETE FROM erafield_private.flag_activity WHERE actor_id=$1',[id]);
    else await q(db,`DELETE FROM erafield_private."${table}" WHERE account_id=$1`,[id]);
  }
  const removed = await q(db,`DELETE FROM erafield_private.identity_bindings
    WHERE account_id=$1 AND issuer=$2 AND provider_subject=$3 RETURNING 1`,[id,t.issuer,t.subject]);
  requireThat(removed.length===1,'ERASURE_BINDING_MISMATCH');
  if (!job.keep_history) await q(db,'DELETE FROM erafield_private.accounts WHERE account_id=$1',[id]);
  const receipt = await verifyClosed(ctx,t,job);
  await q(db,`UPDATE erafield_private.account_erasure_cases SET app_removed_at=clock_timestamp()
    WHERE request_id=$1 AND account_id=$2`,[t.requestId,id]);
  return receipt;
}

export async function executeErasure(ctx,request,approval) {
  const t = target(ctx,request);
  authorize(t,approval);
  // Separate commits are intentional. Never unlink a file or call deleteUser
  // before a durable, owner-specific frozen case exists.
  await transaction(ctx.db,false,()=>queue(ctx,t,approval));
  return transaction(ctx.db,false,()=>finish(ctx,t,approval));
}

// Compare every outstanding external case receipt against a quarantined
// recovery before service resumes. This path never deletes anything.
export async function verifyErasure(ctx,request,review) {
  const t = target(ctx,request);
  return transaction(ctx.db,true,async()=>{
    const job = await loadCase(ctx.db,t,false);
    requireThat(job?.app_removed_at && job.review_digest===review,'ERASURE_RECONCILIATION_REQUIRED');
    return verifyClosed(ctx,t,job);
  });
}
