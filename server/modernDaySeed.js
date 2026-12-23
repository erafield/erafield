// Authored overlays have their own identity. The desktop foundation still
// carries its historical geography at the top level for older consumers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const MODERN_DAY_STAMP = "erafield-modern-day-2016-v2";
export const MODERN_DAY_DIRECTORY = "modern-day-2016";

export function verifiedSeedGeometry(seed, stamp) {
  if (stamp !== MODERN_DAY_STAMP) return seed;
  const dir = join(seed, MODERN_DAY_DIRECTORY);
  const receipt = JSON.parse(readFileSync(join(seed, "MODERN_DAY_SOURCE.json"), "utf8"));
  for (const name of ["regions.geojson", "cities.geojson"]) {
    const expected = receipt.sourceFiles.find(row => row.path === "assets/" + name);
    const bytes = readFileSync(join(dir, name));
    if (expected?.bytes !== bytes.length || createHash("sha256").update(bytes).digest("hex") !== expected.sha256) {
      throw new Error("The authored modern day map does not match the scenario receipt: " + name);
    }
  }
  return dir;
}
