import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";

// Bundle once, then evaluate the same editor with each renderer's build flags.
const { outputFiles } = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    contents: `
      export { default as Designer } from "./AdvancedScenarioDesigner.jsx";
      export { default as Rules } from "./DesignerRulesAIWorkspace.jsx";
      export { default as Simulation } from "./DesignerSimulationWorkspace.jsx";
      export { default as Features } from "./FeaturesSectionEditor.jsx";
      export { PROMPT_SECTION_DEFINITIONS } from "../AI/gameplayPrompts.js";
      export { AI_TASK_ROUTING } from "../AI/providerConfig.js";
    `,
  },
  define: { "import.meta.env": "buildFlags" },
  logOverride: { "empty-import-meta": "silent" },
  loader: { ".css": "empty", ".svg": "empty" },
  external: ["react"], platform: "node", format: "cjs", bundle: true, write: false,
});
const load = new Function("require", "module", "exports", "buildFlags", outputFiles[0].text);
function editor(flags) {
  const mod = { exports: {} };
  load(createRequire(import.meta.url), mod, mod.exports, flags);
  return mod.exports;
}

const form = {
  name: "Test world",
  features: { socialMedia: { enabled: true, look: "scroll" } },
  music: { game: [{ id: "original-track", version: 1 }] },
};
const overview = (Designer, initialOverviewTab) => render(h(Designer, {
  form, initialOverviewTab, operationRef: { current: false }, Icon: () => null, statsFailed: true,
}));

for (const flag of ["VITE_ERAFIELD_PRIVATE_WEB", "VITE_ERAFIELD_PRIVATE_DESKTOP"]) {
  test(`${flag} displays Vox throughout the editors and keeps the original task keys`, () => {
    const ui = editor({ [flag]: true });
    const rules = render(h(ui.Rules, { form }));
    assert.match(rules, />Vox search</);
    assert.doesNotMatch(rules, /Rostra/);
    for (const [key, label] of [["placeFeed", "Vox search"], ["rostraFeed", "Vox refresh"]]) {
      const section = ui.PROMPT_SECTION_DEFINITIONS.find(entry => entry.key === key);
      assert.equal(section.label, label);
      assert.match(section.description, /Vox/);
      assert.doesNotMatch(section.description, /Rostra/);
      assert.equal(ui.AI_TASK_ROUTING.find(entry => entry.key === key).label, label);
    }
    const simulation = render(h(ui.Simulation, { selected: "public", form }));
    const game = render(h(ui.Features, {
      kind: "game", styles: {}, features: form.features, featureKeys: ["socialMedia"],
    }));
    for (const html of [simulation, game]) {
      assert.match(html, /Vox appearance/);
      assert.doesNotMatch(html, /Rostra/);
    }
    assert.match(simulation, /aria-pressed="true"><strong>Scroll</);
  });

  test(`${flag} omits Music and opens General for stale Music selections`, () => {
    const { Designer } = editor({ [flag]: true });
    const general = overview(Designer, "general");
    assert.equal(overview(Designer, "music"), general);
    assert.match(general, /aria-pressed="true">General</);
    for (const tab of ["Assets", "Languages", "Community &amp; Sharing"]) assert.ok(general.includes(tab));
    assert.doesNotMatch(general, /Music|hub's music list|Add a track/i);
  });
}

test("the inherited editor retains its original labels and music authoring path", () => {
  const { Rules, Designer } = editor({});
  assert.match(render(h(Rules, { form })), />Rostra Search</);
  const music = overview(Designer, "music");
  assert.match(music, /aria-pressed="true">Music</);
  assert.match(music, /original-track/);
});
