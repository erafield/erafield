import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chat = readFileSync(new URL("./chat.jsx", import.meta.url), "utf8");
const treaty = readFileSync(new URL("./treatyCards.jsx", import.meta.url), "utf8");

test("the source renders votes at canonical event anchors, not at the chat footer", () => {
  assert.match(chat, /placeChatPolls\(\{/);
  assert.match(chat, /pollPlacement\.byMessage\.get\(String\(msg\.id/);
  assert.ok(chat.indexOf("pollPlacement.byMessage.get") > chat.indexOf("visibleEntries.map"));
  assert.ok(chat.indexOf("pollPlacement.byMessage.get") < chat.indexOf("threadCalls.byMessage.has"));
  assert.doesNotMatch(chat, /\(chat\.polls \?\? \[\]\)\.map\(\(poll\)/);
  assert.match(chat, /data-chat-poll=\{poll\?\.id\}/);
  assert.match(chat, /aria-expanded=\{expanded\}/);
});

test("bilateral agreements have a dedicated view, with open drafts also visible above the transcript", () => {
  const top = chat.indexOf('data-diplomacy-agreements="true"');
  const scroll = chat.indexOf("data-institution-council-scroll={isInstitutionCouncil");
  const transcript = chat.indexOf("visibleEntries.map", scroll);
  assert.ok(top > 0 && top < scroll && scroll < transcript);
  assert.equal(chat.match(/<AgreementsInForce /g)?.length, 1);
  assert.match(chat,/aria-pressed=\{bookOpen\}/);
  assert.match(chat,/showBook = !!treatyCounterpart && !isInstitutional && !isGroup/);
  assert.equal(chat.match(/pendingDrafts.map\(renderDraft\)/g)?.length,2);
  assert.match(chat,/historical.slice\(\).reverse\(\)/);
  assert.match(treaty, /onEnd\?\.\(agreement\)/);
});

test("unanchored legacy peace, proposals, demands and calls remain accessible, not appended to bottom", () => {
  const drawer = chat.indexOf('data-diplomacy-unlinked-items="true"');
  const scroll = chat.indexOf("data-institution-council-scroll={isInstitutionCouncil");
  assert.ok(drawer > 0 && drawer < scroll);
  assert.match(chat.slice(drawer, scroll), /strandedPeace\.map\(renderPeaceCard\)/);
  assert.match(chat.slice(drawer, scroll), /threadTreatyDrafts\.map/);
  assert.match(chat.slice(drawer, scroll), /threadCalls\.stranded\.map/);
  const footer = chat.slice(chat.indexOf("{visibleEntries.map", scroll));
  assert.doesNotMatch(footer, /^\s*\{strandedPeace\.map\(renderPeaceCard\)\}/m);
  assert.doesNotMatch(footer, /^\s*\{threadTreaties\.map/m);
});

test("hidden unresolved votes have an accessible history link", () => {
  assert.match(chat, /data-diplomacy-older-votes="true"/);
  assert.match(chat, /requestedHistoricalPollIdRef\.current/);
  assert.match(chat, /target\.scrollIntoView/);
});
