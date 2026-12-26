// CP61 disposable composition; not loaded by the normal native server.
// Native dispatcher is explicitly injected from the reviewed game source.
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {isQaCloudRevisionHarness} from './qaCloudRevision.mjs';
import {createQaCloudRevisionRequestHandler} from './qaCloudRevisionHttp.mjs';
import {createQaCommunityClient} from './qaCommunityClient.mjs';
import {createQaNativeCommunityWorkflow} from './qaNativeCommunityWorkflow.mjs';
import {createQaNativeCloudUploadConsent} from './qaNativeCloudUploadConsent.mjs';
import {createQaNativeWorkshopPublicationConsent} from './qaNativeWorkshopPublicationConsent.mjs';
import {createQaCreatorSubmission} from './qaCreatorSubmission.mjs';
import {createQaWorkshopSocial} from './qaWorkshopSocial.mjs';
import {createQaWorkshopReviews} from './qaWorkshopReviews.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const idKey=x=>x.scenarioId+'/'+x.versionId;
const label=v=>typeof v==='string'&&v.trim()&&[...v].length<=512&&![...v].some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;})?v:null;
export async function createQaNativeCommunityGateway({publication,cloud,store,bridge,registry,createDispatcher,upload=null,publishing=null,enableWorkshopSocial=false,enableWorkshopReviews=false}={}){
 check(isQaScenarioPublicationHarness(publication)&&isQaCloudRevisionHarness(cloud,publication)&&typeof createDispatcher==='function'&&typeof store?.assertQaCommunityStorageAvailable==='function','INVALID_QA_PORTAL_CONFIG');
 store.assertQaCommunityStorageAvailable();
 const original=await registry.snapshot(),scope=original.scope;
 const handler=createQaCloudRevisionRequestHandler(publication,cloud),guest=createQaCommunityClient({request:handler});
 const {sessions}=publication;let observed=new Map(),creatorObserved=new Map(),bookmarkObserved=new Map();
 check(typeof enableWorkshopSocial==='boolean','INVALID_QA_PORTAL_CONFIG');const social=enableWorkshopSocial?createQaWorkshopSocial(publication):null;
 check(typeof enableWorkshopReviews==='boolean'&&(!enableWorkshopReviews||enableWorkshopSocial),'INVALID_QA_PORTAL_CONFIG');const written=enableWorkshopReviews?createQaWorkshopReviews(publication):null;
 check(upload===null||Object.keys(upload).length===2&&Object.hasOwn(upload,'token')&&Object.hasOwn(upload,'gameVersion')&&typeof store.getGameCatalog==='function','INVALID_QA_PORTAL_CONFIG');
 const uploadToken=upload?.token??null;
 const consent=upload?await createQaNativeCloudUploadConsent({publication,cloud,store,bridge,registry,token:uploadToken,gameVersion:upload.gameVersion}):null;
 check(publishing===null||[2,3].includes(Object.keys(publishing).length)&&Object.hasOwn(publishing,'token')&&Object.hasOwn(publishing,'reviewedPackages')&&Object.keys(publishing).every(k=>['token','reviewedPackages','enableCreatorSubmission'].includes(k))&&(!Object.hasOwn(publishing,'enableCreatorSubmission')||typeof publishing.enableCreatorSubmission==='boolean'),'INVALID_QA_PORTAL_CONFIG');
 const publishToken=publishing?.token??null;
 const publisher=publishing?await createQaNativeWorkshopPublicationConsent({publication,store,bridge,registry,token:publishToken,reviewedPackages:publishing.reviewedPackages}):null;
 const submission=publishing?.enableCreatorSubmission?await createQaCreatorSubmission({publication,store,bridge,registry,token:publishToken}):null;
 return createDispatcher({
  enableCloudUpload:consent!==null,enableWorkshopPublish:publisher!==null,enableCreatorSubmission:submission!==null,enableWorkshopSocial:social!==null,enableWorkshopReviews:written!==null,
  parseJson:bytes=>strictJson(Buffer.from(bytes),16384,'BODY_LIMIT'),
  async invoke(op,input,token){
   // The synthetic profile scope is fixed at composition; never from renderer.
   store.assertQaCommunityStorageAvailable();
   if(op==='workshopBrowse'){
    observed=new Map();creatorObserved=new Map();bookmarkObserved=new Map(); // Failed refresh cannot retain a prior install candidate.
    const rows=await guest.searchWorkshop(input);
    const response=await handler(new Request('http://127.0.0.1/v1/workshop/featured'));
    check(response.ok,'COMMUNITY_UNAVAILABLE');
    const featured=(await response.json()).items;
    check(Array.isArray(featured)&&featured.length<=5&&new Set(featured.map(x=>x.featuredSlot)).size===featured.length&&new Set(featured.map(idKey)).size===featured.length,'QA_PORTAL_CATALOGUE');
    check(new Set(rows.map(idKey)).size===rows.length,'QA_PORTAL_CATALOGUE');
    const combined=[...featured,...rows],presentation=await publication.listPresentation(combined);
    const enriched=combined.map((row,i)=>({...row,presentation:presentation[i]}));
    observed=new Map(enriched.map(x=>[idKey(x),x]));
    return {simulation:true,items:enriched.slice(featured.length),featured:enriched.slice(0,featured.length)};
   }
   if(op==='reviewList'){check(written,'INVALID_QA_PORTAL_OPERATION');return written.run(op,input,null);}
   if(op==='socialCreator'){
    check(social,'INVALID_QA_PORTAL_OPERATION');creatorObserved=new Map();
    const result=await social.run(op,input,null),presentation=await publication.listPresentation(result.items);
    const items=result.items.map((row,i)=>({...row,presentation:presentation[i]}));creatorObserved=new Map(items.map(x=>[idKey(x),x]));
    return {...result,items};
   }
   const session=sessions.resolve(token);
   check(session,'SESSION_INVALID');check(session.accountId===scope.accountId,'QA_PORTAL_SCOPE');
   const state=await registry.snapshot();
   check(state.scope.accountId===scope.accountId&&state.scope.profileId===scope.profileId,'QA_PORTAL_SCOPE');
   if(['reviewOwn','reviewWrite','reviewReport'].includes(op)){check(written,'INVALID_QA_PORTAL_OPERATION');return written.run(op,input,token);}
   if(op.startsWith('social')){
    check(social,'INVALID_QA_PORTAL_OPERATION');
    if(op==='socialBookmarks')bookmarkObserved=new Map();
    const result=await social.run(op,input,token);check(sessions.resolve(token)===session,'SESSION_INVALID');
    if(op==='socialBookmarks'){
     const presentation=await publication.listPresentation(result.items),items=result.items.map((row,i)=>({...row,presentation:presentation[i]}));
     check(sessions.resolve(token)===session,'SESSION_INVALID');bookmarkObserved=new Map(items.map(x=>[idKey(x),x]));
     return {...result,items};
    }
    if(op==='socialBookmark'&&!result.bookmarked)bookmarkObserved.delete(idKey(input));
    return result;
   }
   if(op.startsWith('creatorSubmission')){
    check(submission&&token===publishToken,'QA_PORTAL_SCOPE');
    const methods={creatorSubmissionList:'listSources',creatorSubmissionDescribe:'describe',creatorSubmissionPrepare:'prepare',creatorSubmissionConfirm:'confirm',creatorSubmissionCancel:'cancel',creatorSubmissionStop:'stop',creatorSubmissionRecover:'recover'};
    check(Object.hasOwn(methods,op),'INVALID_QA_PORTAL_OPERATION');return submission[methods[op]](input);
   }
   if(op.startsWith('workshopPublish')){
    check(publisher&&token===publishToken,'QA_PORTAL_SCOPE');
    const methods={workshopPublishList:'listReviewed',workshopPublishPrepare:'prepare',workshopPublishConfirm:'confirm',workshopPublishCancel:'cancel',workshopPublishStop:'stopRetrying'};
    check(Object.hasOwn(methods,op),'INVALID_QA_PORTAL_OPERATION');
    return publisher[methods[op]](input);
   }
   const listing=await (op==='cloudList'?cloud.listForCabinet(token):cloud.listWithDependencies(token));
   check(sessions.resolve(token)===session,'SESSION_INVALID');
   if(op==='cloudList'){
    const result={...listing,localScenarioCandidates:state.scenarios.map(x=>({localScenarioId:x.localScenarioId,scenarioId:x.scenarioId,versionId:x.versionId}))};
    // A linked local copy is not a byte-equivalence claim. Only report
    // existing native catalogue entries from the authenticated profile.
    if(typeof store.getScenarioCatalog==='function'){
     const local=store.getScenarioCatalog().scenarios;
     check(Array.isArray(local)&&local.length<=4096,'QA_PORTAL_CATALOGUE');
     const existing=new Set(local.filter(x=>x.missing!==true).map(x=>x.id)),names=new Map(local.map(x=>[x.id,label(x.name)]));
      result.localScenarioCandidates=result.localScenarioCandidates.filter(x=>existing.has(x.localScenarioId)).map(x=>({...x,name:names.get(x.localScenarioId)??null}));
     result.libraryLinks=[...new Map(state.scenarios.filter(x=>existing.has(x.localScenarioId)).map(x=>[idKey(x),{scenarioId:x.scenarioId,versionId:x.versionId}])).values()];
     check(sessions.resolve(token)===session,'SESSION_INVALID');
    }
    if(consent&&token===uploadToken){
     store.assertQaCommunityStorageAvailable();
     const games=store.getGameCatalog().games;
     check(Array.isArray(games)&&games.length<=4096,'QA_PORTAL_CATALOGUE');
     const pins=new Map(result.localScenarioCandidates.map(x=>[x.localScenarioId,x])),cursors=new Map(state.revisions.map(x=>[x.localGameId,x])),retained=new Map(listing.revisions.map(x=>[x.revisionId,x]));
     const available=new Set((await publication.db.query('SELECT scenario_id AS "scenarioId",version_id AS "versionId" FROM erafield_private.workshop_distributable_publications WHERE scenario_id=ANY($1::uuid[])',[[...new Set([...pins.values()].map(x=>x.scenarioId))]])).rows.map(idKey));
      result.uploadCandidates=games.flatMap(g=>{
      const pin=pins.get(g.scenarioId),cursor=cursors.get(g.id);
      if(!pin||!available.has(idKey(pin))||g.scenarioMissing===true||g.standIn||typeof g.id!=='string'||g.id.length>256||!/^[a-z0-9][a-z0-9-]*$/.test(g.id)||cursor&&(cursor.localScenarioId!==g.scenarioId||cursor.scenarioId!==pin.scenarioId||cursor.versionId!==pin.versionId))return [];
      if(cursor){const base=retained.get(cursor.revisionId);if(!base||base.campaignId!==cursor.campaignId||base.scenarioId!==cursor.scenarioId||base.scenarioVersionId!==cursor.versionId)return [];}
       const name=label(g.name)??'Unnamed local campaign';
      return [{localGameId:g.id,name,localScenarioId:g.scenarioId,scenarioId:pin.scenarioId,versionId:pin.versionId,campaignId:cursor?.campaignId??null,baseRevisionId:cursor?.revisionId??null,newCampaign:!cursor}];
     });
     check(sessions.resolve(token)===session,'SESSION_INVALID');
    }
    return result;
   }
   if(op.startsWith('cloudUpload')){
    check(consent&&token===uploadToken,'QA_PORTAL_SCOPE');
    const methods={cloudUploadRecover:'recover',cloudUploadPrepare:'prepare',cloudUploadConfirm:'confirm',cloudUploadCancel:'cancel',cloudUploadStop:'stopRetrying'};
    check(Object.hasOwn(methods,op),'INVALID_QA_PORTAL_OPERATION');
    return consent[methods[op]](input);
   }
   const client=createQaCommunityClient({request:handler,token});
   if(op==='cloudResolve')return client.resolveSave(input);
   // No renderer access to native bundle, receipt, raw bytes or import method.
   const guardedStore={};
   for(const name of ['captureQaCommunityGame','exportScenarioBundle','importQaCommunityGame','importQaCommunityScenario']){
    guardedStore[name]=(...args)=>{
     store.assertQaCommunityStorageAvailable();
     check(sessions.resolve(token)===session,'SESSION_INVALID');
     return store[name](...args);
    };
   }
   const workflow=createQaNativeCommunityWorkflow({store:guardedStore,client,bridge,registry});
   if(op==='workshopInstall'){
    const row=observed.get(idKey(input))??creatorObserved.get(idKey(input))??bookmarkObserved.get(idKey(input));check(row,'QA_PORTAL_VERSION_NOT_LISTED');
    return workflow.installWorkshop({...input,packageBytes:row.packageBytes,sha256:null});
   }
   if(op==='cloudRestore'){
    const row=listing.revisions.find(x=>x.revisionId===input.revisionId);check(row,'CLOUD_REVISION_NOT_FOUND');
    const pin=state.scenarios.find(x=>x.localScenarioId===input.localScenarioId);check(pin,'QA_PORTAL_SCENARIO_NOT_BOUND');
    check(pin.scenarioId===row.scenarioId&&pin.versionId===row.scenarioVersionId,'QA_PORTAL_DEPENDENCY_MISMATCH');
    // Current eligible exact version only. Historical retrieval still gated.
    const pkg=await guest.downloadScenario({scenarioId:pin.scenarioId,versionId:pin.versionId,packageBytes:pin.packageBytes,sha256:pin.packageSha256});
    return workflow.restoreRevision(input,pkg.bytes);
   }
   throw Error('INVALID_QA_PORTAL_OPERATION');
  }
 });
}
