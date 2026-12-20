import test from "node:test";
import assert from "node:assert/strict";
import {normalizeInstitutionVotingRule} from "../../runtime/institutions.js";
import {profileVote,lacksAdmissionRule} from "./institutionProfileSummary.js";

function fixture(n,rule) {
  return {members:Array.from({length:n},(_,i)=>({polity:"State "+i,status:"member",role:"member"})),
    charter:{votingRule:normalizeInstitutionVotingRule(rule)}};
}
test("a profile separates attendance from support and excludes suspended members",()=>{
  const i=fixture(55,{type:"two-thirds",quorum:.6667});
  i.members[0].status="suspended";
  const before=structuredClone(i);
  const v=profileVote(i);
  assert.deepEqual([v.rows.length,v.needed,v.attendance],[54,36,37]);
  assert.deepEqual(i,before);
});
test("ordinary threshold changes with eligible status and strictness",()=>{
  const i=fixture(29,{type:"qualified-majority",threshold:.55,quorum:.5,eligibleStatuses:["member"]});
  i.members.slice(-2).forEach(m=>m.status="candidate");
  const v=profileVote(i);
  assert.deepEqual([v.rows.length,v.needed,v.attendance],[27,15,14]);
  for(const [type,needed] of [["simple-majority",6],["qualified-majority",5],["consensus",10],["unanimity",10]]){
    assert.equal(profileVote(fixture(10,{type,threshold:.5})).needed,needed);
  }
});
test("automatic veto holders must support a Yes or No split, weighted rules omit a headcount",()=>{
  const opts={type:"simple-majority",threshold:.5,vetoPolities:["State 1","State 2","State 3","State 4"]};
  assert.equal(profileVote(fixture(5,opts)).needed,3);
  assert.equal(profileVote(fixture(5,{...opts,negativeVoteIsVeto:true})).needed,4);
  assert.equal(profileVote(fixture(5,{type:"weighted"})).needed,null);
  assert.equal(profileVote(fixture(0,opts)),null);
  assert.equal(profileVote(fixture(2,{type:"unspecified"})),null);
});
test("admission warning checks the explicit override, ordinary rule and fallback",()=>{
  const empty={type:"unspecified"}, valid={type:"consensus"};
  const charter={votingRule:valid,proposalRules:{},lifecycle:{accession:{mode:"approval"},approvalRule:empty}};
  assert.equal(lacksAdmissionRule(charter),false);
  charter.proposalRules.accession=empty;
  assert.equal(lacksAdmissionRule(charter),true);
  charter.lifecycle.approvalRule=valid;
  assert.equal(lacksAdmissionRule(charter),false);
  charter.lifecycle.approvalRule=empty;
  charter.lifecycle.accession.mode="direct";
  assert.equal(lacksAdmissionRule(charter),false);
});
