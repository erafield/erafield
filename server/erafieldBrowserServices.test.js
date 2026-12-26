import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [
    fileURLToPath(new URL("../src/runtime/web/browserServices.js", import.meta.url)),
    fileURLToPath(new URL("../src/runtime/web/browserBackups.js", import.meta.url)),
  ],
  define: { "import.meta.env": JSON.stringify({ VITE_ERAFIELD_PRIVATE_WEB: true, VITE_ERAFIELD_CONNECTED_PREVIEW: true }) },
  bundle: true,
  write: false,
  outdir: ".",
  platform: "node",
  packages: "external",
  format: "cjs",
  plugins: [{
    name: "portable-fixture",
    setup(builder) {
      // The independent desktop/browser interop harness uses the real library.
      // Here the capture seam lets the tests suspend transfers at exact points.
      builder.onResolve({ filter: /^\.\/libraryStore\.js$/ }, () => ({ path: "libraryStore", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: "export const captureBrowserBackup = (...args) => globalThis.fixtureCapture(...args);",
      }));
    },
  }],
});
const load = name => {
  const { text } = bundle.outputFiles.find(file => file.path.endsWith(name + ".js"));
  const module = { exports: {} };
  new Function("module", "exports", "require", text)(module, module.exports, require);
  return module.exports;
};
const epoch = letter => letter.repeat(32);
const incomplete = {
  phase: "verified", assurance: { emailVerified: true, profileComplete: false, mfaSatisfied: false }, setupEpoch: epoch("e"),
};
const complete = (username, presentationEpoch) => ({
  phase: "verified", assurance: { emailVerified: true, profileComplete: true, mfaSatisfied: false, username }, presentationEpoch,
});
const initial = complete("SolAlpha", epoch("a"));
const replacement = complete("SolBeta", epoch("b"));
const origin = "https://staging.erafield.net";

function replace(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
}
function deferred() {
  let resolve;
  const promise = new Promise(settle => { resolve = settle; });
  return { promise, resolve };
}
async function browserFixture(t, respond, session = initial) {
  let channel, controller;
  t.after(() => controller?.dispose());
  const calls = [];
  const prompts = [];
  const location = { origin, hash: "", pathname: "/play/" };
  replace(t, {
    window: new EventTarget(),
    location,
    BroadcastChannel: class {
      constructor() { channel = this; }
      postMessage() {}
      close() {}
    },
    confirm: text => { prompts.push(text); return true; },
    fetch(url, init) {
      const action = url.slice("/play-services/".length);
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "same-origin");
      const call = { action, epoch: init.headers["X-Erafield-Epoch"], body: JSON.parse(init.body) };
      calls.push(call);
      return Promise.resolve(action === "session" ? Response.json(session) : respond(call));
    },
  });
  const { connectBrowser, browserFor } = load("browserServices");
  controller = connectBrowser();
  await controller.verify();
  return {
    api: browserFor(controller), controller, calls, prompts,
    setSession(value) { session = value; },
    switchTo(value) {
      session = value;
      channel.onmessage({ data: "refresh" });
      return controller.verify();
    },
  };
}

test("a stale Workshop rejection cannot invalidate a newly verified account", async t => {
  const reply = deferred();
  const f = await browserFixture(t, ({ action }) => {
    assert.equal(action, "workshop");
    return reply.promise;
  });
  const stale = f.api.workshop.savedScenarios({ operation: "savedScenarios", afterId: null, limit: 25 });
  await f.switchTo(replacement);
  const current = f.controller.getSnapshot();
  reply.resolve(Response.json({ phase: "session_changed" }, { status: 409 }));
  assert.deepEqual(await stale, { phase: "session_changed" });
  assert.equal(f.controller.getSnapshot(), current);
  assert.equal(current.assurance.username, "SolBeta");
  assert.deepEqual(f.calls.map(call => call.action), ["session", "workshop", "session"]);
});

test("incomplete account exposes only its bound setup operation", async t => {
  const reply = deferred();
  const f = await browserFixture(t, ({ action }) => {
    assert.equal(action, "profile");
    return reply.promise;
  }, incomplete);
  assert.equal(f.controller.getPresentationEpoch(), null);
  assert.equal(f.controller.getSnapshot().setupEpoch, undefined);
  assert.deepEqual(await f.api.backups.list(), { phase: "sign_in_required" });
  assert.deepEqual(await f.api.flags.activity(randomUUID(), "save"), { phase: "sign_in_required" });
  const profile = f.api.change("profile", { username: "SetupQA" });
  assert.deepEqual(f.calls.at(-1), { action: "profile", epoch: incomplete.setupEpoch, body: { username: "SetupQA" } });
  await f.switchTo(replacement);
  reply.resolve(Response.json({ phase: "complete" }));
  await assert.rejects(profile);
  assert.equal(f.controller.getSnapshot().assurance.username, "SolBeta");
  await assert.rejects(f.api.change("profile", { username: "ChangedQA" }));
  assert.deepEqual(f.calls.map(call => call.action), ["session", "profile", "session"]);
});

test("fresh Community session rejection triggers re-verification and discards the reply", async t => {
  const f = await browserFixture(t, () => Response.json({ phase: "session_invalid" }));
  assert.deepEqual(await f.api.workshop.action({ operation: "state" }), { phase: "session_changed" });
  await f.controller.verify();
  assert.deepEqual(f.calls.map(call => call.action), ["session", "workshop", "session"]);
});

test("flag activity and pack publication keep the accepted Community fields", async t => {
  const f = await browserFixture(t, ({ action }) => {
    assert.equal(action, "flag");
    return Response.json({ phase: "committed" });
  });
  const flagId = randomUUID();
  await f.api.flags.activity(flagId, "save");
  await f.api.flags.activity(flagId, "rate", 4);
  const pack = { action: "publish-pack", packId: randomUUID(), flagIds: [flagId], title: "Synthetic pack" };
  assert.deepEqual(await f.api.flags.publish(pack), { phase: "committed" });
  assert.deepEqual(f.calls.slice(1).map(call => [call.epoch, call.body]), [
    [initial.presentationEpoch, { flagId, action: "save", rating: null }],
    [initial.presentationEpoch, { flagId, action: "rate", rating: 4 }],
    [initial.presentationEpoch, pack],
  ]);
  assert.equal(f.prompts.length, 1);
});

const capture = {
  bundle: { game: { name: "Synthetic campaign", createdAt: "2000-01-01T00:00:00.000Z" } },
  scenario: { assets: {} },
  snapshots: [],
};
const history = (scope, revisions = []) => ({ phase: "history", value: { scope, gameVersion: "0.2.3", revisions } });
const browserBackupFixture = (t, send) => {
  const timers = new Map(), values = new Map();
  let interval = 0, snapshot = initial;
  replace(t, {
    confirm: () => true,
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    fixtureCapture: () => capture,
    setInterval(fn) { const id = ++interval; timers.set(id, fn); return id; },
    clearInterval(id) { timers.delete(id); },
  });
  const { createBrowserBackups } = load("browserBackups");
  return {
    client: createBrowserBackups({ getSnapshot: () => snapshot }, send),
    secondClient: createBrowserBackups({ getSnapshot: () => snapshot }, send),
    setSnapshot: value => { snapshot = value; },
    tick: () => Array.from(timers.values()).at(-1)?.(),
    values,
  };
};

test("a different account cannot inherit automatic backup consent", async t => {
  let requests = 0;
  const f = browserBackupFixture(t, async () => { requests++; return { phase: "unavailable" }; });
  assert.deepEqual(f.client.automatic("game"), { phase: "enabled" });
  f.setSnapshot(replacement);
  await f.tick();
  assert.equal(requests, 0);
  assert.equal((await f.client.status()).id, null);
});

test("re-enabling the same campaign cannot continue the original backup", async t => {
  const start = deferred(), reply = deferred();
  const ops = [];
  const f = browserBackupFixture(t, async action => {
    ops.push(action);
    if (action === "history") {
      start.resolve();
      return reply.promise;
    }
    return { phase: "uploaded", value: { revisionId: randomUUID(), outcome: "advanced" } };
  });
  f.client.automatic("game");
  const old = f.tick();
  await start.promise;
  f.client.stop();
  f.client.automatic("game");
  reply.resolve(history("1".repeat(64)));
  await old;
  assert.deepEqual(ops, ["history"]);
  assert.equal(f.values.size, 0);
  assert.deepEqual(await f.client.status(), { phase: "status", id: "game", lastBackup: null });
});

test("an ambiguous backup does not masquerade as an unchanged acknowledged revision", async t => {
  const uploaded = randomUUID();
  let current = structuredClone(capture);
  const uploads = [];
  const f = browserBackupFixture(t, async action => {
    if (action === "history") return history("2".repeat(64), [{ revisionId: uploaded }]);
    uploads.push(action);
    if (uploads.length === 1) return { phase: "uploaded", value: { revisionId: uploaded, outcome: "advanced" } };
    return { phase: "outcome_unknown" };
  });
  globalThis.fixtureCapture = () => current;
  assert.deepEqual(await f.client.save("game"), { phase: "advanced" });
  current = structuredClone(capture);
  current.bundle.game.name = "Changed synthetic campaign";
  assert.deepEqual(await f.client.save("game"), { phase: "outcome_unknown" });
  assert.deepEqual(await f.client.save("game"), { phase: "outcome_unknown" });
  assert.equal(uploads[1], uploads[2], "retry retained the exact request ID");
  current = capture;
  assert.deepEqual(await f.client.save("game"), { phase: "outcome_unknown" });
  assert.notEqual(uploads[2], uploads[3]);
});

test("profile failures remain bound and actionable", async t => {
  const f = await browserFixture(t, ({ action }) => {
    assert.equal(action, "profile");
    return Response.json({ phase: "username_unavailable" }, { status: 409 });
  }, incomplete);
  const current = f.controller.getSnapshot();
  await assert.rejects(f.api.change("profile", { username: "TakenQA" }), { code: "username_unavailable" });
  assert.equal(f.controller.getSnapshot(), current);
  assert.equal(f.calls.at(-1).epoch, incomplete.setupEpoch);
});

test("shared browser storage admits only one concurrent upload for a campaign", async t => {
  const started = deferred(), receipt = deferred();
  const revisionId = randomUUID();
  const requests = [];
  let held = false, finished = false;
  replace(t, {
    navigator: { locks: { async request(name, options, task) {
      assert.equal(name, "ef:portable:save:game");
      assert.deepEqual(options, { ifAvailable: true });
      if (held) return task(null);
      held = true;
      try { return await task({ name }); } finally { held = false; }
    } } },
  });
  const f = browserBackupFixture(t, async action => {
    requests.push(action);
    if (action === "history") return history("2".repeat(64), finished ? [{ revisionId }] : []);
    started.resolve();
    await receipt.promise;
    finished = true;
    return { phase: "uploaded", value: { revisionId, outcome: "advanced" } };
  });
  const first = f.client.save("game");
  await started.promise;
  assert.deepEqual(await f.secondClient.save("game"), { phase: "busy" });
  receipt.resolve();
  assert.deepEqual(await first, { phase: "advanced" });
  assert.deepEqual(await f.secondClient.save("game"), { phase: "unchanged" });
  assert.deepEqual(requests.map(action => action.split("/")[0]), ["history", "backup", "history"]);
});

test("sign-out stops automatic backup while the logout response is pending", async t => {
  const reply = deferred();
  const f = await browserFixture(t, ({ action }) => {
    assert.equal(action, "logout");
    return reply.promise;
  });
  assert.deepEqual(f.api.backups.automatic("game"), { phase: "enabled" });
  const logout = f.api.change("logout");
  assert.equal((await f.api.backups.status()).id, null);
  assert.equal(f.calls.at(-1).epoch, initial.presentationEpoch);
  f.setSession({ phase: "signed_out", assurance: null });
  reply.resolve(Response.json({ phase: "complete" }));
  await logout;
  assert.equal((await f.controller.verify()).phase, "signed_out");
});
