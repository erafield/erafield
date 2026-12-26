import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {randomUUID,createHash} from "node:crypto";
import {tmpdir} from "node:os";
import fs from "node:fs";
import path from "node:path";
import {createPortableClient} from "./erafieldPortableSaves.mjs";
import {inspectPortableSave} from "../community-services/validation/zipEnvelope.mjs";

if(!process.env.ERAFIELD_DISPOSABLE_CLOUD_TEST){
 test("a private save restores as an independent game and map in a different profile",()=>{
  const temp=fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()),"erafield-portable-test-"));
  function run(phase){
    const base=path.join(temp,phase);
    for(const dir of ["data","assets","seed"])fs.mkdirSync(path.join(base,dir),{recursive:true});
    const env=Object.fromEntries(["SystemRoot","WINDIR","PATH","PATHEXT","TEMP","TMP","SystemDrive","COMSPEC"].map(k=>[k,process.env[k]]));
    execFileSync(process.execPath,[fileURLToPath(import.meta.url),temp,phase],{timeout:60000,env:{
      ...env,ERAFIELD_DISPOSABLE_CLOUD_TEST:"1",OH_DATA_DIR:path.join(base,"data"),
      OH_ASSETS_DIR:path.join(base,"assets"),OH_BUILT_IN_SEED_DIR:path.join(base,"seed"),
    }});
  }
  try{run("first");run("second");}finally{fs.rmSync(temp,{recursive:true,force:true});}
 });
}else{
 const [, ,temp,phase]=process.argv;
 assert.match(path.basename(temp),/^erafield-portable-test-[A-Za-z0-9]+$/);
 assert.equal(fs.realpathSync(path.dirname(temp)),fs.realpathSync(tmpdir()));
 assert.ok(["first","second"].includes(phase));
 const root=path.join(temp,phase,"data");
 assert.equal((await import("../server/dataDir.js")).DATA_DIR,root);
 globalThis.fetch=()=>{throw Error("OFFLINE_ONLY");};
 const store=await import("../server/libraryStore.js");
 const map=store.createScenario({id:"same-map",name:"Shared title",setActive:true}).scenario.id;
 const geometry={type:"FeatureCollection",features:[{type:"Feature",properties:{id:phase},geometry:{
   type:"Polygon",coordinates:[[[0,0],[0,2],[2,2],[2,0],[0,0]]]}}]};
 store.uploadScenarioAsset(map,"regionsGeojson",Buffer.from(JSON.stringify(geometry)));
 const game=store.createGame({id:"same-game",name:"Synthetic campaign",scenarioId:map,setActive:true}).game.id;
 const snapshots=[{id:"checkpoint",round:3,world:{test:phase}}];
 store.writeGameSnapshots(game,snapshots);
 const original=store.exportGameBundle(game);
 const storage=store.createNativeCommunityStorageOwner({root,profileId:randomUUID(),assertExclusiveProfile:()=>true,
   workshopOnly:true,ordinaryWorkshop:true,portableSaves:true,decodeWorkshopFile:()=>{},encodeWorkshopFile:()=>{},installRequestId:randomUUID});
 const file=path.join(temp,"upload.zip"),idFile=path.join(temp,"id.json");
 const ownerId="11111111-2222-3333-4444-555555555555";
 let sent=0;
 const lane={async portable(input,b){
   assert.equal(input.ownerId,ownerId);
   if(input.operation==="upload"){
     sent++;
     const {sha256,manifest,bundle}=await inspectPortableSave(b);
     assert.deepEqual(bundle.data,original.data);
     if(sent===1){
       fs.writeFileSync(file,b);
       fs.writeFileSync(idFile,JSON.stringify({revisionId:randomUUID(),requestId:input.id,sha256,bytes:b.length,...manifest}));
       return {phase:"outcome_unknown"};
     }
     const row=JSON.parse(fs.readFileSync(idFile));
     assert.equal(input.id,row.requestId);
     assert.equal(sha256,row.sha256);
     return {phase:"uploaded",value:{revisionId:row.revisionId,outcome:"advanced"}};
   }
   if(input.operation==="list")return {phase:"history",value:{revisions:[JSON.parse(fs.readFileSync(idFile))]}};
   return {phase:"downloaded",bytes:fs.readFileSync(file)};
 }};
 const client=createPortableClient({storage,lane,version:"0.2.1",inspect:inspectPortableSave});

const ok=()=>true;
 if(phase==="first"){
   assert.equal((await client(ownerId,"upload",game,ok,()=>false)).phase,"cancelled");
   assert.equal(sent,0);
   for(const expected of ["outcome_unknown","advanced","unchanged"])
     assert.equal((await client(ownerId,"upload",game,ok,ok)).phase,expected);
   assert.equal(sent,2);
   store.setActiveGameHold(()=>"pending");
   await assert.rejects(client(ownerId,"upload",game,ok,ok),/PENDING_TURN/);
 }else{
   const row=JSON.parse(fs.readFileSync(idFile));
   const result=await client(ownerId,"restore",row.revisionId,ok,ok);
   assert.equal(result.phase,"restored");
   const restored=store.exportGameBundle(result.localGameId);
   assert.notEqual(restored.scenarioRef.scenarioId,map);
   assert.equal(store.exportScenarioBundle(restored.scenarioRef.scenarioId).assets.regionsGeojson.data.features[0].properties.id,"first");
   assert.deepEqual(store.exportScenarioBundle(map).assets.regionsGeojson.data,geometry);
   assert.deepEqual(store.readGameSnapshots(result.localGameId),[{...snapshots[0],world:{test:"first"}}]);
   assert.deepEqual(restored.data,(await inspectPortableSave(fs.readFileSync(file))).bundle.data);
   assert.equal(store.getGameCatalog().activeGameId,game);
   assert.equal(store.getScenarioCatalog().selectedScenarioId,map);
   assert.deepEqual(store.exportGameBundle(game).data,original.data);
 }
 storage.dispose();
}

import {EventEmitter} from "node:events";
import {installOrdinaryWorkshopBridge,ordinaryChannels} from "./erafieldOrdinaryWorkshopBridge.mjs";

if(!process.env.ERAFIELD_DISPOSABLE_CLOUD_TEST)test("automatic backups require consent, stop on conflict and never cross sessions",async t=>{
  t.mock.timers.enable({apis:["setInterval"]});
  const owner=randomUUID(),state={phase:"verified",account:{accountId:owner,emailVerified:true,profileComplete:true}};
  const frame={url:"http://127.0.0.1:4180/"};
  const sender=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false});
  let changed,allow=false,phase="advanced",ticks=0;
  const handlers=new Map(),noop=()=>{};
  const bridge=installOrdinaryWorkshopBridge({
    ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:sender,
    accountRuntime:{sessionClient:{getState:()=>state},subscribeSessionChange(f){changed=f;return noop;}},
    dialog:{showMessageBox:async()=>({response:allow?1:0})},readFile:noop,decodeFile:noop,normalizeMetadata:noop,
    workshop:{capture:noop,install:noop,list:noop,retry:noop,publish:noop,check:noop,
      async backup(account,op,key,fence,confirm){
        assert.equal(account,owner);assert.ok(fence());
        if(!await confirm({identity:"first",name:"Local",scenario:"Map"}))return {phase:"cancelled"};
        if(op==="tick")ticks++;
        return {phase};
      }},
  });
  t.after(()=>bridge.dispose());
  const call=(operation,id=null,senderFrame=frame)=>handlers.get(ordinaryChannels.backup)({sender,senderFrame},{operation,id});
  const advance=async()=>{t.mock.timers.tick(300000);await new Promise(r=>setImmediate(r));};
  assert.equal((await call("automatic","game",{...frame})).phase,"unavailable");
  assert.equal((await call("automatic","../file")).phase,"invalid_input");
  assert.equal((await call("automatic","game")).phase,"cancelled");
  await advance();assert.equal(ticks,0);
  allow=true;
  assert.equal((await call("automatic","game")).phase,"enabled");
  phase="pending_turn";await advance();
  assert.equal((await call("status")).id,"game");
  phase="conflict";await advance();await advance();
  assert.deepEqual(await call("status"),{phase:"status",id:null,lastBackup:"conflict"});
  assert.equal(ticks,2);
  phase="advanced";await call("automatic","game");
  changed();await advance();
  assert.equal(ticks,2);
  assert.deepEqual(await call("status"),{phase:"status",id:null,lastBackup:null});
  await call("automatic","game");await call("stop");await advance();assert.equal(ticks,2);
});
