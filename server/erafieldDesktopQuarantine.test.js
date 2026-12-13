import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { DESKTOP_ASSET_PATHS, verifyDesktopAssets } from "../scripts/erafield-desktop-assets.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("desktop verifier covers every path in the current desktop map manifest", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "scripts/map-assets.json"), "utf8"));
  assert.deepEqual([...DESKTOP_ASSET_PATHS].sort(), manifest.assets.map(entry => entry.path).sort());
});

for (const entry of ["bootstrap.cjs", "main.cjs", "erafieldDesktopMain.cjs"]) {
  test("desktop " + entry + " refuses before loading inherited runtime", () => {
    const code = [
      'const Module = require("node:module");',
      'const load = Module._load;',
      'Module._load = function(id, ...args) {',
      '  if (id !== process.argv[1] && id !== "./erafieldDesktopGate.cjs") throw new Error("unexpected import: " + id);',
      '  return load.call(this, id, ...args);',
      '};',
      'require(process.argv[1]);',
    ].join("\n");
    const result = spawnSync(process.execPath, ["-e", code, path.join(root, "electron", entry)], {
      encoding: "utf8", env: { ...process.env, OH_CHANNEL: "beta", OH_NO_PAYLOAD: "0" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /erafield desktop boot is quarantined/);
    assert.doesNotMatch(result.stderr, /unexpected import/);
  });
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-desktop-assets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const assets = DESKTOP_ASSET_PATHS.map(relative => {
    const file = path.join(dir, relative);
    const content = Buffer.from("synthetic: " + relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return { path: relative, bytes: content.length, sha256: createHash("sha256").update(content).digest("hex") };
  });
  return { root: dir, manifest: { assets } };
}

test("complete synthetic desktop assets verify without modifying any file", t => {
  const input = fixture(t);
  const before = input.manifest.assets.map(a => fs.statSync(path.join(input.root, a.path)).mtimeMs);
  assert.deepEqual(verifyDesktopAssets(input), input.manifest.assets);
  assert.deepEqual(input.manifest.assets.map(a => fs.statSync(path.join(input.root, a.path)).mtimeMs), before);
});

test("desktop verification fails closed for missing, corrupt and wrong-sized assets", t => {
  const input = fixture(t);
  const entry = input.manifest.assets[0];
  const file = path.join(input.root, entry.path);
  fs.writeFileSync(file, Buffer.alloc(entry.bytes, 1));
  assert.throws(() => verifyDesktopAssets(input), /hash mismatch/);
  assert.equal(fs.readFileSync(file)[0], 1);
  fs.writeFileSync(file, "bad");
  assert.throws(() => verifyDesktopAssets(input), /size mismatch/);
  fs.rmSync(file);
  assert.throws(() => verifyDesktopAssets(input), /ENOENT/);
  assert.equal(fs.existsSync(file), false);
});

test("desktop verification rejects incomplete, duplicate, traversal and invalid hash manifests", t => {
  const input = fixture(t);
  const assets = input.manifest.assets;
  for (const invalid of [
    assets.slice(1),
    [assets[1], ...assets.slice(1)],
    [{ ...assets[0], path: "../outside" }, ...assets.slice(1)],
    [{ ...assets[0], sha256: "wrong" }, ...assets.slice(1)],
  ]) {
    assert.throws(() => verifyDesktopAssets({ ...input, manifest: { assets: invalid } }), /manifest/);
  }
  assert.throws(() => verifyDesktopAssets({ ...input, root: "." }), /absolute/);
});

test("desktop verification rejects linked asset directories", t => {
  const input = fixture(t);
  const dir = path.join(input.root, "public", "assets");
  const relocated = path.join(input.root, "relocated");
  fs.renameSync(dir, relocated);
  fs.symlinkSync(relocated, dir, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => verifyDesktopAssets(input), /Non-regular desktop asset path/);
});
