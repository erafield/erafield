// Run against the extracted assets/ directory of the reviewed scenario ZIP.
// The private build stages the immutable historical desktop foundation
// separately. Its digest must never be treated as the current scenario.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const seed = fileURLToPath(new URL("../server/seed/default/", import.meta.url));
const foundation = process.argv[3] === "--foundation";
const receipt = JSON.parse(readFileSync(foundation
  ? join(seed, "../earlier/erafield-modern-day-2026-v3.json")
  : join(seed, "MODERN_DAY_SOURCE.json")));
const targetDir = foundation ? seed : join(seed, "modern-day-2016");
const assets = process.argv[2];
if (!assets) throw Error("Provide the extracted assets directory from " + receipt.sourceArchive);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const pending = [];
for (const name of ["regions.geojson", "cities.geojson"]) {
  const expected = receipt.sourceFiles.find(row => row.path === "assets/" + name);
  const bytes = readFileSync(join(assets, name));
  assert.equal(bytes.length, expected.bytes, name);
  assert.equal(sha(bytes), expected.sha256, name);
  const target = join(targetDir, name);
  if (existsSync(target)) {
    assert.equal(sha(readFileSync(target)), expected.sha256, "Preserve the previous map outside this checkout before staging " + name);
  } else pending.push({ target, bytes });
}
for (const { target, bytes } of pending) writeFileSync(target, bytes, { flag: "wx" });
console.log("Verified built-in geography from " + receipt.sourceArchive);
