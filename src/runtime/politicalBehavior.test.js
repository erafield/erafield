/*! erafield - political decision boundaries. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { domesticConstraint } from "./politicalBehavior.js";

test("quiet governments respond to weak mandates without inventing polling or policy",()=>{
  const date="1901-05-01";
  const decide=(government,patch={})=>domesticConstraint({government,...patch},date);
  for (const approval of [undefined,null,NaN,"2",26,-1]) assert.equal(decide({approval}),"");
  assert.match(decide({approval:25}),/approval is low/);
  assert.match(decide({stability:20}),/stability is low/);
  assert.equal(decide({approval:5,date:"1901-05-02"}),"");
  assert.equal(decide({stability:8},{private:true}),"");
  const politicalPressures={updatedAt:date,issues:{war_weariness:{strain:85}}};
  assert.match(decide({approval:20},{politicalPressures}),/War weariness/);
  politicalPressures.updatedAt="1901-03-01";
  assert.match(decide({approval:20},{politicalPressures}),/approval is low/);
});
