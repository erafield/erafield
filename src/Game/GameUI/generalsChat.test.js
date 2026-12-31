/*! erafield | Generals chat wiring. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// As in warRoomWiring.test.js, Node reads JSX as source. Runtime chat
// persistence and limits are covered by command and warRoomOps tests.
const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const chat = read("./GeneralsChat.jsx");
const css = read("./generalsChat.css");

test("the full army name heads the roster, with the commander on a separate line on desktop, phone and chat", () => {
  const atlas = read("./WarAtlas.jsx");
  const roster = read("./warAtlas.css");
  const phone = read("./warRoom.jsx");
  assert.match(atlas, /<strong data-no-translate>\{g\.army \|\| commandTitle\(g\.command\)\}<\/strong>\s*\{g\.name && <span className="ewa-commander" data-no-translate>\{g\.name\}/);
  assert.match(roster, /\.ewa-army strong,\.ewa-commander \{display:block;white-space:normal;overflow-wrap:anywhere/);
  assert.doesNotMatch(roster, /\.ewa-army strong[^{]*\{[^}]*ellipsis/);
  assert.match(phone, /\{general\.army \|\| commandTitle\(general\.command\)\}<\/strong>\s*\{general\.name && <span [^>]+>\{general\.name\}/);
  assert.match(chat, /<strong>\{armyOf\(line\.who\)\}<\/strong>\s*\{general && <span>\{general\}/);
  assert.match(css, /\.egc-command strong,\.egc-command span \{display:block\}/);
});

test("generals have an accessible thread, a last reply and a visible route back into it", () => {
  assert.match(chat, /aria-controls=\{threadId\} aria-expanded=\{expanded\}/);
  assert.match(chat, /id=\{threadId\}[^>]*hidden=\{!expanded\}/);
  assert.match(chat, /role="log"[^>]*aria-live="polite"/);
  assert.match(chat, /talk\.findLast\(line => line\.who !== ""\)/, "army zero is a general");
  assert.match(chat, /armyOf\(last\.who\)/);
  assert.match(chat, /const armyOf = command => generals\.find\(g => g\.command === command\)\?\.army \|\| commandTitle\(command\)/);
  assert.match(chat, /onFocus=\{[^}]*showTalk\(true\)/);
  assert.match(chat, /tail\?\.text/, "scroll even when a full conversation rolls past its line cap");
  assert.match(chat, /box\.scrollTop = box\.scrollHeight/);
  assert.match(chat, /expanded = !atlas \|\| conversation/, "expanded by default on phones");
  assert.match(css, /\.ewa-panel:has\(\[data-oh-draft-list\]\) \.ewa-chat\.egc:not\(\[hidden\]\) \{display:flex\}/);
});

test("front-specific pending lines, failures, retries and orders are distinct from persisted replies", () => {
  assert.match(chat, /sending\?\.battlefield === name \? sending : null/);
  assert.match(chat, /failure\?\.battlefield === name \? failure : null/);
  assert.match(chat, /<div className="egc-text" data-no-translate>\{line\.text\}<\/div>/);
  assert.doesNotMatch(chat, /dangerouslySetInnerHTML|innerHTML|localStorage|sendWarRoomOp/);
  assert.match(chat, /disabled=\{blocked \|\| Boolean\(input\.trim\(\)\)\} onClick=\{\(\) => send\(failed\.text\)\}/);
  assert.match(chat, /!pending && !failed && took\.length > 0/);
  assert.match(chat, /<OrderWord order=\{order\.order\}/);
  assert.match(chat, /placeName\(order\.objective\)/);
});

test("composer and offline report share one guarded send path", () => {
  assert.match(chat, /const blocked = locked \|\| frozen \|\| drafts \|\| !generals\.length \|\| Boolean\(sending\)/);
  assert.match(chat, /if \(blocked \|\| !text\.trim\(\)\) return;/);
  assert.equal(chat.match(/\bsay\(/g)?.length, 1);
  assert.match(chat, /offline && !proposal && !blocked && !input\.trim\(\)[\s\S]*?send\("Report on the front"\)/);
  assert.match(chat, /event\.nativeEvent\.isComposing[\s\S]*?event\.key === "Enter" && !event\.shiftKey/);
  assert.match(chat, /if \(!event\.repeat\) send\(input\);/);
  assert.match(chat, /event\.key === "Escape"[\s\S]*?toggle\.current\?\.focus\(\)/);
});
