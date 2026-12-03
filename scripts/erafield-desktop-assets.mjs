// Read-only integrity verification for a future independent desktop boot.
// This does not establish licensing, copy assets, or contact any service.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const REQUIRED_SEEDS = Object.freeze([
  "server/seed/default/regions.geojson",
  "server/seed/default/cities.geojson",
  "server/seed/earlier/fault-lines-2014-v1.geojson",
]);

export const DESKTOP_ASSET_PATHS = Object.freeze([
  "public/assets/regions.pmtiles",
  "public/assets/countries.pmtiles",
  "public/assets/cities.pmtiles",
  "public/assets/cities-seed.json",
  "public/assets/regions-seed.geojson",
  "server/data/stock/regions.geojson",
]);

export function verifyDesktopAssets({ root, manifest }) {
  if (typeof root !== "string" || !path.isAbsolute(root)) {
    throw new Error("An explicit absolute desktop asset root is required.");
  }
  const entries = manifest?.assets;
  if (!Array.isArray(entries) || entries.length !== DESKTOP_ASSET_PATHS.length) {
    throw new Error("Desktop asset manifest must contain every required runtime path exactly once.");
  }
  const expected = new Set(DESKTOP_ASSET_PATHS);
  for (const entry of entries) {
    if (!expected.delete(entry?.path) ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 ||
        typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error("Invalid or duplicate desktop asset manifest entry.");
    }
  }
  const base = fs.lstatSync(root);
  if (!base.isDirectory() || base.isSymbolicLink()) {
    throw new Error("Desktop asset root must be a regular directory.");
  }
  const verified = [];
  for (const entry of entries) {
    const parts = entry.path.split("/");
    let file = root;
    for (let i = 0; i < parts.length; i++) {
      file = path.join(file, parts[i]);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() ||
          (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
        throw new Error("Non-regular desktop asset path: " + entry.path);
      }
    }
    const bytes = fs.statSync(file).size;
    if (bytes !== entry.bytes) throw new Error("Desktop asset size mismatch: " + entry.path);
    const sha256 = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    if (sha256 !== entry.sha256) throw new Error("Desktop asset hash mismatch: " + entry.path);
    verified.push({ path: entry.path, bytes, sha256 });
  }
  return verified;
}
