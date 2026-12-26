/*! erafield | Campaign presentation regressions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {describeCountry,ballotOptions,groupedMembership,otherBusiness} from "./institutionPresentation.js";

test("country lookup keeps canonical identities searchable and avoids partial aliases",()=>{
  const entry=describeCountry("LV",{name:"Republic of Latvia",aliases:["Latvia","LVA"]});
  assert.equal(entry.short,"Latvia");
  assert.deepEqual(entry.search,["lv","republic of latvia","latvia","latvia","lva"]);
  for(const [name,alias] of [["Bosnia and Herzegovina","Bosnia"],["United States of America","America"]]){
    assert.equal(describeCountry(name,{aliases:[alias]}).short,name);
  }
  assert.equal(describeCountry("X",{name:"Test",shortName:"Custom"}).short,"Custom");
});
test("membership counts keep non-member roles distinct",()=>{
  assert.equal(groupedMembership([{status:"member"},{status:"candidate"},{status:"member"}]),"2 members · 1 candidate");
});
test("hide a briefing duplicate only for the same institution and formal proposal",()=>{
  const item={institutionId:"a",issueRef:"proposal:1",status:"formal"};
  const other={...item,institutionId:"b"},topic={...item,status:"queued"};
  assert.deepEqual(otherBusiness({votingAttention:[{institutionId:"a",proposalId:"1"}],ownAgenda:[item,other,topic]}),[other,topic]);
});
test("automatic veto labels No while explicit veto is a separate choice for eligible voters only",()=>{
  const rule={decisionRule:{negativeVoteIsVeto:true}};
  assert.deepEqual(ballotOptions(rule).map(x=>x[0]),["yes","no","abstain"]);
  assert.equal(ballotOptions({...rule,playerCanVeto:true})[1][1],"No (veto)");
  assert.equal(ballotOptions({playerCanVeto:true})[3][0],"veto");
});
