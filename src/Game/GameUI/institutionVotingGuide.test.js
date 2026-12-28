/*! erafield | The editor and the council explain native voting results. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {sampleBallot} from "./institutionSampleBallot.js";
import {decisionCounts,decisionText,ruleText,vetoText} from "./institutionVotingGuide.js";
import {institutionAuthoringDraft,upsertScenarioInstitution} from "../../runtime/institutionAuthoring.js";
import {buildInstitutionProposalView} from "../../runtime/institutionalDiplomacyView.js";
import {normalizeInstitutionVotingRule} from "../../runtime/institutions.js";

function fixture(changes={}){
  const draft=institutionAuthoringDraft();
  draft.name="Baltic Council";
  draft.membersText="Latvia\nEstonia\nLithuania";
  draft.charter.votingRule=normalizeInstitutionVotingRule({
    type:"weighted",threshold:.6,quorum:.5,weightsByPolity:{Latvia:3,Estonia:3,Lithuania:3},
    vetoPolities:["Latvia"],...changes,
  });
  const result=upsertScenarioInstitution({},draft);
  assert.equal(result.error,"");
  return result.institution;
}

test("a country with veto rights can oppose a motion without vetoing it",()=>{
  const i=fixture(),rule=i.charter.votingRule;
  const no=sampleBallot(i,new Map([["Latvia","no"]]));
  assert.equal(no.tally.status,"passed");
  assert.match(decisionText(rule,no.tally),/6 of 9 voting points/);
  assert.match(vetoText(rule),/choose Veto/);
  const veto=sampleBallot(i,new Map([["Latvia","veto"]]));
  assert.equal(veto.tally.status,"vetoed");
  assert.match(decisionText(rule,veto.tally),/Latvia blocked/);
  const automatic=fixture({negativeVoteIsVeto:true});
  const stopped=sampleBallot(automatic,new Map([["Latvia","no"]]));
  assert.equal(stopped.tally.status,"vetoed");
  assert.match(decisionText(automatic.charter.votingRule,stopped.tally),/automatically/);
});

test("strict and inclusive cutoffs, quorum and abstentions are explained separately",()=>{
  const i=fixture({weightsByPolity:{Latvia:4,Estonia:3,Lithuania:3}});
  const t=sampleBallot(i,new Map([["Latvia","no"]])).tally;
  assert.equal(t.status,"failed");
  assert.match(decisionText(i.charter.votingRule,t),/6 of 10 voting points in favour \(60%\)/);
  assert.match(ruleText(i.charter.votingRule),/More than 60%/);
  assert.match(ruleText({type:"qualified-majority",threshold:.6}),/At least 60%/);
  const few=sampleBallot(i,new Map([["Latvia","absent"],["Estonia","absent"]])).tally;
  assert.match(decisionText(i.charter.votingRule,few),/Only 1 of 3.*At least 2/);
  for(const policy of ["count-against","exclude"]){
    const council=fixture({abstentionPolicy:policy});
    const result=sampleBallot(council,new Map([["Estonia","abstain"]])).tally;
    assert.equal(result.participating,3);
    assert.ok(decisionText(council.charter.votingRule,result).includes(policy==="exclude"?"6 of 6":"6 of 9"));
  }
});

test("a council decision uses the saved rule, keeps open votes private and survives charter edits",()=>{
  const i=fixture(),rule=i.charter.votingRule;
  const voting={rule,eligibleVoters:i.members.map(m=>m.polity),ballots:{Estonia:{polity:"Estonia",choice:"no",reason:"private-opinion"}}};
  const open=buildInstitutionProposalView(i,{status:"voting",voting},"Latvia");
  assert.equal(open.playerCanVeto,true);
  assert.deepEqual(open.closedBallots,[]);
  assert.ok(!JSON.stringify(open).includes("private-opinion"));
  voting.outcome=sampleBallot(i,new Map([["Estonia","no"]])).tally;
  i.charter.votingRule=normalizeInstitutionVotingRule({type:"consensus"});
  const closed=buildInstitutionProposalView(i,JSON.parse(JSON.stringify({status:"passed",voting})),"Latvia");
  assert.equal(closed.decisionRule.type,"weighted");
  assert.match(decisionText(closed.decisionRule,closed.outcome),/6 of 9/);
  assert.equal(decisionText(closed.decisionRule,{status:"passed"}),"");
});

test("closed results count an automatic veto once without changing the saved tally",()=>{
  for (const [choice,automatic] of [["no",true],["veto",false],["no",false]]){
    const council=fixture({negativeVoteIsVeto:automatic});
    const {rows,tally}=sampleBallot(council,new Map([["Latvia",choice],["Estonia","no"]]));
    const original=structuredClone(tally);
    const counts=decisionCounts(tally,rows);
    assert.deepEqual(tally,original);
    assert.equal(counts.veto,automatic||choice==="veto"?1:0);
    assert.equal(counts.no+counts.veto,2);
    assert.equal(counts.yes+counts.no+counts.abstain+counts.veto,tally.participating);
  }
  assert.deepEqual(decisionCounts(null,[{choice:"no"},{choice:"abstain"}]),{yes:0,no:1,abstain:1,veto:0});
});
