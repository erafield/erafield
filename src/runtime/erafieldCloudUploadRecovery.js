// Private recovery projection. No payload, authorization, network or mutation.
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const name=v=>v===null||typeof v==="string"&&v.trim().length>0&&[...v].length<=512&&![...v].some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;});
const outcome=v=>["advanced","conflict"].includes(v);
export function cloudUploadRecovery(v){
 if(!exact(v,["simulation","pending"])||v.simulation!==true)return null;
 if(v.pending===null)return {simulation:true,pending:null};
 const p=v.pending,m=p?.request,s=p?.preview;
 if(!exact(m,["requestId","localGameId","newCampaign"])||!uuid(m.requestId)||!local(m.localGameId)||typeof m.newCampaign!=="boolean")return null;
 if(!exact(s,["schema","simulation","productionSyncVerified","audience","requestId","localGameId","campaignId","baseRevisionId","scenarioId","versionId","sha256","bytes","newCampaign"])||s.schema!=="erafield-qa-cloud-upload-preview/1"||s.simulation!==true||s.productionSyncVerified!==false||s.audience!=="private-account"||!["requestId","localGameId","newCampaign"].every(k=>s[k]===m[k])||![s.campaignId,s.scenarioId,s.versionId].every(uuid)||!(m.newCampaign?s.baseRevisionId===null:uuid(s.baseRevisionId))||!digest(s.sha256)||!Number.isSafeInteger(s.bytes)||s.bytes<1||s.bytes>50_000_000)return null;
 if(p.phase==="accepted"){
  const r=p.receipt;
  if(!exact(p,["phase","request","preview","receipt"])||!exact(r,["simulation","remoteAccepted","revisionId","outcome","registryRecorded","productionSyncVerified","requestId","sha256"])||r.simulation!==true||r.remoteAccepted!==true||r.registryRecorded!==true||r.productionSyncVerified!==false||r.requestId!==m.requestId||r.sha256!==s.sha256||!uuid(r.revisionId)||!outcome(r.outcome))return null;
 }else{
  if(!exact(p,["phase","request","preview","name","remoteAccepted","revisionId","outcome","canRetry"])||!["prepared","confirmed"].includes(p.phase)||!name(p.name)||typeof p.canRetry!=="boolean")return null;
  if(p.remoteAccepted===true){if(p.phase!=="confirmed"||!uuid(p.revisionId)||!outcome(p.outcome))return null;}
  else if(p.remoteAccepted!==null||p.revisionId!==null||p.outcome!==null)return null;
  if(p.phase==="prepared"&&p.canRetry)return null;
 }
 return structuredClone(v);
}
