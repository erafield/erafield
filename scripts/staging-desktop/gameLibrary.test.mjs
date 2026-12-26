import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectPortableSave } from "../../community-services/validation/zipEnvelope.mjs";
import { encodeBrowserBackup } from "../../src/runtime/web/browserBackups.js";
import { createGameLibrary } from "./gameLibrary.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

test("staging transfers use the already-running native game library", async t => {
  const temp = fs.realpathSync(tmpdir());
  const root = fs.mkdtempSync(path.join(temp, "erafield-game-library-test-"));
  const data = path.join(root, "server", "data");
  const paths = { root, data };
  const assets = path.join(root, "assets");
  const seeds = path.join(root, "empty-seed");
  fs.mkdirSync(assets);
  fs.mkdirSync(seeds);

  let library;
  const overrides = {
    OH_DATA_DIR: data,
    OH_ASSETS_DIR: assets,
    OH_BUILT_IN_SEED_DIR: seeds,
    OH_ERAFIELD_STOCK_REGIONS_PATH: undefined,
  };
  const prior = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
  function setEnvironment(values) {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  t.after(() => {
    library?.close();
    setEnvironment(prior);
    assert.equal(path.dirname(fs.realpathSync(root)), temp);
    assert.match(path.basename(root), /^erafield-game-library-test-/);
    fs.rmSync(root, { recursive: true });
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network access"));
  // The actual server uses this singleton for the in-game save catalog.
  setEnvironment(overrides);
  const native = await import("../../server/libraryStore.js");
  native.ensureGameStore();
  const { scenario } = native.createScenario({
    id: "native-staging-map", name: "Native map", freshGeneratedWorld: true, setActive: false,
  });
  const country = "Canada";
  const gamePatch = { country, startDate: "2016-01-01", gameDate: "2016-01-03", round: 3 };
  native.updateScenario(scenario.id, {
    gamePatch, worldPatch: { ownerCodes: [country], regionOwnershipOverrides: { "test-region": country } },
  });
  native.uploadScenarioAsset(scenario.id, "regionsGeojson", Buffer.from(JSON.stringify({
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { id: "test-region", name: "Native region", owner: country },
      geometry: {
        type: "Polygon",
        coordinates: [[[-80, 45], [-79, 45], [-79, 46], [-80, 46], [-80, 45]]],
      },
    }],
  })));
  native.setSelectedScenario(scenario.id);
  const { game } = native.createGame({
    id: "native-staging-game", name: "Existing campaign", scenarioId: scenario.id, gamePatch, setActive: true,
  });
  const original = native.exportGameBundle(game.id);
  const originalMap = native.exportScenarioBundle(scenario.id);
  native.writeGameSnapshots(game.id, [2, 1].map(round => ({
    id: "native-round-" + round, round, fromDate: "2016-01-0" + round, toDate: "2016-01-0" + (round + 1),
    capturedAt: "2016-01-03T00:00:00.000Z",
    state: {
      game: { ...original.data.game, gameDate: "2016-01-0" + round, round },
      world: original.data.world, events: original.data.events, chat: original.data.chat,
      actions: original.data.actions, colors: {},
    },
  })));
  const originalSnapshots = native.readGameSnapshots(game.id);
  assert.equal(originalSnapshots.length, 2);

  const ownerId = randomUUID();
  const revisions = new Map();
  const uploadRequests = [];
  let downloads = 0;
  let receivedBeforeFailure = false;
  let tamper = false;
  let signedIn = true;
  let confirm = async () => true;
  let afterResponse = () => {};
  function publish(id, bytes, payload) {
    const { manifest, bundle, scenario } = payload;
    const row = {
      revisionId: id, campaignId: manifest.campaignId, baseRevisionId: manifest.baseRevisionId,
      bytes: bytes.length, sha256: digest(bytes), name: bundle.game.name, scenario: scenario.scenario.name,
    };
    revisions.set(id, { row, payload });
  }
  async function send(action, body) {
    if (action === "history") {
      assert.deepEqual(body, {});
      afterResponse(action);
      return { phase: "history", value: { revisions: [...revisions.values()].map(({ row }) => row) } };
    }
    if (action === "restore") {
      downloads += 1;
      const { payload, row } = revisions.get(body.id);
      assert.equal(body.sha256, row.sha256);
      const value = structuredClone(payload);
      if (tamper) value.bundle.data.game.round += 1;
      afterResponse(action);
      return { phase: "downloaded", value };
    }
    assert.match(action, /^backup\/[a-f0-9-]{36}$/);
    assert.ok(body instanceof Uint8Array);
    const bytes = Buffer.from(body);
    uploadRequests.push({ action, bytes });
    const first = uploadRequests[0];
    assert.equal(action, first.action);
    assert.deepEqual(bytes, first.bytes);
    const revisionId = action.slice("backup/".length);
    if (!revisions.has(revisionId)) publish(revisionId, bytes, await inspectPortableSave(bytes));
    if (receivedBeforeFailure) throw new Error("offline fixture dropped the receipt");
    afterResponse("backup");
    return { phase: "uploaded", value: { revisionId, outcome: "advanced" } };
  }
  const opts = { paths, ownerId, current: () => signedIn, send, confirm: label => confirm(label) };

  await t.test("binds the running store without setting environment or creating sample campaigns", async () => {
    const unrelated = path.join(root, "unrelated");
    const unrelatedData = path.join(unrelated, "server", "data");
    for (const name of ["games", "scenarios"]) {
      fs.mkdirSync(path.join(unrelatedData, name), { recursive: true });
    }
    await assert.rejects(createGameLibrary({ ...opts, paths: { root: unrelated, data: unrelatedData } }),
      { code: "staging_library_bound" });
    signedIn = false;
    await assert.rejects(createGameLibrary(opts), { code: "session_changed" });
    signedIn = true;
    library = await createGameLibrary(opts);
    assert.deepEqual(library.local(), [{ id: game.id, name: "Existing campaign", date: "2016-01-03" }]);
    assert.deepEqual(Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]])), overrides);
    assert.equal(native.getGameCatalog().activeGameId, game.id);
    assert.equal(native.getScenarioCatalog().selectedScenarioId, scenario.id);
  });

  await t.test("honors confirmation and reuses the native upload request after a lost receipt", async () => {
    let frameCurrent = true;
    confirm = async () => false;
    assert.deepEqual(await library.perform("upload", game.id), { phase: "cancelled" });
    confirm = async label => {
      assert.equal(label.name, "Existing campaign");
      assert.ok(label.bytes > 0);
      frameCurrent = false;
      return true;
    };
    await assert.rejects(library.perform("upload", game.id, () => frameCurrent), { code: "session_changed" });
    assert.equal(uploadRequests.length, 0);
    confirm = async () => true;
    receivedBeforeFailure = true;
    await assert.rejects(library.perform("upload", game.id), /dropped the receipt/);
    receivedBeforeFailure = false;
    let identity;
    assert.deepEqual(await library.perform("automatic", game.id, undefined, async label => {
      identity = label.identity;
      assert.match(identity, /^[a-f0-9]{64}$/);
      return true;
    }), { phase: "advanced" });
    assert.deepEqual(await library.perform("tick", game.id, undefined, async () => false), { phase: "cancelled" });
    assert.deepEqual(await library.perform("tick", game.id, undefined, async label => label.identity === identity),
      { phase: "unchanged" });
    assert.equal(uploadRequests.length, 2);
    assert.equal(revisions.size, 1);
  });

  const [[desktopId, desktop]] = revisions;
  const { manifest } = desktop.payload;
  const browserId = randomUUID();
  const browserBytes = await encodeBrowserBackup(desktop.payload, manifest.campaignId, desktopId, manifest.gameVersion);
  publish(browserId, browserBytes, await inspectPortableSave(browserBytes));

  await t.test("restores both published archive layouts into the in-game catalog without selecting them", async () => {
    const history = await library.perform("list");
    assert.deepEqual(history.value.revisions, [...revisions.values()].map(({ row }) => row));
    const gameIds = [];
    for (const revision of [desktopId, browserId]) {
      const result = await library.perform("restore", revision);
      assert.equal(result.phase, "restored");
      const { localGameId } = result;
      assert.notEqual(localGameId, game.id);
      gameIds.push(localGameId);
      assert.ok(library.local().some(({ id }) => id === localGameId));
      assert.ok(native.getGameCatalog().games.some(({ id }) => id === localGameId));
      assert.equal(native.getGameCatalog().activeGameId, game.id);
      assert.equal(native.getScenarioCatalog().selectedScenarioId, scenario.id);
      const copy = native.exportGameBundle(localGameId);
      assert.deepEqual(copy.data, original.data);
      assert.notEqual(copy.scenarioRef.scenarioId, scenario.id);
      assert.deepEqual(native.exportScenarioBundle(copy.scenarioRef.scenarioId).assets.regionsGeojson.data,
        originalMap.assets.regionsGeojson.data);
      assert.deepEqual(native.readGameSnapshots(localGameId), originalSnapshots);
    }
    assert.equal(new Set(gameIds).size, 2);
    assert.deepEqual(native.exportGameBundle(game.id).data, original.data);
    assert.deepEqual(native.readGameSnapshots(game.id), originalSnapshots);
  });

  await t.test("rejects altered, cancelled or stale downloads before native publication", async () => {
    const before = library.local();
    const beforeDownloads = downloads;
    confirm = async () => false;
    assert.deepEqual(await library.perform("restore", desktopId), { phase: "cancelled" });
    assert.equal(downloads, beforeDownloads);
    confirm = async () => true;
    tamper = true;
    await assert.rejects(library.perform("restore", desktopId), { code: "invalid_save" });
    tamper = false;

    let frameCurrent = true;
    afterResponse = action => { if (action === "restore") frameCurrent = false; };
    await assert.rejects(library.perform("restore", desktopId, () => frameCurrent), { code: "session_changed" });

    afterResponse = action => { if (action === "history") signedIn = false; };
    await assert.rejects(library.perform("restore", desktopId), { code: "session_changed" });
    assert.throws(() => library.local(), { code: "session_changed" });
    signedIn = true;
    afterResponse = () => {};
    assert.deepEqual(library.local(), before);
  });

  await t.test("rejects concurrent requests and retires the bridge when its profile directory is replaced", async () => {
    let approve;
    confirm = () => new Promise(resolve => { approve = resolve; });
    const operation = library.perform("restore", desktopId);
    while (!approve) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await library.perform("list"), { phase: "busy" });
    approve(false);
    assert.deepEqual(await operation, { phase: "cancelled" });

    const games = path.join(data, "games");
    const moved = path.join(data, "games-test-moved");
    fs.renameSync(games, moved);
    fs.mkdirSync(games);
    try {
      assert.throws(() => library.local(), { code: "session_changed" });
      await assert.rejects(library.perform("list"), { code: "session_changed" });
      library.close();
      library.close();
    } finally {
      fs.rmdirSync(games);
      fs.renameSync(moved, games);
    }
    assert.throws(() => library.local(), { code: "session_changed" });
    assert.equal(native.getGameCatalog().activeGameId, game.id);
  });
});
