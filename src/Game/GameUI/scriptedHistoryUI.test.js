/*! erafield - scripted event type and preview tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { outputFiles } = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    contents: `export { default as Editor } from "./ScriptedEventsEditor.jsx";
      export { HistoryPreview, HistoryCriteria } from "./ScriptedHistory.jsx";
      export { default as ImpactEditor } from "./ScriptedImpactsEditor.jsx";`,
  },
  bundle: true, external: ["react", "react-dom"], format: "cjs", platform: "node",
  loader: { ".css": "empty" }, define: { "import.meta.env": "{}", "import.meta": "{}" }, write: false,
});
const bundle = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(bundle, bundle.exports, createRequire(import.meta.url));
const { Editor, HistoryPreview, HistoryCriteria, ImpactEditor } = bundle.exports;
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const editor = value => render(Editor, { inline: true, value, world: {}, styles: {} });
const event = { id: "peace", date: "2027-09-10", text: "The armistice begins.",
  trigger: { mode: "history", criteria: "Both parties signed.", percent: 40 } };

test("first-event choices and Add event work without inserting a draft during render", () => {
  const events = Object.freeze([]);
  const html = editor(events);
  assert.match(html, /aria-haspopup="dialog"[^>]*>\+ Add event/);
  assert.match(html, /data-kind="rules"[^]*Standard event/);
  assert.match(html, /data-kind="history"[^]*History-dependent event/);
  assert.doesNotMatch(html, /aria-label="Event title"/);
});

test("history tools appear only on history-dependent events, including when opening old scenarios", () => {
  const html = editor([event]);
  assert.match(html, /What must have happened first\?/);
  assert.match(html, /Both parties signed\./);
  assert.match(html, /Test against history/);
  assert.match(html, /40% chance if the checks pass/);
  const old = editor([{ ...event, trigger: { mode: "always" } }]);
  assert.match(old, /Standard event/);
  assert.doesNotMatch(old, /Event history requirement|Test against history|se-preview-tab/);
});

test("preview requests a date, shows a single ending once and disables incomplete or zero-weight alternatives", () => {
  const preview = patch => render(HistoryPreview, { event: { ...event, ...patch }, world: {} });
  assert.match(preview({ date: "" }), /Set the event date first/);
  const one = preview({});
  assert.equal(one.split(event.text).length, 2);
  assert.match(one, /Add outcomes/);
  const many = preview({ outcomes: [
    { text: "A conference opens.", weight: 1 }, { text: "   ", weight: 1 }, { text: "Talks break down.", weight: 0 },
  ] });
  assert.equal((many.match(/<input[^>]*type="checkbox"/g) || []).length, 3);
  assert.equal((many.match(/<input[^>]*disabled/g) || []).length, 2);
  assert.match(many, /No AI call or saved decision/);
});

test("conversion is offered for existing standard rows and excludes history-only or unsupported timelines", () => {
  const old = { ...event, id: "classic", trigger: { mode: "chance", percent: 55 } };
  const html = editor([old, event]);
  assert.match(html, /aria-haspopup="dialog"[^>]*>[^]*Convert standard events/);
  assert.match(html, /<option[^>]*value="standard"[^>]*>Standard events/);
  assert.doesNotMatch(editor([event]), /Convert standard events/);
  assert.doesNotMatch(editor([{ ...old, trigger: { mode: "invalid" } }]), /Convert standard events/);
});

test("blocker fields and independent rehearsal controls appear only for history-dependent events", () => {
  const input = { ...event, trigger: { ...event.trigger, blocker: "Peace has been signed." },
    outcomes: [{ id: "halt", text: "The advance stops.", weight: 1, blocker: "Talks collapsed." }] };
  const html = editor([input]);
  assert.match(html, /What would prevent this event\?/);
  assert.match(html, /Peace has been signed\./);
  assert.doesNotMatch(editor([{ ...input, trigger: { mode: "rules" } }]), /What would prevent/);
  const preview = render(HistoryPreview, { event: input, world: {} });
  assert.equal(preview.split("Assume this happened").length, 3);
  assert.match(preview, /Talks collapsed\./);
  const fields = render(HistoryCriteria, { outcome: true, blocker: "Talks collapsed." });
  assert.match(fields, /What would prevent this outcome\?/);
  assert.match(fields, /aria-label="Outcome history blocker"/);
  assert.match(fields, /Talks collapsed\./);
});

test("scripted war editing separates the breaking country, timed ceasefires and player consent", () => {
  const panel = (type, extra) => render(ImpactEditor, {
    styles: {}, idPrefix: "truce", rows: [{ type, actor: "France", opponent: "Germany", ...extra }],
  });
  const ceasefire = panel("ceasefire_war");
  assert.match(ceasefire, /Duration in days/);
  assert.match(ceasefire, /placeholder="Indefinite"/);
  assert.match(panel("ceasefire_war", { days: "60" }), /value="60"/);
  assert.match(panel("ceasefire_war", { days: 0 }), /Choose 1 to 36500/);
  assert.match(panel("resume_war"), /Country breaking the truce/);
  assert.doesNotMatch(panel("resume_war"), /Duration in days/);
  assert.match(panel("end_war"), /player-controlled side must consent/);
});
