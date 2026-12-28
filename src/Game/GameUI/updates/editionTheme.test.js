/*! erafield | The startup and archive editions share the player's UI theme. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { uiThemeTokens, UI_THEME_PRESETS, uiContrastRatio } from "../../../runtime/uiTheme.js";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const css = read("./edition.css");
const art = read("./themes/Browser.jsx");

test("update panel, story cards and call to action use the active interface tokens", () => {
  assert.match(css, /\.ef-edition\s*\{[^}]*background:\s*var\(--oh-grey-bg\)/);
  assert.match(css, /\.ef-ed-stories\s*\{[^}]*background:\s*var\(--oh-grey-surface\)/);
  assert.match(css, /--ed-accent:\s*var\(--ef-accent\)/);
  assert.match(css, /\.ef-ed-continue\s*\{[^}]*background:\s*var\(--ed-accent\)/);
  assert.doesNotMatch(css, /(?:background|color|--ed-[\w-]+):\s*#[\da-f]{3,8}\b/i);
  assert.doesNotMatch(art, /(?:stroke|fill)="#/i);
  assert.match(art, /fill="var\(--oh-grey-surface\)"/);
  assert.match(art, /stroke="var\(--ed-accent\)"/);
});

test("presets keep readable type and button labels, with Charcoal inheriting the base neutrals", () => {
  for (const { id } of UI_THEME_PRESETS) {
    const tokens = uiThemeTokens({ preset: id });
    const body = tokens["--oh-grey-bg"], surface = tokens["--oh-grey-surface"];
    assert.ok(uiContrastRatio(tokens["--oh-ui-accent"], body) >= 4.5, id);
    assert.ok(uiContrastRatio(tokens["--oh-grey-muted"], surface) >= 4.5, id);
    assert.ok(uiContrastRatio(tokens["--oh-grey-text"], body) >= 4.5, id);
  }
  assert.deepEqual(uiThemeTokens({ preset: "default" }), {});
  const base = read("../../../styles.css");
  for (const name of ["bg", "surface", "selected", "text", "muted", "raised"]) {
    assert.ok(base.includes("--oh-grey-" + name + ":"), name);
  }
});
