import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createQaCommunityRequestDispatcher } from "./erafieldCommunityDispatch.js";
import { createQaCommunityPortal } from "../src/runtime/erafieldCommunityPortal.js";
import { CLOSED_COMMUNITY } from "./erafieldCommunityContract.js";
const root="http://127.0.0.1:4180/api/erafield/community",token="a".repeat(64);
const scenarioId="10000000-0000-0000-0000-000000000001",versionId="20000000-0000-0000-0000-000000000002",requestId="30000000-0000-0000-0000-000000000003";
const valid={requestId,scenarioId,versionId};
const make=(path,body,headers={})=>new Request(root+path,{method:body===undefined?"GET":"POST",headers:{...(body===undefined?{}:{"Content-Type":"application/json"}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
const fixture=()=>{const calls=[];const handle=createQaCommunityRequestDispatcher({parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true};}});return {calls,handle};};
test("QA native dispatch accepts exact high-level metadata only, never raw native authority",async()=>{
 const {calls,handle}=fixture(),auth={Authorization:"Bearer "+token};
 assert.equal((await handle(make("/workshop?limit=1"))).status,200);
 assert.equal(calls[0].t,null);assert.deepEqual(calls[0].input,{limit:"1"});
 for(const m of [{...valid,receipt:{}},{...valid,accountId:scenarioId},{...valid,packageBytes:1},{...valid,bundle:{}},{...valid,versionId:"x"}])assert.equal((await handle(make("/workshop/install",m,auth))).status,400);
 assert.equal((await handle(make("/cloud/restore",{requestId,revisionId:scenarioId,localScenarioId:"../x"},auth))).status,400);
 assert.equal((await handle(make("/workshop/install",valid))).status,401);
 assert.equal((await handle(make("/workshop/install",valid,{Authorization:"Bearer bad"}))).status,401);
 assert.equal((await handle(make("/workshop/install",valid,auth))).status,200);
 assert.equal(calls.length,2);assert.equal(calls[1].t,token);assert.deepEqual(calls[1].input,valid);
});
test("QA native dispatch closes unsupported routes and rejects malformed origins, queries and bodies",async()=>{
 const {calls,handle}=fixture(),auth={Authorization:"Bearer "+token};
 for(const p of ["/workshop/publish","/cloud/upload","/cloud/delete","/unknown"])assert.equal((await handle(make(p,{},auth))).status,503);
 assert.equal((await handle(make("/workshop?limit=1&limit=2"))).status,400);
 assert.equal((await handle(make("/workshop?q=%FF"))).status,400);
 assert.equal((await handle(make("/workshop/install?x=1",valid,auth))).status,400);
 assert.equal((await handle(make("/workshop/install",valid,{...auth,Origin:"https://example.invalid"}))).status,403);
 assert.equal((await handle(make("/workshop/install",valid,{...auth,Cookie:"x=y"}))).status,403);
 assert.equal((await handle(make("/workshop/install",valid,{...auth,"Content-Encoding":"gzip"}))).status,400);
 assert.equal((await handle(make("/workshop/install",valid,{...auth,"Content-Length":"1"}))).status,400);
 assert.equal((await handle(make("/workshop/install",valid,{...auth,"Content-Length":"16385"}))).status,413);
 assert.equal((await handle(make("/workshop/install",{...valid,x:"z".repeat(17000)},auth))).status,413);
 assert.equal((await handle(make("/workshop/install"))).status,405);
 assert.equal(calls.length,0);
});
test("QA native portal refuses default or forged capabilities and stale install result",async()=>{
 const closed=createQaCommunityPortal({request:async()=>Response.json(CLOSED_COMMUNITY)});
 await assert.rejects(closed.capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 await assert.rejects(closed.searchWorkshop(),{code:"QA_PORTAL_UNAVAILABLE"});
 const {handle}=fixture(),cap=await (await handle(make("/capabilities"))).json();
 const forged=structuredClone(cap);forged.operations.cloudUpload=true;
 const bad=createQaCommunityPortal({request:async()=>Response.json(forged)});
 await assert.rejects(bad.capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 const client=createQaCommunityPortal({request:async req=>new URL(req.url).pathname.endsWith("/capabilities")?Response.json(cap):Response.json({simulation:true,productionSyncVerified:false,localImportCommitted:true,localScenarioId:"workshop-"+requestId,scenarioId,versionId:scenarioId,packageSha256:"b".repeat(64),packageBytes:1,registryRecorded:true,replayed:false})});
 await client.capabilities();await assert.rejects(client.installWorkshop(valid),{code:"QA_PORTAL_RESPONSE"});
 await assert.rejects(client.installWorkshop({...valid,receipt:{}}),{code:"QA_PORTAL_METADATA"});
});
test("ordinary server never mounts synthetic dispatcher or imports QA portal",()=>{
 const source=readFileSync(new URL("./server.js",import.meta.url),"utf8");
 assert.doesNotMatch(source,/erafieldCommunityDispatch|createQaCommunityRequestDispatcher|qaNativeCommunityGateway|createQaCommunityPortal/);
 const panel=readFileSync(new URL("../src/Game/GameUI/ErafieldCommunityPanel.jsx",import.meta.url),"utf8");
 assert.doesNotMatch(panel,/createQaCommunityPortal|isolated-qa/);
});

test("optional cloud upload routes require trusted enablement and exact metadata",async()=>{
 const {handle:closed}=fixture(),auth={Authorization:"Bearer "+token};
 const m={requestId,localGameId:"local-qa-game",newCampaign:true},confirm={requestId,sha256:"a".repeat(64),acknowledge:"private-account"};
 assert.equal((await closed(make("/cloud/upload/prepare",m,auth))).status,503);
 const calls=[],handle=createQaCommunityRequestDispatcher({enableCloudUpload:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true};}});
 assert.equal((await (await handle(make("/capabilities"))).json()).operations.cloudUpload,true);
 for(const body of [{...m,newCampaign:"true"},{...m,localGameId:"../data"},{...m,bytes:1},{...m,accountId:scenarioId}])assert.equal((await handle(make("/cloud/upload/prepare",body,auth))).status,400);
 assert.equal((await handle(make("/cloud/upload/prepare",m))).status,401);
 for(const body of [{...confirm,acknowledge:"public"},{...confirm,sha256:"bad"},{...confirm,approved:true}])assert.equal((await handle(make("/cloud/upload/confirm",body,auth))).status,400);
 assert.equal((await handle(make("/cloud/upload/stop",{requestId,acknowledge:"rollback"},auth))).status,400);
 assert.equal((await handle(make("/cloud/upload/approve",confirm,auth))).status,503);
 assert.equal(calls.length,0);
 assert.equal((await handle(make("/cloud/upload/prepare",m,auth))).status,200);
 assert.equal((await handle(make("/cloud/upload/confirm",confirm,auth))).status,200);
 assert.equal((await handle(make("/cloud/upload/cancel",{requestId},auth))).status,200);
 assert.equal((await handle(make("/cloud/upload/stop",{requestId,acknowledge:"no-rollback"},auth))).status,200);
 assert.deepEqual(calls.map(x=>x.op),["cloudUploadPrepare","cloudUploadConfirm","cloudUploadCancel","cloudUploadStop"]);
 assert.ok(calls.every(x=>x.t===token));
});
test("upload portal requires explicit opt-in and rejects forged consent responses",async()=>{
 const sha256="b".repeat(64),m={requestId,localGameId:"local-game",newCampaign:true};
 const preview={schema:"erafield-qa-cloud-upload-preview/1",simulation:true,productionSyncVerified:false,audience:"private-account",...m,campaignId:scenarioId,baseRevisionId:null,scenarioId,versionId,sha256,bytes:100};
 const handle=createQaCommunityRequestDispatcher({enableCloudUpload:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async()=>({...preview,audience:"public"})});
 const request=req=>handle(new Request(req,{headers:{...Object.fromEntries(req.headers),Authorization:"Bearer "+token}}));
 const normal=createQaCommunityPortal({request});await assert.rejects(normal.capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 const client=createQaCommunityPortal({request,allowCloudUpload:true});await client.capabilities();await assert.rejects(client.prepareUpload(m),{code:"QA_PORTAL_RESPONSE"});
 await assert.rejects(client.confirmUpload({requestId,sha256,acknowledge:"public"}),{code:"QA_PORTAL_METADATA"});
});

test("optional Workshop publication is closed by default, exact public consent only",async()=>{
 const {handle:closed}=fixture(),auth={Authorization:"Bearer "+token};
 const m={requestId,reviewId:scenarioId},confirm={...m,sha256:"a".repeat(64),licenseDeclarationSha256:"b".repeat(64),licenseNoticeSha256:"c".repeat(64),acknowledge:"public-workshop"};
 assert.equal((await closed(make("/workshop/publish/reviews"))).status,503);
 const calls=[],handle=createQaCommunityRequestDispatcher({enableWorkshopPublish:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true};}});
 assert.equal((await (await handle(make("/capabilities"))).json()).operations.workshopPublish,true);
 assert.equal((await handle(make("/workshop/publish/reviews"))).status,401);
 assert.equal((await handle(make("/workshop/publish/reviews?accountId=x",undefined,auth))).status,400);
 for(const body of [{...m,bytes:1},{...m,approved:true},{...m,localScenarioId:"other"}])assert.equal((await handle(make("/workshop/publish/prepare",body,auth))).status,400);
 for(const body of [{...confirm,acknowledge:"private-account"},{...confirm,licenseNoticeSha256:"bad"},{...confirm,rightsVerified:true}])assert.equal((await handle(make("/workshop/publish/confirm",body,auth))).status,400);
 assert.equal((await handle(make("/workshop/publish/approve",confirm,auth))).status,503);
 assert.equal(calls.length,0);
 assert.equal((await handle(make("/workshop/publish/reviews",undefined,auth))).status,200);
 assert.equal((await handle(make("/workshop/publish/prepare",m,auth))).status,200);
 assert.equal((await handle(make("/workshop/publish/confirm",confirm,auth))).status,200);
 assert.equal((await handle(make("/workshop/publish/cancel",{requestId},auth))).status,200);
 assert.equal((await handle(make("/workshop/publish/stop",{requestId,acknowledge:"no-rollback"},auth))).status,200);
 assert.deepEqual(calls.map(x=>x.op),["workshopPublishList","workshopPublishPrepare","workshopPublishConfirm","workshopPublishCancel","workshopPublishStop"]);
 assert.ok(calls.every(x=>x.t===token));
});

test("creator submission routes are opt-in, exact metadata only, no approval or renderer scope",async()=>{
 const {handle:closed}=fixture(),auth={Authorization:"Bearer "+token};
 const m={requestId,localScenarioId:"native-source",sourceSnapshotSha256:"c".repeat(64),title:"QA source",categories:["historical"],tags:["qa"],author:"Fixture",credits:[{slot:"seed",rights:"unresolved",attribution:"Unknown",source:"Fixture",terms:null}],acknowledge:"author-rights-declaration"};
 assert.equal((await closed(make("/workshop/creator/prepare",m,auth))).status,503);
 const calls=[],handle=createQaCommunityRequestDispatcher({enableWorkshopPublish:true,enableCreatorSubmission:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true};}});
 assert.equal((await (await handle(make("/capabilities"))).json()).creatorSubmission,true);
 assert.equal((await handle(make("/workshop/creator/sources"))).status,401);
 assert.equal((await handle(make("/workshop/creator/recover"))).status,401);
 assert.equal((await closed(make("/workshop/creator/recover",undefined,auth))).status,503);
 for(const body of [{...m,approved:true},{...m,sourceSnapshotSha256:"bad"},{...m,nativeSourceId:scenarioId},{...m,bytes:5},{...m,credits:"none"},{...m,acknowledge:"public-workshop"}])assert.equal((await handle(make("/workshop/creator/prepare",body,auth))).status,400);
 assert.equal((await handle(make("/workshop/creator/approve",m,auth))).status,503);
 assert.equal(calls.length,0);
 assert.equal((await handle(make("/workshop/creator/prepare",m,auth))).status,200);
 assert.equal((await handle(make("/workshop/creator/confirm",{requestId,sha256:"a".repeat(64),submissionEvidenceSha256:"b".repeat(64),acknowledge:"public-workshop"},auth))).status,200);
 assert.equal((await handle(make("/workshop/creator/recover",undefined,auth))).status,200);
 assert.deepEqual(calls.map(x=>x.op),["creatorSubmissionPrepare","creatorSubmissionConfirm","creatorSubmissionRecover"]);
 const request=req=>handle(new Request(req,{headers:{...Object.fromEntries(req.headers),Authorization:"Bearer "+token}}));
 await assert.rejects(createQaCommunityPortal({request,allowWorkshopPublish:true}).capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 await createQaCommunityPortal({request,allowWorkshopPublish:true,allowCreatorSubmission:true}).capabilities();
});

test("social routes require explicit capability, current version, and private authorization",async()=>{
 const {handle:closed}=fixture(),m={scenarioId,versionId},auth={Authorization:"Bearer "+token};
 assert.equal((await closed(make("/workshop/social/creator",m))).status,503);
 const calls=[],handle=createQaCommunityRequestDispatcher({enableWorkshopSocial:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true,...m};}});
 assert.equal((await (await handle(make("/capabilities"))).json()).workshopSocial,true);
 assert.equal((await handle(make("/workshop/social/creator",m))).status,200);assert.equal(calls[0].t,null);
 for(const p of ["state","rate","bookmark"])assert.equal((await handle(make("/workshop/social/"+p,m))).status,401);
 for(const body of [{...m,stars:0},{...m,stars:6},{...m,stars:"5"},{...m,stars:5,accountId:scenarioId},{scenarioId,stars:5}])assert.equal((await handle(make("/workshop/social/rate",body,auth))).status,400);
 assert.equal((await handle(make("/workshop/social/bookmark",{...m,enabled:1},auth))).status,400);
 assert.equal((await handle(make("/workshop/social/bookmarks"))).status,401);
 assert.equal((await handle(make("/workshop/social/rate",{...m,stars:5},auth))).status,200);
 assert.equal((await handle(make("/workshop/social/bookmark",{...m,enabled:true},auth))).status,200);
 assert.equal((await handle(make("/workshop/social/bookmarks",undefined,auth))).status,200);
 assert.deepEqual(calls.map(x=>x.op),["socialCreator","socialRate","socialBookmark","socialBookmarks"]);
 const request=req=>handle(new Request(req,{headers:{...Object.fromEntries(req.headers),...auth}}));
 await assert.rejects(createQaCommunityPortal({request}).capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 const client=createQaCommunityPortal({request,allowWorkshopSocial:true});await client.capabilities();await client.loadCreator(m);await client.rateScenario({...m,stars:4});
 await assert.rejects(client.rateScenario({...m,stars:9}),{code:"QA_PORTAL_METADATA"});
});

test("written reviews require a separate explicit opt-in; no moderation or actor authority in player routes",async()=>{
 const m={scenarioId,versionId},auth={Authorization:"Bearer "+token},body={requestId,...m,expectedRevisionId:null,body:"Synthetic review"};
 const {handle:closed}=fixture();assert.equal((await closed(make("/workshop/reviews/list",m))).status,503);
 assert.throws(()=>createQaCommunityRequestDispatcher({enableWorkshopReviews:true,parseJson:JSON.parse,invoke:async()=>({})}),{code:"INVALID_QA_ADAPTER"});
 const calls=[],handle=createQaCommunityRequestDispatcher({enableWorkshopSocial:true,enableWorkshopReviews:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return {simulation:true};}});
 assert.equal((await (await handle(make("/capabilities"))).json()).workshopReviews,true);
 assert.equal((await handle(make("/workshop/reviews/list",m))).status,200);assert.equal(calls[0].t,null);
 assert.equal((await handle(make("/workshop/reviews/own",{scenarioId}))).status,401);
 assert.equal((await handle(make("/workshop/reviews/write",body))).status,401);
 for(const x of [{...body,actorId:scenarioId},{...body,expectedRevisionId:"bad"},{...body,body:"x".repeat(2001)},{...body,body:{html:"x"}}])assert.equal((await handle(make("/workshop/reviews/write",x,auth))).status,400);
 assert.equal((await handle(make("/workshop/reviews/write",body,auth))).status,200);
 assert.equal((await handle(make("/workshop/reviews/report",{requestId,...m,revisionId:requestId,category:"unknown",explanation:"x"},auth))).status,400);
 assert.equal((await handle(make("/workshop/reviews/report",{requestId,...m,revisionId:requestId,category:"content",explanation:"x"},auth))).status,200);
 assert.equal((await handle(make("/workshop/reviews/moderation/decide",{},auth))).status,503);
 assert.deepEqual(calls.map(x=>x.op),["reviewList","reviewWrite","reviewReport"]);
 const request=req=>handle(new Request(req,{headers:{...Object.fromEntries(req.headers),...auth}}));
 await assert.rejects(createQaCommunityPortal({request,allowWorkshopSocial:true}).capabilities(),{code:"QA_PORTAL_UNAVAILABLE"});
 const client=createQaCommunityPortal({request,allowWorkshopSocial:true,allowWorkshopReviews:true});await client.capabilities();await client.listWrittenReviews(m);await client.writeReview(body);
 await assert.rejects(client.writeReview({...body,expectedRevisionId:"bad"}),{code:"QA_PORTAL_METADATA"});
});

test("cloud recovery route is opt-in, read-only, scoped and rejects malformed projections",async()=>{
 const auth={Authorization:"Bearer "+token},path="/cloud/upload/recover",{handle:closed}=fixture();
 assert.equal((await closed(make(path,undefined,auth))).status,503);
 let response={simulation:true,pending:null};const calls=[],handle=createQaCommunityRequestDispatcher({enableCloudUpload:true,parseJson:b=>JSON.parse(new TextDecoder().decode(b)),invoke:async(op,input,t)=>{calls.push({op,input,t});return response;}});
 assert.equal((await handle(make(path))).status,401);assert.equal((await handle(make(path+"?accountId="+scenarioId,undefined,auth))).status,400);assert.equal((await handle(make(path,{requestId},auth))).status,405);assert.equal(calls.length,0);
 const portal=createQaCommunityPortal({request:req=>handle(new Request(req,{headers:{...Object.fromEntries(req.headers),...auth}})),allowCloudUpload:true});await portal.capabilities();
 assert.deepEqual(await portal.recoverUpload(),response);assert.deepEqual(calls,[{op:"cloudUploadRecover",input:{},t:token}]);
 response={simulation:true,pending:null,packageBytes:"forged"};await assert.rejects(portal.recoverUpload(),{code:"QA_PORTAL_RESPONSE"});
});
