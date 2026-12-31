/*! erafield - independent, dated evidence for electoral context. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {electionAssessmentEvidence} from "./electionAssessmentEvidence.js";
import {applyElectionAssessment} from "./electionAssessment.js";

const day="2028-04-04", earlier="2028-04-03", vote="2028-04-05";
const polityKey="Island", kind="legislative";
const row={id:"ballot",kind,scope:"national",polityKey,latestDate:vote};
const factor=(partyId,condition)=>({partyId,condition});
const fatigue=factor("g","incumbent-fatigue"), split=factor("a","weak-organisation");
const advantage=factor("a","established-advantage"), alliance=factor("a","broad-alliance");
const model={signals:"public support",weighted:[{id:"g",weight:50},{id:"a",weight:40},{id:"b",weight:10}]};
const record=(kind,result,date=day)=>({kind,polityKey,status:"confirmed",date,eventId:kind+date,result});
const lost=()=>record("confidence",{act:"confidence",quorate:true,yes:33,no:67,threshold:51,passed:false});
const campaign=(act="attack",when=day)=>record("campaign",{act,electionId:row.id,partyIds:["a","b"]},when);
const move=act=>record("party",{act,partyId:"b",transfers:[{fromPartyId:"a",toPartyId:"b",seats:1}]});

function fixture(...rows) {
  const world={politicalRecords:rows};
  const actor={polityKey,government:{rulingPartyIds:["g"],approval:40},
    parties:["g","a","b"].map(id=>({id}))};
  const evidence=(asOf)=>electionAssessmentEvidence(world,row,actor,kind,asOf);
  const apply=(...factors)=>applyElectionAssessment({world,row,actor,parties:actor.parties,kind,model,
    assessment:{electionId:row.id,polityKey,electionKind:kind,
      context:{basis:"historical",asOf:vote,confidence:"high",factors}}});
  return {evidence,apply,actor,world};
}

test("confidence labels, government approval and narrative do not constitute evidence",()=>{
  for (const approval of [undefined,0,12,40,50,85]) {
    const {apply,actor}=fixture(record("campaign",{electionId:row.id,act:"development",partyIds:["g"],
      summary:"The government faces voter fatigue after losing a no-confidence motion."}));
    actor.government.approval=approval;
    assert.equal(apply(fatigue),model);
    assert.deepEqual(apply(fatigue,advantage),apply(advantage));
    assert.deepEqual(apply(split, fatigue),model);
  }
  const {apply}=fixture(lost());
  assert.deepEqual(apply(fatigue).assessment.changes,[{partyId:"g",conditions:["incumbent-fatigue"],percent:-3}]);
  const absent=fixture(lost());
  absent.actor.government.approval=85;
  assert.equal(absent.apply(fatigue),model);
});

test("fatigue eligibility expires and does not transfer across cabinets or superseding votes",()=>{
  const rescued=lost();
  Object.assign(rescued.result,{yes:60,no:40,passed:true});
  for (const update of [rescued,record("government",{act:"appointment"}),record("coalition",{act:"change"})]) {
    for (const records of [[update,lost()],[lost(),update]]) assert.equal(fixture(...records).apply(fatigue),model);
  }
  const defeated=lost();
  Object.assign(defeated.result,{act:"no-confidence",yes:60,no:40,passed:true});
  assert.deepEqual(fixture(defeated).evidence(),[{...fatigue,date:day}]);
  assert.deepEqual(fixture(defeated).evidence(earlier),[]);
  for (const patch of [{date:vote},{date:"2028-04-06"},{date:"2028-02-01"},{date:"yesterday"},
    {private:true},{hidden:true},{audience:["owner"]},{visibility:"restricted"},{historyEvidenceExcluded:true},
    {status:"pending"},{eventId:""},{polityKey:"Elsewhere"}]) {
    assert.equal(fixture({...lost(),...patch}).apply(fatigue),model);
  }
  for (const patch of [{yes:"3"},{quorate:false},{passed:true},{threshold:12},{act:"investiture"},
    {secret:true},{polityKey:"Elsewhere"},{date:earlier}]) {
    const event=lost(); Object.assign(event.result,patch);
    assert.equal(fixture(event).apply(fatigue),model);
  }
});

test("only typed same-contest public opposition conflict can support fragmentation",()=>{
  const fragment=factor("a","opposition-fragmentation");
  const x=fixture(campaign(),campaign(),move("split"));
  assert.deepEqual(x.apply(fragment,split).assessment.changes,[
    {partyId:"a",conditions:["opposition-fragmentation","weak-organisation"],percent:-6}]);
  assert.deepEqual(x.apply(fragment,split),x.apply(split,fragment));
  const bridge=campaign("endorsement");
  assert.equal(fixture(bridge,campaign("attack",earlier)).apply(fragment),model);
  for (const patch of [{electionId:"later"},{partyIds:["a","g"]},{partyIds:["a","a"]},
    {partyIds:["a","unknown"]},{partyIds:["a"]},{act:"debate"}]) {
    const event=campaign();Object.assign(event.result,patch);
    assert.equal(fixture(event).apply(fragment),model);
  }
  const hidden=fixture(campaign());
  hidden.actor.parties[2].secret=true;
  assert.equal(hidden.apply(fragment),model);
  const transfer=move("split");
  transfer.result.transfers[0].private=true;
  assert.equal(fixture(transfer).apply(split),model);
});

test("two unsupported positive interpretations cannot double a party's bonus",()=>{
  const {apply}=fixture();
  const result=apply(advantage,alliance);
  assert.deepEqual(result,apply(alliance,advantage));
  assert.equal(result.assessment.changes[0].percent,3);
  assert.equal(result.assessment.changes[0].conditions.length,1);
  const merger=move("merger");
  const confirmed=fixture(merger).apply(factor("b","broad-alliance"),factor("b","established-advantage"));
  assert.equal(confirmed.assessment.changes[0].percent,6);
});
