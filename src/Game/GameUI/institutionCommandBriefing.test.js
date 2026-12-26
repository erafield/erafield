import test from "node:test";
import assert from "node:assert/strict";
import { buildInstitutionCommandBriefing, topicsForInstitution } from "./institutionCommandBriefing.js";

const row = (id, name, agenda, member = false) => ({
  institution: { id, name, shortName: name, kind: "regional_bloc",
    agendaConsiderations: agenda }, member: member ? { polity: "Latvia", status: "member" } : null,
  playerPendingBallotCount: 0, playerPendingAmendmentReviewCount: 0,
});
const raised = { decision: "discussed", dialogueStatus: "open", sourceIssueRef: "war:somalia", focus: "Secret AU discussion about Somalia",
  rationale: "Private Ethiopian rationale", actorPolity: "Ethiopia",
  date: "2026-01-01", dialogueLastDate: "2026-01-08" };
const queued = { status: "queued", sourceIssueRef: "war:conflict", focus: "Private agenda focus",
  rationale: "Restricted diplomatic notes", createdDate: "2026-01-01" };

test("foreign institution world pulse is public-level only, despite rich canonical private issue state", () => {
  const worldRows = [row("au", "African Union", [raised]), row("brics", "BRICS", [queued])];
  const original = structuredClone(worldRows);
  const summary = buildInstitutionCommandBriefing({ allRows: worldRows, memberRows: [], gameDate:"2026-01-15" });
  assert.equal(summary.worldPulse.length, 2);
  assert.deepEqual(summary.worldPulse.map((entry) => entry.status), ["raised", "queued"]);
  assert.equal(summary.worldPulse[0].name, "African Union");
  assert.deepEqual(Object.keys(summary.worldPulse[0]).sort(),
    ["id", "kind", "member", "name", "shortName", "status", "issueCount", "logoUrl", "logo", "emblemUrl", "emblem", "logoAsset", "badgeKey"].sort());
  const projected = JSON.stringify(summary.worldPulse);
  for (const privateValue of [raised.focus, raised.rationale, raised.sourceIssueRef, raised.actorPolity, queued.focus])
    assert.equal(projected.includes(privateValue), false, "do not leak nonmember issue specifics into the public briefing");
  assert.deepEqual(worldRows, original, "read-only projection");
});

test("only member institutions contribute agenda titles to a player's briefing", () => {
  const eu = row("eu", "European Union",
    [{ ...queued, focus: "EU internal border coordination", actorPolity: "Germany" }], true);
  const au = row("au", "African Union", [raised]);
  const summary = buildInstitutionCommandBriefing({
    allRows: [eu, au], memberRows: [eu], votingAttention: [], pendingLifecycleCount: 0, gameDate:"2026-01-15",
  });
  assert.equal(summary.ownAgenda.length, 1);
  assert.equal(summary.ownAgenda[0].focus, "EU internal border coordination");
  assert.equal(summary.ownAgenda[0].institutionId, "eu");
  assert.equal(summary.worldPulse.length, 2);
  assert.equal(summary.memberships, 1);
  assert.equal(summary.pendingActions, 0);
  assert.equal(summary.activeForums, 2);
  assert.equal(summary.discussionsUnderway, 1);
});

test("only active canonical agenda status counts; absent/empty data stays unset rather than invented", () => {
  const summary = buildInstitutionCommandBriefing({ allRows: [
    row("a", "A", [{status:"concluded",focus:"Old"}]),
    row("b", "B", [{status:"invalid"},{status:"queued",sourceEventId:"event-1",createdDate:"2026-01-01",focus:"Queued"}]),
  ]});
  assert.equal(summary.activeForums, 1);
  assert.equal(summary.discussionsUnderway, 0);
  assert.equal(summary.worldPulse[0].name, "B");
  assert.deepEqual(summary.ownAgenda, []);
  assert.equal(summary.pendingActions, 0);
});

test("membership activity, formal vote attention and lifecycle attention remain distinct", () => {
  const mine = row("eu", "EU", [], true);
  mine.playerPendingBallotCount = 2;
  mine.playerPendingAmendmentReviewCount = 1;
  const summary = buildInstitutionCommandBriefing({
    allRows: [mine], memberRows: [mine], playerCountry: "Latvia",
    pendingLifecycleCases: [
      {institution: {id: "eu", name: "EU"}, case: { kind: "invitation", polity: "Latvia", initiatedBy: "France", status: "pending" }},
      {institution: {id: "baltic", name: "Baltic Union"}, case: { kind: "founding-invitation", polity: "Latvia", initiatedBy: "Estonia", status: "negotiating" }},
    ],
    votingAttention: [{id:"v1",institutionId:"eu",proposalTitle:"Resolution"}],
  });
  assert.equal(summary.pendingActions, 5);
  assert.equal(summary.votingAttention.length, 1);
  assert.equal(summary.memberships, 1);
  assert.equal(summary.activeForums, 0);
});test("outbound and monitored lifecycle cases do not inflate actions awaiting this government", () => {
  const make = (kind, polity, initiatedBy, status) => ({institution: {id: "baltic", name: "Baltic Union"}, case: {id: `${kind}-${polity}-${initiatedBy}`, kind, polity, initiatedBy, status}});
  const summary = buildInstitutionCommandBriefing({
    playerCountry: "Latvia",
    pendingLifecycleCases: [
      make("invitation", "Estonia", "Latvia", "pending"),
      make("application", "Latvia", "Latvia", "pending"),
      make("application", "Latvia", "Latvia", "pending-approval"),
      make("invitation", "Latvia", "Estonia", "pending-approval"),
      make("invitation", "Lithuania", "Estonia", "pending"),
      make("invitation", "Latvia", "Estonia", "pending"),
    ],
  });
  assert.equal(summary.pendingActions, 1);
  assert.deepEqual(summary.lifecycleResponses.map((item) => [item.institutionId, item.institutionName, item.kind]),
    [["baltic", "Baltic Union", "invitation"]]);
});

test("a desk link opens the exact queued topic within the member institution, separately from motions", () => {
  const matters = [queued, {...queued, sourceIssueRef:"storyline:arctic", focus:"Arctic transit"}];
  const eu = row("eu","Union",matters,true);
  eu.institution.proposals = {bill:{id:"bill",title:"Formal decision",status:"voting"}};
  const other = row("other","Alliance",matters,true);
  const briefing = buildInstitutionCommandBriefing({memberRows:[eu, other], gameDate:"2026-01-02"});
  const before = structuredClone(briefing);
  const selected = topicsForInstitution(briefing,"eu","storyline:arctic");
  assert.deepEqual(selected.map(item=>item.issueRef), ["storyline:arctic","war:conflict"]);
  assert.ok(selected.every(item=>item.institutionId==="eu" && item.destination==="agenda"));
  assert.equal(briefing.ownAgenda.filter(item=>item.status==="formal").length,1);
  assert.deepEqual(topicsForInstitution(briefing,"foreign","storyline:arctic"),[]);
  assert.deepEqual(briefing,before);
});

test("queued topics stay off the desk and Agenda until the player sees their event",()=>{
  const entry = {status:"queued", sourceEventId:"evt", focus:"Freight interruption", createdDate:"2026-01-02"};
  const memberRows = [row("eu","Union",[entry],true)];
  const briefing = unseen=>buildInstitutionCommandBriefing({memberRows,unseen,gameDate:"2026-01-02"});
  assert.deepEqual(briefing(new Set(["evt"])).ownAgenda,[]);
  assert.equal(topicsForInstitution(briefing(new Set()),"eu","event:evt")[0].focus,entry.focus);
});
