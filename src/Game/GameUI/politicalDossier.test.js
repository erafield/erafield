/*! erafield | Dashboard presentation regressions. AGPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {cabinetSummary,calendarHeadline,chamberArc,archiveForCountry} from "./politicalDossier.js";
import {countryParliament} from "./countryParliament.js";
import {buildPoliticalDashboard} from "./politicalWorldDashboard.js";
const date="2014-02-22";
test("seasons and annotated dates remain informational and do not schedule contests",()=>{
  for(const schedule of ["Autumn 2015","2014-05-25 (early presidential election)"]){
    const profile={polityKey:"State",government:{nextElection:schedule}};
    const view=buildPoliticalDashboard({profile,date});
    assert.ok(view.sections.includes("elections"));
    assert.deepEqual(view.contests,[]);
    const calendar=calendarHeadline(view,date);
    assert.equal(calendar.days,schedule.startsWith("Autumn")?null:92);
    assert.equal(calendar.when,schedule.startsWith("Autumn")?schedule:"25 May 2014");
  }
  assert.equal(calendarHeadline({contests:[{earliestDate:date,latestDate:date,partial:{runoffDate:"2014-03-01"}}]},date).days,7);
  assert.equal(calendarHeadline({contests:[{status:"certified"}],schedule:date},date),null);
});
test("an undated successor shows the status once and keeps substantive explanations",()=>{
  for(const [status,reason,when,note] of [
    ["unknown","The next election date is not established.","No exact date yet",""],
    ["unknown","Awaiting a court ruling.","No exact date yet","Awaiting a court ruling."],
    ["suspended","Flooding.","Suspended","Flooding."],
    ["none","Hereditary succession.","No election scheduled by the constitution","Hereditary succession."],
  ]){
    const profile={polityKey:"State",government:{nextElection:{kind:"legislative",status,reason}}};
    const view=buildPoliticalDashboard({profile,date});
    assert.deepEqual(calendarHeadline(view,date),{title:"Next election",when,days:null,note});
    assert.deepEqual(view.contests,[]);
  }
});
test("seat chart honours unreported composition, partial seats, independents and vacancies",()=>{
  const shape={politicalSystem:{representation:"electoral",type:"parliamentary_republic"},government:{legislatureSeats:450},parties:[{name:"A",support:{percent:94}}]};
  const blank=chamberArc(countryParliament(shape));
  assert.equal(blank.length,450);
  assert.ok(blank.every(p=>p.group.key==="unspecified"));
  const chamber=countryParliament({...shape,government:{legislatureSeats:460,legislatureIndependentSeats:1,legislatureVacancies:2},parties:[{id:"a",name:"A",ruling:true,seats:235},{id:"b",name:"B",seats:222}]});
  const points=chamberArc(chamber);
  assert.equal(points.length,460);
  for(const group of chamber.groups)assert.equal(points.filter(p=>p.group===group).length,group.seats);
  assert.equal(cabinetSummary(chamber,shape,{})[0],"A narrow majority");
  assert.deepEqual(chamberArc(countryParliament({...shape,parties:[{name:"A",seats:999}]})),[]);
});
test("timeline requires attributed public historical records and keeps pressure domestic",()=>{
  const event={polityKey:"Arc",title:"Council meets",kind:"politics",date:"2014-02-10"};
  const world={politicalActors:{byPolity:{Arc:{polityKey:"Arc",domesticPressures:["Own concerns"]}}},
    prehistory:{events:[event,...[{polityKey:"East"},{hidden:true},{secrecy:"private"},{date:"2014-05-29"},{polityKey:null,title:"Arc in the news"}].map(row=>({...event,...row}))]}};
  assert.deepEqual(archiveForCountry(world,"Arc",date).map(r=>r.subject),["Council meets"]);
  const view=viewerPolity=>buildPoliticalDashboard({world,polityKey:"Arc",viewerPolity,date});
  assert.deepEqual(view("East").concerns,[]);
  assert.deepEqual(view("Arc").concerns,["Own concerns"]);
});
