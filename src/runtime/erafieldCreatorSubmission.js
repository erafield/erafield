// QA-only creator submission metadata projection. No native paths or approval.
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!["default","modern-day-classic"].includes(v)&&!v.startsWith("workshop-");
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max,multi=false)=>typeof v==="string"&&v.trim().length>0&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32&&!(multi&&[9,10,13].includes(n))||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;});
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const pointer=v=>v.scenarioId===null?v.expectedVersionId===null:uuid(v.scenarioId)&&uuid(v.expectedVersionId);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=v=>[...v].sort();
const slots=["seed","cover","cities","colors","flags","institutionLogos","tags","stats","countries","regions","regionsGeojson","citiesGeojson","backgroundData","ownBasemapsData"];
const validSlots=v=>Array.isArray(v)&&v.length>=1&&v.length<=slots.length&&v.includes("seed")&&new Set(v).size===v.length&&v.every(x=>slots.includes(x));
const statuses=["candidate","legacy-unverified","relink-required","bundle-replacement-held","legacy-hub-held","imported-held","derived-held","binding-held","source-held"];
const categories=["historical","alternate-history","fictional","modern-day"];
const validCategories=v=>Array.isArray(v)&&v.length>=1&&v.length<=4&&new Set(v).size===v.length&&v.every(x=>categories.includes(x));
const validTags=v=>Array.isArray(v)&&v.length<=10&&new Set(v).size===v.length&&v.every(x=>text(x,32)&&x.length>=2&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x));
export function creatorSources(v){
 if(!exact(v,["simulation","rightsVerified","sources"])||v.simulation!==true||v.rightsVerified!==false||!Array.isArray(v.sources)||v.sources.length>256||!v.sources.every(x=>exact(x,["localScenarioId","title","status"])&&local(x.localScenarioId)&&text(x.title,512)&&statuses.includes(x.status))||new Set(v.sources.map(x=>x.localScenarioId)).size!==v.sources.length)return null;
 return v.sources.map(x=>({...x}));
}
export function creatorDescription(v,id){
 if(!exact(v,["simulation","rightsVerified","localScenarioId","sourceSnapshotSha256","title","description","creditSlots","scenarioId","expectedVersionId"])||v.simulation!==true||v.rightsVerified!==false||v.localScenarioId!==id||!local(id)||!digest(v.sourceSnapshotSha256)||!text(v.title,512)||!(v.description===null||text(v.description,4000,true))||!validSlots(v.creditSlots)||!pointer(v))return null;
 return {...v,creditSlots:[...v.creditSlots]};
}
export function creatorSubmissionInput(v,description){
 if(!exact(v,["requestId","localScenarioId","sourceSnapshotSha256","title","categories","tags","author","credits","acknowledge"])||!uuid(v.requestId)||!local(v.localScenarioId)||!digest(v.sourceSnapshotSha256)||!text(v.title,512)||v.title.trim()!==v.title||!text(v.author,256)||v.author.trim()!==v.author||v.acknowledge!=="author-rights-declaration"||!validCategories(v.categories)||!validTags(v.tags)||!Array.isArray(v.credits)||v.credits.length<1||v.credits.length>14||new Set(v.credits.map(x=>x?.slot)).size!==v.credits.length||!v.credits.every(x=>exact(x,["slot","rights","attribution","source","terms"])&&slots.includes(x.slot)&&text(x.attribution,256)&&x.attribution.trim()===x.attribution&&text(x.source,512)&&x.source.trim()===x.source&&["own","third-party","unresolved"].includes(x.rights)&&(x.rights==="own"?x.slot!=="seed"&&x.terms===null:x.rights==="third-party"?text(x.terms,256)&&x.terms.trim()===x.terms:x.terms===null)))return null;
 if(!validSlots(v.credits.map(x=>x.slot))||description&&(description.localScenarioId!==v.localScenarioId||description.sourceSnapshotSha256!==v.sourceSnapshotSha256||!same(sorted(v.credits.map(x=>x.slot)),sorted(description.creditSlots))))return null;
 return {...v,categories:sorted(v.categories),tags:sorted(v.tags),credits:v.credits.map(x=>({...x})).sort((a,b)=>a.slot<b.slot?-1:a.slot>b.slot?1:0)};
}
const license={id:"CC-BY-4.0",name:"Creative Commons Attribution 4.0 International",url:"https://creativecommons.org/licenses/by/4.0/",notice:"The creator licenses only contributions they have authority to license under CC BY 4.0. Third-party content retains its own terms."};
export function creatorSubmissionPreview(v,m,description=null){
 if(!exact(v,["schema","simulation","productionAdmissionAllowed","rightsVerified","requestId","localScenarioId","title","categories","tags","scenarioId","expectedVersionId","sha256","bytes","license","notice","submissionEvidenceSha256","held","creditSlots"])||v.schema!=="erafield-qa-creator-submission-preview/1"||v.simulation!==true||v.productionAdmissionAllowed!==false||v.rightsVerified!==false||v.requestId!==m.requestId||v.localScenarioId!==m.localScenarioId||v.title!==m.title||!same(v.categories,sorted(m.categories))||!same(v.tags,sorted(m.tags))||!pointer(v)||description&&(v.scenarioId!==description.scenarioId||v.expectedVersionId!==description.expectedVersionId)||!digest(v.sha256)||!size(v.bytes)||!digest(v.submissionEvidenceSha256)||!exact(v.license,Object.keys(license))||!Object.keys(license).every(k=>v.license[k]===license[k])||!text(v.notice,65536,true)||new TextEncoder().encode(v.notice).length>65536||v.held!==m.credits.some(x=>x.rights==="unresolved")||!validSlots(v.creditSlots)||!same(sorted(v.creditSlots),sorted(m.credits.map(x=>x.slot))))return null;
 return {...v,license:{...v.license},categories:[...v.categories],tags:[...v.tags],creditSlots:[...v.creditSlots]};
}
export function creatorSubmissionReceipt(v,m,p=null){
 return exact(v,["simulation","productionAdmissionAllowed","requestId","scenarioId","versionId","sha256","bytes","submissionEvidenceSha256"])&&v.simulation===true&&v.productionAdmissionAllowed===false&&v.requestId===m.requestId&&v.sha256===m.sha256&&v.submissionEvidenceSha256===m.submissionEvidenceSha256&&uuid(v.scenarioId)&&uuid(v.versionId)&&size(v.bytes)&&(!p||v.bytes===p.bytes&&(p.scenarioId===null||p.scenarioId===v.scenarioId&&p.expectedVersionId!==v.versionId));
}

export function creatorSubmissionRecovery(v){
 if(!exact(v,["simulation","pending"])||v.simulation!==true)return null;
 if(v.pending===null)return {simulation:true,pending:null};
 const p=v.pending,accepted=p?.phase==="accepted";
 if(!exact(p,["phase","request","preview",...(accepted?["receipt"]:[])])||!["prepared","confirmed","accepted"].includes(p.phase))return null;
 const request=creatorSubmissionInput(p.request),preview=request&&creatorSubmissionPreview(p.preview,request);
 if(!preview||p.phase!=="prepared"&&preview.held)return null;
 const consent={requestId:request.requestId,sha256:preview.sha256,submissionEvidenceSha256:preview.submissionEvidenceSha256,acknowledge:"public-workshop"};
 if(accepted&&!creatorSubmissionReceipt(p.receipt,consent,preview))return null;
 return {simulation:true,pending:{phase:p.phase,request,preview,...(accepted?{receipt:{...p.receipt}}:{})}};
}
