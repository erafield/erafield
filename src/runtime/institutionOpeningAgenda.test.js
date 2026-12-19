import test from "node:test";
import assert from "node:assert/strict";
import { collectInstitutionOpeningIssueOpportunity, applyInstitutionOpeningIssueDecision, institutionOpeningIssueActionsFromJump } from "./institutionOpeningAgenda.js";
import { collectInstitutionDialogueOpportunities, applyInstitutionDialogueDecision } from "./institutionalDialogue.js";
import { collectAutonomousInstitutionProcedure, applyAutonomousInstitutionProcedure } from "./institutionAutonomousProcedure.js";
import { normalizeInstitutions } from "./institutions.js";
import { collectInstitutionAgendaOpportunities } from "./institutionalAgendaOpportunities.js";
import { getGameplayTool, withInstitutionAgenda, foldJumpTool, validateGameplayPayload } from "../Game/AI/gameplaySchemas.js";
import { institutionalAgendaJumpDirective, institutionAgendaActionsFromJump, institutionProcedureActionFromJump } from "../Game/AI/institutionAgendaJump.js";
import { readFileSync } from "node:fs";

const start = "2026-01-01";
const first = "2026-01-15";
const second = "2026-01-29";
const humans = ["Humania"];
const source = "war:war-scenario-front-7";
const context = { playerCountry: "Humania", humanCountries: humans };
const forum = (id, kind = "regional_bloc", members = ["Eastmark", "Westland", "Humania"], lifecycle = {}) => ({
  id, name: id, kind, status: "active", proposals: {},
  members: members.map(polity => ({ polity, status: "member" })),
  charter: { lifecycle, votingRule: { type: "simple-majority", quorum: 0.5, eligibleStatuses: ["member"] } },
});
const fixture = () => ({
  world: {
    wars: [{ id: "war-scenario-front-7", title: "Civil conflict", status: "active",
      startedDate: "2024-01-01", sideA: ["Eastmark"], sideB: ["Insurgents"], cause: "Regional security and humanitarian displacement." }],
    institutions: { byId: {
      council: forum("council"), technical: forum("technical", "international_organization", ["Eastmark", "Westland"]),
      unrelated: forum("unrelated", "regional_bloc", ["Westland", "Elsewhere"]),
    } },
  }, chats: [], events: [],
});
const select = (f, date = start) => collectInstitutionOpeningIssueOpportunity({ ...f, ...context, date });
const decide = (f, candidate, result, date = first, sourceCheckedDate = start) =>
  applyInstitutionOpeningIssueDecision({ ...f, ...context, candidate, result, date, sourceCheckedDate });
const opening = (f = fixture()) => {
  const candidate = select(f);
  assert.ok(candidate, "an active war exists before any new world event");
  assert.equal(candidate.sourceIssueRef, source);
  const result = institutionOpeningIssueActionsFromJump({
    institutionId: "council", sourceIssueRef: source, decision: "discuss", actorName: "Eastmark",
    message: "The conflict has displaced civilians and warrants discussion among members.",
  }, candidate);
  assert.ok(result);
  const state = decide(f, candidate, result);
  assert.equal(state.changed, true, state.reason);
  return { ...state, candidate, result };
};

test("standing canonical war supplies a bounded opening opportunity with zero public events", () => {
  const f = fixture();
  assert.deepEqual(collectInstitutionAgendaOpportunities({ ...f, ...context, date: start }), []);
  const candidate = select(f);
  assert.equal(candidate.kind, "opening-issue");
  assert.equal(candidate.sourceIssueRef, source);
  assert.deepEqual(candidate.forumChoices.map(f => f.institutionId), ["council"]);
  assert.deepEqual(candidate.forumChoices[0].eligibleActors, ["Eastmark", "Westland"]);
  assert.equal(candidate.forumChoices[0].charterGrounded, false, "membership stake is not charter authority");
  assert.match(institutionalAgendaJumpDirective(candidate), /sourceIssueRef/);
});

test("explicit charter scope can admit a standing issue without direct belligerent membership; narrow unrelated charter does not", () => {
  const f = fixture();
  f.world.institutions.byId.council.charter.lifecycle = { agendaTopics: ["fisheries regulation"] };
  f.world.institutions.byId.technical.charter.lifecycle = { agendaTopics: ["humanitarian displacement"] };
  f.world.institutions.byId.technical.members = ["Other", "Elsewhere"].map(polity => ({ polity, status: "member" }));
  const candidate = select(f);
  assert.deepEqual(candidate.forumChoices.map(x => x.institutionId), ["technical"]);
  assert.equal(candidate.forumChoices[0].charterGrounded, true);
});

test("opening source is exact, public, current, and cannot impersonate a human or authorize formal motion", () => {
  const f = fixture();
  const candidate = select(f);
  const response = { institutionId: "council", sourceIssueRef: source, decision: "discuss", actorName: "Eastmark", message: "Consult." };
  const result = institutionOpeningIssueActionsFromJump(response, candidate);
  assert.ok(result);
  for (const invalid of [
    { ...response, actorName: "Humania" },
    { ...response, institutionId: "unrelated" },
    { ...response, sourceIssueRef: "war:made-up" },
    { ...response, sourceEventId: "fake" },
    { ...response, decision: "propose" },
    { ...response, message: "" },
  ]) assert.equal(institutionOpeningIssueActionsFromJump(invalid, candidate), null);
  const changed = structuredClone(f);
  changed.world.wars[0].status = "ended";
  changed.world.wars[0].endedDate = "2026-01-10";
  assert.equal(decide(changed, candidate, result).changed, false);
  assert.equal(decide(f, candidate, { institutionId: "council" }).changed, false);
  const after = decide(f, candidate, result);
  assert.equal(after.changed, true, after.reason);
  assert.equal(decide(after, candidate, result).changed, false);
  assert.equal(after.world.institutions.byId.council.agendaConsiderations[0].sourceEventId, "");
  assert.equal(after.events.length, 0, "private Council discussion creates no fictitious source event");
});

test("an exact treaty remit and all current signatories are necessary for agreement-specific discussions", () => {
  const f = fixture();
  f.world.wars = [];
  f.world.agreements = [{ id: "trade-pact", title: "Trade pact", status: "active", parties: ["Eastmark", "Westland"], terms: "Terms." }];
  assert.equal(select(f), null);
  f.world.institutions.byId.council.charter.lifecycle.agreementRemitIds = ["trade-pact"];
  assert.equal(select(f).sourceIssueRef, "agreement:trade-pact");
  f.world.institutions.byId.council.members.find(m => m.polity === "Westland").status = "observer";
  assert.equal(select(f), null);
});

test("declining one Council does not veto independent consideration by another relevant Council", () => {
  const f = fixture();
  f.world.institutions.byId.second = forum("second", "regional_bloc", ["Eastmark", "Other"]);
  const candidate = select(f);
  const outcome = decide(f, candidate, { institutionId: "council", action: null });
  assert.equal(outcome.changed, true, outcome.reason);
  const next = select(outcome, first);
  assert.ok(next);
  assert.deepEqual(next.forumChoices.map(row => row.institutionId), ["second"]);
});

test("private or future canonical sources and nonmember-only forums stay quiet", () => {
  const f = fixture();
  f.world.wars[0].startedDate = "2026-02-01";
  f.world.storylines = [{ id: "classified", title: "Confidential intelligence", status: "active",
    participants: ["Eastmark"], audience: ["Eastmark"], state: "Private." }];
  assert.equal(select(f), null);
});

test("opening, continuation, proposal and independent amendment retain the same typed native source through reload", () => {
  const f = opening();
  const record = f.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(record.sourceIssueRef, source);
  assert.equal(record.dialogueStatus, "open");
  assert.deepEqual(normalizeInstitutions(f.world.institutions, f.world).byId.council.agendaConsiderations[0], record);
  const next = collectInstitutionDialogueOpportunities({ ...f, ...context, date: first })[0];
  assert.ok(next, "standing-source discussion must not be a one-message dead end");
  assert.equal(next.sourceIssueRef, source);
  assert.deepEqual(next.eligibleActors, ["Westland"]);
  assert.match(institutionalAgendaJumpDirective(next), /sourceIssueRef/);
  const response = { institutionId: "council", sourceIssueRef: source, decision: "propose", actorName: "Westland",
    proposalType: "declaration", title: "Joint statement", summary: "Call for protection of civilians." };
  const actions = institutionAgendaActionsFromJump(response, next);
  assert.ok(actions);
  const apply = a => applyInstitutionDialogueDecision({ ...f, ...context, sourceCheckedDate: first, date: second, candidate: next, actions: a });
  assert.equal(apply([{ ...actions[0], proposalType: "operational-mandate" }]).changed, false);
  const after = apply(actions);
  assert.equal(after.changed, true, after.reason);
  assert.equal(after.proposal.status, "debate");
  assert.equal(after.proposal.sourceIssueRef, source);
  assert.deepEqual(after.proposal.sourceEventIds, []);
  assert.equal(after.proposal.implementationMode, "declaratory");
  const saved = normalizeInstitutions(JSON.parse(JSON.stringify(after.world.institutions)), after.world);
  assert.equal(saved.byId.council.proposals[after.proposal.id].sourceIssueRef, source);
  const date = "2026-02-06";
  const slot = collectAutonomousInstitutionProcedure({ world: after.world, ...context, date });
  assert.ok(slot, "standing-source declaration uses native procedure, not another bespoke lifecycle");
  assert.equal(slot.kind, "member-amendment");
  assert.equal(slot.sourceIssueRef, source);
  assert.deepEqual(slot.eligibleActors, ["Eastmark"]);
  assert.match(institutionalAgendaJumpDirective(slot), /sourceIssueRef/);
  const action = institutionProcedureActionFromJump({ institutionId: "council", sourceIssueRef: source,
    proposalId: slot.proposalId, decision: "amend", actorName: "Eastmark", amendmentText: "Add an explicit humanitarian appeal." }, slot);
  assert.ok(action);
  const amended = applyAutonomousInstitutionProcedure({ ...after, ...context, candidate: slot, action, sourceCheckedDate: date, date });
  assert.equal(amended.changed, true, amended.reason);
  assert.equal(amended.proposal.status, "amendment");
  const reviewDate = "2026-02-07";
  const review = collectAutonomousInstitutionProcedure({ world: amended.world, ...context, date: reviewDate });
  assert.equal(review.kind, "sponsor-review");
  assert.equal(review.sourceIssueRef, source);
  const accepted = institutionProcedureActionFromJump({ institutionId: "council", sourceIssueRef: source,
    proposalId: review.proposalId, amendmentId: review.amendmentId, decision: "accept-amendment", actorName: "Westland" }, review);
  assert.ok(accepted);
  const reviewed = applyAutonomousInstitutionProcedure({ ...amended, ...context, candidate: review,
    action: accepted, sourceCheckedDate: reviewDate, date: reviewDate });
  assert.equal(reviewed.changed, true, reviewed.reason);
  assert.equal(reviewed.proposal.status, "debate");
  const submitDate = "2026-02-08";
  const submission = collectAutonomousInstitutionProcedure({ world: reviewed.world, ...context, date: submitDate });
  assert.equal(submission.kind, "sponsor-submit");
  assert.equal(submission.sourceIssueRef, source);
  assert.match(submission.legalTerms, /humanitarian appeal/);
  const submit = institutionProcedureActionFromJump({ institutionId: "council", sourceIssueRef: source,
    proposalId: submission.proposalId, decision: "submit", actorName: "Westland" }, submission);
  const submitted = applyAutonomousInstitutionProcedure({ ...reviewed, ...context, candidate: submission,
    action: submit, sourceCheckedDate: submitDate, date: submitDate });
  assert.equal(submitted.changed, true, submitted.reason);
  assert.equal(submitted.proposal.status, "voting");
  assert.equal(submitted.proposal.sourceIssueRef, source);
  assert.deepEqual(submitted.proposal.sourceEventIds, []);
  assert.deepEqual(submitted.proposal.voting.ballots, {}, "opening a ballot does not manufacture votes");
  assert.ok(submitted.proposal.voting.eligibleVoters.includes("Humania"));
});

test("standing-source follow-up is anchored to the same real debate and rejects a changed source or scope", () => {
  const f = opening();
  const next = collectInstitutionDialogueOpportunities({ ...f, ...context, date: first })[0];
  const response = { institutionId: "council", sourceIssueRef: source, decision: "discuss",
    actorName: "Westland", message: "We support humanitarian talks but oppose a joint military operation." };
  const actions = institutionAgendaActionsFromJump(response, next);
  const apply = state => applyInstitutionDialogueDecision({ ...state, ...context,
    sourceCheckedDate: first, date: second, candidate: next, actions });
  for (const changed of [
    state => { state.world.wars[0].status = "ended"; },
    state => { state.world.wars[0].title = "Different war"; },
    state => { state.world.institutions.byId.council.charter.lifecycle.agendaTopics = ["fisheries"]; },
    state => { state.world.institutions.byId.council.members.find(m => m.polity === "Westland").status = "suspended"; },
  ]) {
    const state = structuredClone(f);
    changed(state);
    assert.equal(apply(state).changed, false);
  }
  const replied = apply(f);
  assert.equal(replied.changed, true, replied.reason);
  assert.equal(replied.chats[0].messages.at(-1).speaker, "Westland");
  assert.equal(replied.world.institutions.byId.council.agendaConsiderations[0].dialogueTurns, 1);
  assert.equal(apply(replied).changed, false, "the same anchored response cannot be committed twice");
});

test("ambiguous and nonexistent typed source receipts cannot become autonomous business", () => {
  const f = fixture();
  f.world.wars.push(structuredClone(f.world.wars[0]));
  assert.equal(select(f), null, "duplicate source identity must not pick a first match");
  const state = opening();
  const row = state.world.institutions.byId.council;
  row.agendaConsiderations[0].sourceEventId = "unrelated-event";
  const normalized = normalizeInstitutions(state.world.institutions, state.world);
  assert.equal(normalized.byId.council.agendaConsiderations.length, 0, "mixed source namespaces fail closed");
});

test("single agenda field has exact typed-source sent and checked contracts in ordinary/folded/auto jumps", () => {
  const base = { events: [], stopDate: first, summary: "Quiet interval." };
  const decision = { institutionId: "council", sourceIssueRef: source, decision: "discuss", actorName: "Eastmark", message: "Consult." };
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const normal = getGameplayTool(task);
    assert.equal("institutionAgenda" in normal.schema.properties, false);
    const sent = withInstitutionAgenda(foldJumpTool(normal, {board:true, agentReports:true, history:true}), {sourceIssueRef:true, openingIssue:true});
    const field = sent.schema.properties.institutionAgenda;
    assert.deepEqual(field.required, ["institutionId","sourceIssueRef","decision"]);
    assert.deepEqual(field.properties.decision.enum, ["decline","discuss"]);
    assert.equal("sourceEventId" in field.properties, false);
    assert.equal(validateGameplayPayload(task, {...base, institutionAgenda: decision}).valid, true);
    assert.equal(validateGameplayPayload(task, {...base, institutionAgenda: {...decision, sourceEventId: "forged"}}).valid, false);
  }
});

test("ordinary time-skip selection and native post-commit writer actually use the standing-source route", () => {
  const gameplay = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
  const agenda = readFileSync(new URL("./institutionAgendaWork.js", import.meta.url), "utf8");
  assert.ok(/prepareInstitutionAgenda\(agendaSourceArgs\)/.test(gameplay), "native agenda wired");
  assert.ok(/collectInstitutionOpeningIssueOpportunities\(\{/.test(agenda), "opening selector wired");
  const after = readFileSync(new URL("../Game/AI/institutionAgendaAfterTurn.js", import.meta.url), "utf8");
  assert.ok(/applyPostTurnInstitutionAgenda\(applied,/.test(gameplay), "post-turn dispatch wired");
  assert.ok(/commitInstitutionOpeningIssueDecision\(\{/.test(after), "canonical writer wired");
  assert.ok(/sourceIssueRef: Boolean\(agendaForSegment\?\.sourceIssueRef\)/.test(gameplay), "typed source tool");
  assert.ok(/openingIssue: agendaForSegment\?\.kind === "opening-issue"/.test(gameplay), "opening-only sent field");
});


test("a generic technical body cannot infer political remit just from two belligerents being members", () => {
  const f=fixture();
  f.world.institutions.byId.technical.members=["Eastmark","Insurgents","Humania"].map(polity=>({polity,status:"member"}));
  assert.deepEqual(select(f).forumChoices.map(row=>row.institutionId),["council"]);
});

test("pending standing business is durable, not already considered or a synthetic refusal", () => {
  const f=fixture(), row=f.world.institutions.byId.council;
  row.agendaConsiderations=[{status:"queued",sourceIssueRef:source,sourceEventId:"",createdDate:start,focus:"Civil conflict"}];
  const normalized=normalizeInstitutions(f.world.institutions,f.world);
  const pending=normalized.byId.council.agendaConsiderations[0];
  assert.equal(pending.status,"queued");
  assert.equal(pending.decision,undefined);
  assert.ok(select({...f,world:{...f.world,institutions:normalized}}));
});
