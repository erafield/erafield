// Read-only bounded inventory over a trusted DB and disposable object store.
// No deletion, publication, repair, object creation or provider requests.
// Not a consistent distributed snapshot; observations are advisory.
import {createHash} from 'node:crypto';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validCount=v=>Number.isSafeInteger(Number(v))&&Number(v)>=0;
export async function inspectFlagStoragePage(db,store,{afterDigest=null,limit=24}={}){
 if(typeof db?.query!=='function'||typeof store?.listFlagDigests!=='function'||typeof store?.inspectFlagObject!=='function'||(afterDigest!==null&&!digest(afterDigest))||!Number.isInteger(limit)||limit<1||limit>50)throw Error('INVALID_FLAG_RECONCILIATION');
 const rows=(await db.query('SELECT * FROM erafield_private.flag_upload_reconciliation($1,$2)',[afterDigest,limit])).rows;
 const local=store.listFlagDigests();
 if(!Array.isArray(rows)||rows.length>limit||!Array.isArray(local)||local.length>1024||local.some(x=>!digest(x))||new Set(local).size!==local.length)throw Error('INVALID_RECONCILIATION_INVENTORY');
 const map=new Map();
 let previous=afterDigest;
 for(const r of rows){
  if(!digest(r.asset_sha256)||(previous!==null&&r.asset_sha256<=previous)||!['retain-registered','retain-pending','review-unregistered'].includes(r.disposition)||typeof r.asset_registered!=='boolean'||![r.reservations,r.live_reservations,r.completed_reservations].every(validCount))throw Error('INVALID_RECONCILIATION_ROW');
  previous=r.asset_sha256;map.set(r.asset_sha256,r);
 }
 // Merge the two ordered streams. Taking the first limit from each cannot
 // omit a smaller digest from either stream. Cursor is last returned key.
 const keys=[...new Set([...map.keys(),...local.filter(d=>afterDigest===null||d>afterDigest)])].sort().slice(0,limit);
 const result=[];
 for(const d of keys){
  const row=map.get(d),receipt=store.inspectFlagObject(d);
  let observation;
  if(receipt&&(!digest(receipt.sha256)||receipt.sha256!==d||receipt.kind!=='flag'||receipt.technical?.sha256!==d))throw Error('INVALID_RECONCILIATION_OBJECT');
  if(row?.asset_registered){
   if(!receipt)observation='registered-missing';
   else{
    const t=receipt.technical;
    observation=receipt.bytes===row.registered_bytes&&t.bytes===row.registered_bytes&&t.mediaType===row.registered_media_type&&t.widthPx===row.registered_width&&t.heightPx===row.registered_height&&hash(t)===row.validation_sha256&&hash(receipt)===row.storage_sha256?'registered-matched':'registered-receipt-mismatch';
   }
  }else if(!row)observation=receipt?'untracked-present':'untracked-not-observed';
  else if(row.disposition==='retain-pending')observation=receipt?'pending-present':'pending-not-observed';
  else observation=receipt?'unregistered-present':'unregistered-not-observed';
  result.push(Object.freeze({assetSha256:d,disposition:row?.disposition??'review-untracked',observation,objectBytes:receipt?.bytes??null,reservations:Number(row?.reservations??0),liveReservations:Number(row?.live_reservations??0),completedReservations:Number(row?.completed_reservations??0),destructiveActionAllowed:false}));
 }
 return Object.freeze({items:Object.freeze(result),nextCursor:keys.length===limit?keys.at(-1):null,advisoryOnly:true});
}
