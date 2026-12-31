/*! erafield | War Room desktop layout and draft previews. AGPL-3.0-or-later (see LICENSE). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const atlas = read("./warAtlas.css");
const dock = read("./warDock.css");
const replay = read("./warReport.css");

// Read the actual paired viewport limits. The browser test also checks the
// rendered controls, font metrics and the map camera's physical bounds.
function at(source, width, height) {
  const match = source?.match(/clamp\(([\d.]+)px,\s*min\(([\d.]+)vh,\s*([\d.]+)vw\),\s*([\d.]+)px\)/);
  assert.ok(match, "expected desktop clamp with height and width limits");
  const [, floor, vh, vw, ceiling] = match.map(Number);
  return Math.max(floor, Math.min(height * vh / 100, width * vw / 100, ceiling));
}

test("automatic desk fits laptop and ultrawide displays and keeps an explicit width override", () => {
  const main = read("./main.jsx");
  const width = main.match(/warWidth == null \? "([^"]+)" : warWidth \+ "px"/)?.[1];
  const type = atlas.match(/--ef-war-type:\s*([^;]+);/)?.[1];
  const top = atlas.match(/--ef-war-top:\s*([^;]+);/)?.[1];
  for (const [w, h] of [[1280,720], [1366,768], [1920,1080], [3440,1440], [3840,2160]]) {
    const rail = at(width, w, h);
    const header = at(top, w, h);
    const text = at(type, w, h);
    assert.ok(rail >= 330 && rail <= Math.min(480, w * .27), "bounded rail " + w);
    assert.ok(header >= 48 && header <= Math.min(78, h * .075), "bounded header " + h);
    assert.ok(text >= 14 && text <= 18, "readable base type " + w);
  }
  for (const css of [atlas, dock, replay]) assert.doesNotMatch(css, /(?:^|[;{\s])zoom\s*:/);
});

test("branch palettes and transport controls use shared edges around the map and its attribution", () => {
  assert.match(atlas, /--ef-war-bottom:\s*max\(var\(--ef-war-edge\), var\(--ef-war-credit,/);
  assert.match(dock, /top:\s*calc\(var\(--ef-war-top\) \+ var\(--ef-war-plate\)\)/);
  assert.match(dock, /top:\s*var\(--ef-war-plate\)/);
  for (const css of [atlas, dock, replay]) assert.match(css, /bottom:\s*var\(--ef-war-bottom\)/);
  const buttons = read("./warReportReplay.jsx").match(/<button[^>]+>/g);
  assert.equal(buttons.filter(button => button.includes("ef-replay-primary")).length, 1);
  assert.match(buttons.find(button => button.includes("ef-replay-primary")), /data-oh-review-play/);
});

test("pointer and keyboard previews track the exact draft until the row disappears", () => {
  const rows = read("./WarAtlas.jsx");
  assert.match(rows, /onPointerEnter=\{show\} onPointerLeave=\{hide\} onFocus=\{show\} onBlur=\{hide\}/);
  assert.match(rows, /const show = \(\) => setWarRoom\(\{ pointed: r \}\)/);
  assert.match(rows, /routes\.includes\(getWarRoom\(\)\.pointed\)/);
  assert.match(rows, /aria-pressed=\{selected\.length === r\.troops\.length && r\.troops\.every/);
});
