import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";
import {runInNewContext} from "node:vm";
import {readConnectedAdmission} from "./erafieldConnectedDesktopEntry.mjs";
import {createConnectedRequestClassifier} from "./erafieldConnectedMainGuard.mjs";
import {createConnectedHostFactory} from "./erafieldConnectedHost.mjs";
import {createProductionContentPolicy} from "./erafieldProductionContentPolicy.mjs";
import {installNativeContentBridge,CONTENT_CHANNELS,LIBRARY_CHANNELS,OUTBOUND_CHANNELS} from "./erafieldNativeContentBridge.mjs";
import {contentReadRoute} from "../community-services/api/contentReadRoutes.mjs";
import {contentWriteRoute} from "../community-services/api/contentWriteRoutes.mjs";
import {communityLifecycleRoute} from "../community-services/api/nativeLifecycleRoutePolicy.mjs";
const hash=b=>createHash("sha256").update(b).digest("hex"),h="a".repeat(64),id=()=>randomUUID();
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const digest=v=>hash(canonical(v));
function temp(t){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-full-beta-fixture-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
function admission(){
 return {schema:"erafield-connected-desktop-admission/9",status:"approved-connected-alpha",mode:"production-full",origin:"https://api.erafield.net",publishableKey:"sb_publishable_fixture",reviewedBy:"Synthetic test only",hostEvidenceSha256:h,geographyEvidenceSha256:h,runtimeReceiptSha256:h,runtimeInventorySha256:h,contentPolicySha256:h,contentPolicyReviewSha256:h,catalogueReviewSha256:h,accountLifecycle:{productionAccounts:true,recoveryEnabled:true,socialProviders:["google","discord"],challengeEvidenceSha256:h,providerEvidenceSha256:h,accountManagement:true,rememberedSession:true},communityLifecycle:{workshopLifecycle:true,savedScenarios:true,staffModeration:false,cloudEnabled:false,evidenceSha256:h}};
}
test("explicit production Workshop admission requires both providers, persistence, saved collection and review; older schemas unchanged",t=>{
 const root=temp(t),file=path.join(root,"admission.json");
 const read=r=>{const b=Buffer.from(JSON.stringify(r));fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:hash(b)});};
 const a=admission();assert.equal(read(a).mode,"production-full");
 for(const edit of [v=>v.accountLifecycle.socialProviders=["google"],v=>v.accountLifecycle.socialProviders=["discord","google"],v=>v.accountLifecycle.rememberedSession=false,v=>v.accountLifecycle.accountManagement=false,v=>v.communityLifecycle.savedScenarios=false,v=>v.communityLifecycle.staffModeration=true,v=>v.communityLifecycle.cloudEnabled=true,v=>delete v.contentPolicyReviewSha256,v=>v.contentPolicySha256=null,v=>v.mode="full",v=>v.schema="erafield-connected-desktop-admission/8"]){const v=structuredClone(a);edit(v);assert.throws(()=>read(v));}
 const old=structuredClone(a);old.schema="erafield-connected-desktop-admission/5";old.mode="community-read";delete old.contentPolicyReviewSha256;delete old.communityLifecycle.cloudEnabled;old.contentPolicySha256=null;
 assert.throws(()=>read(old));old.accountLifecycle.socialProviders=["google"];assert.equal(read(old).mode,"community-read");
});
const origin="https://api.erafield.net",token="Bearer a.b.c",key="sb_publishable_fixture";
function request(method,headers={}){return {method,agent:false,family:4,autoSelectFamily:false,servername:"api.erafield.net",rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{accept:"application/json","accept-encoding":"identity","cache-control":"no-store",...headers}};}
const full=extra=>createConnectedRequestClassifier({mode:"production-full",publishableKey:key,productionAccounts:true,recoveryEnabled:true,socialEnabled:true,accountManagement:true,lifecycleRoute:communityLifecycleRoute,contentReadRoute,contentWriteRoute,...extra});
test("native full guard shares actual trusted route owners, admits only exact Workshop scope",()=>{
 const check=full(),scenarioId=id(),versionId=id(),pkg=origin+"/v1/workshop/"+scenarioId+"/versions/"+versionId+"/package";
 assert.equal(check(new URL(pkg),request("GET",{accept:"application/zip"}),true),"community-content-read");
 assert.equal(check(new URL(pkg),request("GET",{accept:"application/zip",authorization:token}),true),"deny");
 const write=request("POST",{authorization:token,"content-type":"application/json","content-length":"64"});
 assert.equal(check(new URL(origin+"/v1/workshop/publications/reserve"),write,true),"community-content-write");
 assert.equal(check(new URL(origin+"/v1/workshop/actions"),write,true),"community-workshop-lifecycle");
 assert.equal(check(new URL(origin+"/v1/workshop/reviews?scenarioId="+scenarioId+"&versionId="+versionId+"&limit=20"),request("GET"),true),"community-workshop-lifecycle");
 assert.equal(check(new URL(origin+"/v1/me/cloud/saves"),request("GET",{authorization:token}),true),"deny");
 for(const p of ["/v1/staff/moderation","/v1/me/privacy","/v1/me/sessions","/v1/workshop/publications/reserve?x=1"])assert.equal(check(new URL(origin+p),write,true),"deny");
 assert.equal(check(new URL(pkg+"?bad=1"),request("GET",{accept:"application/zip"}),true),"deny");
 assert.equal(check(new URL(pkg),{...request("GET",{accept:"application/zip"}),rejectUnauthorized:false},true),"deny");
 assert.throws(()=>full({staffModeration:true}));assert.throws(()=>full({cloudEnabled:true}));assert.throws(()=>full({accountManagement:false}));
 const read=createConnectedRequestClassifier({mode:"community-read",publishableKey:key,productionAccounts:true,accountManagement:true,lifecycleRoute:communityLifecycleRoute});
 assert.equal(read(new URL(pkg),request("GET",{accept:"application/zip"}),true),"deny");
});
function policyFixture(t){
 const root=temp(t),appData=root,paths={root:path.join(root,"erafield-private-desktop"),data:path.join(root,"erafield-private-desktop","server","data")},reviewFile=path.join(root,"review.json"),profileId=id(),accountId=id(),scenarioId=id(),versionId=id(),sourceId=id(),reviewId=id(),requestId=id(),notice="Synthetic fixture notice",archive=Buffer.from("synthetic archive"),packageSha256=hash(archive);
 const bundle={schema:"open-historia-scenario-bundle/2",version:2,mode:"full",scenario:{id:"local-fixture",name:"Fixture"},data:{world:{}},assets:{}},source={status:"candidate",sourceId,localScenarioId:"local-fixture"};
 const license={id:"fixture",name:"Fixture only",url:"https://example.invalid/fixture"};
 const creator={profileId,accountId,localScenarioId:"local-fixture",nativeSourceId:sourceId,projectionSha256:digest(bundle),title:"Fixture",categories:["historical"],tags:[],scenarioId:null,expectedVersionId:null,license,notice,reviewId,submissionEvidenceSha256:"b".repeat(64),reviewSha256:"c".repeat(64)};
 const installation={scenarioId,versionId,packageSha256,packageBytes:archive.length,noticeSha256:hash(Buffer.from(notice)),reviewSha256:"d".repeat(64)};
 const review={schema:"erafield-native-content-review/1",origin,reviewedBy:"Synthetic fixture only",geographyEvidenceSha256:h,installations:[installation],publications:[creator]};
 let custody=true;
 const write=()=>{const bytes=Buffer.from(JSON.stringify(review));fs.writeFileSync(reviewFile,bytes);return hash(bytes);};
 const a={...admission(),contentPolicyReviewSha256:write()};
 const policy=createProductionContentPolicy({admission:a,appData,paths,reviewFile,assertCustody:()=>custody});
 const input={kind:"workshop",localId:creator.localScenarioId,title:creator.title,categories:creator.categories,tags:creator.tags};
 const draft={profileId,accountId,requestId,input,history:[]};
 const captured={source,bundle,rightsVerified:false};
 const query=(operation,v)=>({operation,profileId,inputSha256:digest(v)});
 const meta={requestId,scenarioId:null,expectedVersionId:null,title:creator.title,sha256:packageSha256,bytes:archive.length,categories:creator.categories,tags:creator.tags,profileId,localScenarioId:creator.localScenarioId,nativeSourceId:sourceId,reviewId,localProjectionSha256:creator.projectionSha256,licenseDeclarationSha256:hash(JSON.stringify(license)),licenseNoticeSha256:installation.noticeSha256,submissionEvidenceSha256:creator.submissionEvidenceSha256};
 const inspection={sha256:packageSha256,bytes:archive.length,dependencies:{tiled:[],unsupported:[]}};
 return {root,a,paths,review,reviewFile,policy,profileId,accountId,scenarioId,versionId,requestId,creator,installation,archive,bundle,notice,packageSha256,draft,captured,query,meta,inspection,lose(){custody=false;}};
}
test("reviewed distribution binds exact version, bytes and license notice and fails closed on custody",t=>{
 const f=policyFixture(t),p=f.policy,x=f.installation,selection={scenarioId:f.scenarioId,versionId:f.versionId,packageBytes:x.packageBytes};
 assert.equal(p.reviewWorkshopSelection(selection),true);assert.equal(p.reviewWorkshopSelection({...selection,versionId:id()}),false);
 const entry={bytes:f.archive,receipt:{...selection,sha256:x.packageSha256},inspection:f.inspection};
 assert.equal(p.reviewWorkshopArchive(entry),true);assert.equal(p.reviewWorkshopArchive({...entry,bytes:Buffer.from("other")}),false);assert.equal(p.reviewWorkshopArchive({...entry,inspection:{...f.inspection,dependencies:{tiled:[{}],unsupported:[]}}}),false);
 const input={bundle:f.bundle,notice:f.notice,receipt:{...selection,requestId:id(),accountId:null,profileId:f.profileId,packageSha256:x.packageSha256,noticeSha256:x.noticeSha256}};
 assert.equal(p.authorize(f.query("install-scenario",input),input).reviewSha256,x.reviewSha256);
 const bad={...input,notice:"wrong"};assert.equal(p.authorize(f.query("install-scenario",bad),bad),null);
 assert.equal(p.authorize({...f.query("install-scenario",input),inputSha256:h},input),null);
 f.lose();assert.equal(p.reviewWorkshopSelection(selection),false);assert.equal(p.reviewWorkshopArchive(entry),false);
});
test("creator review binds actual source projection, exact generated metadata and durable dispatch; no new publication on committed history",t=>{
 const f=policyFixture(t),p=f.policy,x=f.creator;
 assert.equal(p.resolveDraft({...f.draft,accountId:id()}),null);
 assert.equal(p.resolveDraft({...f.draft,history:[{kind:"workshop",terminal:true,phase:"committed",receipt:{scenarioId:id(),versionId:id()}}]}),null);
 assert.equal(p.resolveDraft(f.draft).reviewId,x.reviewId);
 const bad={...f.captured,bundle:{...f.bundle,data:{world:{changed:true}}}};
 assert.equal(p.authorize(f.query("capture-creator",bad),bad),null);
 assert.equal(p.authorize(f.query("capture-creator",f.captured),f.captured).reviewSha256,x.reviewSha256);
 const q={kind:"workshop",profileId:f.profileId,accountId:f.accountId,metadataSha256:digest(f.meta),packageSha256:f.packageSha256,packageBytes:f.archive.length,captureReviewSha256:x.reviewSha256};
 assert.equal(p.reviewOutbound(q,f.inspection).reviewSha256,x.reviewSha256);assert.equal(p.reviewOutbound(q,f.inspection),null);
 const dispatch={profileId:f.profileId,accountId:f.accountId,requestId:f.requestId,action:"reserve",fingerprint:h,packageSha256:f.packageSha256,packageBytes:f.archive.length};
 const o={kind:"workshop",requestId:f.requestId,fingerprint:h,nextAction:"reserve",localSource:{profileId:f.profileId,localId:x.localScenarioId,captureReviewSha256:x.reviewSha256,outboundReviewSha256:x.reviewSha256},metadata:f.meta};
 assert.equal(p.authorizeDispatch(dispatch,o,f.archive).reviewSha256,x.reviewSha256);
 assert.equal(p.authorizeDispatch({...dispatch,accountId:id()},o,f.archive),null);
 assert.equal(p.authorizeDispatch(dispatch,{...o,metadata:{...o.metadata,title:"different"}},f.archive),null);
 assert.equal(p.authorizeDispatch(dispatch,o,Buffer.from("changed")),null);
 assert.equal(p.resolveDraft({...f.draft,input:{kind:"cloud",localId:"fixture"}}),null);
 assert.equal(p.assertSettledCampaign({}),false);
 fs.appendFileSync(f.reviewFile,"\n");assert.equal(p.authorizeDispatch(dispatch,o,f.archive),null);
});
test("Workshop-only preload and IPC do not expose cloud operations",async()=>{
 const code=fs.readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8"),exposed={},ipc=new EventEmitter();ipc.invoke=()=>Promise.resolve({});
 runInNewContext(code,{process:{isMainFrame:true,argv:["--erafield-connected-content","--erafield-native-library-content","--erafield-native-outbound-content","--erafield-workshop-content-only"]},require:()=>({contextBridge:{exposeInMainWorld(k,v){exposed[k]=v;}},ipcRenderer:ipc})});
 assert.deepEqual(Object.keys(exposed.erafieldConnectedContent),["downloadWorkshop"]);assert.deepEqual(Object.keys(exposed.erafieldNativeLibraryContent),["installWorkshop"]);
 const wc=new EventEmitter(),handlers=new Map();wc.mainFrame={url:"http://127.0.0.1:4180/"};wc.isDestroyed=()=>false;
 const b=installNativeContentBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,dialog:{showSaveDialog(){assert.fail();},showMessageBox(){assert.fail();}},content:{stageWorkshop(){},takeArchive(){}},accountRuntime:{subscribeSessionChange(){return ()=>{};}},nativeLibrary:{installDefault(){},outbound:{list(){},prepare(){assert.fail();},act(){}}},workshopContentOnly:true});
 try{assert.deepEqual([...handlers.keys()].sort(),[CONTENT_CHANNELS.workshop,LIBRARY_CHANNELS.install,...Object.values(OUTBOUND_CHANNELS)].sort());assert.equal((await handlers.get(OUTBOUND_CHANNELS.outboundPrepare)({sender:wc,senderFrame:wc.mainFrame},{kind:"cloud",localId:"fixture"})).phase,"invalid_input");}finally{b.dispose();}
});
test("production host refuses missing real policy and inconsistent scope before opening profile",()=>{
 const config={trustedRoot:"unused",publishableKey:key,restrictedAuth:true,productionFull:true,productionAccounts:true,accountManagement:true,rememberedSession:true,communityLifecycle:{workshopLifecycle:true,savedScenarios:true,staffModeration:false,cloudEnabled:false,evidenceSha256:h},socialProviders:["google","discord"],openBrowser(){},safeStorage:{},assertPrivateFile(){},verifyTrustedRoot(){},assertPrivateAcl(){},communityCatalogueTransport:{dispose(){}}};
 assert.throws(()=>createConnectedHostFactory(config),/Actual connected host policy/);
 assert.throws(()=>createConnectedHostFactory({...config,communityLifecycle:{...config.communityLifecycle,cloudEnabled:true}}),/Invalid production full/);
});
test("controlled hosted community-read admission separates dual OAuth from full Workshop rights",t=>{
 const root=temp(t),file=path.join(root,"admission.json");
 const read=r=>{const b=Buffer.from(JSON.stringify(r));fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:hash(b)});};
 const a=admission();a.schema="erafield-connected-desktop-admission/10";a.mode="community-read";delete a.contentPolicyReviewSha256;a.contentPolicySha256=null;
 assert.deepEqual(read(a),a);
 for(const edit of [
  v=>v.mode="production-full",v=>v.mode="account-only",v=>v.contentPolicySha256=h,v=>v.contentPolicyReviewSha256=h,
  v=>v.accountLifecycle.socialProviders=["google"],v=>v.accountLifecycle.socialProviders=["discord"],v=>v.accountLifecycle.socialProviders=["discord","google"],v=>v.accountLifecycle.accountManagement=false,v=>v.accountLifecycle.rememberedSession=false,v=>v.accountLifecycle.productionAccounts=false,
  v=>v.communityLifecycle.savedScenarios=false,v=>v.communityLifecycle.workshopLifecycle=false,v=>v.communityLifecycle.staffModeration=true,v=>v.communityLifecycle.cloudEnabled=true,v=>delete v.communityLifecycle.cloudEnabled,v=>delete v.communityLifecycle.evidenceSha256,v=>delete v.accountLifecycle.providerEvidenceSha256
 ]){const v=structuredClone(a);edit(v);assert.throws(()=>read(v));}
 const old=structuredClone(a);old.schema="erafield-connected-desktop-admission/5";delete old.communityLifecycle.cloudEnabled;assert.throws(()=>read(old));
 old.accountLifecycle.socialProviders=["google"];assert.equal(read(old).mode,"community-read");
 const check=createConnectedRequestClassifier({mode:a.mode,publishableKey:a.publishableKey,productionAccounts:true,accountManagement:true,recoveryEnabled:true,socialEnabled:true,lifecycleRoute:communityLifecycleRoute,staffModeration:false});
 const pkg=origin+"/v1/workshop/"+id()+"/versions/"+id()+"/package",write=request("POST",{authorization:token,"content-type":"application/json","content-length":"64"});
 assert.equal(check(new URL(pkg),request("GET",{accept:"application/zip"}),true),"deny");
 for(const p of ["/v1/workshop/publications/reserve","/v1/me/cloud/saves","/v1/staff/moderation","/v1/me/privacy","/v1/me/sessions"])assert.equal(check(new URL(origin+p),write,true),"deny");
 assert.equal(check(new URL(origin+"/v1/workshop/actions"),write,true),"community-workshop-lifecycle");
});


test("Workshop-only bridge requires no cloud capability; legacy full scope still requires it",async()=>{
 const wc=new EventEmitter(),handlers=new Map();wc.mainFrame={url:"http://127.0.0.1:4180/"};wc.isDestroyed=()=>false;
 const event={sender:wc,senderFrame:wc.mainFrame};let installs=0;
 const ipcMain={handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)};
 const dialog={showSaveDialog(){assert.fail();},async showMessageBox(){return {response:1};}};
 const content={stageWorkshop(){assert.fail();},takeArchive(){assert.fail();}};
 const nativeLibrary={async installDefault(v,current){assert.equal(current(),true);installs++;return {phase:"installed",replayed:false};}};
 const accountRuntime={subscribeSessionChange(){return ()=>{};}};
 const args={ipcMain,webContents:wc,dialog,content,accountRuntime,nativeLibrary};
 assert.throws(()=>installNativeContentBridge(args),/INVALID_CONTENT_BRIDGE/);
 assert.throws(()=>installNativeContentBridge({...args,content:{...content,cloudList(){},stageCloud(){}}}),/INVALID_LIBRARY_CONTENT_BRIDGE/);
 assert.throws(()=>installNativeContentBridge({...args,workshopContentOnly:"true"}),/INVALID_CONTENT_SCOPE/);
 assert.throws(()=>installNativeContentBridge({...args,workshopContentOnly:true,content:{stageWorkshop(){}}}),/INVALID_CONTENT_BRIDGE/);
 assert.throws(()=>installNativeContentBridge({...args,workshopContentOnly:true,nativeLibrary:{}}),/INVALID_LIBRARY_CONTENT_BRIDGE/);
 assert.equal(handlers.size,0);
 const b=installNativeContentBridge({...args,workshopContentOnly:true});
 try{
  assert.deepEqual([...handlers.keys()].sort(),[CONTENT_CHANNELS.workshop,LIBRARY_CHANNELS.install].sort());
  assert.deepEqual(await handlers.get(LIBRARY_CHANNELS.install)(event,{scenarioId:id(),versionId:id(),packageBytes:100}),{phase:"installed",replayed:false});
  assert.equal(installs,1);
 }finally{b.dispose();}
 assert.equal(handlers.size,0);
});

test("dynamic distribution guard requires exact guest nonce and excludes cloud and legacy proof paths",()=>{
 const check=full({mode:"workshop-distribution"}),pkg=new URL(origin+"/v1/workshop/"+id()+"/versions/"+id()+"/package"),nonce="a".repeat(64),headers={accept:"application/zip","x-erafield-workshop-nonce":nonce};
 assert.equal(check(pkg,request("GET",headers),true),"community-content-read");
 for(const bad of [{accept:"application/zip"},{...headers,"x-erafield-workshop-nonce":"A".repeat(64)},{...headers,authorization:token},{...headers,cookie:"x=y"},{...headers,range:"bytes=0-1"}])assert.equal(check(pkg,request("GET",bad),true),"deny");
 assert.equal(check(new URL(pkg.href+"?x=1"),request("GET",headers),true),"deny");
 assert.equal(full()(pkg,request("GET",headers),true),"deny");
 const write={authorization:token,"content-type":"application/json","content-length":"64"};
 assert.equal(check(new URL(origin+"/v1/workshop/publications/reserve"),request("POST",write),true),"community-content-write");
 assert.equal(check(new URL(origin+"/v1/workshop/publications/reserve"),request("POST",{...write,"x-erafield-workshop-nonce":nonce}),true),"deny");
 assert.equal(check(new URL(origin+"/v1/workshop/actions"),request("POST",write),true),"community-workshop-lifecycle");
 assert.equal(check(new URL(origin+"/v1/me/cloud/saves"),request("GET",{authorization:token}),true),"deny");
 for(const patch of [{staffModeration:true},{cloudEnabled:true},{accountManagement:false},{productionAccounts:false}])assert.throws(()=>full({mode:"workshop-distribution",...patch}));
});
