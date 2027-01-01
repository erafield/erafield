import test from "node:test";
import assert from "node:assert/strict";
import {createWorkshopChecks,workshopCards,readWorkshopRevisions,installWorldUpdate} from "./workshopUpdates.js";
import {CATALOGUE_DESKTOP_ORIGIN as origin} from "../../server/erafieldPublicCatalogueContract.js";

const id=n=>"30781508-1960-47d9-a8cb-"+String(n).padStart(12,"0");
const world=n=>({id:"workshop-"+id(n+200),name:"Same title",workshopRevision:"30781508",workshopScenarioId:id(n),workshopVersionId:id(n+300)});
const head={scenarioId:id(1),versionId:id(10),ordinal:2,sha256:"a".repeat(64),mediaType:"application/zip",packageBytes:8550123};
const latest={...world(1),name:"Renamed",id:"workshop-"+id(700),workshopVersionId:head.versionId};
const response=items=>Response.json({schemaVersion:1,items},{headers:{"Cache-Control":"no-store"}});

test("only guest metadata for exact IDs crosses the desktop gateway",async()=>{
 const rows=await readWorkshopRevisions([id(1)],{origin,request:req=>{
  assert.equal(req.credentials,"omit");
  assert.equal(req.method,"GET");
  assert.equal(req.url,origin+"/v1/workshop?revisions="+id(1));
  assert.equal(req.headers.has("authorization"),false);
  return response([head]);
 }});
 assert.deepEqual(rows,[head]);
 for(const rows of [[head,head],[{...head,scenarioId:id(2)}],[{...head,ordinal:0}],[{...head,sha256:"bad"}],[{...head,profileId:id(4)}]]){
  await assert.rejects(readWorkshopRevisions([id(1)],{origin,request:()=>response(rows)}));
 }
 for(const ids of [[id(1),id(1)],["short"],Array.from({length:49},(_,i)=>id(i))]){
  let called=false;
  await assert.rejects(readWorkshopRevisions(ids,{origin,request:()=>{called=true;}}));
  assert.equal(called,false);
 }
});

test("reopening Worlds joins pending reads and uses the cache. Manual checks ask for one listing",async()=>{
 let time=0;
 const calls=[],checks=createWorkshopChecks(async ids=>{calls.push(ids);return [];},()=>time);
 const worlds=Array.from({length:49},(_,i)=>world(i+1));
 const other=[{...world(51),id:"default"},{...world(52),id:"local"},{...world(53),workshopScenarioId:"no"}];
 await checks.check(other);
 assert.equal(calls.length,0);
 await Promise.all([checks.check([...worlds,...other,latest]),checks.check(worlds),checks.check([latest],{manual:true})]);
 assert.deepEqual(calls.map(x=>x.length),[48,1]);
 assert.equal(new Set(calls.flat()).size,49);
 time=899999;
 await checks.check(worlds);
 assert.equal(calls.length,2);
 await checks.check([latest],{manual:true});
 assert.deepEqual(calls[2],[head.scenarioId]);
 time=900000;
 await checks.check(worlds);
 assert.equal(calls[3].length,48);
 assert.ok(!calls[3].includes(head.scenarioId));
});

test("a full public ID match survives title changes, short hash collisions, local edits and side-by-side installs",async()=>{
 const checks=createWorkshopChecks(async()=>[head]);
 const old={...world(1),workshopEdited:true},other=world(2);
 await checks.check([old,other]);
 const cards=workshopCards([old,other],checks.snapshot());
 assert.equal(cards.get(old.id).update,head);
 assert.match(cards.get(old.id).source,/Edited copy.*v2 available/);
 assert.equal(cards.get(other.id).update,null);
 const both=workshopCards([old,latest],checks.snapshot());
 assert.equal(both.get(old.id).update,null);
 assert.equal(both.get(old.id).latestId,latest.id);
 assert.equal(both.get(latest.id).update,null);
 assert.match(both.get(latest.id).source,/Workshop.*v2$/);
 assert.equal(workshopCards([old],checks.snapshot()).get(old.id).update,head);
});

test("offline and withdrawn worlds never claim to be current or block play",async()=>{
 let reads=0;
 const checks=createWorkshopChecks(async()=>{if(++reads===1)throw Error();return [];});
 const old=world(1),card=()=>workshopCards([old],checks.snapshot()).get(old.id);
 await checks.check([old],{manual:true});
 assert.match(card().note,/Could not check/);
 assert.equal(card().update,null);
 await checks.check([old]);
 assert.equal(reads,1);
 await checks.check([old],{manual:true});
 assert.match(card().note,/No public/);
 assert.equal(card().update,null);
});

test("only the chosen native version is installed. No replacement, implicit play or repeated download",async()=>{
 const old=Object.freeze({...world(1),workshopEdited:true});
 const calls=[];
 const options={world:old,head,current:()=>true,
  api:{async install(target){calls.push(target);return {phase:"installed",localScenarioId:latest.id,replayed:false};}},
  transfer:{async withTransfer(start,current){assert.ok(current());return start();}},
  refresh:async opts=>{assert.deepEqual(opts,{force:true});return {scenarios:[old,latest]};}};
 for(const changes of [{world:world(2)},{world:latest},{current:()=>false}]){
  assert.equal((await installWorldUpdate({...options,...changes})).phase,"selection_changed");
 }
 assert.equal(calls.length,0);
 assert.equal((await installWorldUpdate(options)).localScenarioId,latest.id);
 const {ordinal,...target}=head;
 assert.deepEqual(calls,[target]);
 assert.equal((await installWorldUpdate({...options,refresh:async()=>({scenarios:[old]})})).phase,"refresh_needed");
 assert.equal(calls.length,2);
 assert.equal((await installWorldUpdate({...options,api:{install:()=>({phase:"not_available"})},refresh:()=>assert.fail()})).phase,"not_available");
});
