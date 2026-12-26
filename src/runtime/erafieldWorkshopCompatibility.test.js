import test from "node:test";
import assert from "node:assert/strict";
import {inspectWorkshopFile,installWorkshopFile,workshopCheck,subscribeWorkshopChecks} from "./erafieldWorkshopCompatibility.js";
const target={scenarioId:"first",versionId:"v1",sha256:"a".repeat(64),mediaType:"application/json",packageBytes:100};
test("format checks follow the exact package across listings and never infer compatibility from reachability",async()=>{
 const events=[],unsubscribe=subscribeWorkshopChecks(()=>events.push(workshopCheck(target)));
 assert.equal(workshopCheck(target),"unchecked");
 const op=inspectWorkshopFile({inspect:async()=>({phase:"file_readable"})},target);
 assert.equal(workshopCheck(target),"checking");
 assert.deepEqual(await inspectWorkshopFile({},target),{phase:"busy"});
 await op;
 unsubscribe();
 assert.deepEqual(events,["checking","file_readable"]);
 assert.equal(workshopCheck({...target,title:"edited",updatedAt:"new"}),"file_readable");
 for(const [k,v] of Object.entries(target))assert.equal(workshopCheck({...target,[k]:v+"2"}),"unchecked");
 const other={...target,versionId:"v3"};
 for(const result of ["selection_changed","unavailable","installed",null,"file_rejected"]){
  await inspectWorkshopFile({inspect:async()=>{if(!result)throw Error();return {phase:result};}},other);
  assert.equal(workshopCheck(other),result==="file_rejected"?result:"check_unavailable");
 }
 for(const row of [target,other])await inspectWorkshopFile({inspect:async()=>({phase:"unavailable"})},row);
 assert.equal(workshopCheck(other),"file_rejected");
 assert.equal(workshopCheck(target),"file_readable");
 await inspectWorkshopFile({inspect:async()=>({phase:"file_readable"})},other);
 assert.equal(workshopCheck(other),"file_readable");
});
test("a previous install cannot stand in for a current decode",async()=>{
 const row={...target,versionId:"v2"};
 const run=replayed=>installWorkshopFile({install:async()=>({phase:"installed",replayed})},row);
 await run(true);assert.equal(workshopCheck(row),"unchecked");
 await run(false);assert.equal(workshopCheck(row),"file_readable");
});
