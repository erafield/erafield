import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, mkdirSync, writeFileSync, realpathSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {bindManualCheck} from "../electron/erafieldDesktopUpdates.mjs";
import {canRemoveLocal,removeChosen,scenarioSource} from "../src/Game/GameUI/librarySelection.js";
import {ERAFIELD_NOTICE_IDS,UPDATES} from "../src/Game/GameUI/updates/notes.js";
import {MAP_RENDER_QUALITIES} from "../src/Game/Map/physicalAtlas.js";

test("the sidebar accepts only an argument-free check from its own game frame",()=>{
  let fn, invoked=0, detached;
  const origin="http://127.0.0.1:4141";
  const contents={mainFrame:{url:origin+"/"},isDestroyed:()=>false,ipc:{
    handle(name,handler){assert.equal(name,"erafield:desktop:check-updates");fn=handler;},
    removeHandler(name){detached=name;}
  }};
  const dispose=bindManualCheck(contents,origin,()=>invoked++);
  const event={sender:contents,senderFrame:contents.mainFrame};
  assert.equal(fn(event),true);
  assert.equal(fn(event,"anything"),false);
  assert.equal(fn({...event,sender:{}}),false);
  assert.equal(fn({...event,senderFrame:{url:origin}}),false);
  contents.mainFrame.url="http://127.0.0.1:4142/";
  assert.equal(fn(event),false);
  assert.equal(invoked,1);
  dispose();
  assert.equal(detached,"erafield:desktop:check-updates");
});

test("only eligible local records are selectable and retries exclude successes",async()=>{
  const item={id:"a",canDelete:true};
  assert(canRemoveLocal("games",item));
  assert(!canRemoveLocal("games",{...item,standIn:true}));
  assert(!canRemoveLocal("scenarios",{...item,gameCount:1}));
  assert(!canRemoveLocal("scenarios",item,new Set(["a"])));
  assert(!canRemoveLocal("scenarios",{...item,canDelete:false}));
  let live=false;
  const log=[];
  const failed=await removeChosen([item,{id:"b",name:"B"},item,{id:"c"}],async row=>{
    assert(!live);live=true;await Promise.resolve();live=false;log.push(row.id);
    if(row.id==="b")throw Error("In use");
  });
  assert.deepEqual(log,["a","b","c"]);
  assert.deepEqual(failed,[{id:"b",name:"B",reason:"In use"}]);
});

test("latest requires matching release evidence and local edits win",()=>{
  const item={id:"local",hubOrigin:{release:true,postId:5,bundleUrl:"file"}};
  const post={id:5,releaseUrl:"release",bundleUrl:"file"};
  assert.equal(scenarioSource(item),"Downloaded copy");
  assert.equal(scenarioSource(item,null,post),"Latest published copy");
  assert.equal(scenarioSource(item,null,{...post,id:7}),"Downloaded copy");
  item.hubOrigin.editedAt="2026-01-01";
  assert.equal(scenarioSource(item,null,post),"Edited copy");
});

test("history splits by source and map density preferences stay compatible",()=>{
  assert(ERAFIELD_NOTICE_IDS.has("2026-12-library-controls"));
  assert(ERAFIELD_NOTICE_IDS.has("2026-12-diplomatic-reply"));
  assert(!ERAFIELD_NOTICE_IDS.has("2026-11-orbital-beams"));
  assert(UPDATES.some(u=>u.id==="2026-11-orbital-beams"));
  assert.deepEqual(MAP_RENDER_QUALITIES.map(q=>[q.id,q.label,q.pixelRatio]),
    [["balanced","Low",1],["sharp","Medium",1.5],["ultra","High",2]]);
});

test("native selection, changes, linked saves, local Workshop metadata, deletion and recovery",async()=>{
  const root=realpathSync(mkdtempSync(path.join(tmpdir(),"erafield-library-")));
  const old=process.env.OH_DATA_DIR;
  process.env.OH_DATA_DIR=root;
  try {
    assert.equal((await import("./dataDir.js")).DATA_DIR,root);
    const save=(file,value)=>{const dest=path.join(root,file);mkdirSync(path.dirname(dest),{recursive:true});writeFileSync(dest,JSON.stringify(value));};
    const workshop="workshop-"+randomUUID(), ids=["a","b",workshop];
    save("scenario-manifest.json",{order:ids,selectedScenarioId:"a",version:2});
    save("game-manifest.json",{order:["test"],activeGameId:"test",version:2});
    save("games/test/game-instance.json",{scenarioId:"a",name:"One"});
    save("games/test/game.json",{country:"Latvia"});
    for(const id of ids){
      save("scenarios/"+id+"/scenario.json",{id,name:"Same name",createdAt:"2026-01-01",updatedAt:"2026-01-01"});
      save("scenarios/"+id+"/game.json",{startDate:"2026-01-01"});
    }
    save("scenarios/b/flags.json",{});
    const versionId=randomUUID(),scenarioId=randomUUID();
    save("scenarios/"+workshop+"/storage/erafield-workshop-file.json",{
      schema:"erafield-native-workshop-file/1",localScenarioId:workshop,profileId:randomUUID(),
      scenarioId,versionId,sha256:"a".repeat(64)
    });
    const lib=await import("./libraryStore.js");
    const start=lib.getLibraryCatalog();
    assert.equal(start.scenarios.length,3);
    const w=start.scenarios.find(s=>s.id===workshop);
    assert.equal(w.workshopRevision,versionId.slice(0,8));
    assert.equal(w.workshopScenarioId,scenarioId);
    assert.equal(w.workshopVersionId,versionId);
    assert.equal(w.sha256,undefined);
    assert(!w.workshopEdited && !w.profileId);
    assert.equal(lib.setSelectedScenario("b").scenarios[0].assetStatus.flags,true);
    lib.updateScenario(workshop,{name:"Custom"});
    assert.equal(lib.setSelectedScenario(workshop).scenarios[0].workshopEdited,true);
    assert.throws(()=>lib.deleteScenario("a"),/still used/);
    lib.deleteScenario("b");
    lib.deleteGame("test");
    const trash=lib.listTrash();
    assert.equal(trash.length,2);
    for(const item of trash)lib.restoreFromTrash(item.entry);
    const end=lib.getLibraryCatalog();
    assert.equal(end.scenarios.length,3);
    assert.equal(end.games.length,1);
    assert.equal(end.scenarios.find(s=>s.id==="a").gameCount,1);
  } finally {
    if(old===undefined)delete process.env.OH_DATA_DIR;
    else process.env.OH_DATA_DIR=old;
  }
});
