import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";
import { previewBlockers, RECORD, MANIFEST, PREVIEW_CSP, localPreviewOptions } from "../scripts/erafield-web-preview.mjs";
import { stageMapAssets, readWebMapManifest } from "../scripts/stage-map-assets.mjs";
import { REQUIRED_SEEDS } from "../scripts/erafield-release-preflight.mjs";

test("local browser gate rejects missing approval, missing seeds and changed content", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-web-gate-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(previewBlockers(root).length, 2 + REQUIRED_SEEDS.length);
  const write = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
    return createHash("sha256").update(value).digest("hex");
  };
  const manifestSha256 = write(MANIFEST, "fixture only");
  const seedSha256 = Object.fromEntries(REQUIRED_SEEDS.map(file => [file, write(file, "fixture only")]));
  write(RECORD, JSON.stringify({ status: "approved-local-preview", reviewedBy: "fixture", geographyEvidence: "fixture", manifestSha256, seedSha256 }));
  assert.deepEqual(previewBlockers(root), []);
  write(REQUIRED_SEEDS[0], "changed");
  assert.match(previewBlockers(root).join("\n"), /Missing or unreviewed geographic seed/);
});

test("offline map staging refuses missing or corrupt bytes without fetching or deleting them", async t => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-web-cache-"));
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; throw new Error("unexpected network"); });
  await assert.rejects(stageMapAssets({ cacheDir, offline: true }), /Offline staging will not download|^Error: Missing or invalid native geography: public\/assets\/regions\.pmtiles\. Local-only; no download or fallback\.$/);
  const file = path.join(cacheDir, readWebMapManifest().assets[0].asset);
  fs.writeFileSync(file, "corrupt");
  await assert.rejects(stageMapAssets({ cacheDir, offline: true }), /Offline staging will not download|^Error: Missing or invalid native geography: public\/assets\/regions\.pmtiles\. Local-only; no download or fallback\.$/);
  assert.equal(fs.readFileSync(file, "utf8"), "corrupt");
  assert.equal(calls, 0);
});

test("preview CSP does not allow external fetch or form submission", () => {
  assert.match(PREVIEW_CSP, /connect-src 'self' blob: data:;/);
  assert.match(PREVIEW_CSP, /form-action 'none'/);
  assert.doesNotMatch(PREVIEW_CSP, /https?:|\*/);
  const config = localPreviewOptions("fixture-root");
  assert.equal(config.configFile, false);
  assert.equal(config.preview.host, "127.0.0.1");
  assert.equal(config.preview.strictPort, true);
  assert.equal(config.preview.open, false);
  assert.deepEqual(config.preview.proxy, {});
  assert.deepEqual(config.server.proxy, {});
  assert.match(config.preview.headers["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.equal(config.preview.headers["X-Robots-Tag"], "noindex, nofollow");
});
