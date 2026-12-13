import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import test from "node:test";
import boot from "../electron/erafieldDesktopBoot.cjs";
import { verifyDesktopGeography } from "../electron/erafieldDesktopGeography.mjs";
import { DESKTOP_ASSET_PATHS } from "../scripts/erafield-desktop-assets.mjs";
import { REQUIRED_SEEDS } from "../scripts/erafield-release-preflight.mjs";

const { HOST, ORIGIN, waitForOwnedListener, startDesktop } = boot;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-boot-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appRoot = path.join(root, "app");
  const profileRoot = path.join(root, "profile");
  function write(base, relative, bytes) {
    const file = path.join(base, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    return sha(bytes);
  }
  const assets = DESKTOP_ASSET_PATHS.map(p => {
    const bytes = Buffer.from("fixture " + p);
    return { path: p, bytes: bytes.length, sha256: write(profileRoot, p, bytes) };
  });
  const record = {
    status: "approved-private-desktop", reviewedBy: "fixture", geographyEvidence: "fixture only",
    manifestSha256: write(appRoot, "scripts/map-assets.json", JSON.stringify({ assets })),
    seedSha256: Object.fromEntries(REQUIRED_SEEDS.map(p => [p, write(appRoot, p, "fixture " + p)])),
  };
  const save = () => write(appRoot, "electron/erafield-desktop-geography.json", JSON.stringify(record));
  save();
  return { appRoot, profileRoot, record, save, assets, root };
}

test("reviewed manifest, every seed and profile asset must match actual bytes", t => {
  const f = fixture(t);
  assert.deepEqual(verifyDesktopGeography(f).assets, f.assets);
  f.record.status = "blocked"; f.save();
  assert.throws(() => verifyDesktopGeography(f), /acceptance is not recorded/);
  f.record.status = "approved-private-desktop"; f.save();
  const seed = REQUIRED_SEEDS[0];
  fs.appendFileSync(path.join(f.appRoot, seed), "changed");
  assert.throws(() => verifyDesktopGeography(f), /seed hash mismatch/);
  fs.writeFileSync(path.join(f.appRoot, seed), "fixture " + seed);
  fs.appendFileSync(path.join(f.appRoot, "scripts/map-assets.json"), " ");
  assert.throws(() => verifyDesktopGeography(f), /manifest hash mismatch/);
});

test("incomplete seed approval or missing local asset blocks boot", t => {
  const f = fixture(t);
  const old = f.record.seedSha256[REQUIRED_SEEDS[0]];
  delete f.record.seedSha256[REQUIRED_SEEDS[0]]; f.save();
  assert.throws(() => verifyDesktopGeography(f), /seed acceptance is incomplete/);
  f.record.seedSha256[REQUIRED_SEEDS[0]] = old; f.save();
  fs.unlinkSync(path.join(f.profileRoot, DESKTOP_ASSET_PATHS[0]));
  assert.throws(() => verifyDesktopGeography(f), /ENOENT/);
});

function listener({ address = HOST, port = 4180, listening = true } = {}) {
  const server = new EventEmitter();
  server.listening = listening;
  server.address = () => server.listening ? { address, port } : null;
  server.close = () => { server.listening = false; };
  return server;
}
test("listener is owned and ready at the one permitted origin", async () => {
  assert.equal(await waitForOwnedListener(listener()), ORIGIN);
  await assert.rejects(waitForOwnedListener(listener({ port: 4181 })), /dedicated/);
  await assert.rejects(waitForOwnedListener(listener({ address: "0.0.0.0" })), /dedicated/);
  const pending = listener({ listening: false });
  const ready = waitForOwnedListener(pending);
  pending.listening = true; pending.emit("listening");
  assert.equal(await ready, ORIGIN);
  const clash = listener({ listening: false });
  const refused = waitForOwnedListener(clash);
  clash.emit("error", Object.assign(new Error("occupied"), { code: "EADDRINUSE" }));
  await assert.rejects(refused, { code: "EADDRINUSE" });
  await assert.rejects(waitForOwnedListener(listener({ listening: false }), 5), /did not become ready/);
});

function lifecycle(t, { lock = true, geographyError = false, server = listener(), loadError = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-lifecycle-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const env = { OH_CHANNEL: "beta", OH_DATA_DIR: "old" };
  const app = new EventEmitter();
  Object.assign(app, {
    isReady: () => false, getPath: key => { assert.equal(key, "appData"); return dir; },
    setName: () => calls.push("name"), setPath: key => calls.push(key),
    setAppUserModelId: () => calls.push("id"),
    requestSingleInstanceLock: () => { calls.push("lock"); return lock; },
    whenReady: async () => { calls.push("ready"); },
    quit: () => calls.push("quit"),
  });
  const win = {
    loadURL: async url => { calls.push("load:" + url); if (loadError) throw Error("load failed"); },
    show: () => calls.push("show"), isDestroyed: () => false,
    destroy: () => calls.push("destroy"),
  };
  return { calls, env, server, options: {
    app, env, platform: "win32",
    verifyGeography: async paths => {
      calls.push("geography"); assert.equal(env.OH_DATA_DIR, paths.data);
      if (geographyError) throw Error("geography blocked");
    },
    startServer: async () => { calls.push("server"); assert.equal(env.OH_HOST, HOST); return server; },
    createWindow: origin => { calls.push("window"); assert.equal(origin, ORIGIN); return win; },
    onFatal: error => calls.push("fatal:" + error.message),
  }};
}

test("independent startup orders profile, lock, geography, server and window", async t => {
  const f = lifecycle(t);
  assert.deepEqual(await startDesktop(f.options), { started: true, origin: ORIGIN });
  assert.deepEqual(f.calls, ["name","userData","sessionData","id","lock","ready","geography","server","window","load:"+ORIGIN,"show"]);
});

test("optional connected factory is invoked only after listener ownership and before window", async t => {
  const good=lifecycle(t);good.options.prepareWindow=async paths=>{assert.equal(paths.data,good.env.OH_DATA_DIR);good.calls.push("connected-factory");};
  assert.equal((await startDesktop(good.options)).started,true);assert.ok(good.calls.indexOf("server")<good.calls.indexOf("connected-factory"));assert.ok(good.calls.indexOf("connected-factory")<good.calls.indexOf("window"));
  const wrong=lifecycle(t,{server:listener({port:4181})});wrong.options.prepareWindow=async()=>assert.fail("wrong listener admitted");assert.equal((await startDesktop(wrong.options)).started,false);
});

test("second instance or geography rejection never imports the server", async t => {
  const f = lifecycle(t, { lock: false });
  assert.equal((await startDesktop(f.options)).reason, "already-running");
  assert.deepEqual(f.calls.slice(-2), ["lock", "quit"]);
  const g = lifecycle(t, { geographyError: true });
  assert.equal((await startDesktop(g.options)).started, false);
  assert.deepEqual(g.calls.slice(-3), ["geography", "fatal:geography blocked", "quit"]);
});

test("native server fatal callback before import resolves reports once and never opens a window", async t => {
  const f = lifecycle(t);
  f.options.startServer = async (_paths, fatal) => {
    fatal(Error("occupied"));
    fatal(Error("duplicate"));
    return f.server;
  };
  assert.equal((await startDesktop(f.options)).reason, "boot-failed");
  assert.equal(f.server.listening, false);
  assert.deepEqual(f.calls.filter(c => c.startsWith("fatal:")), ["fatal:occupied"]);
  assert.equal(f.calls.includes("window"), false);
});

test("wrong listener prevents any renderer load; failed load closes only owned listener", async t => {
  const f = lifecycle(t, { server: listener({ port: 3000 }) });
  assert.equal((await startDesktop(f.options)).started, false);
  assert.equal(f.calls.includes("window"), false);
  assert.equal(f.server.listening, false);
  const g = lifecycle(t, { loadError: true });
  assert.equal((await startDesktop(g.options)).started, false);
  assert.equal(g.calls.includes("show"), false);
  assert.equal(g.server.listening, false);
  assert.deepEqual(g.calls.slice(-3), ["destroy", "fatal:load failed", "quit"]);
});

test("shell configuration occurs only after ownership lock, before ready and before native server", async t => {
  const f = lifecycle(t);
  f.options.configureBeforeReady = paths => {
    f.calls.push("graphics");
    assert.equal(f.env.OH_DATA_DIR, paths.data);
  };
  f.options.prepareShell = async paths => {
    f.calls.push("shell");
    assert.equal(f.env.OH_DATA_DIR, paths.data);
  };
  assert.equal((await startDesktop(f.options)).started, true);
  assert.deepEqual(f.calls, ["name","userData","sessionData","id","lock","graphics","ready","shell","geography","server","window","load:"+ORIGIN,"show"]);
  f.options.app.emit("before-quit");
  assert.equal(f.server.listening, false);
  const duplicate = lifecycle(t, { lock: false });
  duplicate.options.configureBeforeReady = () => assert.fail("duplicate configured graphics");
  duplicate.options.prepareShell = () => assert.fail("duplicate prepared shell");
  assert.equal((await startDesktop(duplicate.options)).reason, "already-running");
});

test("quit during preparation or late server import does not open a window", async t => {
  const f = lifecycle(t);
  f.options.prepareShell = async () => f.options.app.emit("before-quit");
  assert.deepEqual(await startDesktop(f.options), { started: false, reason: "quitting" });
  assert.equal(f.calls.includes("geography"), false);
  const g = lifecycle(t);
  g.options.startServer = async () => {
    g.options.app.emit("before-quit");
    return g.server;
  };
  assert.deepEqual(await startDesktop(g.options), { started: false, reason: "quitting" });
  assert.equal(g.server.listening, false);
  assert.equal(g.calls.includes("window"), false);
});

test("a listener that becomes ready after quit is closed without opening a window", async t => {
  const server = listener({ listening: false });
  const f = lifecycle(t, { server });
  const starting = startDesktop(f.options);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(server.listenerCount("listening"), 1);
  f.options.app.emit("before-quit");
  server.listening = true;
  server.emit("listening");
  assert.deepEqual(await starting, { started: false, reason: "quitting" });
  assert.equal(server.listening, false);
  assert.equal(f.calls.includes("window"), false);
});
