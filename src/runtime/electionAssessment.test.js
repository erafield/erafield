/*! erafield - political context validation. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {applyElectionAssessment,validatedElectionPolls} from "./electionAssessment.js";
import {electionExplanationLines} from "./electionExplanation.js";

const asOf="2030-10-17", day="2030-10-16", seed="2029-01-01", polityKey="Island";
const row={scope:"national",kind:"legislative",id:"national-1",polityKey,latestDate:asOf};
const model={signals:"support",weighted:[{id:"a",weight:70},{id:"b",weight:30},{id:"c",weight:0}]};
const fa={partyId:"a",condition:"established-advantage"},fb={partyId:"b",condition:"opposition-fragmentation"};
const request=()=>({electionId:row.id,polityKey,electionKind:row.kind,
  context:{asOf,confidence:"high",basis:"historical",factors:[fa,fb]}});
const setup=()=>({world:{politicalRecords:[
  {polityKey,kind:"campaign",eventId:"c1",date:day,status:"confirmed",
    result:{electionId:row.id,act:"attack",partyIds:["b","c"]}},
  {polityKey,kind:"party",eventId:"c2",date:day,status:"confirmed",
    result:{partyId:"a",act:"merger",transfers:[{fromPartyId:"old",toPartyId:"a",seats:1}]}},
  {polityKey,kind:"party",eventId:"c3",date:day,status:"confirmed",
    result:{partyId:"c",act:"split",transfers:[{fromPartyId:"b",toPartyId:"c",seats:1}]}},
]},actor:{government:{rulingPartyIds:["a"]},
  parties:["a","b","c"].map(id=>({id}))},seed,row});
function apply(assessment,env=setup()) {
  return applyElectionAssessment({...env,parties:env.actor.parties,kind:row.kind,model,assessment});
}

test("only typed pre-vote conditions for the exact legal contest have an effect",()=>{
  const base=request();
  const result=apply(base);
  assert.deepEqual(result.weighted.map(p=>p.weight),[72.1,29.1,0]);
  assert.deepEqual(apply({...base,context:{...base.context,basis:"scenario"}}).weighted,result.weighted);
  for (const patch of [{winnerId:"a"},{candidatePartyIds:["a","b"]},{votes:0},{electionId:"later"},
    {electionKind:"head-of-state"},{polityKey:"Elsewhere"},{results:[]},{context:null}]) {
    assert.equal(apply({...base,...patch}),model);
  }
  for (const patch of [{asOf:day},{asOf:"2030-10-18"},{confidence:"low"},{basis:"forecast"},{approval:25},
    {legislatureSeats:100},{electionRules:{}},{reasons:["winner"]},{secret:true},{factors:"x"}]) {
    assert.equal(apply({...base,context:{...base.context,...patch}}),model);
  }
  const bad=[null,{},[],[fa,fa],[fa,{...fb,partyId:"a"}],[{...fa,votes:100}],
    [{...fa,partyId:"outsider"}],[{...fa,condition:"constructor"}],[{...fa,condition:"strong-candidate"}],
    [{...fa,condition:"efficient-geography"}],[{...fb,condition:"incumbent-fatigue"}],
    [fa,{...fa,condition:"broad-alliance"},{...fa,condition:"established-advantage"}]];
  for (const factors of bad) assert.equal(apply({...base,context:{...base.context,factors}}),model);
  for (const flags of [{role:"banned"},{residual:true},{private:true}]) {
    const env=setup();Object.assign(env.actor.parties[0],flags);
    assert.equal(apply(base,env),model);
  }
  assert.equal(apply(base,{...setup(),clarification:{}}),model);
});

test("bounded adjustments never manufacture support or mutate data",()=>{
  const base=request();
  base.context.factors.push({partyId:"a",condition:"broad-alliance"},{partyId:"b",condition:"weak-organisation"},{...fa,partyId:"c"});
  const before=structuredClone({base,model}), high=apply(base);
  assert.deepEqual(high.weighted.map(p=>p.weight),[74.2,28.2,0]);
  assert.deepEqual({base,model},before);
  base.context.factors.reverse();
  assert.deepEqual(apply(base),high);
  base.context.confidence="medium";
  assert.deepEqual(apply(base).weighted.map(p=>p.weight),[72.1,29.1,0]);
});

function recorded(percent=25,date=day) {
  return {polityKey,kind:"support",eventId:"poll-"+percent,date,status:"confirmed",
    result:{polityKey,date,partyId:"a",act:"poll",percent}};
}
function polling(...records) {
  const env=setup();
  env.actor.parties[0].support={percent:25,basis:"campaign-derived"};
  env.world.politicalRecords=records;
  return env;
}
test("a current confirmed poll supersedes all AI factors without being counted twice",()=>{
  const env=polling(recorded(17,"2030-02-01"),recorded(),recorded());
  const r=apply(request(),env);
  assert.deepEqual(r.weighted,model.weighted);
  assert.deepEqual(r.assessment,{asOf,basis:"polls",polls:[{partyId:"a",date:day,percent:25}]});
  env.world.politicalRecords.reverse();
  assert.deepEqual(apply(request(),env),r);
});

test("polling evidence excludes conflicting, private, unrelated and stale claims",()=>{
  for (const flags of [{secret:true},{status:"pending"},{eventId:""},{historyEvidenceExcluded:true},
    {audience:["local"]},{visibility:"private"},{polityKey:"Other"}]) {
    assert.equal(validatedElectionPolls(polling({...recorded(),...flags})).size,0);
  }
  for (const patch of [{partyId:"b"},{act:"campaign"},{percent:"25"},{secret:true},{electionId:"other"},
    {date:asOf},{polityKey:"Elsewhere"}]) {
    const rec=recorded();Object.assign(rec.result,patch);
    assert.equal(validatedElectionPolls(polling(rec)).size,0);
  }
  for (const rows of [[recorded(23)],[recorded(25,"2018-01-01")],[recorded(25,"2030-10-18")],
    [recorded(),recorded(29)],[recorded(29),recorded()]]) {
    assert.equal(validatedElectionPolls(polling(...rows)).size,0);
  }
  const env=polling(recorded());
  env.actor.parties[0].support.date=seed;
  assert.equal(validatedElectionPolls(env).size,0);
});

test("players see approved snapshot fields only",()=>{
  const result={simulated:true,explanation:{mode:"simulated",method:"proportional ballot",
    randomSwing:false,assessment:apply(request()).assessment}};
  const display=()=>electionExplanationLines(result,new Map([["a","First"],["b","Second"]]),asOf).join(" ");
  assert.match(display(),/established electoral advantage/);
  assert.match(display(),/fragmented opposition/);
  result.explanation.assessment.changes[0].conditions=["raw provider prose"];
  result.explanation.assessment.changes[1].secret=true;
  assert.doesNotMatch(display(),/raw provider|established electoral|fragmented/);
  result.explanation.assessment=apply(request(),polling(recorded())).assessment;
  result.explanation.assessment.polls[0].date="2031-02-01";
  assert.doesNotMatch(display(),/2031|25%|polling took priority/);
});

test("only verified polls from the newest survey date are combined, independent of order",()=>{
  const b=recorded(70,day); b.result.partyId="b";
  const c=recorded(30,day); c.result.partyId="c";
  const env=polling(recorded(25,"2030-10-15"),b,c);
  env.actor.parties[1].support={percent:70,basis:"campaign-derived",date:day};
  env.actor.parties[2].support={percent:30,basis:"campaign-derived",date:day};
  const read=()=>apply(request(),env).assessment.polls.map(p=>p.partyId);
  assert.deepEqual(read(),["b","c"]);
  env.world.politicalRecords.reverse();
  env.actor.parties.reverse();
  assert.deepEqual(read(),["b","c"]);
  b.secret=true;
  env.actor.parties[0].support.stale=true;
  assert.deepEqual(read(),["a"]);
});
