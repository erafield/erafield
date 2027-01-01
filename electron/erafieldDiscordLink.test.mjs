import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {beginDiscordLink} from "./erafieldDiscordLink.mjs";
import {validLaneCall,validLaneReply} from "./erafieldAuthLaneProtocol.mjs";
import {installNativeAccountEventBridge} from "./erafieldAccountEventBridge.mjs";
import {createNativeAccountPresentation,getNativeAccountDetails,getNativeAccountSecurity} from "../src/runtime/erafieldNativeAccountPresentation.js";

const details=linked=>({phase:"complete",username:"AtlasPilot",linkedProviders:linked?["email","discord"]:["email"],mfaSatisfied:true,nextRenameEpoch:null});
function fixture(options={}){
 const log=[];
 let wake,opened;
 const ready=new Promise(r=>opened=r);
 const snapshot={phase:"verified",lifecycleGeneration:5,credentialGeneration:3,account:{accountId:"original",emailVerified:true,profileComplete:true}};
 const account={
  getLifecycleSnapshot:()=>snapshot,
  readPresentationDetails:async({force})=>{
   log.push(force?"read":"cache");
   const linked=options.already||log.includes("logout")&&!options.mismatch;
   return {lifecycleGeneration:snapshot.lifecycleGeneration,credentialGeneration:snapshot.credentialGeneration,
    detail:options.stale&&linked?null:details(linked)};
  }
 };
 function createOAuth(current){
  return {
   async start(provider){
    assert.ok(current());log.push(provider);opened();
    if(options.pending)await new Promise(r=>wake=r);
    if(options.switch)snapshot.account.accountId="replacement";
    if(options.renew)snapshot.credentialGeneration++;
    return {phase:options.phase||"signed_in_unverified"};
   },
   async cancel(){log.push("cancel");wake?.();},
   async signOut(){log.push("logout");return {phase:options.failed?"unavailable":"signed_out"};},
   dispose(){log.push("dispose");}
  };
 }
 return {log,snapshot,account,ready,run:()=>beginDiscordLink({account,createOAuth,active:()=>true})};
}

test("the browser session is discarded and only the original account can confirm a link",async()=>{
 for(const [options,phase] of [[{},"linked"],[{renew:true},"linked"],[{mismatch:true},"not_linked"],[{switch:true},"outcome_unknown"],[{stale:true},"outcome_unknown"],[{failed:true},"revocation_unconfirmed"]]){
  const f=fixture(options);
  assert.deepEqual(await f.run().result,{phase});
  assert.deepEqual(f.log,["read","discord","logout","dispose",...((options.switch||options.failed)?[]:["read"])]);
 }
 const linked=fixture({already:true});
 assert.equal((await linked.run().result).phase,"linked");
 assert.deepEqual(linked.log,["read"]);
 const guest=fixture();guest.snapshot.phase="signed_out";
 assert.equal((await guest.run().result).phase,"session_changed");
 assert.deepEqual(guest.log,[]);
});
test("cancellation during an exchange cleans up an issued temporary session",async()=>{
 const f=fixture({pending:true}),link=f.run();await f.ready;
 assert.equal((await link.cancel()).phase,"outcome_unknown");
 assert.deepEqual(f.log,["read","discord","cancel","logout","dispose"]);
 for(const phase of ["denied","expired","cancelled"]){
  const attempt=fixture({phase});assert.deepEqual(await attempt.run().result,{phase});
  assert.deepEqual(attempt.log,["read","discord","dispose"]);
 }
});
test("only Discord in the enabled desktop lane is allowed and replies contain no credentials",()=>{
 const flags={socialProviders:["discord","google"]};
 assert.ok(validLaneCall("linkDiscord",["discord"],flags,true));
 for(const args of [[],["google"],["discord","extra"],[{}]])assert.equal(validLaneCall("linkDiscord",args,flags,true),false);
 assert.equal(validLaneCall("linkDiscord",["discord"],flags,false),false);
 assert.equal(validLaneCall("linkDiscord",["discord"],{socialProviders:["google"]},true),false);
 assert.ok(validLaneReply("linkDiscord",{phase:"linked"}));
 assert.equal(validLaneReply("linkDiscord",{phase:"linked",token:"fixture"}),false);
});

test("the sandboxed game preload, event bridge and cache bind to one verified native account",async t=>{
 const f=fixture(),handlers=new Map(),api={};
 const webContents=Object.assign(new EventEmitter(),{mainFrame:{url:"http://127.0.0.1:4180/"},isDestroyed:()=>false,send(){}});
 const event={sender:webContents,senderFrame:webContents.mainFrame};
 const view={phase:"verified",assurance:{username:"AtlasPilot",emailVerified:true,profileComplete:true,mfaSatisfied:true},
  presentationEpoch:"1".repeat(32),securityEpoch:"2".repeat(32),displayName:"AtlasPilot",activity:"idle",persistence:"remembered"};
 const runtime={
  getPresentation:()=>view,subscribePresentation:()=>()=>{},reconcilePresentation:async()=>{},
  readPresentationDetails:f.account.readPresentationDetails,signOut:assert.fail,
  linkDiscord:()=>f.run().result,cancelDiscordLink:async()=>({phase:"cancelled"})
 };
 const bridge=installNativeAccountEventBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents,runtime,openSignIn:assert.fail});
 t.after(()=>bridge.dispose());
 const invoke=(k,...args)=>handlers.get(k)(event,...args);
 const source=readFileSync(new URL("./erafieldAccountStatusPreload.cjs",import.meta.url),"utf8");
 vm.runInNewContext(source,{require:()=>({contextBridge:{exposeInMainWorld:(k,v)=>api[k]=v},ipcRenderer:{invoke,on(){},removeListener(){}}}),
  process:{isMainFrame:true,argv:["--erafield-presence","--erafield-account-management","--erafield-account-event-presentation","--erafield-link-discord"]}});
 const controller=createNativeAccountPresentation({desktop:true,currentOrigin:"http://127.0.0.1:4180",bridge:api.erafieldAccountStatus,security:api.erafieldAccountSecurity});
 t.after(()=>controller.dispose());await controller.verify();
 const link=handlers.get("erafield:account-security:linkDiscord");
 assert.equal((await link({...event,senderFrame:{...event.senderFrame}})).phase,"unavailable");
 assert.equal((await link(event,"google")).phase,"unavailable");assert.deepEqual(f.log,[]);
 const security=getNativeAccountSecurity(controller);
 assert.equal((await security.linkDiscord()).phase,"complete");
 assert.deepEqual(getNativeAccountDetails(controller).linkedProviders,["email","discord"]);
 assert.deepEqual(f.log,["read","discord","logout","dispose","read","cache"]);
 runtime.linkDiscord=async()=>{view.presentationEpoch="3".repeat(32);return {phase:"linked"};};
 assert.equal((await link(event)).phase,"session_changed");
});
