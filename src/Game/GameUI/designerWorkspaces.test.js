import test from "node:test";
import assert from "node:assert/strict";
import { DESIGNER_WORKSPACES, designerNavigationAllowed } from "./designerWorkspaces.js";

test("the approved eight workspaces are distinct and have no pending legacy routes",()=>{
  assert.deepEqual(DESIGNER_WORKSPACES.map(row=>row.key),["scenario","world","politics","institutions","military","stats","simulation","prompts"]);
  assert.deepEqual(DESIGNER_WORKSPACES.filter(row=>row.legacy).map(row=>[row.key,row.legacy]),[]);
  assert.equal(new Set(DESIGNER_WORKSPACES.map(row=>row.key)).size,8);
});
test("navigation is unavailable while a save or authoring operation is running",()=>{
  for(const busy of [false,true])for(const operation of [false,true])
    assert.equal(designerNavigationAllowed(busy,operation),!busy&&!operation);
});
