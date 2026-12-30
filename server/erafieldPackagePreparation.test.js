import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { ASSEMBLY_BLOCKER, packagingBlockers } from "../scripts/erafield-package.mjs";
import { releaseBlockers } from "../scripts/erafield-release-preflight.mjs";
import refuseSourcePackaging from "../scripts/erafield-before-pack.cjs";
import profile from "../electron/erafieldDesktopProfile.cjs";
import * as payloadStage from "../scripts/erafield-payload-stage.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const pkg = JSON.parse(read("package.json"));
const historic = JSON.parse(read("docs/upstream-packaging/package.json"));
const lock = JSON.parse(read("package-lock.json"));

test("desktop identity retains the upstream declarations except the reviewed Vite and Electron security floors", () => {
  assert.equal(pkg.name, profile.APP_NAME);
  assert.equal(pkg.build.appId, profile.APP_ID);
  assert.equal(pkg.build.productName, "erafield");
  assert.equal(pkg.build.executableName, "erafield");
  assert.equal(pkg.main, "electron/erafieldDesktopMain.cjs");
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, historic.license);
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "overrides"]) {
    const tools = key === "dependencies" || key === "devDependencies";
    const expected = tools ? { ...historic[key], vite: "^7.3.8" } :
      key === "optionalDependencies" ? { ...historic[key], electron: "^44.13.3" } : historic[key];
    assert.deepEqual(pkg[key], expected);
    if (tools) assert.deepEqual(lock.packages[""][key], expected);
  }
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.packages[""].name, pkg.name);
  assert.equal(historic.name, "open-historia");
  assert.equal(historic.main, "electron/bootstrap.cjs");
});

test("Windows configuration has no inherited publisher, profile options or auto-launch", () => {
  const b = pkg.build;
  assert.equal(b.publish, null);
  assert.equal(b.afterPack, undefined);
  assert.equal(b.afterSign, undefined);
  assert.equal(b.beforePack, "./scripts/erafield-before-pack.cjs");
  assert.equal(b.npmRebuild, false);
  assert.deepEqual(b.directories, { output: "release-erafield", buildResources: "build-erafield" });
  assert.deepEqual(b.win.target, [{ target: "nsis", arch: ["x64"] }]);
  assert.equal(b.mac, undefined);
  assert.equal(b.linux, undefined);
  assert.equal(b.win.artifactName, "erafield-setup.${ext}");
  assert.equal(b.nsis.artifactName, b.win.artifactName);
  assert.equal(b.nsis.shortcutName, "erafield");
  for (const k of ["oneClick", "perMachine", "runAfterFinish", "deleteAppDataOnUninstall", "differentialPackage"]) assert.equal(b.nsis[k], false, k);
  assert.equal(b.nsis.include, "build-erafield/installer.nsh");
  assert.equal(b.nsis.license, "LICENSE");
  const nsh = read(b.nsis.include);
  assert.match(nsh, /Page custom erafieldPrivacyPage/);
  assert.match(nsh, /AI provider may send game prompts and API credentials/);
  assert.doesNotMatch(nsh, /https?:|ExecShell|FileOpen|FileWrite|CreateDirectory|WriteReg|\$APPDATA|!macro customInstall/i);
});

test("the supplied logo derivative is local and byte-pinned", () => {
  assert.equal(pkg.build.win.icon, "build-erafield/icon.png");
  const icon = fs.readFileSync(path.join(ROOT, pkg.build.win.icon));
  assert.equal(icon.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(icon.readUInt32BE(16), 256);
  assert.equal(icon.readUInt32BE(20), 256);
  assert.equal(createHash("sha256").update(icon).digest("hex"), "8540b6ebd6a87bececa0e55d06eccf35e6c009abd1d66d71770859c4ba74a573");
  assert.ok(pkg.build.files.includes("build-erafield/icon.png"));
  assert.match(read("electron/erafieldDesktopRuntime.cjs"), /icon: loadDesktopIcon\(appRoot, nativeImage, desktopBrand\.channel\)/);
  assert.match(read("electron/erafieldDesktopShell.cjs"), /path\.join\(appRoot, "build-erafield", "icon\.png"\)/);
});

test("package file plan includes candidate modules and provenance, excludes legacy runtime and saves", () => {
  const files = pkg.build.files;
  for (const f of ["LICENSE", "ERAFIELD_IMPORT.md", "docs/ERAFIELD_UPSTREAM_RECONCILIATION.md",
    "server/**", "!server/data/**", "!server/**/*.test.js",
    "dist/**", "!dist/screenshots/**", "!dist/screenshot.png", "!dist/engine.html",
    "!dist/assets/**/*.pmtiles", "!dist/assets/**/*.geojson", "!dist/assets/cities-seed.json",
    "electron/erafieldDesktopMain.cjs", "electron/erafieldDesktopRuntime.cjs", "electron/erafieldDesktopGate.cjs", "electron/erafieldDesktopBoot.cjs",
    "electron/erafieldDesktopProfile.cjs", "electron/erafieldDesktopShell.cjs", "electron/erafieldDesktopGeography.mjs",
    "electron/erafieldRendererIdentity.mjs", "electron/erafield-desktop-geography.json",
    "electron/erafieldAccountStatusBridge.mjs", "electron/erafieldAccountStatusPreload.cjs", "src/runtime/erafieldAccountController.js",
    "electron/erafieldAccountSignInDialog.mjs", "electron/erafieldAccountSignInPreload.cjs", "electron/erafieldAccountSignIn.html",
    "electron/erafieldNativeContentBridge.mjs",
    "electron/zoomKeys.cjs", "scripts/erafield-desktop-assets.mjs", "scripts/map-assets.json",
    "fmg/dist/**", "package.json"]) assert.ok(files.includes(f), f);
  for (const f of ["electron/**", "electron/bootstrap.cjs", "electron/main.cjs", "electron/speech/**",
    "scripts/fetch-map-assets.mjs", "server/data/**", "public/**", "src/**", "electron/erafieldEngineeringMain.cjs", "electron/erafieldEngineeringGate.cjs"]) assert.ok(!files.includes(f), f);
  assert.ok(!files.includes("!server/seed/default/cover-image.bin"), "the authored cover is a required reviewed payload input");
  const source = JSON.parse(read("server/seed/default/MODERN_DAY_SOURCE.json"));
  const cover = source.sourceFiles.find(row => row.path === "assets/cover-image.bin");
  const bytes = fs.readFileSync(path.join(ROOT,"server/seed/default/cover-image.bin"));
  assert.equal(bytes.length,cover.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),cover.sha256);
  const { requiredPayloadSourcePaths } = payloadStage;
  const required = requiredPayloadSourcePaths(ROOT);
  for (const p of ["server/seed/default/cover-image.bin","server/seed/default/MODERN_DAY_SOURCE.json","server/seed/default/LICENSE.txt"]) assert.ok(required.has(p),p);
  assert.equal(pkg.build.extraResources, undefined);
  assert.equal(pkg.build.extraFiles, undefined);
});

test("normal packaging and legacy acquisition commands cannot invoke the old pipeline", () => {
  assert.deepEqual(Object.keys(pkg.scripts).filter(k => k.startsWith("dist:")), ["dist:win"]);
  assert.equal(pkg.scripts["dist:win"], "node scripts/erafield-package.mjs --win");
  assert.equal(pkg.scripts["package:check"], "node scripts/erafield-package.mjs --check");
  assert.equal(pkg.scripts["package:prepare"], "node scripts/erafield-package.mjs --prepare");
  assert.equal(pkg.scripts.build, "node scripts/erafield-compile-desktop.mjs");
  assert.equal(pkg.scripts["build:web"], "node scripts/erafield-web-preview.mjs --build");
  assert.equal(pkg.scripts["preview:web"], "node scripts/erafield-web-preview.mjs --serve");
  for (const k of ["dev", "dev:web", "build:android", "build:site", "preview", "preview:site"]) {
    assert.equal(pkg.scripts[k], "node scripts/erafield-legacy-command.mjs");
  }
  for (const [file, marker] of [
    ["scripts/package-desktop.mjs", "Inherited desktop packaging is disabled"],
    ["scripts/stamp-channel.mjs", "Inherited channel stamping is disabled"],
    ["scripts/fetch-fmg.mjs", "Inherited FMG acquisition is disabled"],
    ["scripts/fetch-map-assets.mjs", "Inherited map acquisition is disabled"],
    ["scripts/stage-map-assets.mjs", "Inherited web map acquisition is disabled"],
  ]) assert.ok(read(file).includes(marker), file);
});

test("source packaging is still refused even after ordinary prerequisite checks", async () => {
  assert.deepEqual(packagingBlockers(), [...releaseBlockers(), ASSEMBLY_BLOCKER]);
  await assert.rejects(refuseSourcePackaging(), /source packaging is quarantined/);
  for (const args of [["--check"], ["--win"], ["--win", "--publish", "always"]]) {
    const run = spawnSync(process.execPath, ["scripts/erafield-package.mjs", ...args], { cwd: ROOT, encoding: "utf8" });
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, args.length === 1 ? /No installer will be produced/ : /arbitrary builder arguments are not accepted/);
  }
});

test("legacy stamp and map acquisition CLI guards refuse in a synthetic checkout", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-package-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.mkdirSync(path.join(dir, "electron"));
  fs.writeFileSync(path.join(dir, "ERAFIELD_IMPORT.md"), "fixture");
  const sentinel = path.join(dir, "electron/channel.json");
  fs.writeFileSync(sentinel, "unchanged");
  for (const [name, message] of [
    ["stamp-channel.mjs", /Inherited channel stamping is disabled/],
    ["fetch-map-assets.mjs", /Inherited map acquisition is disabled/],
    ["stage-map-assets.mjs", /Inherited web map acquisition is disabled/],
  ]) {
    fs.copyFileSync(path.join(ROOT, "scripts", name), path.join(dir, "scripts", name));
    const run = spawnSync(process.execPath, ["--import", "data:text/javascript,globalThis.fetch=()=>{throw Error('unexpected fetch')}", path.join(dir, "scripts", name)], { cwd: dir, encoding: "utf8" });
    assert.ifError(run.error);
    assert.equal(run.status, 1);
    assert.match(run.stderr, message);
    assert.doesNotMatch(run.stderr, /unexpected fetch/);
  }
  assert.equal(fs.readFileSync(sentinel, "utf8"), "unchanged");
});

test("compile-only path uses the private renderer and cannot overwrite dist", () => {
  const script = read("scripts/erafield-compile-desktop.mjs");
  assert.match(script, /mode: "erafield-desktop"/);
  assert.match(script, /write: false, copyPublicDir: false, emptyOutDir: false/);
  assert.match(script, /runtimeAccepted: false, fullSuiteRun: false/);
  assert.match(script, /erafield-private-renderer/);
  assert.match(script, /Unexpected compile output directory/);
});
