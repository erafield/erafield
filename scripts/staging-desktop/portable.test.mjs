import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectPortableSave } from "../../community-services/validation/zipEnvelope.mjs";
import { createBrowserBackups } from "../../src/runtime/web/browserBackups.js";
import { installFakeIndexedDb } from "../../src/runtime/web/fakeIndexedDb.js";
import { createStagingLibrary } from "./portable.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const gameVersion = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

test("isolated native library transfers with the browser and guards local storage and identity", async t => {
  const temp = fs.realpathSync(tmpdir());
  const fixture = fs.mkdtempSync(path.join(temp, "erafield-portable-test-"));
  const root = path.join(fixture, "library");
  fs.mkdirSync(root);
  let library;
  t.after(() => {
    library?.close();
    assert.equal(path.dirname(fs.realpathSync(fixture)), temp);
    assert.match(path.basename(fixture), /^erafield-portable-test-/);
    fs.rmSync(fixture, { recursive: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network access"));
  const ownerId = randomUUID();
  const revisions = new Map();
  const uploads = [];
  let signedIn = true;
  let consent = true;
  let dropReceipt = false;
  let wrongPayload = false;
  let revokeOnRestore = false;
  let restores = 0;
  async function send(action, body) {
    if (action === "history") {
      assert.deepEqual(body, {});
      return {
        phase: "history",
        value: { scope: digest(ownerId), gameVersion, revisions: [...revisions.values()].map(({ row }) => row) },
      };
    }
    if (action === "restore") {
      restores += 1;
      const { row, value } = revisions.get(body.id);
      assert.equal(body.sha256, row.sha256);
      if (revokeOnRestore) signedIn = false;
      const payload = JSON.parse(JSON.stringify(value));
      if (wrongPayload) payload.bundle.data.game.round += 1;
      return { phase: "downloaded", value: payload };
    }
    assert.match(action, /^backup\/[a-f0-9-]{36}$/);
    assert.ok(body instanceof Uint8Array);
    const bytes = Buffer.from(body);
    uploads.push({ action, bytes });
    const previous = [...revisions.values()].find(record => record.action === action);
    if (previous) {
      assert.deepEqual(previous.bytes, bytes);
      return previous.receipt;
    }
    const { manifest, bundle, scenario, snapshots } = await inspectPortableSave(bytes);
    const revisionId = randomUUID();
    const row = {
      revisionId, campaignId: manifest.campaignId, baseRevisionId: manifest.baseRevisionId,
      bytes: bytes.length, sha256: digest(bytes), current: true,
      name: bundle.game.name, scenario: scenario.scenario.name, date: bundle.data.game.gameDate,
    };
    const receipt = { phase: "uploaded", value: { revisionId, outcome: "advanced" } };
    revisions.set(revisionId, { action, bytes, row, receipt, value: { manifest, bundle, scenario, snapshots } });
    if (dropReceipt) throw new Error("test transport lost the receipt");
    return receipt;
  }
  const options = {
    root, ownerId, send, current: () => signedIn,
    confirm: async label => {
      assert.equal(typeof label.name, "string");
      assert.equal(typeof label.scenario, "string");
      assert.equal(typeof label.bytes, "number");
      return consent;
    },
  };
  await t.test("refuses unrelated, installed-profile and locked roots before loading native storage", async () => {
    const unrelated = path.join(fixture, "unrelated");
    fs.mkdirSync(unrelated);
    fs.writeFileSync(path.join(unrelated, "sentinel"), "outside the staging library");
    await assert.rejects(createStagingLibrary({ ...options, root: unrelated }), { code: "isolated_root_required" });
    assert.deepEqual(fs.readdirSync(unrelated), ["sentinel"]);
    const configKey = process.platform === "win32" ? "APPDATA" : "XDG_CONFIG_HOME";
    const priorConfig = process.env[configKey];
    process.env[configKey] = fixture;
    try {
      await assert.rejects(createStagingLibrary(options), { code: "isolated_root_required" });
      assert.deepEqual(fs.readdirSync(root), []);
    } finally {
      if (priorConfig === undefined) delete process.env[configKey];
      else process.env[configKey] = priorConfig;
    }
    const lock = path.join(root, ".erafield-staging-library.lock");
    fs.writeFileSync(lock, "another process");
    await assert.rejects(createStagingLibrary(options), { code: "EEXIST" });
    assert.deepEqual(fs.readdirSync(root), [path.basename(lock)]);
    fs.unlinkSync(lock);
  });
  await t.test("refuses a root redirected through a junction", async t => {
    const alias = path.join(fixture, "alias");
    try {
      fs.symlinkSync(root, alias, "junction");
    } catch (error) {
      if (["EPERM", "EACCES"].includes(error.code)) return t.skip("Sandbox does not permit creating junctions");
      throw error;
    }
    await assert.rejects(createStagingLibrary({ ...options, root: alias }), { code: "isolated_root_required" });
    assert.deepEqual(fs.readdirSync(root), []);
  });

  library = await createStagingLibrary(options);
  assert.deepEqual(library.local(), []);
  const native = await import("../../server/libraryStore.js");
  const id = library.seed();
  const local = library.local();
  assert.deepEqual(local, [{ id, name: "Staging transfer test", date: "2016-01-03" }]);
  const localSelections = [native.getGameCatalog().activeGameId, native.getScenarioCatalog().selectedScenarioId];
  const original = native.exportGameBundle(id);
  const originalMap = native.exportScenarioBundle(original.scenarioRef.scenarioId);
  const originalSnapshots = native.readGameSnapshots(id);
  assert.equal(original.data.game.country, "Canada");
  assert.equal(original.data.world.regionOwnershipOverrides["qa-canada"], "Canada");

  await t.test("backs up through the native writer and reuses a request after a lost receipt", async () => {
    consent = false;
    assert.deepEqual(await library.perform("upload", id), { phase: "cancelled" });
    assert.equal(uploads.length, 0);
    consent = true;
    dropReceipt = true;
    await assert.rejects(library.perform("upload", id), /lost the receipt/);
    dropReceipt = false;
    assert.deepEqual(await library.perform("upload", id), { phase: "advanced" });
    assert.equal(uploads[0].action, uploads[1].action);
    assert.deepEqual(uploads[0].bytes, uploads[1].bytes);
    assert.equal(revisions.size, 1);
    assert.deepEqual(await library.perform("upload", id), { phase: "unchanged" });
    assert.equal(uploads.length, 2);
    await assert.rejects(library.perform("erase", id), { code: "invalid_input" });
  });

  const [[desktopId, desktop]] = revisions;
  assert.deepEqual(desktop.value.bundle.data, original.data);
  assert.deepEqual(desktop.value.scenario.assets.regionsGeojson.data, originalMap.assets.regionsGeojson.data);
  assert.deepEqual(desktop.value.snapshots, originalSnapshots);
  assert.equal(originalSnapshots.length, 2);

  await t.test("both ZIP encodings restore via isolated native storage, and browser imports the desktop backup", async () => {
    const history = await library.perform("list");
    assert.deepEqual(history.value.revisions, [desktop.row]);
    consent = false;
    assert.deepEqual(await library.perform("restore", desktopId), { phase: "cancelled" });
    assert.equal(restores, 0);
    consent = true;
    const nativeCopy = await library.perform("restore", desktopId);
    assert.equal(nativeCopy.phase, "restored");
    assert.notEqual(nativeCopy.localGameId, id);

    installFakeIndexedDb();
    const saved = new Map();
    const priorStorage = globalThis.localStorage;
    const priorConfirm = globalThis.confirm;
    globalThis.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    globalThis.confirm = () => true;
    try {
      const browserStore = await import("../../src/runtime/web/libraryStore.js");
      const account = Object.freeze({ phase: "verified", presentationEpoch: "offline-fixture" });
      const browser = createBrowserBackups({ getSnapshot: () => account }, (action, body) => send(action, body ?? {}));
      assert.deepEqual(await browser.restore(desktopId), { phase: "restored" });
      const games = await (await browserStore.handleGames({ method: "GET", segments: [] })).json();
      assert.equal(games.games.length, 1);
      const browserId = games.games[0].id;
      const browserCopy = await browserStore.captureBrowserBackup(browserId);
      assert.deepEqual(browserCopy.bundle.data, original.data);
      assert.deepEqual(browserCopy.scenario.assets.regionsGeojson.data, originalMap.assets.regionsGeojson.data);
      assert.deepEqual(browserCopy.snapshots, originalSnapshots);

      assert.deepEqual(await browser.save(browserId), { phase: "advanced" });
      const browserRevisionId = [...revisions.keys()].at(-1);
      assert.notEqual(browserRevisionId, desktopId);
      const browserRevision = revisions.get(browserRevisionId);
      assert.equal(browserRevision.row.baseRevisionId, desktopId);
      const result = await library.perform("restore", browserRevisionId);
      assert.equal(result.phase, "restored");
      assert.notEqual(result.localGameId, id);
      assert.notEqual(result.localGameId, nativeCopy.localGameId);
      const restored = native.exportGameBundle(result.localGameId);
      const restoredMap = native.exportScenarioBundle(restored.scenarioRef.scenarioId);
      assert.notEqual(restored.scenarioRef.scenarioId, original.scenarioRef.scenarioId);
      assert.deepEqual(restored.data, browserRevision.value.bundle.data);
      assert.deepEqual(restoredMap.assets.regionsGeojson.data, browserRevision.value.scenario.assets.regionsGeojson.data);
      assert.deepEqual(native.readGameSnapshots(result.localGameId), originalSnapshots);
      assert.deepEqual([native.getGameCatalog().activeGameId, native.getScenarioCatalog().selectedScenarioId], localSelections);
      assert.deepEqual(native.exportGameBundle(id).data, original.data);
    } finally {
      globalThis.localStorage = priorStorage;
      globalThis.confirm = priorConfirm;
    }
  });

  await t.test("rejects altered restore bytes and a stale session before writing a copy", async () => {
    const before = library.local();
    wrongPayload = true;
    await assert.rejects(library.perform("restore", desktopId), { code: "invalid_save" });
    wrongPayload = false;
    assert.deepEqual(library.local(), before);
    revokeOnRestore = true;
    await assert.rejects(library.perform("restore", desktopId), { code: "session_changed" });
    assert.throws(() => library.local(), { code: "session_changed" });
    signedIn = true;
    revokeOnRestore = false;
    assert.deepEqual(library.local(), before);
  });

  await t.test("binds a process to one root and persists the owner boundary across processes", async () => {
    await assert.rejects(createStagingLibrary(options), { code: "staging_library_bound" });
    library.close();
    const anotherRoot = path.join(fixture, "another-library");
    fs.mkdirSync(anotherRoot);
    await assert.rejects(createStagingLibrary({ ...options, root: anotherRoot }), { code: "staging_library_bound" });
    assert.deepEqual(fs.readdirSync(anotherRoot), []);
    const moduleUrl = new URL("./portable.mjs", import.meta.url).href;
    const checkWrongOwner = `
      import assert from "node:assert/strict";
      import { createStagingLibrary } from ${JSON.stringify(moduleUrl)};
      const [root, ownerId] = process.argv.slice(1);
      const noop = () => true;
      await assert.rejects(createStagingLibrary({ root, ownerId, send: noop, current: noop, confirm: noop }),
        { code: "staging_library_owner" });
    `;
    execFileSync(process.execPath, ["--input-type=module", "-e", checkWrongOwner, root, randomUUID()], { timeout: 5000 });
    const reopened = await createStagingLibrary(options);
    try {
      assert.equal(reopened.local().length, 3);
    } finally {
      reopened.close();
    }
  });
});
