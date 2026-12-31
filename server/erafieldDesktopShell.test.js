import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { installNativeAccountEventBridge } from "../electron/erafieldAccountEventBridge.mjs";
import { installOrdinaryWorkshopBridge, ordinaryChannels } from "../electron/erafieldOrdinaryWorkshopBridge.mjs";
import shell from "../electron/erafieldDesktopShell.cjs";
import { pickSpeechEngine, SPEECH_ENGINES } from "../src/runtime/speechEngines.js";

const { createDisplayMode, DISPLAY_FILE, configureGraphics, installGpuDiagnostics,
  installPrivateMicrophone, editingItems, attachEditingMenu, attachRecovery } = shell;
const ORIGIN = "http://127.0.0.1:4180";
const root = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-shell-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const settle = () => new Promise(resolve => setImmediate(resolve));
function windowFixture() {
  const win = new EventEmitter();
  const contents = new EventEmitter();
  let fullscreen = false;
  let maximized = false;
  let destroyed = false;
  let url = ORIGIN;
  let reloads = 0;
  let check;
  let request;
  contents.session = {
    setPermissionCheckHandler: fn => { check = fn; },
    setPermissionRequestHandler: fn => { request = fn; },
  };
  contents.getURL = () => url;
  contents.reload = () => { reloads++; };
  Object.assign(win, {
    webContents: contents,
    isDestroyed: () => destroyed,
    isFullScreen: () => fullscreen,
    isMaximized: () => maximized,
    setFullScreen: value => { fullscreen = value; },
    maximize: () => { maximized = true; },
    unmaximize: () => { maximized = false; },
  });
  const details = { isMainFrame: true, requestingUrl: ORIGIN + "/", securityOrigin: ORIGIN, mediaTypes: ["audio"], mediaType: "audio" };
  return {
    win, contents, details,
    reloads: () => reloads,
    changeURL: value => { url = value; },
    close: () => { destroyed = true; win.emit("closed"); },
    check: (permission = "media", overrides = {}, sender = contents, origin = ORIGIN) =>
      check(sender, permission, origin, { ...details, ...overrides }),
    request: (permission = "media", overrides = {}, sender = contents) =>
      new Promise(resolve => request(sender, permission, resolve, { ...details, ...overrides })),
  };
}

test("display modes persist in the selected profile, validate input, and reflect live window state", t => {
  const dir = root(t);
  const f = windowFixture();
  const bridge = createDisplayMode(dir);
  bridge.attach(f.win);
  assert.deepEqual(bridge.get(), { supported: true, mode: "windowed" });
  assert.equal(bridge.set("maximized").mode, "maximized");
  assert.equal(f.win.isMaximized(), true);
  assert.equal(bridge.set("fullscreen").mode, "fullscreen");
  assert.equal(bridge.get().mode, "fullscreen");
  assert.equal(bridge.set("windowed").mode, "windowed");
  assert.equal(f.win.isFullScreen(), false);
  assert.equal(f.win.isMaximized(), false);
  assert.throws(() => bridge.set("borderless"), /Invalid display mode/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, DISPLAY_FILE))).mode, "windowed");
  bridge.set("maximized");
  const restored = createDisplayMode(dir);
  const second = windowFixture();
  restored.attach(second.win);
  assert.equal(second.win.isMaximized(), true);
  assert.deepEqual(fs.readdirSync(dir), [DISPLAY_FILE]);
});

test("corrupt and linked display preferences remain untouched", t => {
  const dir = root(t);
  const file = path.join(dir, DISPLAY_FILE);
  const logs = [];
  const log = (...args) => logs.push(args);
  fs.writeFileSync(file, "broken");
  const bridge = createDisplayMode(dir, { log });
  assert.equal(bridge.get().mode, "windowed");
  bridge.set("fullscreen");
  assert.equal(fs.readFileSync(file, "utf8"), "broken");
  assert.equal(logs.length, 2);
  fs.rmSync(file);
  const target = path.join(dir, "foreign");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "untouched"), "sentinel");
  fs.symlinkSync(target, file, process.platform === "win32" ? "junction" : "dir");
  createDisplayMode(dir, { log }).set("maximized");
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(path.join(target, "untouched"), "utf8"), "sentinel");
});

test("GPU mode defaults to Chromium safety limits, software is explicit and pre-ready only", t => {
  const dir = root(t);
  const app = { isReady: () => false, disabled: 0, disableHardwareAcceleration() { this.disabled++; } };
  const file = path.join(dir, "graphics-mode.json");
  assert.deepEqual(configureGraphics(app, dir), { mode: "default", valid: true });
  assert.equal(app.disabled, 0);
  fs.writeFileSync(file, JSON.stringify({ mode: "ignore-gpu-blocklist" }));
  assert.deepEqual(configureGraphics(app, dir), { mode: "default", valid: false });
  assert.equal(app.disabled, 0);
  fs.writeFileSync(file, JSON.stringify({ mode: "software" }));
  assert.deepEqual(configureGraphics(app, dir), { mode: "software", valid: true });
  assert.equal(app.disabled, 1);
  app.isReady = () => true;
  assert.throws(() => configureGraphics(app, dir), /before Electron ready/);
});

test("GPU diagnostics record feature states and GPU failures only", () => {
  const app = new EventEmitter();
  app.getGPUFeatureStatus = () => ({ webgl: "enabled", webgl2: "enabled", gpu_compositing: "enabled", unrelated: "not recorded" });
  const logs = [];
  installGpuDiagnostics(app, (...args) => logs.push(args));
  app.emit("child-process-gone", {}, { type: "Utility", reason: "crashed" });
  app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed", exitCode: 1 });
  app.emit("gpu-info-update");
  assert.deepEqual(logs.map(entry => entry[1]), ["gpu.features", "gpu.processGone", "gpu.features"]);
  assert.equal(logs[0][3].unrelated, undefined);
});

test("microphone needs explicit confirmation and exact top-level window/origin; all other permissions denied", async () => {
  const f = windowFixture();
  const prompts = [];
  const revoke = installPrivateMicrophone(f.win, {
    origin: ORIGIN, platform: "win32", dialog: { showMessageBox: async (_win, options) => { prompts.push(options); return { response: 0 }; } },
  });
  assert.equal(f.check(), false);
  for (const [permission, details, sender] of [
    ["geolocation", {}, f.contents],
    ["media", { mediaTypes: ["audio", "video"] }, f.contents],
    ["media", { mediaTypes: ["video"] }, f.contents],
    ["media", { mediaTypes: [] }, f.contents],
    ["media", { isMainFrame: false }, f.contents],
    ["media", { requestingUrl: "http://localhost:4180" }, f.contents],
    ["media", { requestingUrl: "blob:" + ORIGIN + "/id" }, f.contents],
    ["media", { securityOrigin: "https://example.test" }, f.contents],
    ["media", {}, {}],
  ]) assert.equal(await f.request(permission, details, sender), false);
  assert.equal(prompts.length, 0);
  assert.equal(await f.request(), true);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].defaultId, 1);
  assert.equal(f.check(), true);
  assert.equal(f.check("media", { mediaType: "unknown" }), false);
  assert.equal(f.check("media", { mediaType: "video" }), false);
  assert.equal(f.check("clipboard-read"), false);
  assert.equal(f.check("media", {}, f.contents, "http://localhost:4180"), false);
  f.contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  assert.equal(f.check(), false);
  assert.equal(await f.request(), true);
  revoke();
  assert.equal(f.check(), false);
  assert.equal(await f.request(), false);
});

test("microphone denial, OS refusal and late consent after navigation never grant audio", async () => {
  const denied = windowFixture();
  installPrivateMicrophone(denied.win, { origin: ORIGIN, dialog: { showMessageBox: async () => ({ response: 1 }) } });
  assert.equal(await denied.request(), false);
  assert.equal(denied.check(), false);
  const mac = windowFixture();
  let asked = 0;
  installPrivateMicrophone(mac.win, {
    origin: ORIGIN, platform: "darwin",
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    systemPreferences: { getMediaAccessStatus: () => "not-determined", askForMediaAccess: async () => { asked++; return false; } },
  });
  assert.equal(await mac.request(), false);
  assert.equal(asked, 1);
  const late = windowFixture();
  let answer;
  installPrivateMicrophone(late.win, { origin: ORIGIN, dialog: { showMessageBox: () => new Promise(resolve => { answer = resolve; }) } });
  const request = late.request();
  await settle();
  assert.equal(await late.request(), false);
  late.contents.emit("did-start-navigation", {}, ORIGIN + "/", false, true);
  answer({ response: 0 });
  assert.equal(await request, false);
  assert.equal(late.check(), false);
});

test("editing menu offers only applicable edit roles and no external actions", () => {
  assert.deepEqual(editingItems(), []);
  assert.deepEqual(editingItems({ canUndo: true }), [{ role: "undo" }]);
  assert.deepEqual(editingItems({ canRedo: true, canCopy: true, canPaste: true }), [{ role: "redo" }, { type: "separator" }, { role: "copy" }, { role: "paste" }]);
  const f = windowFixture();
  const menus = [];
  attachEditingMenu(f.win, { buildFromTemplate: items => ({ popup: options => menus.push({ items, options }) }) });
  f.contents.emit("context-menu", {}, { editFlags: {} });
  f.contents.emit("context-menu", {}, { editFlags: { canCopy: true } });
  assert.deepEqual(menus, [{ items: [{ role: "copy" }], options: { window: f.win } }]);
});

test("renderer recovery requires a decision and is bounded to two reloads per minute", async () => {
  const f = windowFixture();
  const logs = [];
  const prompts = [];
  let quits = 0;
  let time = 0;
  attachRecovery(f.win, {
    app: { quit: () => { quits++; } },
    dialog: { showMessageBox: async (_win, options) => { prompts.push(options); return { response: 0 }; } },
    log: (...args) => logs.push(args), now: () => time,
  });
  f.contents.emit("render-process-gone", {}, { reason: "clean-exit" });
  await settle();
  assert.equal(prompts.length, 0);
  f.contents.emit("render-process-gone", {}, { reason: "oom", exitCode: 1 });
  f.contents.emit("render-process-gone", {}, { reason: "crashed" });
  await settle();
  assert.equal(f.reloads(), 1);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].defaultId, 1);
  time += 1000;
  f.contents.emit("render-process-gone", {}, { reason: "crashed" });
  await settle();
  assert.equal(f.reloads(), 2);
  time += 1000;
  f.contents.emit("render-process-gone", {}, { reason: "crashed" });
  await settle();
  assert.equal(f.reloads(), 2);
  assert.deepEqual(prompts[2].buttons, ["Quit"]);
  assert.equal(quits, 1);
  assert.equal(logs.length, 3);
});

test("manual crash recovery restores sign-in and Workshop without reviving the lost page", async () => {
  const { win, contents } = windowFixture();
  const handlers = new Map();
  const ipcMain = {
    handle(channel, fn) { assert.ok(!handlers.has(channel), channel); handlers.set(channel, fn); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  const noop = () => {};
  const signedOut = () => ({ phase: "signed_out" });
  const runtime = {
    getPresentation: signedOut, sessionClient: { getState: signedOut },
    subscribePresentation: () => noop, subscribeSessionChange: () => noop,
    reconcilePresentation: noop, readPresentationDetails: noop, signOut: noop,
  };
  const workshop = {
    install: () => ({ phase: "installed" }), capture: noop, publish: noop, list: noop, retry: noop, check: noop,
  };
  const target = {
    scenarioId: "11111111-1111-4111-8111-111111111111", versionId: "22222222-2222-4222-8222-222222222222",
    packageBytes: 1234, mediaType: "application/zip", sha256: "a".repeat(64),
  };
  const signIn = "erafield:account-lifecycle:open-sign-in";
  const page = () => ({ sender: contents, senderFrame: contents.mainFrame });
  const ready = [];
  Object.assign(contents, {
    mainFrame: { url: ORIGIN + "/" }, isDestroyed: () => false, send: noop,
    reload() {
      ready.push(handlers.has(signIn) && handlers.has(ordinaryChannels.install));
      contents.emit("did-start-loading");
      contents.mainFrame = { url: ORIGIN + "/" };
      contents.emit("did-stop-loading");
    },
  });
  const bind = () => {
    installNativeAccountEventBridge({ ipcMain, webContents: contents, runtime, openSignIn: async () => ({ phase: "cancelled" }) });
    installOrdinaryWorkshopBridge({ ipcMain, webContents: contents, parent: win, dialog: {}, accountRuntime: runtime,
      workshop, readFile: noop, decodeFile: noop, normalizeMetadata: noop });
  };
  bind();
  let quits = 0;
  attachRecovery(win, {
    app: { quit() { quits++; } }, log: noop, beforeReload: bind,
    dialog: { showMessageBox: async () => ({ response: 0 }) },
  });
  for (const reason of ["crashed", "oom"]) {
    const old = page();
    const interrupted = handlers.get(ordinaryChannels.install)(old, target);
    contents.emit("render-process-gone", {}, { reason });
    assert.equal(handlers.size, 0);
    assert.equal((await interrupted).phase, "outcome_unknown");
    await settle();
    assert.equal(ready.at(-1), true, "both handlers must be available before reload");
    assert.equal((await handlers.get(signIn)(old)).phase, "unavailable");
    assert.equal((await handlers.get(signIn)(page())).phase, "cancelled");
    assert.equal((await handlers.get(ordinaryChannels.install)(page(), target)).phase, "installed");
  }
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  await settle();
  assert.equal(handlers.size, 0);
  assert.equal(ready.length, 2);
  assert.equal(quits, 1);
});

test("recovery never reloads a partially connected page or reopens one during quit", async () => {
  for (const mode of ["quit", "closing", "bind failure"]) {
    const f = windowFixture();
    let quitting = false, attempts = 0, quits = 0;
    attachRecovery(f.win, {
      app: { quit() { quits++; } }, log: () => {}, isQuitting: () => quitting,
      dialog: { showMessageBox: async () => { quitting = mode === "closing"; return { response: mode === "quit" ? 1 : 0 }; } },
      beforeReload() { attempts++; throw Error("failed to register"); },
    });
    f.contents.emit("render-process-gone", {}, { reason: "crashed" });
    await settle();
    assert.equal(f.reloads(), 0);
    assert.equal(attempts, mode === "bind failure" ? 1 : 0);
    assert.equal(quits, mode === "closing" ? 0 : 1);
  }
});

test("private speech selection never chooses a browser or OS recognizer", () => {
  const capabilities = { language: "en", native: true, nativeRecognizer: true, browserRecognizer: true, electron: true, systemRecognizer: true, privateBuild: true };
  assert.equal(pickSpeechEngine(capabilities), null);
  assert.equal(pickSpeechEngine({ ...capabilities, onDevice: true }), SPEECH_ENGINES.WHISPER);
  assert.equal(pickSpeechEngine({ ...capabilities, language: "ga", onDevice: true }), null);
  assert.equal(pickSpeechEngine({ ...capabilities, privateBuild: false }), SPEECH_ENGINES.ANDROID);
});

test("actual native shell and private agent/speech routes retain their boundaries", () => {
  const read = relative => fs.readFileSync(new URL("../" + relative, import.meta.url), "utf8");
  const main = read("electron/erafieldDesktopRuntime.cjs");
  const server = read("server/server.js");
  const policy = read("server/erafieldNetworkPolicy.js");
  const agent = read("src/Game/AI/agentConnection.js");
  const config = read("src/Game/AI/providerConfig.js");
  const input = read("src/runtime/speechInput.js");
  const worker = read("src/runtime/speechWorker.js");
  assert.ok(main.includes("installPrivateMicrophone(win, { origin, dialog, systemPreferences })"));
  assert.ok(main.includes("nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false"));
  assert.ok(main.includes("setWindowOpenHandler(() => ({ action: \"deny\" }))"));
  assert.ok(main.includes("globalThis.__ohDisplayMode = displayMode;"));
  assert.ok(main.includes('await import("../server/logStore.js")'));
  assert.ok(!main.includes("createSystemSpeech"));
  assert.ok(server.includes("const bridge = !PRIVATE_ERAFIELD && isLoopbackAddress(req.socket?.remoteAddress) ? globalThis.__ohSystemSpeech"));
  assert.ok(server.includes("const AGENT_TOKEN = PRIVATE_ERAFIELD ? null :"));
  assert.ok(server.includes("const agentQueue = PRIVATE_ERAFIELD ? null :"));
  assert.match(server, /if \(!PRIVATE_ERAFIELD\) \{\s*try \{\s*writeAgentFolder/);
  assert.ok(policy.includes('under("/api/agent")'));
  assert.ok(config.includes("if (PRIVATE_BUILD || entry.paused === true || sharedGame) return false;"));
  assert.ok(agent.includes('if (PRIVATE_BUILD) throw new Error("Agent connections are unavailable in private erafield.");'));
  assert.ok(input.includes("privateBuild: PRIVATE_BUILD"));
  assert.ok(input.includes('if (PRIVATE_BUILD) throw speechError("private-model");'));
  assert.ok(input.includes("if (PRIVATE_BUILD && engine !== SPEECH_ENGINES.WHISPER)"));
  assert.ok(worker.includes('if (PRIVATE_BUILD) throw new Error("Local speech model is unavailable.");'));
  assert.ok(worker.includes("if (PRIVATE_BUILD) env.allowRemoteModels = false;"));
  assert.ok(worker.includes("...(PRIVATE_BUILD ? { local_files_only: true } : {})"));
});

test("native shell diagnostics can use the existing redacting store in a synthetic private data root", t => {
  const dir = root(t);
  const data = path.join(dir, "server", "data");
  const source = new URL("./logStore.js", import.meta.url).href;
  const code = [
    "import { appendLog, readLogSince } from " + JSON.stringify(source) + ";",
    "import os from 'node:os';",
    "appendLog({ level: 'error', source: 'main', event: 'window.pageGone', message: os.homedir() + '/fixture', data: { reason: 'oom' } });",
    "console.log(JSON.stringify(readLogSince('1970-01-01T00:00:00Z')));",
  ].join("\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8", env: { ...process.env, OH_DATA_DIR: data, OH_CHANNEL: "erafield" },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const [entry] = JSON.parse(result.stdout);
  assert.equal(entry.event, "window.pageGone");
  assert.equal(entry.source, "main");
  assert.equal(entry.message, "~/fixture");
  const written = fs.readFileSync(path.join(data, "logs", "app.log"), "utf8");
  assert.equal(written.includes(os.homedir()), false);
});
