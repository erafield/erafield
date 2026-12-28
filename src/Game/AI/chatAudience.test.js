import assert from "node:assert/strict";
import test from "node:test";
import { eventsFromLegacyChat } from "../../runtime/chatThreads.js";
import { sharedChatView, sharedPeaceOffer } from "./chatAudience.js";

const table = ["Latvia", "Lithuania", "Estonia"];
const entry = { id: "baltic", countries: table.slice(1).map((name) => ({ name })), messages: [
  { id: "terms", role: "user", text: "Private offer" },
  { id: "shared", role: "user", text: "Joint discussion" },
] };
const offer = { chatId: entry.id, messageId: "terms", from: table[0], to: table[1] };
const events = eventsFromLegacyChat(entry);
const joined = events.find((e) => e.kind === "member_joined" && e.member.name === "Estonia");
const view = (log, chat = entry, readers = table, implicitOwner = "Latvia") =>
  sharedChatView({ entry: chat, events: log, table: readers, implicitOwner });
const ids = (v) => v.messages.map((m) => m.id);

test("a later arrival sees only subsequent messages and cannot be briefed on earlier terms", () => {
  const prior = events.filter((e) => e !== joined && e.id !== "shared");
  const late = [...prior, joined, events.at(-1)];
  assert.deepEqual(ids(view(late)), ["shared"]);
  assert.equal(sharedPeaceOffer(offer, entry.id, table, view(late).messages), false);
  assert.deepEqual(ids(view(events)), ["terms", "shared"]);
  assert.equal(sharedPeaceOffer(offer, entry.id, table, view(events).messages), true);
  assert.equal(sharedPeaceOffer(offer, "other", table, view(events).messages), false);
});

test("absence during a leave and rejoin hides only the gap, including from silent members", () => {
  const leave = { ...joined, kind: "member_left", id: "away" };
  const rejoin = { ...joined, id: "back" };
  const gap = { ...events.at(-1), id: "gap", text: "While absent" };
  const v = view([...events.slice(0, -1), leave, gap, rejoin, events.at(-1)]);
  assert.deepEqual(ids(v), ["terms", "shared"]);
  assert.equal(sharedPeaceOffer({ ...offer, messageId: "gap" }, entry.id, table, v.messages), false);
});

test("explicit ownership survives an unhosted restore and never substitutes the current writer", () => {
  const guest = { ...entry, player: "Poland" };
  assert.deepEqual(ids(view(events, guest)), []);
  assert.deepEqual(ids(view(events, guest, ["Poland", ...table.slice(1)])), ["terms", "shared"]);
  assert.deepEqual(ids(view(events, { ...entry, retiredFor: ["Estonia"] })), []);
  assert.deepEqual(ids(view(events, entry, ["Latvia", "Lithuania", "Poland"])), []);
});

test("only both parties may see legacy unlinked terms, never a missing or hidden linked line", () => {
  const old = { ...offer, messageId: "" };
  assert.equal(sharedPeaceOffer(old, entry.id, table, []), false);
  assert.equal(sharedPeaceOffer(old, entry.id, table.slice(0, 2), []), true);
  assert.equal(sharedPeaceOffer(old, entry.id, ["Latvia", "Estonia"], []), false);
  assert.equal(sharedPeaceOffer(offer, entry.id, table.slice(0, 2), []), false);
});
