import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createCommunityWorkbench,localCandidates } from "./erafieldCommunityWorkbench.js";
const scenarioId=randomUUID(),versionId=randomUUID(),campaignId=randomUUID(),head=randomUUID(),alternate=randomUUID();
const row={scenarioId,versionId,title:"QA scenario",creatorUsername:"QA creator",ordinal:1,packageBytes:200,ratingCount:0,averageRating:null,categories:["historical"],tags:["qa"]};
const revisions=[head,alternate].map(revisionId=>({campaignId,revisionId,baseRevisionId:null,scenarioId,scenarioVersionId:versionId,bytes:100,sha256:"a".repeat(64)}));
const cloud={simulation:true,quotaBytes:50_000_000,chargedBytes:200,campaigns:[{campaignId,headRevisionId:head}],revisions,localScenarioCandidates:[{localScenarioId:"workshop-copy",scenarioId,versionId},{localScenarioId:"wrong-copy",scenarioId,versionId:randomUUID()}]};
const cap={mode:"isolated-qa",productionReady:false,operations:{workshopBrowse:true,workshopInstall:true,cloudList:true,cloudRestore:true,cloudResolve:true,workshopPublish:false,cloudUpload:false}};
const receipt=(m,complete=true)=>({simulation:true,productionSyncVerified:false,localImportCommitted:true,localScenarioId:"workshop-"+m.requestId,scenarioId:m.scenarioId,versionId:m.versionId,registryRecorded:complete,localError:"QA_SYNC_BUSY"});
const setup=(over={})=>createCommunityWorkbench({portal:{capabilities:async()=>cap,searchWorkshop:async()=>[row],listSaves:async()=>cloud,installWorkshop:async m=>receipt(m),restoreSave:async m=>({simulation:true,productionSyncVerified:false,localImportCommitted:true,localGameId:"cloud-"+m.requestId,revisionId:m.revisionId,registryRecorded:true}),resolveSave:async m=>({simulation:true,campaignId:m.campaignId,selectedRevisionId:m.selectedRevision}),...over},requestId:randomUUID});
test("workbench closes unaccepted capabilities and rejects invalid catalogue records",async()=>{
 const closed=setup({capabilities:async()=>({...cap,productionReady:true})});assert.equal(await closed.connect(),false);assert.equal(closed.getSnapshot().phase,"unavailable");await assert.rejects(closed.search(),{code:"QA_PORTAL_UNAVAILABLE"});
 const invalid=setup({searchWorkshop:async()=>[row,row]});assert.equal(await invalid.connect(),true);assert.equal(await invalid.search(),false);assert.equal(invalid.getSnapshot().workshop,null);
 const c=setup();await c.connect();await c.search({q:"test",sort:"updated",category:"historical"});assert.deepEqual(c.getSnapshot().workshopQuery,{q:"test",sort:"updated",category:"historical",limit:24});assert.ok(Object.isFrozen(c.getSnapshot().workshop[0]));
 assert.throws(()=>c.proposeInstall(scenarioId,randomUUID()),{code:"COMMUNITY_VIEW_INVALID"});
});
test("workbench requires confirmation and retries partial import using the exact same request",async()=>{
 const calls=[];const c=setup({installWorkshop:async m=>{calls.push({...m});if(calls.length===2)throw Error("transport lost");return receipt(m,calls.length===3);}});
 await c.connect();await c.search();c.proposeInstall(scenarioId,versionId);assert.equal(calls.length,0);c.cancel();assert.equal(calls.length,0);
 c.proposeInstall(scenarioId,versionId);const intent=c.getSnapshot().intent;assert.ok(Object.isFrozen(intent.input));await c.confirm();assert.equal(c.getSnapshot().result.status,"partial");const localId=c.getSnapshot().result.localId;
 assert.equal(await c.retry(),false);assert.equal(c.getSnapshot().result.status,"partial");assert.equal(c.getSnapshot().result.localId,localId);await c.retry();assert.equal(c.getSnapshot().result.status,"complete");assert.equal(c.getSnapshot().intent,null);assert.deepEqual(calls,[intent.input,intent.input,intent.input]);
});
test("workbench binds restore and head changes to observed exact identities",async()=>{
 const calls=[];const c=setup({restoreSave:async m=>{calls.push(m);return {simulation:true,productionSyncVerified:false,localImportCommitted:true,localGameId:"cloud-"+m.requestId,revisionId:m.revisionId,registryRecorded:true};},resolveSave:async m=>{calls.push(m);return {simulation:true,campaignId:m.campaignId,selectedRevisionId:m.selectedRevision};}});
 await c.connect();await c.refreshCloud();assert.equal(localCandidates(c.getSnapshot().cloud,revisions[0]).length,1);assert.throws(()=>c.proposeRestore(head,"wrong-copy"),{code:"COMMUNITY_VIEW_INVALID"});
 c.proposeRestore(head,"workshop-copy");await c.confirm();assert.equal(c.getSnapshot().result.status,"complete");assert.equal(c.getSnapshot().cloud,null);assert.deepEqual(calls[0],{requestId:calls[0].requestId,revisionId:head,localScenarioId:"workshop-copy"});
 await c.refreshCloud();assert.throws(()=>c.proposeHead(campaignId,head),{code:"COMMUNITY_VIEW_INVALID"});c.proposeHead(campaignId,alternate);await c.confirm();assert.deepEqual(calls[1],{requestId:calls[1].requestId,campaignId,expectedHead:head,alternateRevision:alternate,selectedRevision:alternate});assert.equal(c.getSnapshot().result.revisionId,alternate);
});
test("workbench authorization loss clears private listing and blocks retry until rechecked",async()=>{
 let denied=false;const c=setup({listSaves:async()=>{if(denied)throw Object.assign(Error("expired"),{code:"SESSION_INVALID",status:401});return cloud;},installWorkshop:async()=>{denied=true;throw Object.assign(Error("expired"),{code:"SESSION_INVALID",status:401});}});
 await c.connect();await c.search();await c.refreshCloud();c.proposeInstall(scenarioId,versionId);const m=c.getSnapshot().intent.input;
 assert.equal(await c.confirm(),false);assert.equal(c.getSnapshot().privateBlocked,true);assert.equal(c.getSnapshot().cloud,null);await assert.rejects(c.retry(),{code:"SESSION_INVALID"});assert.equal(await c.refreshCloud(),false);
 denied=false;assert.equal(await c.refreshCloud(),true);assert.equal(c.getSnapshot().privateBlocked,false);assert.deepEqual(c.getSnapshot().intent.input,m);c.stopRetrying();assert.equal(c.getSnapshot().result.status,"abandoned");c.dispose();assert.equal(c.getSnapshot().cloud,null);
});
test("workbench rejects inconsistent cloud lists and duplicate concurrent operations",async()=>{
 const inconsistent=setup({listSaves:async()=>({...cloud,chargedBytes:1})});await inconsistent.connect();assert.equal(await inconsistent.refreshCloud(),false);assert.equal(inconsistent.getSnapshot().cloud,null);
 let release;const c=setup({searchWorkshop:()=>new Promise(resolve=>{release=resolve;})});await c.connect();const running=c.search();await assert.rejects(c.search(),{code:"QA_PORTAL_BUSY"});release([row]);assert.equal(await running,true);assert.equal(c.getSnapshot().busy,null);
});

const candidate={localGameId:"local-game",name:"QA local campaign",localScenarioId:"workshop-copy",scenarioId,versionId,campaignId,baseRevisionId:head,newCampaign:false};
const previewOf=m=>({schema:"erafield-qa-cloud-upload-preview/1",simulation:true,productionSyncVerified:false,audience:"private-account",...m,campaignId,baseRevisionId:head,scenarioId,versionId,sha256:"c".repeat(64),bytes:250});
const uploadSetup=(over={})=>setup({capabilities:async()=>({...cap,operations:{...cap.operations,cloudUpload:true}}),listSaves:async()=>({...cloud,uploadCandidates:[candidate]}),prepareUpload:async m=>previewOf(m),confirmUpload:async m=>({simulation:true,productionSyncVerified:false,remoteAccepted:true,requestId:m.requestId,sha256:m.sha256,revisionId:alternate,outcome:"conflict",registryRecorded:true}),cancelUpload:async m=>({simulation:true,...m,cancelled:true}),stopUpload:async m=>({simulation:true,requestId:m.requestId,retriesStopped:true,remoteAccepted:null,revisionId:null,rollbackPerformed:false}),...over});
test("upload preview and confirmation are distinct, exact consent survives uncertain response",async()=>{
 const calls=[];const c=uploadSetup({confirmUpload:async m=>{calls.push(m);if(calls.length===1)throw Object.assign(Error("not approved"),{code:"QA_SYNTHETIC_SAVE_NOT_APPROVED",status:409});return {simulation:true,productionSyncVerified:false,remoteAccepted:true,requestId:m.requestId,sha256:m.sha256,revisionId:alternate,outcome:"conflict",registryRecorded:true};}});
 await c.connect();await c.refreshCloud();await c.proposeUpload(candidate.localGameId);const i=c.getSnapshot().intent;
 assert.equal(i.phase,"confirm");assert.equal(i.preview.audience,"private-account");assert.equal(calls.length,0);
 assert.equal(await c.confirm(),false);assert.equal(c.getSnapshot().privateBlocked,false);assert.equal(c.getSnapshot().intent.phase,"uncertain");
 assert.equal(await c.retry(),true);assert.deepEqual(calls,[{requestId:i.input.requestId,sha256:i.preview.sha256,acknowledge:"private-account"},{requestId:i.input.requestId,sha256:i.preview.sha256,acknowledge:"private-account"}]);assert.equal(c.getSnapshot().result.outcome,"conflict");
});
test("lost preview and cancel replies do not cause an upload or replacement operation",async()=>{
 const prepares=[],cancels=[];const c=uploadSetup({prepareUpload:async m=>{prepares.push(m);if(prepares.length===1)throw Error("lost");return previewOf(m);},cancelUpload:async m=>{cancels.push(m);if(cancels.length===1)throw Error("lost");return {simulation:true,...m,cancelled:true};}});
 await c.connect();await c.refreshCloud();assert.equal(await c.proposeUpload(candidate.localGameId),false);assert.equal(c.getSnapshot().intent.phase,"prepare-uncertain");
 await assert.rejects(c.confirm(),{code:"COMMUNITY_VIEW_INVALID"});
 assert.equal(await c.retry(),true);assert.deepEqual(prepares,[prepares[0],prepares[0]]);assert.equal(await c.cancel(),false);assert.equal(c.getSnapshot().intent.phase,"cancel-uncertain");
 await assert.rejects(c.confirm(),{code:"COMMUNITY_VIEW_INVALID"});assert.equal(await c.retry(),true);assert.deepEqual(cancels,[cancels[0],cancels[0]]);assert.equal(c.getSnapshot().result.status,"cancelled");
});
test("upload blocks mismatched branch preview and preserves known remote acceptance on failed stop",async()=>{
 const bad=uploadSetup({prepareUpload:async m=>({...previewOf(m),baseRevisionId:alternate})});await bad.connect();await bad.refreshCloud();assert.equal(await bad.proposeUpload(candidate.localGameId),false);assert.equal(bad.getSnapshot().intent.phase,"prepare-uncertain");await bad.cancel();
 let attempts=0;const c=uploadSetup({confirmUpload:async m=>({simulation:true,productionSyncVerified:false,remoteAccepted:true,requestId:m.requestId,sha256:m.sha256,revisionId:alternate,outcome:"conflict",registryRecorded:false,localError:"QA_NATIVE_LOCAL_GAME_CHANGED"}),stopUpload:async m=>{if(++attempts===1)throw Error("lost");return {simulation:true,requestId:m.requestId,retriesStopped:true,remoteAccepted:true,revisionId:alternate,rollbackPerformed:false};}});
 await c.connect();await c.refreshCloud();await c.proposeUpload(candidate.localGameId);await c.confirm();assert.equal(c.getSnapshot().result.status,"partial");
 assert.equal(await c.stopRetrying(),false);assert.equal(c.getSnapshot().result.revisionId,alternate);assert.equal(c.getSnapshot().intent.phase,"stop-uncertain");assert.equal(await c.retry(),true);assert.equal(c.getSnapshot().result.status,"abandoned");assert.equal(c.getSnapshot().result.revisionId,alternate);
});

const review={reviewId:randomUUID(),localScenarioId:"native-source",title:"A reviewed scenario",categories:["historical"],tags:["qa"],scenarioId,expectedVersionId:versionId,packageBytes:250,sha256:"a".repeat(64),licenseDeclarationSha256:"b".repeat(64),licenseNoticeSha256:"c".repeat(64),reviewEvidenceSha256:"d".repeat(64)};
const publicationList={simulation:true,rightsVerified:false,items:[review]};
const pubPreview=m=>({...review,schema:"erafield-qa-workshop-publication-preview/1",simulation:true,productionAdmissionAllowed:false,rightsVerified:false,audience:"public-workshop",requestId:m.requestId,localProjectionSha256:"e".repeat(64),license:{id:"CC-BY-4.0",name:"Synthetic fixture",url:"https://example.invalid",notice:"Synthetic only"},notice:"Preserve this exact notice.\r\n"});
const pubReceipt=m=>({simulation:true,productionAdmissionAllowed:false,publicQaAccepted:true,requestId:m.requestId,reviewId:m.reviewId,scenarioId,versionId:alternate,sha256:m.sha256,bytes:250,licenseDeclarationSha256:m.licenseDeclarationSha256,licenseNoticeSha256:m.licenseNoticeSha256});
const publishSetup=(over={})=>setup({capabilities:async()=>({...cap,operations:{...cap.operations,workshopPublish:true}}),listReviewed:async()=>publicationList,preparePublication:async m=>pubPreview(m),confirmPublication:async m=>pubReceipt(m),cancelPublication:async m=>({simulation:true,...m,cancelled:true}),stopPublication:async m=>({simulation:true,requestId:m.requestId,retriesStopped:true,publicQaAccepted:null,scenarioId:null,versionId:null,rollbackPerformed:false}),...over});
test("publication controller confirms exact reviewed package and public audience, not raw authority",async()=>{
 const calls=[];const c=publishSetup({confirmPublication:async m=>{calls.push({...m});if(calls.length===1)throw Error("lost");return pubReceipt(m);}});
 assert.equal(await c.connect(),true);assert.equal(await c.refreshReviewed(),true);assert.equal(await c.proposePublication(review.reviewId),true);const i=c.getSnapshot().intent;
 assert.equal(i.preview.notice,"Preserve this exact notice.\r\n");assert.equal(i.phase,"confirm");assert.equal(calls.length,0);
 assert.equal(await c.confirm(),false);assert.equal(c.getSnapshot().intent.phase,"uncertain");assert.equal(await c.retry(),true);
 assert.deepEqual(calls,[{...i.input,sha256:review.sha256,licenseDeclarationSha256:review.licenseDeclarationSha256,licenseNoticeSha256:review.licenseNoticeSha256,acknowledge:"public-workshop"},{...i.input,sha256:review.sha256,licenseDeclarationSha256:review.licenseDeclarationSha256,licenseNoticeSha256:review.licenseNoticeSha256,acknowledge:"public-workshop"}]);assert.equal(c.getSnapshot().result.updated,true);assert.equal(c.getSnapshot().reviews,null);
});
test("publication controller rejects mismatched review and recovers cancellation without publication",async()=>{
 let cancelCalls=0;const c=publishSetup({preparePublication:async m=>({...pubPreview(m),licenseNoticeSha256:"0".repeat(64)}),cancelPublication:async m=>{if(++cancelCalls===1)throw Error("lost");return {simulation:true,...m,cancelled:true};}});
 await c.connect();await c.refreshReviewed();assert.equal(await c.proposePublication(review.reviewId),false);assert.equal(c.getSnapshot().intent.phase,"prepare-uncertain");
 await assert.rejects(c.confirm(),{code:"COMMUNITY_VIEW_INVALID"});assert.equal(await c.cancel(),false);assert.equal(c.getSnapshot().intent.phase,"cancel-uncertain");assert.equal(await c.retry(),true);assert.equal(c.getSnapshot().result.status,"cancelled");
});
test("publication controller rejects unchanged update pointer and clears private review list on denial",async()=>{
 const c=publishSetup({confirmPublication:async m=>({...pubReceipt(m),versionId})});await c.connect();await c.refreshReviewed();await c.proposePublication(review.reviewId);assert.equal(await c.confirm(),false);assert.equal(c.getSnapshot().intent.phase,"uncertain");
 const d=publishSetup({confirmPublication:async()=>{throw Object.assign(Error("revoked"),{status:401,code:"SESSION_INVALID"});}});await d.connect();await d.refreshReviewed();await d.proposePublication(review.reviewId);assert.equal(await d.confirm(),false);assert.equal(d.getSnapshot().privateBlocked,true);assert.equal(d.getSnapshot().reviews,null);await assert.rejects(d.retry(),{code:"SESSION_INVALID"});
});

test("discovery preserves genuine curated order and exact featured-only install identity",async()=>{
 const other={...row,scenarioId:randomUUID(),versionId:randomUUID(),title:"Featured world",featuredSlot:2,verifiedDownloadAccounts:12};
 const first={...row,featuredSlot:1,verifiedDownloadAccounts:3};
 const calls=[];const c=setup({discoverWorkshop:async()=>({items:[],featured:[other,first]}),installWorkshop:async m=>{calls.push(m);return receipt(m);}});
 await c.connect();assert.equal(await c.search(),true);assert.deepEqual(c.getSnapshot().featured.map(x=>x.title),[row.title,other.title]);
 assert.equal(c.getSnapshot().featured[1].verifiedDownloadAccounts,12);assert.equal(c.getSnapshot().workshop.length,0);
 c.proposeInstall(other.scenarioId,other.versionId);assert.equal(calls.length,0);assert.equal(c.getSnapshot().intent.label,"Featured world / version 1");
 await c.confirm();assert.equal(calls[0].scenarioId,other.scenarioId);assert.equal(calls[0].versionId,other.versionId);
});
test("discovery rejects duplicated or malformed featured slots, never retains stale selection",async()=>{
 const feature={...row,featuredSlot:1,verifiedDownloadAccounts:0};let response={items:[row],featured:[feature]};
 const c=setup({discoverWorkshop:async()=>response});await c.connect();await c.search();assert.equal(c.getSnapshot().featured.length,1);
 response={items:[row],featured:[feature,{...feature,scenarioId:randomUUID()}]};assert.equal(await c.search(),false);assert.equal(c.getSnapshot().featured.length,0);assert.equal(c.getSnapshot().workshop,null);
 assert.throws(()=>c.proposeInstall(scenarioId,versionId),{code:"COMMUNITY_VIEW_INVALID"});
 response={items:[{...row,verifiedDownloadAccounts:-1}],featured:[]};assert.equal(await c.search(),false);
});

import {createHash} from "node:crypto";
import {communityLibraryStatus} from "./erafieldCommunityWorkbench.js";
const coverBase64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC3sAAAAASUVORK5CYII=";
const coverBytes=Buffer.from(coverBase64,"base64"),cover={sha256:createHash("sha256").update(coverBytes).digest("hex"),bytes:coverBytes.length,width:1,height:1,base64:coverBase64,attribution:"Synthetic fixture",source:"Local original",license:"CC BY 4.0"};
test("discovery: real package presentation is bounded, date uses native BCE normalization and cover identity is checked",async()=>{
 const presentation={description:"Two lines\nSecond line.",startDate:"218-3-1 BCE",cover};
 let items=[{...row,presentation}];const c=setup({searchWorkshop:async()=>items});await c.connect();
 assert.equal(await c.search(),true);assert.equal(c.getSnapshot().workshop[0].presentation.startDate,"-0218-03-01");assert.deepEqual(c.getSnapshot().workshop[0].presentation.cover,cover);
 items=[{...row,presentation:{...presentation,cover:{...cover,sha256:"a".repeat(64)}}}];assert.equal(await c.search(),false);assert.equal(c.getSnapshot().workshop,null);
 items=[{...row,presentation:{...presentation,cover:{...cover,base64:"https://example.invalid/cover.png"}}}];assert.equal(await c.search(),false);
 items=[{...row,presentation:{...presentation,cover:null,startDate:"0000-01-01"}}];assert.equal(await c.search(),true);assert.equal(c.getSnapshot().workshop[0].presentation.startDate,null);
 items=[{...row,presentation:{...presentation,description:"x".repeat(4001)}}];assert.equal(await c.search(),false);
});
test("private library links are exact observed identities, never asserted from public catalogue or on access loss",async()=>{
 const links=[{scenarioId,versionId}];let response={...cloud,libraryLinks:links},revoked=false;
 const c=setup({listSaves:async()=>{if(revoked)throw Object.assign(Error("expired"),{code:"SESSION_INVALID",status:401});return response;}});
 await c.connect();await c.search();assert.equal(communityLibraryStatus(c.getSnapshot(),row),null);
 assert.equal(await c.refreshCloud(),true);assert.equal(communityLibraryStatus(c.getSnapshot(),row),"linked");
 assert.equal(communityLibraryStatus(c.getSnapshot(),{...row,versionId:randomUUID()}),"different-version");
 assert.equal(communityLibraryStatus(c.getSnapshot(),{...row,scenarioId:randomUUID()}),"not-linked");
 response={...cloud,libraryLinks:[...links,...links]};assert.equal(await c.refreshCloud(),false);assert.equal(communityLibraryStatus(c.getSnapshot(),row),null);
 response={...cloud,libraryLinks:links};assert.equal(await c.refreshCloud(),true);revoked=true;assert.equal(await c.refreshCloud(),false);assert.equal(communityLibraryStatus(c.getSnapshot(),row),null);
});

test("publication reconnect uses exact persisted operation reference rather than a new request ID",async()=>{
 const recoveryRequestId=randomUUID(),calls=[],stops=[];
 const c=publishSetup({listReviewed:async()=>({...publicationList,items:[{...review,recoveryRequestId}]}),preparePublication:async m=>{calls.push(m);return pubPreview(m);},confirmPublication:async m=>{calls.push(m);return pubReceipt(m);}});
 await c.connect();assert.equal(await c.refreshReviewed(),true);assert.equal(await c.proposePublication(review.reviewId),true);assert.equal(c.getSnapshot().intent.input.requestId,recoveryRequestId);
 assert.equal(await c.confirm(),true);assert.equal(calls.length,2);assert.ok(calls.every(m=>m.requestId===recoveryRequestId));assert.equal(c.getSnapshot().result.status,"complete");
 const d=publishSetup({listReviewed:async()=>({...publicationList,items:[{...review,recoveryRequestId}]}),stopPublication:async m=>{stops.push(m);return {simulation:true,requestId:m.requestId,retriesStopped:true,publicQaAccepted:true,scenarioId,versionId:alternate,rollbackPerformed:false};}});
 await d.connect();await d.refreshReviewed();await d.proposePublication(review.reviewId);assert.equal(await d.stopRetrying(),true);assert.equal(stops[0].requestId,recoveryRequestId);assert.equal(d.getSnapshot().result.publicQaAccepted,true);
 const invalid=publishSetup({listReviewed:async()=>({...publicationList,items:[{...review,recoveryRequestId:"not-a-uuid"}]})});await invalid.connect();assert.equal(await invalid.refreshReviewed(),false);assert.equal(invalid.getSnapshot().reviews,null);
});

test("creator collection is independent of reviewed packages and private data is cleared on invalid or revoked access",async()=>{
 const creation={localScenarioId:"native-source",scenarioId,versionId,title:"An existing scenario",ordinal:1,packageBytes:250,status:"published",pending:false,metrics:{ratingCount:1,averageRating:4,verifiedDownloadAccounts:1},localAvailable:true};
 let response={simulation:true,rightsVerified:false,items:[],creations:[creation]},revoked=false;
 const c=publishSetup({listReviewed:async()=>{if(revoked)throw Object.assign(Error("expired"),{code:"SESSION_INVALID",status:401});return response;}});
 await c.connect();assert.equal(await c.refreshReviewed(),true);assert.deepEqual(c.getSnapshot().reviews,[]);assert.deepEqual(c.getSnapshot().creations,[creation]);assert.ok(Object.isFrozen(c.getSnapshot().creations[0].metrics));
 response={...response,creations:[{...creation,status:"unavailable"}]};assert.equal(await c.refreshReviewed(),false);assert.equal(c.getSnapshot().creations,null);
 response={...response,creations:[creation,creation]};assert.equal(await c.refreshReviewed(),false);
 response={...response,creations:[{...creation,status:"draft",versionId:null,ordinal:null,metrics:null,pending:true}]};assert.equal(await c.refreshReviewed(),true);assert.equal(c.getSnapshot().creations[0].status,"draft");
 revoked=true;assert.equal(await c.refreshReviewed(),false);assert.equal(c.getSnapshot().privateBlocked,true);assert.equal(c.getSnapshot().creations,null);
});

import {creatorSubmissionInput,creatorSubmissionPreview} from "./erafieldCreatorSubmission.js";
const sourceDescription={simulation:true,rightsVerified:false,localScenarioId:"native-source",sourceSnapshotSha256:"c".repeat(64),title:"A native scenario",description:"A local description",creditSlots:["seed","regionsGeojson"],scenarioId:null,expectedVersionId:null};
const submissionFields={title:"A Workshop listing",categories:["historical"],tags:["qa"],author:"Synthetic creator",credits:[{slot:"seed",rights:"third-party",attribution:"Fixture",source:"Local synthetic seed",terms:"Fixture terms"},{slot:"regionsGeojson",rights:"own",attribution:"Synthetic creator",source:"Own drawing",terms:null}],acknowledge:"author-rights-declaration"};
const subPreview=m=>({schema:"erafield-qa-creator-submission-preview/1",simulation:true,productionAdmissionAllowed:false,rightsVerified:false,requestId:m.requestId,localScenarioId:m.localScenarioId,title:m.title,categories:m.categories,tags:m.tags,scenarioId:null,expectedVersionId:null,sha256:"a".repeat(64),bytes:250,license:{id:"CC-BY-4.0",name:"Creative Commons Attribution 4.0 International",url:"https://creativecommons.org/licenses/by/4.0/",notice:"The creator licenses only contributions they have authority to license under CC BY 4.0. Third-party content retains its own terms."},notice:"Exact synthetic notice",submissionEvidenceSha256:"b".repeat(64),held:m.credits.some(x=>x.rights==="unresolved"),creditSlots:sourceDescription.creditSlots});
const submissionSetup=(over={})=>publishSetup({recoverSubmission:async()=>({simulation:true,pending:null}),capabilities:async()=>({...cap,operations:{...cap.operations,workshopPublish:true},creatorSubmission:true}),listCreatorSources:async()=>({simulation:true,rightsVerified:false,sources:[{localScenarioId:sourceDescription.localScenarioId,title:sourceDescription.title,status:"candidate"}]}),describeCreatorSource:async()=>sourceDescription,prepareSubmission:async m=>subPreview(m),confirmSubmission:async m=>({simulation:true,productionAdmissionAllowed:false,requestId:m.requestId,scenarioId,versionId,sha256:m.sha256,bytes:250,submissionEvidenceSha256:m.submissionEvidenceSha256}),cancelSubmission:async m=>({simulation:true,...m,cancelled:true}),stopSubmission:async m=>({simulation:true,requestId:m.requestId,retriesStopped:true,publicQaAccepted:null,scenarioId:null,versionId:null,rollbackPerformed:false}),...over});
test("creator wizard: actual source selection, exact declaration and explicit confirmation; same consent on retry",async()=>{
 const calls=[];const c=submissionSetup({confirmSubmission:async m=>{calls.push(m);if(calls.length===1)throw Error("lost");return {simulation:true,productionAdmissionAllowed:false,requestId:m.requestId,scenarioId,versionId,sha256:m.sha256,bytes:250,submissionEvidenceSha256:m.submissionEvidenceSha256};}});
 assert.equal(await c.connect(),true);assert.equal(c.getSnapshot().submissionEnabled,true);assert.equal(await c.refreshCreatorSources(),true);assert.equal(await c.chooseCreatorSource("native-source"),true);
 assert.equal(await c.proposeSubmission(submissionFields),true);assert.equal(c.getSnapshot().intent.phase,"confirm");assert.equal(calls.length,0);
 assert.equal(await c.confirm(),false);assert.equal(await c.retry(),true);assert.deepEqual(calls[0],calls[1]);assert.equal(c.getSnapshot().result.kind,"submission");assert.equal(c.getSnapshot().result.status,"complete");
});
test("creator wizard rejects forged identity or approval, incomplete credits, changed pointer and clears private data",async()=>{
 const m={...submissionFields,requestId:randomUUID(),localScenarioId:"native-source",sourceSnapshotSha256:sourceDescription.sourceSnapshotSha256};
 assert.equal(creatorSubmissionInput({...m,approved:true},sourceDescription),null);
 assert.equal(creatorSubmissionInput({...m,credits:m.credits.slice(0,1)},sourceDescription),null);
 assert.equal(creatorSubmissionInput({...m,credits:[{...m.credits[0],rights:"own",terms:null},m.credits[1]]},sourceDescription),null);
 const p=subPreview(m);assert.equal(creatorSubmissionPreview({...p,rightsVerified:true},m,sourceDescription),null);
 assert.equal(creatorSubmissionPreview({...p,scenarioId,expectedVersionId:versionId},m,sourceDescription),null);
 const c=submissionSetup({describeCreatorSource:async()=>{throw Object.assign(Error("revoked"),{code:"SESSION_INVALID",status:401});}});
 await c.connect();await c.refreshCreatorSources();assert.equal(await c.chooseCreatorSource("native-source"),false);assert.equal(c.getSnapshot().submissionSources,null);assert.equal(c.getSnapshot().submissionSource,null);assert.equal(c.getSnapshot().privateBlocked,true);
});

test("creator recovery restores exact prepared or confirmed intent; never automatically confirms",async()=>{
 const m={...submissionFields,requestId:randomUUID(),localScenarioId:"native-source",sourceSnapshotSha256:sourceDescription.sourceSnapshotSha256};
 const preview=subPreview(m),calls=[];let phase="prepared";
 const receipt={simulation:true,productionAdmissionAllowed:false,requestId:m.requestId,scenarioId,versionId,sha256:preview.sha256,bytes:preview.bytes,submissionEvidenceSha256:preview.submissionEvidenceSha256};
 const build=()=>submissionSetup({recoverSubmission:async()=>({simulation:true,pending:{phase,request:m,preview,...(phase==="accepted"?{receipt}:{})}}),confirmSubmission:async input=>{calls.push(input);return receipt;}});
 const a=build();await a.connect();assert.equal(await a.recoverSubmission(),true);assert.equal(a.getSnapshot().intent.phase,"confirm");assert.equal(a.getSnapshot().intent.recovered,true);assert.equal(calls.length,0);a.dispose();
 phase="confirmed";const b=build();await b.connect();assert.equal(await b.recoverSubmission(),true);assert.equal(b.getSnapshot().intent.phase,"uncertain");assert.equal(calls.length,0);assert.equal(await b.retry(),true);assert.deepEqual(calls,[{requestId:m.requestId,sha256:preview.sha256,submissionEvidenceSha256:preview.submissionEvidenceSha256,acknowledge:"public-workshop"}]);b.dispose();
 phase="accepted";const c=build();await c.connect();assert.equal(await c.recoverSubmission(),true);assert.equal(c.getSnapshot().result.status,"complete");assert.equal(c.getSnapshot().intent,null);assert.equal(calls.length,1);
});
test("creator recovery rejects altered consent, held confirmation and stale source fingerprint",async()=>{
 const m={...submissionFields,requestId:randomUUID(),localScenarioId:"native-source",sourceSnapshotSha256:sourceDescription.sourceSnapshotSha256};
 assert.equal(creatorSubmissionInput({...m,sourceSnapshotSha256:"f".repeat(64)},sourceDescription),null);
 const p=subPreview(m),c=submissionSetup({recoverSubmission:async()=>({simulation:true,pending:{phase:"confirmed",request:m,preview:{...p,held:true}}})});
 await c.connect();assert.equal(await c.recoverSubmission(),false);assert.equal(c.getSnapshot().intent,null);
 const d=submissionSetup({recoverSubmission:async()=>{throw Object.assign(Error("revoked"),{code:"SESSION_INVALID",status:401});}});
 await d.connect();await d.refreshCreatorSources();assert.equal(await d.recoverSubmission(),false);assert.equal(d.getSnapshot().submissionSources,null);assert.equal(d.getSnapshot().privateBlocked,true);
});

const socialMetrics={ratingCount:1,averageRating:4,verifiedDownloadAccounts:2};
const socialRecord=(m,over={})=>({simulation:true,scenarioId:m.scenarioId,versionId:m.versionId,ownRating:4,bookmarked:false,canRate:true,metrics:socialMetrics,...over});
const socialRow={...row,creatorUsername:"QA_Creator",...socialMetrics};
const socialSetup=(over={})=>setup({capabilities:async()=>({...cap,workshopSocial:true}),searchWorkshop:async()=>[socialRow],loadSocial:async m=>socialRecord(m),rateScenario:async m=>socialRecord(m,{ownRating:m.stars,metrics:{...socialMetrics,averageRating:m.stars}}),bookmarkScenario:async m=>socialRecord(m,{bookmarked:m.enabled}),loadCreator:async m=>({simulation:true,...m,creatorUsername:socialRow.creatorUsername,scenarioCount:1,ratingCount:1,scenarioDownloadSignals:2,items:[socialRow]}),loadBookmarks:async()=>({simulation:true,items:[socialRow]}),...over});
test("social controller loads genuine account status, rate and bookmark receipts, creator collection and private shelf",async()=>{
 const calls=[];const c=socialSetup({rateScenario:async m=>{calls.push(m);return socialRecord(m,{ownRating:m.stars,metrics:{...socialMetrics,averageRating:m.stars}});}});
 await c.connect();await c.search();assert.equal(c.getSnapshot().socialEnabled,true);assert.equal(await c.loadCreator(scenarioId,versionId),true);assert.equal(c.getSnapshot().creatorProfile.scenarioCount,1);
 await assert.rejects(c.rateScenario(scenarioId,versionId,5),{code:"COMMUNITY_VIEW_INVALID"});assert.equal(await c.loadSocial(scenarioId,versionId),true);
 assert.equal(await c.rateScenario(scenarioId,versionId,5),true);assert.deepEqual(calls,[{scenarioId,versionId,stars:5}]);assert.equal(c.getSnapshot().social.ownRating,5);assert.equal(c.getSnapshot().workshop[0].averageRating,5);assert.equal(c.getSnapshot().creatorProfile.stale,true);
 assert.equal(await c.bookmarkScenario(scenarioId,versionId,true),true);assert.equal(c.getSnapshot().social.bookmarked,true);
 assert.equal(await c.loadBookmarks(),true);assert.equal(c.getSnapshot().bookmarks.length,1);assert.equal(await c.loadSocial(scenarioId,versionId),true);assert.equal(await c.bookmarkScenario(scenarioId,versionId,false),true);assert.deepEqual(c.getSnapshot().bookmarks,[]);
 await assert.rejects(c.loadSocial(scenarioId,randomUUID()),{code:"QA_SOCIAL_VERSION_UNAVAILABLE"});
});
test("social controller rejects mismatched receipt and clears private data on account denial",async()=>{
 let deny=false;
 const c=socialSetup({listSaves:async()=>{if(deny)throw Object.assign(Error("revoked"),{status:401,code:"SESSION_INVALID"});return cloud;},rateScenario:async m=>socialRecord(m,{ownRating:2})});
 await c.connect();await c.search();await c.loadBookmarks();await c.loadSocial(scenarioId,versionId);
 assert.equal(await c.rateScenario(scenarioId,versionId,5),false);assert.equal(c.getSnapshot().social,null);assert.equal(c.getSnapshot().bookmarks,null);
 await c.loadBookmarks();await c.loadSocial(scenarioId,versionId);deny=true;await c.refreshCloud();assert.equal(c.getSnapshot().privateBlocked,true);assert.equal(c.getSnapshot().social,null);assert.equal(c.getSnapshot().bookmarks,null);
 const d=socialSetup({loadCreator:async m=>({simulation:true,...m,creatorUsername:socialRow.creatorUsername,scenarioCount:0,ratingCount:0,scenarioDownloadSignals:0,items:[socialRow]})});await d.connect();await d.search();assert.equal(await d.loadCreator(scenarioId,versionId),false);assert.equal(d.getSnapshot().creatorProfile,null);
});

const reviewDate="2026-12-07T04:00:00.000Z";
const reviewHead=(revisionId,body,vid=versionId)=>({revisionId,reviewedVersionId:vid,reviewedVersionOrdinal:1,body,createdAt:reviewDate});
const reviewList=(m,items=[])=>({simulation:true,...m,total:items.length,items});
const reviewSetup=(over={})=>socialSetup({capabilities:async()=>({...cap,workshopSocial:true,workshopReviews:true}),listWrittenReviews:async m=>reviewList(m),loadOwnReview:async m=>({simulation:true,...m,head:null,held:false,canWrite:true}),writeReview:async m=>({simulation:true,scenarioId:m.scenarioId,revisionId:m.requestId,head:reviewHead(m.requestId,m.body,m.versionId),held:false,canWrite:true}),reportReview:async m=>({simulation:true,revisionId:m.revisionId,reportId:randomUUID()}),...over});
test("written reviews validate exact current-version request and preserve immutable retry after lost reply",async()=>{
 const calls=[];let fail=true;const c=reviewSetup({writeReview:async m=>{calls.push(m);if(fail){fail=false;throw Error("transport lost");}return {simulation:true,scenarioId:m.scenarioId,revisionId:m.requestId,head:reviewHead(m.requestId,m.body,m.versionId),held:false,canWrite:true};}});
 await c.connect();await c.search();await c.loadOwnReview(scenarioId,versionId);
 assert.equal(await c.submitWrittenReview(scenarioId,versionId,"An exact review\nSecond line"),false);const pending=c.getSnapshot().reviewPending;assert.ok(Object.isFrozen(pending.input));assert.equal(pending.input.expectedRevisionId,null);
 await assert.rejects(c.connect(),{code:"COMMUNITY_INTENT_PENDING"});assert.equal(await c.retryReview(),true);assert.deepEqual(calls,[pending.input,pending.input]);assert.equal(c.getSnapshot().reviewPending,null);assert.equal(c.getSnapshot().ownReview.head.body,pending.input.body);
 await c.withdrawWrittenReview(scenarioId,versionId);assert.equal(c.getSnapshot().ownReview.head.body,null);assert.equal(calls[2].expectedRevisionId,pending.input.requestId);assert.equal(calls[2].versionId,versionId);
});
test("written reviews reject malformed public projection and private authorization loss clears pending content",async()=>{
 const item={...reviewHead(randomUUID(),"Historical review"),authorUsername:"QA_Reader"};let deny=false;const c=reviewSetup({listWrittenReviews:async m=>reviewList(m,[item]),writeReview:async()=>{throw Error("lost");},listSaves:async()=>{if(deny)throw Object.assign(Error("revoked"),{status:401,code:"SESSION_INVALID"});return cloud;}});
 await c.connect();await c.search();assert.equal(await c.listWrittenReviews(scenarioId,versionId),true);assert.equal(c.getSnapshot().writtenReviews.items[0].body,item.body);
 assert.equal(await c.submitReviewReport(scenarioId,versionId,item.revisionId,"content","Synthetic report"),true);
 await c.loadOwnReview(scenarioId,versionId);assert.equal(await c.submitWrittenReview(scenarioId,versionId,"Private unverified submission"),false);assert.ok(c.getSnapshot().reviewPending);deny=true;await c.refreshCloud();assert.equal(c.getSnapshot().privateBlocked,true);assert.equal(c.getSnapshot().reviewPending,null);assert.equal(c.getSnapshot().ownReview,null);
 const d=reviewSetup({listWrittenReviews:async m=>reviewList(m,[{...item,authorId:scenarioId}])});await d.connect();await d.search();assert.equal(await d.listWrittenReviews(scenarioId,versionId),false);assert.equal(d.getSnapshot().writtenReviews,null);
});
test("written review moderation hold and definitive stale reply cannot create a replacement",async()=>{
 const c=reviewSetup({loadOwnReview:async m=>({simulation:true,...m,head:reviewHead(randomUUID(),"held"),held:true,canWrite:false})});await c.connect();await c.search();await c.loadOwnReview(scenarioId,versionId);assert.throws(()=>c.submitWrittenReview(scenarioId,versionId,"New text"),{code:"COMMUNITY_VIEW_INVALID"});assert.equal(await c.withdrawWrittenReview(scenarioId,versionId),true);
 const d=reviewSetup({writeReview:async()=>{throw Object.assign(Error("stale"),{status:409,code:"STALE_REVIEW_HEAD"});}});await d.connect();await d.search();await d.loadOwnReview(scenarioId,versionId);assert.equal(await d.submitWrittenReview(scenarioId,versionId,"New text"),false);assert.equal(d.getSnapshot().reviewPending,null);assert.equal(d.getSnapshot().ownReview,null);assert.equal(d.getSnapshot().writtenReviewError,"STALE_REVIEW_HEAD");
});

const cabinetPresentation={savedAt:"2026-12-07T04:05:00.000Z",outcome:"advanced",versionOrdinal:2,dependencyStatus:"current",presentation:{name:"The Baltic campaign",scenarioName:"Baltic Crossroads",gameDate:"-0218-03-01",round:12}};
const cabinetCloud=(status="current")=>({...cloud,revisions:revisions.map((x,i)=>({...x,cabinet:{...cabinetPresentation,outcome:i?"conflict":"advanced",dependencyStatus:status,presentation:{...cabinetPresentation.presentation,name:i?"Eastern branch":"The Baltic campaign"}}})),localScenarioCandidates:cloud.localScenarioCandidates.map(x=>({...x,name:"Baltic Crossroads"}))});
test("Cabinet presents exact snapshot metadata without changing restore or conflict identities",async()=>{
 const calls=[];const c=setup({listSaves:async()=>cabinetCloud(),restoreSave:async m=>{calls.push(m);return {simulation:true,productionSyncVerified:false,localImportCommitted:true,localGameId:"cloud-"+m.requestId,revisionId:m.revisionId,registryRecorded:true};}});
 await c.connect();await c.refreshCloud();const v=c.getSnapshot().cloud.revisions[0].cabinet;assert.deepEqual(v,cabinetPresentation);assert.ok(Object.isFrozen(v.presentation));
 c.proposeRestore(head,"workshop-copy");assert.match(c.getSnapshot().intent.label,/The Baltic campaign \/ version 2 \/ Baltic Crossroads/);assert.equal(c.getSnapshot().intent.label.includes(head),false);
 await c.confirm();assert.equal(calls[0].revisionId,head);assert.equal(calls[0].localScenarioId,"workshop-copy");
 await c.refreshCloud();c.proposeHead(campaignId,alternate);assert.match(c.getSnapshot().intent.label,/The Baltic campaign.*Eastern branch/);assert.equal(c.getSnapshot().intent.input.expectedHead,head);assert.equal(c.getSnapshot().intent.input.selectedRevision,alternate);
});
test("Cabinet preserves historical snapshot but disables restore; malformed presentation fails closed",async()=>{
 for(const status of ["historical","unavailable"]){const c=setup({listSaves:async()=>cabinetCloud(status)});await c.connect();assert.equal(await c.refreshCloud(),true);assert.throws(()=>c.proposeRestore(head,"workshop-copy"),{code:"COMMUNITY_VIEW_INVALID"});c.proposeHead(campaignId,alternate);assert.equal(c.getSnapshot().intent.kind,"head");}
 for(const extra of [{versionOrdinal:0},{savedAt:"yesterday"},{dependencyStatus:"fake"},{presentation:{...cabinetPresentation.presentation,chat:["private"]}},{presentation:{...cabinetPresentation.presentation,name:"a\u202eb"}}]){const c=setup({listSaves:async()=>{const v=cabinetCloud();v.revisions[0].cabinet={...v.revisions[0].cabinet,...extra};return v;}});await c.connect();assert.equal(await c.refreshCloud(),false);assert.equal(c.getSnapshot().cloud,null);}
 const c=setup({listSaves:async()=>{const v=cabinetCloud();v.revisions[0].cabinet.presentation.gameDate="not a date";return v;}});await c.connect();await c.refreshCloud();assert.equal(c.getSnapshot().cloud.revisions[0].cabinet.presentation.gameDate,null);
});

const recoveredRequest={requestId:randomUUID(),localGameId:candidate.localGameId,newCampaign:false};
const recoveredPreview=previewOf(recoveredRequest);
const recoveredPending=(phase="prepared",known=false,canRetry=false)=>({simulation:true,pending:{phase,request:recoveredRequest,preview:recoveredPreview,name:"Earlier frozen campaign",remoteAccepted:known?true:null,revisionId:known?alternate:null,outcome:known?"conflict":null,canRetry}});
const recoveredReceipt={simulation:true,remoteAccepted:true,revisionId:alternate,outcome:"conflict",registryRecorded:true,productionSyncVerified:false,requestId:recoveredRequest.requestId,sha256:recoveredPreview.sha256};
test("cloud recovery restores prepared consent without recapture and requires explicit confirmation",async()=>{
 const calls=[];const c=uploadSetup({recoverUpload:async()=>recoveredPending(),prepareUpload:async()=>{throw Error("must not recapture");},confirmUpload:async m=>{calls.push(m);if(calls.length===1)throw Object.assign(Error("admission"),{code:"QA_SYNTHETIC_SAVE_NOT_APPROVED",status:409});return recoveredReceipt;}});
 await c.connect();assert.equal(c.getSnapshot().uploadRecoveryEnabled,true);assert.equal(await c.recoverUpload(),true);assert.equal(calls.length,0);
 const i=c.getSnapshot().intent;assert.equal(i.phase,"confirm");assert.equal(i.label,"Earlier frozen campaign");assert.deepEqual(i.input,recoveredRequest);
 await c.confirm();assert.equal(c.getSnapshot().intent.phase,"uncertain");assert.equal(await c.retry(),true);assert.deepEqual(calls,[{requestId:recoveredRequest.requestId,sha256:recoveredPreview.sha256,acknowledge:"private-account"},{requestId:recoveredRequest.requestId,sha256:recoveredPreview.sha256,acknowledge:"private-account"}]);
});
test("cloud recovery distinguishes confirmed uncertainty, accepted partial and terminal result",async()=>{
 const calls=[],c=uploadSetup({recoverUpload:async()=>recoveredPending("confirmed",true,true),confirmUpload:async m=>{calls.push(m);return recoveredReceipt;}});
 await c.connect();await c.recoverUpload();assert.equal(c.getSnapshot().result.status,"partial");assert.equal(c.getSnapshot().result.revisionId,alternate);assert.equal(calls.length,0);
 await c.retry();assert.equal(c.getSnapshot().result.status,"complete");assert.equal(calls.length,1);
 const terminal=uploadSetup({recoverUpload:async()=>({simulation:true,pending:{phase:"accepted",request:recoveredRequest,preview:recoveredPreview,receipt:recoveredReceipt}}),confirmUpload:async()=>{throw Error("no repeat");}});
 await terminal.connect();await terminal.recoverUpload();assert.equal(terminal.getSnapshot().intent,null);assert.equal(terminal.getSnapshot().result.revisionId,alternate);
 const missing=uploadSetup({recoverUpload:async()=>recoveredPending("confirmed",false,false),stopUpload:async m=>({simulation:true,requestId:m.requestId,retriesStopped:true,remoteAccepted:null,revisionId:null,rollbackPerformed:false})});
 await missing.connect();await missing.recoverUpload();assert.equal(missing.getSnapshot().intent.retryAllowed,false);assert.throws(()=>missing.retry(),{code:"QA_CLOUD_RECOVERY_REQUIRED"});await missing.stopRetrying();assert.equal(missing.getSnapshot().result.status,"abandoned");
});
test("cloud recovery rejects extra fields, mismatched digest, unsafe labels and auth denial",async()=>{
 for(const bad of [{...recoveredPending(),rawBytes:"x"},{...recoveredPending(),pending:{...recoveredPending().pending,name:"bad\u202ename"}},{...recoveredPending(),pending:{...recoveredPending().pending,preview:{...recoveredPreview,requestId:randomUUID()}}},{simulation:true,pending:{phase:"accepted",request:recoveredRequest,preview:recoveredPreview,receipt:{...recoveredReceipt,sha256:"0".repeat(64)}}}]){
  const c=uploadSetup({recoverUpload:async()=>bad});await c.connect();assert.equal(await c.recoverUpload(),false);assert.equal(c.getSnapshot().intent,null);
 }
 const c=uploadSetup({recoverUpload:async()=>{throw Object.assign(Error("revoked"),{code:"SESSION_INVALID",status:401});}});
 await c.connect();await c.refreshCloud();assert.equal(await c.recoverUpload(),false);assert.equal(c.getSnapshot().privateBlocked,true);assert.equal(c.getSnapshot().cloud,null);assert.equal(c.getSnapshot().intent,null);
});
