import test from "node:test";
import assert from "node:assert/strict";
import { institutionalAgendaJumpDirective, institutionAgendaActionsFromJump } from "./institutionAgendaJump.js";

const candidate = Object.freeze({
  institutionId: "security-council",
  institutionName: "Regional Security Council",
  sourceEventId: "border-incident",
  eventTitle: "Border incident",
  eventDate: "2026-11-19",
  eventSummary: "Increased surveillance alerts.",
  topics: ["regional security"],
  eligibleActors: Object.freeze(["Latvia", "Lithuania"]),
});

test("native opportunity requests one explicit consideration, not a separate AI request", () => {
  const text = institutionalAgendaJumpDirective(candidate);
  assert.match(text, /ONE INSTITUTIONAL DIPLOMACY DECISION/);
  assert.match(text, /Return one explicit Council decision within the SAME time-skip decision, not a second diplomatic action request/);
  assert.match(text, /Decline if no meaningful business is warranted/);
  assert.match(text, /security-council/);
  assert.match(text, /border-incident/);
  assert.match(text, /normal time-skip events and diplomaticOutreach/);
  assert.equal(institutionalAgendaJumpDirective(null), "");
});

test("a direct Council conversation converts to one legally checked native action", () => {
  assert.deepEqual(institutionAgendaActionsFromJump({
    institutionId: "security-council", sourceEventId: "border-incident",
    decision: "discuss", actorName: "Latvia", message: "The incident warrants a Council review.",
  }, candidate), [{
    type: "send_message", actorName: "Latvia", content: "The incident warrants a Council review.",
  }]);
});

test("formal proposal remains a proposal rather than a vote or operative agreement", () => {
  assert.deepEqual(institutionAgendaActionsFromJump({
    institutionId: "security-council", sourceEventId: "border-incident",
    decision: "propose", actorName: "Lithuania", proposalType: "declaration",
    title: "Joint statement", summary: "We should condemn the incident.",
  }, candidate), [{
    type: "institution_lodge_proposal", actorName: "Lithuania",
    proposalType: "declaration", title: "Joint statement", summary: "We should condemn the incident.",
  }]);
});

test("explicit silence differs from absent or malformed model answer", () => {
  assert.deepEqual(institutionAgendaActionsFromJump({
    institutionId: "security-council", sourceEventId: "border-incident", decision: "decline",
  }, candidate), []);
  assert.equal(institutionAgendaActionsFromJump(null, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({}, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...candidate, decision: "decline", sourceEventId: "invented-event" }, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...candidate, decision: "vote", actorName: "Latvia" }, candidate), null);
});

test("rejects spoofed institutions, outsiders, missing wording and overlong content", () => {
  const draft = { institutionId: "security-council", sourceEventId: "border-incident", decision: "discuss", actorName: "Latvia", message: "message" };
  assert.equal(institutionAgendaActionsFromJump({ ...draft, institutionId: "other-council" }, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...draft, actorName: "Outsider" }, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...draft, message: "" }, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...draft, message: "x".repeat(1401) }, candidate), null);
  assert.equal(institutionAgendaActionsFromJump({ ...draft, decision: "propose", proposalType: "treaty" }, candidate), null);
});
