// Run against the extracted assets/ directory of the reviewed scenario ZIP.
// The source-only checkout intentionally omits large map files.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const seed = fileURLToPath(new URL("../server/seed/default/", import.meta.url));
const receipt = JSON.parse(readFileSync(join(seed, "MODERN_DAY_SOURCE.json")));
const assets = process.argv[2];
if (!assets) throw Error("Provide the extracted assets directory from " + receipt.sourceArchive);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const pending = [];
for (const name of ["regions.geojson", "cities.geojson"]) {
  const expected = receipt.sourceFiles.find(row => row.path === "assets/" + name);
  const bytes = readFileSync(join(assets, name));
  assert.equal(bytes.length, expected.bytes, name);
  assert.equal(sha(bytes), expected.sha256, name);
  const target = join(seed, name);
  if (existsSync(target)) {
    assert.equal(sha(readFileSync(target)), expected.sha256, "Preserve the previous map outside this checkout before staging " + name);
  } else pending.push({ target, bytes });
}
for (const { target, bytes } of pending) writeFileSync(target, bytes, { flag: "wx" });
console.log("Verified built-in geography from " + receipt.sourceArchive);
