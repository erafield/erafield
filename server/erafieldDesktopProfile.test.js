import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { appKindOf } from "./appKind.js";
import profile from "../electron/erafieldDesktopProfile.cjs";

const { APP_NAME, APP_ID, PROFILE_NAME, PROFILE_MARKER, DEFAULT_PORT, profilePaths,
  ensureOwnedProfile, prepareDesktopProfile } = profile;
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-profile-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}

test("independent desktop profile selected before path consumers, with hostile inherited configuration overridden", t => {
  const dir = fixture(t);
  const old = path.join(dir, "open-historia");
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, "sentinel"), "unchanged");
  const calls = [];
  const app = {
    isReady: () => false,
    getPath: key => { assert.equal(key, "appData"); calls.push(["getPath", key]); return dir; },
    setName: name => calls.push(["setName", name]),
    setPath: (key, value) => calls.push(["setPath", key, value]),
    setAppUserModelId: id => calls.push(["setAppUserModelId", id]),
  };
  const env = {
    OH_DATA_DIR: old, OH_ASSETS_DIR: old, OH_HOST: "0.0.0.0",
    OH_CHANNEL: "beta", OH_NO_PAYLOAD: "0", OH_UPDATE_CHECKS: "1",
    OH_DISCORD_PRESENCE: "1", OH_VISIT_COUNT: "1", PORT: "3000",
    OH_ALLOW_CROSS_ORIGIN: "1", OH_ALLOW_REMOTE_RELAY: "1",
    OH_DESKTOP_BUILD: "99", OH_PAYLOAD_FEED: "https://example.invalid",
    OH_DESKTOP_UPDATE_URL: "https://example.invalid", OH_ALLOWED_HOSTS: "*",
    OH_BUILT_IN_SEED_DIR: old, OH_HUB_TEST_ORIGIN: "https://example.invalid",
    OH_BASEMAP_CATALOG_URL: "https://example.invalid", OH_DISCORD_APP_ID: "old",
    UNRELATED: "preserved",
  };
  const paths = prepareDesktopProfile(app, { env, platform: "win32" });
  assert.deepEqual(paths, profilePaths(dir));
  assert.deepEqual(calls, [
    ["getPath", "appData"], ["setName", APP_NAME], ["setPath", "userData", paths.root],
    ["setPath", "sessionData", paths.session], ["setAppUserModelId", APP_ID],
  ]);
  assert.deepEqual(env, {
    OH_DATA_DIR: paths.data, OH_ASSETS_DIR: paths.assets, OH_HOST: "127.0.0.1",
    OH_CHANNEL: "erafield", OH_NO_PAYLOAD: "1", OH_UPDATE_CHECKS: "0",
    OH_DISCORD_PRESENCE: "0", OH_VISIT_COUNT: "0", PORT: String(DEFAULT_PORT),
    OH_ALLOW_CROSS_ORIGIN: "0", OH_ALLOW_REMOTE_RELAY: "0", UNRELATED: "preserved",
  });
  assert.deepEqual(appKindOf({ electron: "44.0.0" }, env), { app: "uncounted" });
  const dataModule = new URL("./dataDir.js", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { DATA_DIR } from " + JSON.stringify(dataModule) + "; console.log(JSON.stringify(DATA_DIR));"],
    { encoding: "utf8", env: { ...process.env, ...env } });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(JSON.parse(child.stdout), paths.data);
  assert.equal(fs.readFileSync(path.join(old, "sentinel"), "utf8"), "unchanged");
  assert.deepEqual(fs.readdirSync(old), ["sentinel"]);
  for (const p of [paths.root, paths.session, paths.data, paths.assets]) assert.ok(fs.statSync(p).isDirectory());
});

test("owned profile can reopen without replacing saves or its ownership marker", t => {
  const dir = fixture(t);
  const paths = ensureOwnedProfile(dir);
  const save = path.join(paths.data, "synthetic-save");
  fs.writeFileSync(save, "keep");
  const marker = fs.readFileSync(paths.marker, "utf8");
  assert.deepEqual(ensureOwnedProfile(dir), paths);
  assert.equal(fs.readFileSync(save, "utf8"), "keep");
  assert.equal(fs.readFileSync(paths.marker, "utf8"), marker);
});

test("refuses to adopt an existing unmarked or foreign profile", t => {
  const dir = fixture(t);
  const root = path.join(dir, PROFILE_NAME);
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "existing"), "keep");
  assert.throws(() => ensureOwnedProfile(dir), /refusing adoption/);
  fs.writeFileSync(path.join(root, PROFILE_MARKER), JSON.stringify({ application: "foreign", version: 1 }));
  assert.throws(() => ensureOwnedProfile(dir), /does not match/);
  assert.equal(fs.readFileSync(path.join(root, "existing"), "utf8"), "keep");
  assert.deepEqual(fs.readdirSync(root).sort(), [PROFILE_MARKER, "existing"].sort());
});

test("refuses a linked profile root and linked descendants", t => {
  const dir = fixture(t);
  const other = path.join(dir, "other");
  fs.mkdirSync(other);
  const root = path.join(dir, PROFILE_NAME);
  const type = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(other, root, type);
  assert.throws(() => ensureOwnedProfile(dir), /Non-regular profile directory/);
  fs.unlinkSync(root);
  const paths = ensureOwnedProfile(dir);
  fs.rmdirSync(paths.session);
  fs.symlinkSync(other, paths.session, type);
  assert.throws(() => ensureOwnedProfile(dir), /Non-regular profile directory/);
  assert.deepEqual(fs.readdirSync(other), []);
});

test("relative appData is not accepted", () => {
  assert.throws(() => profilePaths("."), /Absolute appData/);
  assert.throws(() => ensureOwnedProfile("."), /Absolute appData/);
});

test("late profile initialization fails before any path access", () => {
  assert.throws(() => prepareDesktopProfile({
    isReady: () => true,
    getPath: () => { throw new Error("path access must not happen"); },
  }), /before Electron ready/);
});

test("owned diagnostics do not follow a linked log directory or nonregular log file", t => {
  const dir = fixture(t);
  const paths = ensureOwnedProfile(dir);
  const logs = path.join(paths.data, "logs");
  const other = path.join(dir, "foreign-logs");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "sentinel"), "unchanged");
  fs.rmdirSync(logs);
  const type = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(other, logs, type);
  assert.throws(() => ensureOwnedProfile(dir), /Non-regular profile directory/);
  fs.unlinkSync(logs);
  fs.mkdirSync(logs);
  fs.symlinkSync(other, path.join(logs, "app.log"), type);
  assert.throws(() => ensureOwnedProfile(dir), /Non-regular private diagnostic log/);
  assert.deepEqual(fs.readdirSync(other), ["sentinel"]);
  assert.equal(fs.readFileSync(path.join(other, "sentinel"), "utf8"), "unchanged");
});
