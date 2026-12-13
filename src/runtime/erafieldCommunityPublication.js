// Narrow UI/portal projection of the trusted reviewed Workshop publication.
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v.length===36&&v!=="00000000-0000-0000-0000-000000000000";
const digest=v=>typeof v==="string"&&v.length===64&&/^[a-f0-9]+$/.test(v);
const local=v=>typeof v==="string"&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!v.startsWith("workshop-");
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const bounded=(v,max)=>typeof v==="string"&&v.trim().length>0&&[...v].length<=max;
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const keys=["reviewId","localScenarioId","title","categories","tags","scenarioId","expectedVersionId","packageBytes","sha256","licenseDeclarationSha256","licenseNoticeSha256","reviewEvidenceSha256"];
const hashes=["sha256","licenseDeclarationSha256","licenseNoticeSha256"];
const categories=["historical","alternate-history","fictional","modern-day"];
const validReview=x=>x&&uuid(x.reviewId)&&local(x.localScenarioId)&&bounded(x.title,512)&&Array.isArray(x.categories)&&x.categories.length>=1&&x.categories.length<=4&&new Set(x.categories).size===x.categories.length&&x.categories.every(y=>categories.includes(y))&&Array.isArray(x.tags)&&x.tags.length<=10&&new Set(x.tags).size===x.tags.length&&x.tags.every(y=>typeof y==="string"&&y.length>=2&&y.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(y))&&(x.scenarioId===null?x.expectedVersionId===null:uuid(x.scenarioId)&&uuid(x.expectedVersionId))&&size(x.packageBytes)&&[...hashes,"reviewEvidenceSha256"].every(k=>digest(x[k]));
const creationKeys=["localScenarioId","scenarioId","versionId","title","ordinal","packageBytes","status","pending","metrics","localAvailable"];
const creationStatuses=["published","draft","unlisted","withdrawn","unavailable","needs-reconciliation"];
const count=v=>Number.isSafeInteger(v)&&v>=0;
function validCreation(x){
 if(!exact(x,creationKeys)||!local(x.localScenarioId)||["default","modern-day-classic"].includes(x.localScenarioId)||!uuid(x.scenarioId)||!bounded(x.title,512)||/[\x00-\x1f\x7f-\x9f]/u.test(x.title)||!size(x.packageBytes)||!creationStatuses.includes(x.status)||typeof x.pending!=="boolean"||![null,true,false].includes(x.localAvailable))return false;
 if(x.versionId===null?x.ordinal!==null:!uuid(x.versionId)||!Number.isSafeInteger(x.ordinal)||x.ordinal<1)return false;
 if(x.status==="draft"&&x.versionId!==null||!["draft","needs-reconciliation"].includes(x.status)&&x.versionId===null)return false;
 if(x.status!=="published")return x.metrics===null;
 const m=x.metrics;
 return exact(m,["ratingCount","averageRating","verifiedDownloadAccounts"])&&count(m.ratingCount)&&count(m.verifiedDownloadAccounts)&&(m.ratingCount===0?m.averageRating===null:Number.isFinite(m.averageRating)&&m.averageRating>=1&&m.averageRating<=5);
}
export function publicationCreations(v){
 if(!Array.isArray(v?.creations)||v.creations.length>256||!v.creations.every(validCreation)||new Set(v.creations.map(x=>x.scenarioId)).size!==v.creations.length||new Set(v.creations.map(x=>x.localScenarioId)).size!==v.creations.length)return null;
 return v.creations.map(x=>({...x,metrics:x.metrics?{...x.metrics}:null}));
}
export function publicationReviews(v){
 if(!(exact(v,["simulation","rightsVerified","items"])||exact(v,["simulation","rightsVerified","items","creations"])&&publicationCreations(v)!==null)||v.simulation!==true||v.rightsVerified!==false||!Array.isArray(v.items)||v.items.length>16||!v.items.every(x=>(exact(x,keys)||exact(x,[...keys,"recoveryRequestId"])&&uuid(x.recoveryRequestId))&&validReview(x))||new Set(v.items.map(x=>x.reviewId)).size!==v.items.length||new Set(v.items.filter(x=>x.recoveryRequestId).map(x=>x.recoveryRequestId)).size!==v.items.filter(x=>x.recoveryRequestId).length)return null;
 return v.items.map(x=>({...x,categories:[...x.categories],tags:[...x.tags]}));
}
export function publicationPreview(v,request,candidate=null){
 if(!exact(v,[...keys,"schema","simulation","productionAdmissionAllowed","rightsVerified","audience","requestId","localProjectionSha256","license","notice"])||!validReview(v)||v.schema!=="erafield-qa-workshop-publication-preview/1"||v.simulation!==true||v.productionAdmissionAllowed!==false||v.rightsVerified!==false||v.audience!=="public-workshop"||v.requestId!==request.requestId||v.reviewId!==request.reviewId||!digest(v.localProjectionSha256))return null;
 if(candidate&&!keys.every(k=>Array.isArray(v[k])?JSON.stringify(v[k])===JSON.stringify(candidate[k]):v[k]===candidate[k]))return null;
 if(!exact(v.license,["id","name","url","notice"])||!Object.values(v.license).every(x=>bounded(x,65536))||!bounded(v.notice,65536)||new TextEncoder().encode(v.notice).length>65536)return null;
 return {...v,license:{...v.license},categories:[...v.categories],tags:[...v.tags]};
}
export function publicationReceipt(v,m,preview=null){
 return exact(v,["simulation","productionAdmissionAllowed","publicQaAccepted","requestId","reviewId","scenarioId","versionId","sha256","bytes","licenseDeclarationSha256","licenseNoticeSha256"])&&v.simulation===true&&v.productionAdmissionAllowed===false&&v.publicQaAccepted===true&&v.requestId===m.requestId&&v.reviewId===m.reviewId&&hashes.every(k=>v[k]===m[k])&&uuid(v.scenarioId)&&uuid(v.versionId)&&size(v.bytes)&&(!preview||v.bytes===preview.packageBytes&&(preview.scenarioId===null||v.scenarioId===preview.scenarioId&&v.versionId!==preview.expectedVersionId));
}
export function publicationStopReceipt(v,id){
 return exact(v,["simulation","requestId","retriesStopped","publicQaAccepted","scenarioId","versionId","rollbackPerformed"])&&v.simulation===true&&v.requestId===id&&v.retriesStopped===true&&v.rollbackPerformed===false&&(v.publicQaAccepted===true?uuid(v.scenarioId)&&uuid(v.versionId):v.publicQaAccepted===null&&v.scenarioId===null&&v.versionId===null);
}
