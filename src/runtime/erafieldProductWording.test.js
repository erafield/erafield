// Check wording in product code without rewriting upstream copyright notices,
// historical release notes, deployed URLs or compatibility identifiers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "@babel/parser";

const root = new URL("../../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
// Lowercase joined forms occur in storage keys, filenames and hostnames.
const namesUpstream = text => /\bopen\s+historia\b/i.test(text) || /\b(?:OpenHistoria|OPENHISTORIA)\b/.test(text);
const literals = new Set(["string", "template", "jsxText"]);

// These screens describe the other product or show a real historical path.
const inherited = new Set([
  "src/Game/GameUI/ErafieldAbout.jsx", "src/Game/GameUI/OpenHistoriaImport.jsx",
  "src/runtime/openHistoriaFile.js", "src/runtime/openHistoriaSettings.js",
  "src/runtime/native/appMoveCard.js", "src/runtime/native/fileSave.js",
  "src/runtime/native/savedNotice.js", "src/runtime/visitCount.js",
  "src/runtime/web/bootTexts.js", "server/discordPresence.js",
]);

function* sources(folder) {
  for (const entry of readdirSync(new URL(folder, root), { withFileTypes: true })) {
    const path = folder + entry.name;
    if (entry.isDirectory()) {
      if (!["updates", "node_modules", "generated", "seed"].includes(entry.name)) yield* sources(path + "/");
    } else if (/\.[cm]?jsx?$/.test(path) && !path.includes(".test.") && !inherited.has(path)) {
      yield path;
    }
  }
}

test("game copy and model instructions use the current product name", () => {
  const unexpected = [];
  for (const file of [...sources("src/"), ...sources("server/")]) {
    const code = read(file);
    if (!namesUpstream(code.replace(/^\/\*![\s\S]*?\*\//, ""))) continue;
    const { tokens } = parse(code, { sourceType: "unambiguous", plugins: ["jsx"], tokens: true });
    for (const token of tokens) {
      if (!literals.has(token.type.label) || !namesUpstream(token.value)) continue;
      const text = token.value.trim();
      if (file === "server/runtimeGameIdentity.js" && text === "X-OpenHistoria-Game-Id") continue;
      if (file === "src/Game/GameUI/settings.jsx" && text === "Open r/OpenHistoria on Reddit") continue;
      if (file === "src/runtime/communityLinks.js" && text === "https://www.reddit.com/r/OpenHistoria") continue;
      // Android still installs the upstream APK. Only its notices can name it.
      if (file === "src/runtime/AppUpdateBanner.jsx" &&
          (text.startsWith("The first time, Android asks") ||
           /\bisApp\s*\?\s*$/.test(code.slice(0, token.start)))) continue;
      unexpected.push(file + ":" + token.loc.start.line);
    }
  }
  assert.deepEqual(unexpected, []);
  const prompts = JSON.parse(read("src/Game/AI/defaultPrompts.json"));
  for (const [key, prompt] of Object.entries(prompts)) {
    assert.equal(namesUpstream(JSON.stringify(prompt)), false, "Unexpected product name in " + key);
  }
});
