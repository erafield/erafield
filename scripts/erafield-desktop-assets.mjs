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
  "public/assets/physical-relief.pmtiles",
  "public/assets/overture-physical.pmtiles",
  "public/assets/cities-seed.json",
  "public/assets/regions-seed.geojson",
  "server/data/stock/regions.geojson",
]);

function* desktopAssetInputs({ root, manifest }) {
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
    yield { entry, file, bytes };
  }
}

export function verifyDesktopAssets(options) {
  const verified = [];
  for (const { entry, file, bytes } of desktopAssetInputs(options)) {
    const hash = createHash("sha256");
    const fd = fs.openSync(file, "r");
    const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
    let consumed = 0;
    try {
      if (fs.fstatSync(fd).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
      for (;;) {
        const n = fs.readSync(fd, buffer, 0, buffer.length, null);
        if (!n) break;
        hash.update(buffer.subarray(0, n));
        consumed += n;
      }
      if (consumed !== bytes || fs.fstatSync(fd).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
    } finally { fs.closeSync(fd); }
    const sha256 = hash.digest("hex");
    if (sha256 !== entry.sha256) throw new Error("Desktop asset hash mismatch: " + entry.path);
    verified.push({ path: entry.path, bytes, sha256 });
  }
  return verified;
}

// Native window startup must not starve Electron's main event loop while
// verifying multi-gigabyte physical archives. Same path/manifest validation,
// exact byte count and hash; asynchronous filesystem reads, bounded buffer.
export async function verifyDesktopAssetsAsync(options) {
  const verified = [];
  const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
  for (const { entry, file, bytes } of desktopAssetInputs(options)) {
    const hash = createHash("sha256");
    const handle = await fs.promises.open(file, "r");
    let consumed = 0;
    try {
      if ((await handle.stat()).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
        consumed += bytesRead;
      }
      if (consumed !== bytes || (await handle.stat()).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
    } finally { await handle.close(); }
    const sha256 = hash.digest("hex");
    if (sha256 !== entry.sha256) throw new Error("Desktop asset hash mismatch: " + entry.path);
    verified.push({ path: entry.path, bytes, sha256 });
  }
  return verified;
}
