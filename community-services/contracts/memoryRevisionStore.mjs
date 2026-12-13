// erafield E001 — bounded IN-MEMORY storage simulator, development only.
// No database, auth, durability, R2 or asynchronous external upload authority.
// All callers and metadata must be trusted test fixtures. Never expose as API.
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function check(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
export function createMemoryRevisionStore({maxBytes=64_000_000,maxRecords=1024,now=Date.now}={}){
  check(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=64_000_000&&Number.isSafeInteger(maxRecords)&&maxRecords>0&&maxRecords<=1024&&typeof now==='function','INVALID_STORE_LIMIT');
  const records=new Map();let retained=0;
  const time=()=>{const t=now();check(Number.isSafeInteger(t)&&t>=0,'INVALID_CLOCK');return t;};
  function locate(ownerId,campaignId,revisionId){
    const r=records.get(revisionId);
    check(r&&r.meta.ownerId===ownerId&&r.meta.campaignId===campaignId,'REVISION_NOT_FOUND');
    return r;
  }
  function register({ownerId,campaignId,revisionId,sha256,bytes,expiresAt}){
    check([ownerId,campaignId,revisionId].every(uuid)&&digest(sha256)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=50_000_000&&Number.isSafeInteger(expiresAt)&&expiresAt>=0,'INVALID_RESERVATION');
    const objectKey='private-saves/'+ownerId+'/'+campaignId+'/'+revisionId+'/save.zip';
    const meta=Object.freeze({ownerId,campaignId,revisionId,sha256,bytes,expiresAt,objectKey});
    const old=records.get(revisionId);
    if(old){
      check(JSON.stringify(old.meta)===JSON.stringify(meta),'IDEMPOTENCY_CONFLICT');
      check(old.state!=='retired','REVISION_RETIRED');
      check(old.state==='stored'||expiresAt>time(),'RESERVATION_EXPIRED');
      return old.meta;
    }
    check(expiresAt>time(),'RESERVATION_EXPIRED');
    check(records.size<maxRecords,'STORE_RECORD_LIMIT');
    records.set(revisionId,{meta,state:'reserved',data:null,receipt:null,absence:null});
    return meta;
  }
  function put(ownerId,campaignId,revisionId,input){
    const r=locate(ownerId,campaignId,revisionId);
    check(r.state!=='retired','REVISION_RETIRED');
    check(input instanceof Uint8Array&&input.byteLength===r.meta.bytes,'STORAGE_SIZE_MISMATCH');
    if(r.state==='reserved'){
      check(r.meta.expiresAt>time(),'RESERVATION_EXPIRED');
      check(retained+r.meta.bytes<=maxBytes,'STORE_CAPACITY');
    }
    const copy=Buffer.from(input);
    check(hash(copy)===r.meta.sha256,'STORAGE_DIGEST_MISMATCH');
    if(r.state==='stored')return r.receipt;
    // Synchronous critical section: no await, callback or exposed mutable data.
    r.data=copy;r.state='stored';retained+=copy.length;
    r.receipt=Object.freeze({simulation:true,kind:'stored',objectKey:r.meta.objectKey,sha256:r.meta.sha256,bytes:r.meta.bytes});
    return r.receipt;
  }
  function read(ownerId,campaignId,revisionId){
    const r=locate(ownerId,campaignId,revisionId);
    check(r.state==='stored','OBJECT_UNAVAILABLE');return Buffer.from(r.data);
  }
  function retire(ownerId,campaignId,revisionId){
    // Represents a trusted DB-authorized cleanup job, NOT user consent.
    // In-memory synchronous writes cannot remain in flight. R2 requires a
    // separate fencing/drain protocol; this receipt cannot be used there.
    const r=locate(ownerId,campaignId,revisionId);
    if(r.state==='retired')return r.absence;
    if(r.data)retained-=r.data.length;
    r.data=null;r.state='retired';
    r.absence=Object.freeze({simulation:true,kind:'absent',objectKey:r.meta.objectKey,revisionId:r.meta.revisionId,writeAuthority:'retired'});
    return r.absence;
  }
  return Object.freeze({register,put,read,retire,retainedBytes:()=>retained});
}
