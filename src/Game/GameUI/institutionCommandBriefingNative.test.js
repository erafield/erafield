import test from "node:test";
import assert from "node:assert/strict";
import { buildInstitutionCommandBriefing } from "./institutionCommandBriefing.js";

const date="2026-11-23";
const issue={
  sourceEventId:"classified-source-id-that-must-not-leak",
  date:"2026-11-21",actorPolity:"Secret Elected Government",
  decision:"discussed",dialogueStatus:"open",dialogueTurns:1,
  dialogueLastDate:"2026-11-22",
};
const institution={ id:"security",name:"Regional Security Council",shortName:"RSC",
  kind:"security_alliance",status:"active",agendaIssues:[],agendaConsiderations:[issue] };
const member={institution,member:{polity:"Humania",status:"member"},
  playerPendingBallotCount:0,playerPendingAmendmentReviewCount:0};
const outsider={institution,member:null,
  playerPendingBallotCount:0,playerPendingAmendmentReviewCount:0};

test("native live Council receipts show a world-level pulse without disclosing private issue or speaker",()=>{
  const briefing=buildInstitutionCommandBriefing({allRows:[outsider],memberRows:[],gameDate:date,playerCountry:"Humania"});
  assert.equal(briefing.worldPulse.length,1);
  assert.equal(briefing.worldPulse[0].status,"raised");
  assert.equal(briefing.worldPulse[0].issueCount,1);
  assert.equal(briefing.activeForums,1);
  assert.equal(briefing.discussionsUnderway,1);
  assert.deepEqual(briefing.ownAgenda,[]);
  const publicText=JSON.stringify(briefing);
  assert.equal(publicText.includes(issue.sourceEventId),false);
  assert.equal(publicText.includes(issue.actorPolity),false);
  assert.equal(publicText.includes("dialogueLastDate"),false);
  assert.equal(publicText.includes("agendaConsiderations"),false);
});

test("a member receives a real Council navigation item, not a fabricated formal vote",()=>{
  const briefing=buildInstitutionCommandBriefing({allRows:[member],memberRows:[member],gameDate:date,playerCountry:"Humania"});
  assert.equal(briefing.ownAgenda.length,1);
  assert.equal(briefing.ownAgenda[0].destination,"council");
  assert.equal(briefing.ownAgenda[0].focus,"Council discussion");
  assert.equal(briefing.ownAgenda[0].issueRef,issue.sourceEventId);
  assert.equal(briefing.pendingActions,0);
  assert.deepEqual(briefing.votingAttention,[]);
});

test("a closed, future, stale or malformed native receipt never creates false live activity",()=>{
  const cases=[
    {...issue,dialogueStatus:"closed"},
    {...issue,dialogueStatus:"open",decision:"declined"},
    {...issue,dialogueLastDate:"2025-01-01"},
    {...issue,dialogueLastDate:"2026-11-24"},
    {...issue,sourceEventId:""},
  ];
  for(const candidate of cases) {
    const row={...member,institution:{...institution,agendaConsiderations:[candidate]}};
    const state=buildInstitutionCommandBriefing({allRows:[row],memberRows:[row],gameDate:date,playerCountry:"Humania"});
    assert.equal(state.activeForums,0,JSON.stringify(candidate));
    assert.equal(state.ownAgenda.length,0,JSON.stringify(candidate));
  }
});
