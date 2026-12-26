// Trusted in-process QA request boundary. Never mounted by server.js.
import { COMMUNITY_ROOT, COMMUNITY_SCHEMA, COMMUNITY_OPERATIONS, closedCommunityReply } from "./erafieldCommunityContract.js";
const operations=Object.freeze({
 "/workshop":{method:"GET",op:"workshopBrowse",private:false},
 "/workshop/install":{method:"POST",op:"workshopInstall",private:true,fields:["requestId","scenarioId","versionId"]},
 "/cloud/saves":{method:"GET",op:"cloudList",private:true},
 "/cloud/restore":{method:"POST",op:"cloudRestore",private:true,fields:["requestId","revisionId","localScenarioId"]},
 "/cloud/resolve":{method:"POST",op:"cloudResolve",private:true,fields:["requestId","campaignId","expectedHead","alternateRevision","selectedRevision"]},
});
const uploadRoutes=Object.freeze({
 "/cloud/upload/recover":{method:"GET",op:"cloudUploadRecover",private:true},
 "/cloud/upload/prepare":{method:"POST",op:"cloudUploadPrepare",private:true,fields:["requestId","localGameId","newCampaign"]},
 "/cloud/upload/confirm":{method:"POST",op:"cloudUploadConfirm",private:true,fields:["requestId","sha256","acknowledge"],acknowledge:"private-account"},
 "/cloud/upload/cancel":{method:"POST",op:"cloudUploadCancel",private:true,fields:["requestId"]},
 "/cloud/upload/stop":{method:"POST",op:"cloudUploadStop",private:true,fields:["requestId","acknowledge"],acknowledge:"no-rollback"},
});
const publishRoutes=Object.freeze({
 "/workshop/publish/reviews":{method:"GET",op:"workshopPublishList",private:true},
 "/workshop/publish/prepare":{method:"POST",op:"workshopPublishPrepare",private:true,fields:["requestId","reviewId"]},
 "/workshop/publish/confirm":{method:"POST",op:"workshopPublishConfirm",private:true,fields:["requestId","reviewId","sha256","licenseDeclarationSha256","licenseNoticeSha256","acknowledge"],acknowledge:"public-workshop"},
 "/workshop/publish/cancel":{method:"POST",op:"workshopPublishCancel",private:true,fields:["requestId"]},
 "/workshop/publish/stop":{method:"POST",op:"workshopPublishStop",private:true,fields:["requestId","acknowledge"],acknowledge:"no-rollback"},
});
const submissionRoutes=Object.freeze({
 "/workshop/creator/recover":{method:"GET",op:"creatorSubmissionRecover",private:true},
 "/workshop/creator/sources":{method:"GET",op:"creatorSubmissionList",private:true},
 "/workshop/creator/describe":{method:"POST",op:"creatorSubmissionDescribe",private:true,fields:["localScenarioId"]},
 "/workshop/creator/prepare":{method:"POST",op:"creatorSubmissionPrepare",private:true,fields:["requestId","localScenarioId","sourceSnapshotSha256","title","categories","tags","author","credits","acknowledge"],acknowledge:"author-rights-declaration",submission:true},
 "/workshop/creator/confirm":{method:"POST",op:"creatorSubmissionConfirm",private:true,fields:["requestId","sha256","submissionEvidenceSha256","acknowledge"],acknowledge:"public-workshop"},
 "/workshop/creator/cancel":{method:"POST",op:"creatorSubmissionCancel",private:true,fields:["requestId"]},
 "/workshop/creator/stop":{method:"POST",op:"creatorSubmissionStop",private:true,fields:["requestId","acknowledge"],acknowledge:"no-rollback"},
});
const socialRoutes=Object.freeze({
 "/workshop/social/creator":{method:"POST",op:"socialCreator",private:false,fields:["scenarioId","versionId"]},
 "/workshop/social/state":{method:"POST",op:"socialState",private:true,fields:["scenarioId","versionId"]},
 "/workshop/social/rate":{method:"POST",op:"socialRate",private:true,fields:["scenarioId","versionId","stars"]},
 "/workshop/social/bookmark":{method:"POST",op:"socialBookmark",private:true,fields:["scenarioId","versionId","enabled"]},
 "/workshop/social/bookmarks":{method:"GET",op:"socialBookmarks",private:true},
});
const reviewRoutes=Object.freeze({
 "/workshop/reviews/list":{method:"POST",op:"reviewList",private:false,fields:["scenarioId","versionId"]},
 "/workshop/reviews/own":{method:"POST",op:"reviewOwn",private:true,fields:["scenarioId"]},
 "/workshop/reviews/write":{method:"POST",op:"reviewWrite",private:true,fields:["requestId","scenarioId","versionId","expectedRevisionId","body"]},
 "/workshop/reviews/report":{method:"POST",op:"reviewReport",private:true,fields:["requestId","scenarioId","versionId","revisionId","category","explanation"]},
});
const supported=new Set(Object.values(operations).map(x=>x.op));
const origin="http://127.0.0.1:4180",limit=16384;
const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const local=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v);
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const fail=(code,status)=>{throw Object.assign(Error(code),{code,status});};
const check=(v,code,status)=>{if(!v)fail(code,status);};
const reply=(body,status=200,extra={})=>Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra}});
const error=(status,code,extra)=>reply({error:{code}},status,extra);
const known=Object.freeze({SESSION_INVALID:401,QA_PORTAL_SCOPE:403,EMAIL_VERIFICATION_REQUIRED:403,PROFILE_REQUIRED:403,ACCOUNT_INACTIVE:403,STAFF_MFA_REQUIRED:403,QA_PORTAL_VERSION_NOT_LISTED:409,QA_PORTAL_SCENARIO_NOT_BOUND:409,QA_PORTAL_DEPENDENCY_MISMATCH:409,QA_WORKFLOW_REVISION_NOT_LISTED:404,CLOUD_REVISION_NOT_FOUND:404,CLOUD_DEPENDENCY_UNAVAILABLE:409,STALE_CLOUD_HEAD:409,INVALID_CONFLICT_SELECTION:400,QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH:409,QA_NATIVE_CLOUD_PIN_MISMATCH:409,QA_NATIVE_LOCAL_SCENARIO_CHANGED:409,QA_COMMUNITY_IMPORT_CONFLICT:409,QA_COMMUNITY_SCENARIO_CONFLICT:409,QA_COMMUNITY_STORAGE_DISABLED:503,QA_SYNC_BUSY:503,QA_WORKFLOW_BUSY:503,QA_TRANSFER_BUSY:503,QA_TRANSFER_PENDING:409,QA_TRANSFER_REQUEST_CONFLICT:409,QA_TRANSFER_CONSENT_MISMATCH:409,QA_TRANSFER_CANNOT_CANCEL:409,QA_TRANSFER_CANNOT_STOP:409,QA_WORKFLOW_CAMPAIGN_CURSOR:409,QA_WORKFLOW_STALE_CURSOR:409,QA_COMMUNITY_RUNTIME_STATE_PENDING:409,QA_COMMUNITY_GAME_REQUIRED:409,QA_NATIVE_LOCAL_GAME_CHANGED:409,QA_SYNTHETIC_SAVE_NOT_APPROVED:409,QA_SYNTHETIC_PACKAGE_NOT_APPROVED:409,QA_PUBLICATION_STANDARD_LICENSE_REQUIRED:409,QA_PUBLICATION_REVIEW_REQUIRED:409,QA_PUBLICATION_CONSENT_MISMATCH:409,QA_PUBLICATION_IMPORTED_SCENARIO_HELD:409,QA_CREATOR_SOURCE_CONFLICT:409,QA_CREATOR_POINTER_UNTRACKED:409,QA_CREATOR_RECOVERY_REQUIRED:409,QA_CLOUD_RECOVERY_REQUIRED:409,QA_CLOUD_JOURNAL_INVALID:409,QA_CLOUD_JOURNAL_SCOPE:403,QA_CLOUD_JOURNAL_ROOT:503,QA_CLOUD_JOURNAL_LIMIT:409,QA_CREATOR_SOURCE_STALE:409,QA_CREATOR_JOURNAL_INVALID:409,QA_CREATOR_JOURNAL_SCOPE:403,QA_CREATOR_JOURNAL_ROOT:503,QA_CREATOR_JOURNAL_LIMIT:409,QA_SOCIAL_VERSION_UNAVAILABLE:409,INVALID_SOCIAL_METADATA:400,SELF_RATING_DENIED:409,INVALID_REVIEW_METADATA:400,INVALID_REVIEW_BODY:400,INVALID_REVIEW_REQUEST:400,REVIEW_VERSION_UNAVAILABLE:409,STALE_REVIEW_HEAD:409,SELF_REVIEW_DENIED:409,INVALID_REVIEW_WITHDRAWAL:409,REVIEW_MODERATION_HOLD:409,REVIEW_RATE_LIMIT:429,REVIEW_NOT_PUBLIC:409,SELF_REPORT_DENIED:409,REVIEW_ALREADY_REPORTED:409,REPORT_RATE_LIMIT:429,IDEMPOTENCY_CONFLICT:409,QA_CREATOR_SOURCE_REQUIRED:409,QA_CREATOR_SOURCE_INVALID:409,QA_CREATOR_PROVENANCE_HELD:409,QA_CREATOR_DECLARATION_REQUIRED:400,QA_CREATOR_CREDITS_INVALID:400,QA_CREATOR_CREDITS_INCOMPLETE:409,QA_CREATOR_SUBMISSION_CONSENT:409,QA_CREATOR_COLLECTION_LIMIT:409,PUBLICATION_POLICY_BLOCKED:409,QA_COMMUNITY_CAPTURE_LIMIT:409,QA_COMMUNITY_CAPTURE_CHANGED:409,INVALID_QA_PUBLICATION_CLASSIFICATION:400,SCENARIO_RESERVATION_ACTIVE:409,RESERVATION_INACTIVE:409,PUBLICATION_RATE_LIMIT:429,PUBLISHED_SCENARIO_LIMIT:429,QA_NATIVE_REVIEW_LICENSE_MISMATCH:409,STALE_PUBLICATION_POINTER:409,PUBLISHING_RESTRICTED:403,NOT_FOUND:404,INVALID_QUERY:400});
async function metadata(req,parseJson,route){
 const {fields}=route;
 check(req.headers.get("content-type")==="application/json"&&req.body,"INVALID_METADATA",400);
 check(!req.headers.has("content-encoding")&&!req.headers.has("transfer-encoding"),"INVALID_BODY_ENCODING",400);
 const length=req.headers.get("content-length");
 if(length!==null)check(/^[1-9][0-9]*$/.test(length)&&Number.isSafeInteger(Number(length))&&Number(length)<=limit,"BODY_LIMIT",413);
 const reader=req.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>limit){await reader.cancel();fail("BODY_LIMIT",413);}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 check(total>0&&(length===null||Number(length)===total),"INVALID_METADATA",400);
 const bytes=new Uint8Array(total);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
 let v;try{v=parseJson(bytes);}catch{fail("INVALID_METADATA",400);}
 check(exact(v,fields)&&fields.every(k=>k==="expectedRevisionId"?v[k]===null||uuid(v[k]):k==="body"?v[k]===null||typeof v[k]==="string"&&[...v[k]].length<=2000:k==="category"?["harassment","spam","content","other"].includes(v[k]):k==="explanation"?typeof v[k]==="string"&&[...v[k]].length<=1000:k==="localScenarioId"||k==="localGameId"?local(v[k]):k==="newCampaign"||k==="enabled"?typeof v[k]==="boolean":k==="stars"?Number.isInteger(v[k])&&v[k]>=1&&v[k]<=5:["sha256","licenseDeclarationSha256","licenseNoticeSha256","submissionEvidenceSha256","sourceSnapshotSha256"].includes(k)?typeof v[k]==="string"&&/^[a-f0-9]{64}$/.test(v[k]):k==="acknowledge"?v[k]===route.acknowledge:route.submission&&["title","author"].includes(k)?typeof v[k]==="string":route.submission&&["categories","tags","credits"].includes(k)?Array.isArray(v[k]):uuid(v[k])),"INVALID_METADATA",400);
 if(fields.includes("selectedRevision"))check(v.expectedHead!==v.alternateRevision&&[v.expectedHead,v.alternateRevision].includes(v.selectedRevision),"INVALID_METADATA",400);
 return Object.freeze({...v});
}
function query(url){
 const entries=[...url.searchParams],allowed=["sort","q","category","tag","limit"];
 check(entries.length<=allowed.length&&new Set(entries.map(([k])=>k)).size===entries.length&&entries.every(([k,v])=>allowed.includes(k)&&[...v].length<=128&&!/[\x00-\x1f\x7f-\x9f\ufffd]/u.test(v)),"INVALID_QUERY",400);
 try{for(const x of url.search.slice(1).split("&"))decodeURIComponent(x.replace(/\+/g," "));}catch{fail("INVALID_QUERY",400);}
 return Object.freeze(Object.fromEntries(entries));
}
// The adapter is trusted code supplied by the isolated composition, not by
// the request. No environment flag or route can construct one.
export function createQaCommunityRequestDispatcher({invoke,parseJson,enableCloudUpload=false,enableWorkshopPublish=false,enableCreatorSubmission=false,enableWorkshopSocial=false,enableWorkshopReviews=false}={}){
 check(typeof invoke==="function"&&typeof parseJson==="function"&&typeof enableCloudUpload==="boolean"&&typeof enableWorkshopPublish==="boolean"&&typeof enableCreatorSubmission==="boolean"&&typeof enableWorkshopSocial==="boolean"&&typeof enableWorkshopReviews==="boolean"&&(!enableWorkshopReviews||enableWorkshopSocial)&&(!enableCreatorSubmission||enableWorkshopPublish),"INVALID_QA_ADAPTER",400);
 const routes={...operations,...(enableCloudUpload?uploadRoutes:{}),...(enableWorkshopPublish?publishRoutes:{}),...(enableCreatorSubmission?submissionRoutes:{}),...(enableWorkshopSocial?socialRoutes:{}),...(enableWorkshopReviews?reviewRoutes:{})};
 const capability=Object.freeze({schema:COMMUNITY_SCHEMA,mode:"isolated-qa",reason:"DISPOSABLE_SYNTHETIC_SERVICE",operations:Object.freeze(Object.fromEntries(COMMUNITY_OPERATIONS.map(k=>[k,supported.has(k)||(k==="cloudUpload"&&enableCloudUpload)||(k==="workshopPublish"&&enableWorkshopPublish)]))),productionReady:false,...(enableCreatorSubmission?{creatorSubmission:true}:{}),...(enableWorkshopSocial?{workshopSocial:true}:{}),...(enableWorkshopReviews?{workshopReviews:true}:{})});
 let busy=false;
 return async req=>{
  if(!(req instanceof Request)||req.url.length>4096)return error(400,"INVALID_REQUEST");
  const url=new URL(req.url);
  if(url.origin!==origin||url.username||url.password||url.hash||req.headers.has("cookie")||req.headers.has("range")||(req.headers.has("origin")&&req.headers.get("origin")!==origin)||(req.headers.has("sec-fetch-site")&&!["same-origin","none"].includes(req.headers.get("sec-fetch-site"))))return error(403,"QA_LOCAL_ORIGIN_REQUIRED");
  if(url.pathname!==COMMUNITY_ROOT&&!url.pathname.startsWith(COMMUNITY_ROOT+"/"))return error(404,"NOT_FOUND");
  const p=url.pathname.slice(COMMUNITY_ROOT.length);
  if(p==="/capabilities"&&!url.search&&req.method==="GET")return reply(capability);
  const route=Object.hasOwn(routes,p)?routes[p]:null;
  if(!route){const r=closedCommunityReply(req.method,p,url.search);return reply(r.body,r.status,r.allow?{Allow:r.allow}:{});}
  if(req.method!==route.method)return error(405,"METHOD_NOT_ALLOWED",{Allow:route.method});
  if(p!=="/workshop"&&url.search)return error(400,"INVALID_QUERY");
  const auth=req.headers.get("authorization");
  const token=auth?.startsWith("Bearer ")?auth.slice(7):null;
  if(route.private&&!(typeof token==="string"&&/^[a-f0-9]{64}$/.test(token)))return error(401,"SESSION_INVALID",{"WWW-Authenticate":"Bearer"});
  if(busy)return error(503,"QA_PORTAL_BUSY");
  busy=true;
  try{
   let input;
   if(route.method==="POST")input=await metadata(req,parseJson,route);
   else {check(!req.body&&!req.headers.has("content-encoding")&&!req.headers.has("transfer-encoding"),"INVALID_METADATA",400);input=p==="/workshop"?query(url):Object.freeze({});}
   const value=await invoke(route.op,input,route.private?token:null);
   const body=JSON.stringify(value);
   check(typeof body==="string"&&new TextEncoder().encode(body).length<=8_000_000,"QA_RESPONSE_LIMIT",503);
   return new Response(body,{status:200,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  }catch(e){
   if(Object.hasOwn(known,e?.code))return error(known[e.code],e.code,known[e.code]===401?{"WWW-Authenticate":"Bearer"}:{});
   if(["INVALID_METADATA","INVALID_BODY_ENCODING","BODY_LIMIT","INVALID_QUERY","QA_RESPONSE_LIMIT"].includes(e?.code)&&[400,413,503].includes(e.status))return error(e.status,e.code);
   return error(503,"COMMUNITY_UNAVAILABLE");
  }finally{busy=false;}
 };
}
