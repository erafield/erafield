import test from "node:test";
import assert from "node:assert/strict";
import { selectInstitutionCouncilWork } from "./institutionCouncilScheduling.js";

const queued={institutionId:"security",sourceIssueRef:"war:regional",serviceDate:"2026-01-01"};
const follow={kind:"continuation",institutionId:"council",sourceIssueRef:"war:other",serviceDate:"2026-01-08",previouslyOffered:true};
const row=(overrides={})=>({sourceIssueRef:follow.sourceIssueRef,sourceEventId:"",decision:"discussed",
  date:"2026-01-08",dialogueStatus:"open",dialogueTurns:0,dialogueLastDate:"2026-01-08",...overrides});
const worldWith=(entry=row())=>({institutions:{byId:{council:{id:"council",agendaConsiderations:[entry]}}}});
const choose=(options={})=>selectInstitutionCouncilWork({freshCandidates:[queued],followUps:[follow],world:worldWith(),date:"2026-01-22",...options});

test("only one ready lane is selected unchanged; no invented work",()=>{
  assert.equal(choose({freshCandidates:[],followUps:[]}),null);
  assert.equal(choose({followUps:[]}),queued);
  assert.equal(choose({freshCandidates:[]}),follow);
});
test("a long older queue cannot starve an actual Council continuation",()=>{
  const world=worldWith(),original=structuredClone(world);
  assert.equal(choose({world,freshCandidates:Array.from({length:32},(_,i)=>({...queued,institutionId:"forum-"+i}))}),follow);
  assert.deepEqual(world,original);
});
test("after an actual follow-up the next slot services queued business",()=>{
  assert.equal(choose({world:worldWith(row({dialogueTurns:1,dialogueLastDate:"2026-01-15"}))}),queued);
});
test("an unanswered follow-up is service, not a political closure",()=>{
  const entry=row({lastOfferedDate:"2026-01-15"}), world=worldWith(entry);
  assert.equal(choose({world}),queued);
  assert.equal(entry.dialogueStatus,"open");
  assert.equal(entry.dialogueTurns,0);
});
test("a queued offer or actual decline leaves the next due reply a turn",()=>{
  const w=worldWith(row({dialogueTurns:1,dialogueLastDate:"2026-01-10"}));
  w.institutions.byId.security={agendaConsiderations:[{status:"queued",sourceIssueRef:queued.sourceIssueRef,createdDate:"2026-01-01",lastOfferedDate:"2026-01-15"}]};
  assert.equal(choose({world:w}),follow);
  w.institutions.byId.security.agendaConsiderations=[{decision:"declined",sourceIssueRef:queued.sourceIssueRef,date:"2026-01-15"}];
  assert.equal(choose({world:w}),follow);
});
test("future and invalid service dates do not create a ready candidate or override history",()=>{
  assert.equal(choose({world:worldWith(row({date:"2027-01-01",dialogueLastDate:"invalid"}))}),queued);
  assert.equal(choose({freshCandidates:[{...queued,serviceDate:"2027-01-01"}]}),follow);
  assert.equal(choose({freshCandidates:[],followUps:[{...follow,serviceDate:"invalid"}]}),null);
});
test("without history the oldest ready candidate wins, then unoffered work and real relevance",()=>{
  const world={institutions:{byId:{}}};
  assert.equal(choose({world}),queued);
  assert.equal(choose({world,freshCandidates:[{...queued,serviceDate:"2026-01-20"}]}),follow);
  const used={...queued,previouslyOffered:true,agendaPriority:4};
  const untouched={...queued,institutionId:"other",agendaPriority:1};
  assert.equal(choose({world,followUps:[],freshCandidates:[used,untouched]}),untouched);
});
test("a live transcript keeps its own Council floor, without blocking other forums",()=>{
  assert.equal(choose({freshCandidates:[{...queued,institutionId:"council"}],world:worldWith(row({dialogueTurns:1,dialogueLastDate:"2026-01-15"}))}),follow);
});
