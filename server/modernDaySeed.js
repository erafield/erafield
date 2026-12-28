// Authored overlays have their own identity. The desktop foundation still
// carries its historical geography at the top level for older consumers.
import { gunzipSync } from "node:zlib";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const MODERN_DAY_STAMP = "erafield-modern-day-2016-v2";
export const MODERN_DAY_DIRECTORY = "modern-day-2016";

export const MODERN_DAY_REGIONS = "server/seed/default/" + MODERN_DAY_DIRECTORY + "/regions.geojson";
export const MAX_REGION_BYTES = 32 * 1024 * 1024;

// The installer carries one compressed copy. Compare and install the exact
// authored bytes so changing the transport never changes campaign identity.
export function readVerifiedSeedLayers(seed, stamp) {
  const layers = new Map();
  if (stamp !== MODERN_DAY_STAMP) return layers;
  const dir = join(seed, MODERN_DAY_DIRECTORY);
  const receipt = JSON.parse(readFileSync(join(seed, "MODERN_DAY_SOURCE.json"), "utf8"));
  for (const name of ["regions.geojson", "cities.geojson"]) {
    const expected = receipt.sourceFiles.find(row => row.path === "assets/" + name);
    const file = join(dir, name);
    let bytes;
    if (name === "regions.geojson" && existsSync(file + ".gz")) {
      if (existsSync(file) || !Number.isSafeInteger(expected?.bytes) ||
          expected.bytes <= 0 || expected.bytes > MAX_REGION_BYTES) {
        throw new Error("Ambiguous or invalid packaged modern day map");
      }
      bytes = gunzipSync(readFileSync(file + ".gz"), { maxOutputLength: expected.bytes });
    } else {
      bytes = readFileSync(file);
    }
    if (expected?.bytes !== bytes.length || createHash("sha256").update(bytes).digest("hex") !== expected.sha256) {
      throw new Error("The authored modern day map does not match the scenario receipt: " + name);
    }
    layers.set(name, bytes);
  }
  return layers;
}

// Build tools operate on the original seed in the checkout.
export function verifiedSeedGeometry(seed, stamp) {
  if (stamp !== MODERN_DAY_STAMP) return seed;
  readVerifiedSeedLayers(seed, stamp);
  const dir = join(seed, MODERN_DAY_DIRECTORY);
  if (!existsSync(join(dir, "regions.geojson"))) throw new Error("Missing authored regions source");
  return dir;
}
