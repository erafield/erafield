import {uuid,digest,size,exact,check} from './contentWriterContracts.mjs';
import {workshopMediaType} from '../validation/ordinaryWorkshopFile.mjs';
export const ordinaryKeys=Object.freeze(['requestId','scenarioId','expectedVersionId','title','description','sha256','bytes','mediaType','categories','tags','rightsAcknowledged']);
export const WORKSHOP_ARTWORK_RESERVE_LIMIT=128000;
export const WORKSHOP_ARTWORK_METADATA_LIMIT=16384;
export function validWorkshopArtwork(v){
 if(typeof v!=='string'||v.length<4||v.length>85336||v.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(v))return false;
 const b=Buffer.from(v,'base64');return b.length>=4&&b.length<=64000&&b.toString('base64')===v&&b[0]===255&&b[1]===216&&b.at(-2)===255&&b.at(-1)===217;
}
const keysFor=v=>Object.hasOwn(v??{},'coverBase64')?[...ordinaryKeys,'coverBase64']:ordinaryKeys;
const nullable=v=>v===null||uuid(v),pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
const title=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&[...v].length<=512&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v);
const description=v=>typeof v==='string'&&v.trim()===v&&[...v].length<=4000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufffd\u202a-\u202e\u2066-\u2069]/u.test(v);
const list=(v,max,test)=>Array.isArray(v)&&v.length<=max&&v.every(test)&&new Set(v).size===v.length;
export const ordinaryListingDetails=v=>title(v.title)&&description(v.description)&&list(v.categories,4,x=>['historical','alternate-history','fictional','modern-day'].includes(x))&&list(v.tags,10,x=>typeof x==='string'&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x));
export function ordinaryMetadata(v){
 check(exact(v,keysFor(v))&&(!Object.hasOwn(v,"coverBase64")||validWorkshopArtwork(v.coverBase64)&&Buffer.byteLength(JSON.stringify(pick(v,ordinaryKeys)))<=WORKSHOP_ARTWORK_METADATA_LIMIT)&&uuid(v.requestId)&&nullable(v.scenarioId)&&nullable(v.expectedVersionId)&&(v.scenarioId===null)===(v.expectedVersionId===null)&&title(v.title)&&description(v.description)&&digest(v.sha256)&&size(v.bytes)&&workshopMediaType(v.mediaType)&&list(v.categories,4,x=>['historical','alternate-history','fictional','modern-day'].includes(x))&&list(v.tags,10,x=>typeof x==='string'&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x))&&v.rightsAcknowledged===true,'INVALID_CONTENT_METADATA');
 return Object.freeze({...pick(v,keysFor(v)),categories:Object.freeze([...v.categories].sort()),tags:Object.freeze([...v.tags].sort())});
}
export function ordinaryAttempt(v,owner){
 const extra=['ownerId','reservationId','versionId','kind','finalized','live','cancelled','visibility','currentVersionId'];
 check(exact(v,[...keysFor(v),...extra])&&uuid(owner)&&v.ownerId===owner&&[v.reservationId,v.scenarioId,v.versionId].every(uuid)&&['new','update'].includes(v.kind)&&nullable(v.currentVersionId)&&['draft','published','unlisted','withdrawn'].includes(v.visibility)&&[v.finalized,v.live,v.cancelled].every(x=>typeof x==='boolean')&&(!v.finalized||!v.live&&!v.cancelled)&&(!v.cancelled||!v.live),'INVALID_CONTENT_RESULT');
 const m=ordinaryMetadata({...pick(v,keysFor(v)),scenarioId:v.kind==='new'?null:v.scenarioId});check((v.kind==='new')===(m.expectedVersionId===null),'INVALID_CONTENT_RESULT');
 return Object.freeze({...m,...pick(v,extra),scenarioId:v.scenarioId});
}
export function ordinaryResult(v){return Object.freeze({schemaVersion:1,...pick(v,['requestId','reservationId','scenarioId','versionId','sha256','bytes','mediaType','currentVersionId','visibility']),phase:v.finalized?'committed':v.live?'reserved':'unavailable'});}
