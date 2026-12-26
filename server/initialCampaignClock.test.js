import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {actorStamp,assertActorStamp,assertRuntimeActorWrite} from "./runtimeActorTransition.js";
import {createAdvisorContact} from "../src/runtime/advisorThreads.js";

test("legacy unadvanced clocks alone admit the implicit opening round",()=>{
 const game={country:"France",startDate:"2016-01-01",gameDate:"2016-01-01"};
 const stamp={country:"France",revision:0,round:1,gameDate:game.gameDate};
 assert.deepEqual(actorStamp(game),stamp);
 assertActorStamp(stamp,game);
 assertRuntimeActorWrite("advisor","save",JSON.stringify(stamp),"save",game);
 assert.equal(Object.hasOwn(game,"round"),false);
 for(const bad of [{...game,round:null},{...game,round:0},{...game,round:"bad"},{...game,round:1.2},{...game,gameDate:"2016-01-02"},{...game,startDate:""},{...game,startDate:"bad",gameDate:"bad"},{...game,playerControl:{version:1,revision:1,formerCountries:["Spain"]}}]){
  assert.throws(()=>actorStamp(bad),/invalid campaign clock/);
 }
 assert.throws(()=>assertRuntimeActorWrite("advisor","save",JSON.stringify({...stamp,revision:1}),"save",game),/controlling actor changed/);
 assert.throws(()=>assertRuntimeActorWrite("advisor","other",JSON.stringify(stamp),"save",game),/invalid actor write target/);
});

test("desktop fresh scenario copy persists round before first scoped recipient save",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oh-opening-clock-"));process.env.OH_DATA_DIR=dir;
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=await import("./libraryStore.js");
 const scenarioId=store.createScenario({name:"Opening clock QA"}).scenario.id;
 const authored={country:"France",startDate:"1912-01-01",gameDate:"1912-01-01"};
 store.updateScenario(scenarioId,{game:authored});
 const before=store.getScenarioDetails(scenarioId).data.game;
 assert.equal(Object.hasOwn(before,"round"),false);
 const id=store.createGame({scenarioId,name:"Clock QA",setActive:true}).game.id;
 const game=store.readRuntimeJsonAsset("game").data;
 assert.equal(game.round,1);
 const rows=createAdvisorContact([],{id:"advisor-finance-qa",name:"QA Finance",title:"Minister of Finance"});
 const options={expectedGameId:id,expectedActor:JSON.stringify(actorStamp(game)),controlSession:JSON.stringify({gameId:id,revision:0})};
 store.writeRuntimeJsonAsset("advisor",rows,options);
 assert.deepEqual(store.readRuntimeJsonAsset("advisor").data,rows);
 assert.deepEqual(store.getScenarioDetails(scenarioId).data.game,before);
 // Simulate the actual historical on-disk omission, only in this test profile.
 const {round,...legacy}=game;
 assert.equal(round,1);
 fs.writeFileSync(path.join(dir,"games",id,"game.json"),JSON.stringify(legacy));
 const revised=createAdvisorContact(rows,{id:"advisor-trade-qa",name:"QA Trade",title:"Minister of Trade"});
 store.writeRuntimeJsonAsset("advisor",revised,options);
 assert.deepEqual(store.readRuntimeJsonAsset("advisor").data,revised);
 assert.deepEqual(store.readRuntimeJsonAsset("game").data,legacy);
 store.writeRuntimeJsonAsset("game",{...game,round:3});
 const clone=store.createGame({seedGameId:id,name:"Clock clone"}).game.id;
 assert.equal(store.getGameDetails(clone).data.game.round,3);
});
