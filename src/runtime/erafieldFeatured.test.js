import test from "node:test";
import assert from "node:assert/strict";
import {spotlight} from "./erafieldFeatured.js";

test("one launch draw picks any of five worlds, stable for remounts and refreshes",()=>{
 const items=Array.from({length:6},(_,i)=>Object.freeze({scenarioId:String(i),versionId:i}));
 for(let n=0;n<=5;n++){
  const rows=Object.freeze(items.slice(0,n));
  for(let i=0;i<n;i++){
   const ordered=spotlight(rows,(i+.5)/n);
   assert.equal(ordered[0],rows[i]);
   assert.deepEqual(ordered.slice(1),rows.filter(x=>x!==rows[i]));
  }
  assert.deepEqual(spotlight(rows),spotlight(rows.map(x=>({...x}))));
 }
 const first=spotlight([items[0],{...items[0],versionId:40},...items.slice(1)],.9999);
 assert.equal(first.length,5);
 assert.equal(first[0].scenarioId,"4");
 assert.equal(new Set(first.map(r=>r.scenarioId)).size,5);
});
