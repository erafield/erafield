import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activeInstitutionAgendaCount, buildInstitutionCommandBriefing } from "./institutionCommandBriefing.js";

const gameDate = "2026-01-31";
const council = {
  id: "nato", name: "North Atlantic Treaty Organization",
  agendaIssues: [],
  agendaConsiderations: [{
    sourceEventId: "event-ai-r0003-20260122-007",
    decision: "discussed", dialogueStatus: "open",
    date: "2026-01-30", dialogueLastDate: "2026-01-31",
    actorPolity: "French Republic",
  }],
};

test("native open Council discussion counts as current directory activity without a legacy agenda issue", () => {
  assert.equal(activeInstitutionAgendaCount(council, gameDate), 1);
  const world = buildInstitutionCommandBriefing({
    gameDate, allRows: [{ institution: council, member: null }], memberRows: [],
  });
  assert.equal(world.activeForums, 1);
  assert.equal(world.worldPulse[0].issueCount, 1);
  assert.equal(JSON.stringify(world.worldPulse).includes("French Republic"), false,
    "nonmembers see only public activity, not Council speakers");
});

test("canonical war source issues count, but closed, unsupported or stale Council receipts do not", () => {
  const opening = { sourceEventId: "", sourceIssueRef: "war:war-scenario-front-7",
    decision: "discussed", dialogueStatus: "open", dialogueLastDate: "2026-01-30", date: "2026-01-30" };
  assert.equal(activeInstitutionAgendaCount({ agendaConsiderations: [opening] }, gameDate), 1);
  assert.equal(activeInstitutionAgendaCount({ agendaConsiderations: [{ ...opening, sourceIssueRef: "" }] }, gameDate), 0);
  assert.equal(activeInstitutionAgendaCount({ agendaConsiderations: [{ ...opening, dialogueStatus: "closed" }] }, gameDate), 0);
  assert.equal(activeInstitutionAgendaCount({ agendaConsiderations: [{ ...opening, dialogueLastDate: "2025-01-01" }] }, gameDate), 0);
  assert.equal(activeInstitutionAgendaCount({ agendaIssues: [{ status: "concluded" }] }, gameDate), 0);
});

test("directory, featured tiles and active-only filters share the native canonical activity projection", () => {
  const jsx = readFileSync(new URL("./InstitutionCommandCenter.jsx", import.meta.url), "utf8");
  assert.match(jsx, /activeInstitutionAgendaCount/);
  assert.doesNotMatch(jsx, /const currentIssues = \(institution\) => list\(institution\?\.agendaIssues\)/);
  assert.match(jsx, /onlyActive \|\| activeInstitutionAgendaCount\(source, gameDate\) > 0/);
  assert.match(jsx, /activeInstitutionAgendaCount\(row\.institution, gameDate\)/);
  assert.doesNotMatch(jsx, /className="oh-institution-search"/,
    "the command-center input must not inherit the old standalone search-box width/border/margin");
});

test("member briefing keeps the actual standing issue identity without exposing it in the world pulse", () => {
  const institution = { ...council, agendaConsiderations: [{
    ...council.agendaConsiderations[0], sourceEventId: "", sourceIssueRef: "war:war-scenario-front-7",
  }] };
  const row = { institution, member: { polity: "Humania", status: "member" } };
  const summary = buildInstitutionCommandBriefing({ allRows: [row], memberRows: [row], gameDate });
  assert.equal(summary.ownAgenda[0].issueRef, "war:war-scenario-front-7");
  assert.equal(summary.ownAgenda[0].destination, "council");
  assert.equal(JSON.stringify(summary.worldPulse).includes("war-scenario-front-7"), false);
});


test("formal agenda activity stays visible after a source discussion closes, without leaking proposal details", () => {
  const closed={...council.agendaConsiderations[0],dialogueStatus:"closed",proposalId:"motion"};
  const proposals={
    motion:{id:"motion",status:"debate",title:"Private defence motion",createdBy:"France",createdDate:gameDate,summary:"Private legal text"},
    ballot:{id:"ballot",status:"voting",title:"Private ballot",createdBy:"Italy",createdDate:gameDate},
    old:{id:"old",status:"passed",title:"Already resolved"},
  };
  const institution={...council,agendaConsiderations:[closed],proposals};
  const row={institution,member:{polity:"Humania",status:"member"}};
  assert.equal(activeInstitutionAgendaCount(institution,gameDate),2);
  const own=buildInstitutionCommandBriefing({allRows:[row],memberRows:[row],gameDate});
  assert.equal(own.ownAgenda.length,2);
  assert.ok(own.ownAgenda.every(r=>r.destination==="agenda"&&r.status==="formal"));
  assert.equal(own.discussionsUnderway,0);
  assert.equal(own.worldPulse[0].status,"formal");
  assert.equal(own.pendingActions,0,"formal existence is not a required human response");
  const publicOnly=buildInstitutionCommandBriefing({allRows:[{institution,member:null}],memberRows:[],gameDate});
  assert.equal(publicOnly.worldPulse[0].issueCount,2);
  assert.deepEqual(publicOnly.ownAgenda,[]);
  for(const secret of ["Private defence motion","Private ballot","Private legal text","France","Italy","motion","ballot"])
    assert.equal(JSON.stringify(publicOnly.worldPulse).includes(secret),false,secret);
});

test("only the current Council floor counts, and a linked formal proposal is not counted twice",()=>{
  const old=council.agendaConsiderations[0],current={...old,sourceEventId:"other",proposalId:"motion"};
  const institution={...council,agendaConsiderations:[old,current],proposals:{motion:{id:"motion",status:"amendment",title:"New proposal"}}};
  assert.equal(activeInstitutionAgendaCount(institution,gameDate),1);
  const noProposal={...institution,proposals:{}};
  assert.equal(activeInstitutionAgendaCount(noProposal,gameDate),1);
  const row={institution:noProposal,member:{polity:"Humania"}};
  assert.equal(buildInstitutionCommandBriefing({allRows:[row],memberRows:[row],gameDate}).ownAgenda.length,1);
  assert.equal(activeInstitutionAgendaCount({...institution,status:"dissolved"},gameDate),0);
});
