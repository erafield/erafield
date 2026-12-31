/*! erafield - test-only electoral benchmarks and no country-specific production behavior. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {hungarianDistricts,nationalLists,otherLists,runoffVotes} from "./__tests__/fixtures/electionBenchmarks.testdata.js";
import {computeSeats} from "./electionDistricts.js";
import {simulateElection} from "./nativeElectionSimulation.js";
import {planPoliticalElections} from "./politicalElectionCalendar.js";
import {applyPoliticalActorOperation} from "./politicalActorOps.js";
import {buildPublicPoliticalView} from "./politicalKnowledge.js";
import {publicElectionGovernment} from "./electionReference.js";
import {electionExplanationLines} from "./electionExplanation.js";

const opening="2014-02-22", date="2014-04-06", earlier="2014-04-05";
const hu="Hungary", cr="Republic of Costa Rica", partyId="fidesz-kdnp";
const ids=[partyId,"mszp","jobbik","lmp","dk","egyutt-2014","dialogue-for-hungary","hungarian-liberal-party"];
const profile=(world,key=hu)=>world.politicalActors.byPolity[key];
function fixture(key=hu) {
  const parliamentary=key===hu;
  const parties=(parliamentary?ids:["pln","pac","fa","ml","pusc"]).map((id,i)=>({
    id,name:id, support:{percent:(parliamentary?[45,20,19,6,5,0,0,0]:[30,31,17,11,6])[i]},
    ...(parliamentary ? {seats:[263,59,47,17,0,0,0,0][i]} : {leader:["Johnny Araya","Luis Guillermo Solís","C","D","E"][i]}),
  }));
  const actor={polityKey:key,parties,generationProvenance:{byPath:{government:{source:"generated",scenarioDate:opening}}},
    politicalSystem:{type:parliamentary?"parliamentary_republic":"presidential_republic",representation:"electoral"},
    government:{nextElection:date,...(!parliamentary && {nextElectionKind:"head-of-state"}),
      legislatureSeats:parliamentary?386:57,rulingPartyIds:[parties[0].id],approval:parliamentary?40:15}};
  return {ownerCodes:[key],customRegions:true,polityOverrides:{[key]:{name:key,status:"active",code:key}},
    politicalActors:{byPolity:{[key]:actor}},politicalRecords:[]};
}
const row=world=>planPoliticalElections(world,{originDate:earlier,targetDate:date})[0];
const simulate=(world,seed=opening,assessment)=>simulateElection(world,row(world),{targetDate:date,seed,assessment});
const fidesz=outcome=>outcome.proposal.results.find(r=>r.partyId===partyId).seats;
const mode=(w,value)=>{profile(w).government.electionSettings=[{mode:value,electionId:row(w).id}];};
function poll(w,percent,change={}) {
  profile(w).parties[0].support={percent,basis:"campaign-derived"};
  w.politicalRecords.push({kind:"support",polityKey:hu,eventId:"poll-"+percent,id:"s-"+percent,date:earlier,status:"confirmed",
    result:{kind:"support",polityKey:hu,act:"poll",partyId,date:earlier,percent},...change});
}


test("official counts are independent arithmetic fixtures, never scenario inputs",()=>{
  assert.equal(new Set(hungarianDistricts.map(d=>d[0])).size,106);
  assert.deepEqual([1,2,3,4].map(i=>hungarianDistricts.reduce((sum,d)=>sum+d[i],0)),[2165342,1317879,1000637,244191]);
  const pool=[...nationalLists],direct=[0,0,0,0];
  for (const [, ...votes] of hungarianDistricts) {
    const [top,second]=[...votes].sort((a,b)=>b-a);
    const winner=votes.indexOf(top);
    direct[winner]++;
    votes.forEach((v,i)=>{pool[i]+=i===winner ? top-second-1 : v;});
  }
  const total=nationalLists.reduce((a,b)=>a+b,otherLists);
  const parties=pool.map((v,i)=>({partyId:"bloc-"+i,votes:nationalLists[i]*100>=[10,15,5,5][i]*total?v:0}));
  const seats=computeSeats(parties,{},93,{system:"pr",thresholdPercent:0,method:"dhondt"});
  assert.deepEqual(direct,[96,10,0,0]);
  assert.deepEqual(parties.map(({partyId})=>seats.get(partyId)),[37,28,23,5]);
  assert.equal(runoffVotes.reduce((a,b)=>a+b,0),1720921);
});

test("matching former country, party, date and generator identifiers gives no special law or result",()=>{
  const w=fixture(),before=structuredClone(w),base=simulate(w);
  assert.equal(base.proposal.legislatureSeats,386);
  assert.equal(base.proposal.results.reduce((n,r)=>n+r.seats,0),386);
  assert.equal(base.proposal.totalVotes,10000);
  assert.deepEqual(w,before);
  w.politicalRecords.push({kind:"campaign",polityKey:hu,status:"confirmed",date:earlier,result:{
    partyIds:[partyId],electionId:row(w).id,summary:"Fidesz defeated in national election"}});
  w.politicalRecords.push({kind:"support",polityKey:"Other",date:earlier,status:"confirmed",result:{percent:0}});
  profile(w).parties.reverse();
  assert.deepEqual(simulate(w,"other-seed"),base);
  assert(!simulateElection(w,row(w),{targetDate:earlier}).proposal);
  assert.equal(profile(w).government.legislatureSeats,386);
  const other=fixture(cr),result=simulate(other);
  assert.equal(result.proposal.totalVotes,10000);
  assert(!result.proposal.assumesOffice);
  assert(!result.proposal.results.some(r=>runoffVotes.includes(r.votes)));
  const renamed=structuredClone(w);
  const a=profile(renamed);a.polityKey="Republic X";
  renamed.politicalActors.byPolity={"Republic X":a};
  renamed.ownerCodes=["Republic X"];
  renamed.polityOverrides={"Republic X":{code:"Republic X",status:"active",name:"Republic X"}};
  assert.deepEqual(simulate(renamed).proposal.results,base.proposal.results);
});

test("legacy scenario returns have no authority, legal changes still require certification",()=>{
  const x=fixture();profile(x).government.nextElectionKind="legislative";mode(x,"historical");
  const config=profile(x).government.electionSettings[0];
  config.legislatureSeats=10;config.reference={source:"Private designer note",heldDate:date,
    results:ids.map((partyId,i)=>({partyId,seats:i===1?10:0}))};
  const alt=simulate(x);assert.equal(alt.proposal.legislatureSeats,10);assert.ok(fidesz(alt)>0);
  assert(!JSON.stringify(alt).includes(config.reference.source));
  const gov=profile(x).government;
  assert.equal(gov.legislatureSeats,386);
  assert(!JSON.stringify(buildPublicPoliticalView(x,hu)).includes("electionSettings"));
  assert(!JSON.stringify(publicElectionGovernment(gov)).includes("electionSettings"));
  assert.equal(gov.electionSettings.length,1);
  const op={polityKey:hu,op:"set-government",patch:{electionSettings:[]}};
  assert.equal(applyPoliticalActorOperation(x,op).applied,false);
  assert.equal(profile(x).government.electionSettings[0].reference.source,"Private designer note");
});

test("a dated public poll overrides advisory context without moving any legal boundaries",()=>{
  const w=fixture(),context={polityKey:hu,electionId:row(w).id,electionKind:"legislative",
    context:{basis:"historical",asOf:date,confidence:"high",factors:[{partyId,condition:"established-advantage"}]}};
  const control=simulate(w,opening,context);
  assert(fidesz(control)>fidesz(simulate(w)));
  poll(w,25);
  const moved=simulate(w,opening,context);
  assert.deepEqual(moved,simulate(w));
  assert(fidesz(moved)<fidesz(control));
  const r={simulated:true,...moved};
  const lines=electionExplanationLines(r,new Map([[partyId,"Fidesz"]]),date);
  assert.match(lines.join(" "),/2014-04-05 .*25%/);
  assert.equal(moved.proposal.legislatureSeats,386);
  assert.equal(moved.explanation.assessment.basis,"polls");
});
