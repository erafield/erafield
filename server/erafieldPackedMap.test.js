import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { packedRegions, packRegions, verifyPackedRegions } from "../scripts/desktop/packed-map.mjs";
import { MODERN_DAY_DIRECTORY, MODERN_DAY_REGIONS, MODERN_DAY_STAMP, readVerifiedSeedLayers } from "./modernDaySeed.js";

test("desktop map fits the source limit and installs the exact authored bytes", t => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const seed = path.join(root, "server/seed/default");
  const source = fs.readFileSync(path.join(root, MODERN_DAY_REGIONS));
  const packed = packRegions(source);
  assert.ok(packed.length <= 16 * 1024 * 1024);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-map-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const staged = path.join(temp, "server/seed/default");
  fs.mkdirSync(path.join(staged, MODERN_DAY_DIRECTORY), { recursive: true });
  for (const name of ["MODERN_DAY_SOURCE.json", MODERN_DAY_DIRECTORY + "/cities.geojson"]) {
    fs.copyFileSync(path.join(seed, name), path.join(staged, name));
  }
  const file = path.join(temp, packedRegions);
  const load = () => readVerifiedSeedLayers(staged, MODERN_DAY_STAMP);
  fs.writeFileSync(file, packed);
  assert.ok(load().get("regions.geojson").equals(source));
  fs.writeFileSync(path.join(temp, MODERN_DAY_REGIONS), source);
  assert.throws(load, /Ambiguous/);
  fs.unlinkSync(path.join(temp, MODERN_DAY_REGIONS));

  const altered = Buffer.from(source);
  altered[0] ^= 1;
  const wrong = gzipSync(altered);
  assert.throws(() => verifyPackedRegions(wrong, source), /differs/);
  fs.writeFileSync(file, wrong);
  assert.throws(load, /does not match the scenario receipt/);
  fs.writeFileSync(file, gzipSync(Buffer.alloc(source.length + 1)));
  assert.throws(load, { code: "ERR_BUFFER_TOO_LARGE" });
  fs.writeFileSync(file, packed.subarray(0, -8));
  assert.throws(load, { code: "Z_BUF_ERROR" });
});
