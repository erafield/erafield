import test from "node:test";
import assert from "node:assert/strict";
import { observeCommunityLocalImports, refreshNativeCommunityImport } from "./erafieldCommunityLibrary.js";
const fixture=()=> {
  let state={result:null};
  const listeners=new Set();
  return {getSnapshot:()=>state,subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},
    update:result=>{state={result};for(const fn of listeners)fn();},listeners};
};
const tick=()=>Promise.resolve();
test("only verified local import receipts trigger a native catalogue read",async()=>{
  const c=fixture(),calls=[];
  const stop=observeCommunityLocalImports(c,()=>calls.push("read"));
  for(const result of [null,{kind:"install",status:"uncertain"},{kind:"upload",status:"complete",remoteAccepted:true},{kind:"head",status:"complete",revisionId:"rev"},{kind:"submission",status:"complete"},{kind:"restore",status:"complete"}])c.update(result);
  await tick();assert.deepEqual(calls,[]);
  c.update({kind:"install",status:"partial",localId:"workshop-a"});
  c.update({kind:"install",status:"complete",localId:"workshop-a"});
  c.update(null);
  await tick();assert.deepEqual(calls,["read"]);
  c.update({kind:"restore",status:"complete",localId:"cloud-b"});
  await tick();assert.deepEqual(calls,["read","read"]);
  stop();assert.equal(c.listeners.size,0);
  c.update({kind:"install",status:"complete",localId:"workshop-c"});await tick();assert.equal(calls.length,2);
});
test("an already committed receipt is observed at remount and a disposed observer does not read",async()=>{
  const c=fixture();let reads=0;
  c.update({kind:"restore",status:"complete",localId:"cloud-existing"});
  const stop=observeCommunityLocalImports(c,()=>reads++);
  await tick();assert.equal(reads,1);
  c.update({kind:"restore",status:"complete",localId:"cloud-new"});
  stop();await tick();assert.equal(reads,1);
});
test("native read failure does not alter the receipt or trigger a repeated read on state updates",async()=>{
  const c=fixture();let reads=0;
  const stop=observeCommunityLocalImports(c,async()=>{reads++;throw Error("read failed");});
  const result={kind:"install",status:"complete",localId:"workshop-a"};
  c.update(result);await tick();await tick();
  c.update({...result});await tick();assert.equal(reads,1);assert.deepEqual(c.getSnapshot().result,result);stop();
});


test("confirmed native install/restore and uncertain local commits refresh the actual catalogue without retry",async()=>{
 let reads=0;const refresh=()=>{reads++;};
 for(const [kind,result] of [[null,{phase:"downloaded"}],["install",{phase:"review_required"}],["install",{phase:"restored"}],["restore",{phase:"cancelled"}],[null,{phase:"outcome_unknown"}]])assert.equal(await refreshNativeCommunityImport(kind,result,refresh),"not_needed");
 assert.equal(reads,0);
 for(const [kind,result] of [["install",{phase:"installed"}],["install",{phase:"installed",replayed:true}],["restore",{phase:"restored"}],["install",{phase:"outcome_unknown"}]])assert.equal(await refreshNativeCommunityImport(kind,result,refresh),"refreshed");
 assert.equal(reads,4);
 assert.equal(await refreshNativeCommunityImport("install",{phase:"installed"},async()=>{throw Error("read failed");}),"read_failed");
});
