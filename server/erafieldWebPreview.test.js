import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";
import { stagePlayerResources, desktopWebInputs, stableWebTarget, previewBlockers, RECORD, MANIFEST, PREVIEW_CSP, localPreviewOptions } from "../scripts/erafield-web-preview.mjs";
import { stableRendererHtml } from "../scripts/erafield-web-preview.mjs";
import { checkStableHtml } from "../scripts/erafield-release-delivery.mjs";
import { stageMapAssets, readWebMapManifest } from "../scripts/stage-map-assets.mjs";
import { REQUIRED_SEEDS } from "../scripts/erafield-release-preflight.mjs";

test("the actual shared HTML template reaches stable intake without admitting preview builds",()=>{
  const shell=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const sha="a".repeat(40);
  assert.throws(()=>checkStableHtml(shell),/Local preview/);
  const out=stableRendererHtml(shell,PREVIEW_CSP,sha);
  assert.ok(out.includes("Content-Security-Policy")&&out.includes("https://github.com/erafield/erafield-public/tree/source-"+sha));
  assert.doesNotMatch(out,/noindex/i);
  for(const marker of ['<meta name="robots" content="noindex,nofollow" />',"local-preview-ready","Local browser preview"])
    assert.throws(()=>stableRendererHtml(shell+marker,PREVIEW_CSP,sha),/Local preview/);
});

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

test("local browser seed pins match the current desktop scenario and historical maps",()=>{
  const json=path=>JSON.parse(fs.readFileSync(new URL("../"+path,import.meta.url)));
  const record=json(RECORD), release=json("server/seed/default/MODERN_DAY_SOURCE.json");
  const desktop=json("scripts/map-assets.json"), web=json(MANIFEST);
  assert.equal(record.manifestSha256,createHash("sha256").update(fs.readFileSync(new URL("../"+MANIFEST,import.meta.url))).digest("hex"));
  for(const name of ["cities.geojson","regions.geojson"])
    assert.equal(record.seedSha256["server/seed/default/modern-day-2016/"+name],release.sourceFiles.find(x=>x.path==="assets/"+name).sha256);
  assert.equal(record.seedSha256["server/seed/earlier/modern-day-world-2026-10-v1.geojson"],desktop.sourceSha256);
  for(const asset of [...web.assets,...Object.values(web.physicalArchives)])
    assert.ok(desktop.assets.some(d=>d.sha256===asset.sha256&&d.bytes===asset.bytes));
});
test("desktop input roots are explicit and a development checkout cannot make a release",async t=>{
  await assert.rejects(desktopWebInputs({seedRoot:".",assetRoot:"relative"}),/absolute/);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-play-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  await assert.rejects(desktopWebInputs({seedRoot:root,assetRoot:root}),/geographic seed/);
  assert.throws(()=>stableWebTarget(process.cwd(),"invalid"));
});

test("browser build carries runtime assets and notices without inheriting the legacy website",t=>{
 const play=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-runtime-assets-"));
 t.after(()=>fs.rmSync(play,{recursive:true,force:true}));
 stagePlayerResources(process.cwd(),play);
 for(const file of ["assets/colors.json","assets/translation-model-licenses.txt","offline-relief/SOURCE.txt","logo.png","manifest.json"])
  assert.deepEqual(fs.readFileSync(path.join(play,file)),fs.readFileSync(path.join("public",file)));
 for(const file of ["wiki","wiki/saves/index.html","consent.js","sw.js","assets/.gitattributes","assets/regions.pmtiles"])
  assert.equal(fs.existsSync(path.join(play,file)),false);
});
