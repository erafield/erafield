import test from "node:test";
import assert from "node:assert/strict";
import { readEventRange, setEventRange, eventWritingReminder, checkEventLengths } from "./eventLength.js";

test("range changes and removal preserve unrelated scenario text and line endings", () => {
  for (const original of ["", "## History\nWar is unlikely.\n", "## Rules\r\nNo railways.\r\n", "  Intro  "]) {
    const rules = setEventRange(original,{min:200,max:260});
    assert.equal(readEventRange(rules).min,200);
    const revised = setEventRange(rules,{min:95,max:140});
    assert.equal(readEventRange(revised).max,140);
    assert.equal(setEventRange(revised,null),original);
    assert.equal(setEventRange(revised,{min:300,max:200}),revised);
  }
  const embedded = "History\nEach event description must be 30-45 words.\nNo elections.";
  assert.equal(setEventRange(embedded,null),"History\nNo elections.");
});

test("conditional or ambiguous rules never get a guessed override", () => {
  for (const text of ["", "Write 100-200 words per turn.", "Every event description must be 100-200 words unless minor.",
    "If there is war, each event description must be 200-300 words."]) {
    assert.equal(readEventRange(text), null);
    assert.equal(eventWritingReminder("Brief",readEventRange(text)), "Brief");
  }
  const rule = "Each event description must be between 200 and 260 English words, including the final event.";
  for (const text of [rule+"\n"+rule, rule.replace("200","900")]) {
    assert.ok(readEventRange(text).conflict);
    assert.equal(setEventRange(text,null),text);
    assert.equal(eventWritingReminder("Brief",readEventRange(text)),"Brief");
  }
  assert.match(eventWritingReminder("Brief",readEventRange(rule)),/200-260 words.*Aim for 250/);
});

test("only descriptions count, including the final event, without changing outcomes", () => {
  const events=[{title:"ignore this", description:"one\ntwo", impacts:{a:42}},{description:"one two three"},{description:"one"}];
  const snapshot=structuredClone(events);
  assert.deepEqual(checkEventLengths(events,{min:2,max:3}),{min:2,max:3,words:[2,3,1],outside:1});
  assert.deepEqual(events,snapshot);
  assert.equal(checkEventLengths(events,null),null);
});

test("editing a hand-written range only changes its numbers", () => {
  const original = "Before\r\n  Every event description must be 90 - 110 english words.  \r\nAfter";
  assert.equal(setEventRange(original,{min:180,max:210}), original.replace("90 - 110","180 - 210"));
  assert.equal(setEventRange(original,null), "Before\r\nAfter");
});
