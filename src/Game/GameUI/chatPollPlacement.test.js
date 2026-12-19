import test from "node:test";
import assert from "node:assert/strict";
import { placeChatPolls } from "./chatPollPlacement.js";

const poll = (id) => ({ id, question: id, votes: {} });
const msg = (id) => ({ id, kind: "message" });
const created = (id) => ({ id: "event-" + id, kind: "poll_created", pollId: id });

test("creates inline vote between source message and subsequent dialogue", () => {
  const events = [msg("m1"), created("p1"), { kind: "poll_vote_cast", pollId: "p1" }, msg("m2")];
  const r = placeChatPolls({ events, polls: [poll("p1")], visibleMessageIds: ["m1", "m2"], allMessageIds: ["m1", "m2"] });
  assert.deepEqual(r.byMessage.get("m1").map((p) => p.id), ["p1"]);
  assert.equal(r.byMessage.has("m2"), false);
  assert.deepEqual(r.before, []);
  assert.deepEqual(r.legacy, []);
  assert.deepEqual(r.hidden, []);
});

test("multiple polls follow their native event ordering, without duplicates", () => {
  const r = placeChatPolls({
    events: [msg("m1"), created("p2"), created("p1"), created("p1"), msg("m2")],
    polls: [poll("p1"), poll("p2")],
    visibleMessageIds: ["m1", "m2"], allMessageIds: ["m1", "m2"],
  });
  assert.deepEqual(r.byMessage.get("m1").map((p) => p.id), ["p2", "p1"]);
});

test("a ballot before the first message is shown at the beginning, not the end", () => {
  const r = placeChatPolls({
    events: [created("p1"), msg("m1")], polls: [poll("p1")],
    visibleMessageIds: ["m1"], allMessageIds: ["m1"],
  });
  assert.deepEqual(r.before.map((p) => p.id), ["p1"]);
});

test("a poll anchored to a message outside the render window stays in historical context", () => {
  const r = placeChatPolls({
    events: [msg("m1"), created("old"), msg("m2")],
    polls: [poll("old")],
    visibleMessageIds: ["m2"], allMessageIds: ["m1", "m2"],
  });
  assert.deepEqual(r.hidden.map((p) => p.id), ["old"]);
  assert.equal(r.byMessage.size, 0);
});

test("unrevealed future message also hides its attached ballot", () => {
  const r = placeChatPolls({
    events: [msg("m1"), msg("m2"), created("p2")], polls: [poll("p2")],
    visibleMessageIds: ["m1"], allMessageIds: ["m1", "m2"], unrevealedMessageIds: ["m2"],
  });
  assert.deepEqual(r.hidden.map((p) => p.id), ["p2"]);
});

test("legacy polls with no creation event remain explicitly accessible", () => {
  const r = placeChatPolls({
    events: [msg("m1")], polls: [poll("legacy")],
    visibleMessageIds: ["m1"], allMessageIds: ["m1"],
  });
  assert.deepEqual(r.legacy.map((p) => p.id), ["legacy"]);
});

test("dangling creation message is not mistaken for an anchored vote", () => {
  const r = placeChatPolls({
    events: [msg("m-gone"), created("p1")], polls: [poll("p1")],
    visibleMessageIds: ["m2"], allMessageIds: ["m2"],
  });
  assert.deepEqual(r.legacy.map((p) => p.id), ["p1"]);
});

test("does not mutate canonical events, ballots or their option votes", () => {
  const events = Object.freeze([Object.freeze(msg("m1")), Object.freeze(created("p1"))]);
  const ballot = Object.freeze({ id: "p1", votes: Object.freeze({ France: "yes" }) });
  const r = placeChatPolls({ events, polls: Object.freeze([ballot]), visibleMessageIds: ["m1"], allMessageIds: ["m1"] });
  assert.equal(r.byMessage.get("m1")[0], ballot);
  assert.equal(events.length, 2);
  assert.deepEqual(ballot.votes, { France: "yes" });
});

test("a pre-message poll is hidden if the current window excludes its historical position", () => {
  const r = placeChatPolls({
    events: [created("old"), msg("m1"), msg("m2")], polls: [poll("old")],
    visibleMessageIds: ["m2"], allMessageIds: ["m1", "m2"],
  });
  assert.deepEqual(r.hidden.map((item) => item.id), ["old"]);
  assert.deepEqual(r.before, []);
});
