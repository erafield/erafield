import test from "node:test";
import assert from "node:assert/strict";
import {setRuntimeAssetEndpoints} from "./assets.js";
import {readStrictCanonicalBundle,mutateCanonicalTurnState} from "./gameState.js";
import {assertGmCommitBasis} from "../Game/AI/gmReview.js";
const keys=["actions","chat","events","game","world","colors"];
const store=new Map();let writes=0,submitted=null;
const game={country:"France",gameDate:"1912-01-01",startDate:"1912-01-01",round:1};
const reset=()=>{setRuntimeAssetEndpoints({token:"gm-strict-"+Math.random()});store.clear();writes=0;submitted=null;for(const [k,v] of Object.entries({actions:[],chat:[],events:[],game,world:{notes:"original"},colors:{}}))store.set(k,JSON.stringify(v));};
globalThis.fetch=async (url,init={})=>{
 if(String(url).startsWith("/api/runtime/turn-commit")){
  submitted=JSON.parse(String(init.body));writes++;
  const assets=Object.fromEntries(keys.map(k=>[k,submitted[k]]));
  for(const [k,v] of Object.entries(assets))store.set(k,JSON.stringify(v));
  return new Response(JSON.stringify({assets,transactionId:"strict-test"}),{status:200,headers:{"Content-Type":"application/json"}});
 }
 const k=/\/api\/runtime\/json\/(\w+)/.exec(String(url))?.[1];
 return store.has(k)?new Response(store.get(k),{status:200,headers:{"Content-Type":"application/json"}}):new Response("missing",{status:404});
};
test("strict GM bundle and canonical mutation refuse missing/malformed documents without PUT",async()=>{
 reset();store.delete("events");
 await assert.rejects(readStrictCanonicalBundle());
 await assert.rejects(mutateCanonicalTurnState(()=>({world:{notes:"unsafe"}}),{strictRead:true}));
 assert.equal(writes,0);
 reset();store.set("events","{}");
 await assert.rejects(readStrictCanonicalBundle(),/Invalid canonical document/);
 await assert.rejects(mutateCanonicalTurnState(()=>({world:{notes:"unsafe"}}),{strictRead:true}));
 assert.equal(writes,0);
});
test("queued canonical GM commit compares actual raw documents and refuses stale basis",async()=>{
 reset();const {basis}=await readStrictCanonicalBundle();
 store.set("world",JSON.stringify({notes:"concurrent"}));
 await assert.rejects(mutateCanonicalTurnState(latest=>{assertGmCommitBasis(basis,latest.canonicalReadBasis);return {world:{notes:"unsafe"}};},{strictRead:true,expectedGameId:"a"}),/Canonical state changed/);
 assert.equal(writes,0);assert.equal(JSON.parse(store.get("world")).notes,"concurrent");
});
test("strict canonical GM commit sends the expected campaign and retains fresh untouched action data",async()=>{
 reset();const {basis}=await readStrictCanonicalBundle();
 store.set("actions",JSON.stringify([{id:"a",title:"New order",description:"A new order",status:"pending"}]));
 const result=await mutateCanonicalTurnState(latest=>{assertGmCommitBasis(basis,latest.canonicalReadBasis);return {world:{...latest.world,notes:"accepted"}};},{strictRead:true,expectedGameId:"a",preserveApprovedEvents:true});
 assert.equal(writes,1);assert.equal(submitted.expectedGameId,"a");assert.equal(result.world.notes,"accepted");assert.equal(submitted.actions[0].id,"a");assert.equal(submitted.game.round,1);
});
