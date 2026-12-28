import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { uuid } from "../../electron/erafieldOrdinaryWorkshopLane.mjs";

const markerName = ".erafield-staging-library.json";
const lockName = ".erafield-staging-library.lock";
const directories = ["data", "assets", "seed"];
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
let binding;

function requireValid(value, code) {
  if (!value) throw Object.assign(new Error(code), { code });
}

function within(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function assertOutsideProfiles(root) {
  const installed = process.platform === "win32"
    ? [process.env.APPDATA, path.join(homedir(), "AppData", "Roaming")]
    : [process.env.XDG_CONFIG_HOME, path.join(homedir(), ".config"), path.join(homedir(), "Library", "Application Support")];
  if (!within(tmpdir(), root)) {
    installed.push(process.env.LOCALAPPDATA, path.join(homedir(), "AppData", "Local"));
  }
  requireValid(!installed.some(dir => dir && within(dir, root)), "isolated_root_required");
}

function canonicalDirectory(dir) {
  const info = fs.lstatSync(dir);
  requireValid(info.isDirectory() && fs.realpathSync(dir) === dir, "isolated_root_required");
  return info;
}

// The native catalog may run local maintenance on first read. Reject redirected
// files anywhere in the existing library before calling it.
function checkTree(dir) {
  canonicalDirectory(dir);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) checkTree(file);
    else {
      const info = fs.lstatSync(file);
      requireValid(info.isFile() && info.nlink === 1 && fs.realpathSync(file) === file, "isolated_root_required");
    }
  }
}

function inspectRoot(root, ownerId) {
  const files = fs.readdirSync(root).filter(name => name !== lockName);
  const marker = path.join(root, markerName);
  const markerText = JSON.stringify({ schema: "erafield-staging-library/1", ownerId });
  if (files.includes(markerName)) {
    requireValid(files.every(name => name === markerName || directories.includes(name)), "isolated_root_required");
    const info = fs.lstatSync(marker);
    requireValid(info.isFile() && info.nlink === 1 && info.size === Buffer.byteLength(markerText) &&
      fs.realpathSync(marker) === marker && fs.readFileSync(marker, "utf8") === markerText, "staging_library_owner");
  } else {
    requireValid(files.length === 0, "isolated_root_required");
  }
  return { files, marker, markerText };
}

function createFixture(native) {
  const id = "qa-" + randomUUID();
  const country = "Canada";
  const region = "qa-canada";
  const map = {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { id: region, name: "Staging region", owner: country },
      geometry: {
        type: "Polygon",
        coordinates: [[[-80, 45], [-79, 45], [-79, 46], [-80, 46], [-80, 45]]],
      },
    }],
  };
  const { scenario } = native.createScenario({
    id: id + "-map", name: "Staging transfer map", freshGeneratedWorld: true, setActive: false,
  });
  const worldPatch = { ownerCodes: [country], regionOwnershipOverrides: { [region]: country } };
  const firstDate = "2016-01-01";
  const gamePatch = { country, gameDate: firstDate, startDate: firstDate };
  native.updateScenario(scenario.id, { worldPatch, gamePatch });
  native.uploadScenarioAsset(scenario.id, "regionsGeojson", Buffer.from(JSON.stringify(map)));
  const { game } = native.createGame({
    id, name: "Staging transfer test", scenarioId: scenario.id, setActive: false,
    gamePatch: { ...gamePatch, gameDate: "2016-01-03", round: 3 },
  });
  const { data } = native.exportGameBundle(game.id);
  const capturedAt = new Date().toISOString();
  native.writeGameSnapshots(game.id, [2, 1].map(round => {
    const fromDate = "2016-01-0" + round;
    return {
      id: id + "-round-" + round, round, fromDate, toDate: "2016-01-0" + (round + 1), capturedAt,
      state: {
        game: { ...data.game, gameDate: fromDate, round },
        world: data.world, events: data.events, chat: data.chat, actions: data.actions, colors: {},
      },
    };
  }));
  return game.id;
}

export async function createStagingLibrary({ root, ownerId, send, current, confirm }) {
  requireValid(uuid(ownerId) && [send, current, confirm].every(fn => typeof fn === "function"), "invalid_input");
  requireValid(typeof root === "string" && path.isAbsolute(root), "isolated_root_required");
  root = path.resolve(root);
  assertOutsideProfiles(root);
  const canonicalRoot = fs.realpathSync(root);
  assertOutsideProfiles(canonicalRoot);
  // A direct path to an isolated directory also excludes junctions to profiles.
  requireValid(path.relative(root, canonicalRoot) === "", "isolated_root_required");
  root = canonicalRoot;
  const rootInfo = canonicalDirectory(root);
  requireValid(!binding || (binding.root === root && binding.ownerId === ownerId && !binding.open),
    "staging_library_bound");
  requireValid(current() === true, "session_changed");
  inspectRoot(root, ownerId);

  const lockPath = path.join(root, lockName);
  const lock = fs.openSync(lockPath, "wx", 0o600);
  const lockInfo = fs.fstatSync(lock);
  const sameEntry = (file, before) => {
    const now = fs.lstatSync(file, { throwIfNoEntry: false });
    return now?.dev === before.dev && now.ino === before.ino;
  };
  const exclusive = () => sameEntry(root, rootInfo) && sameEntry(lockPath, lockInfo);
  const release = () => {
    fs.closeSync(lock);
    if (exclusive()) fs.unlinkSync(lockPath);
  };

  try {
    const { files, marker, markerText } = inspectRoot(root, ownerId);
    if (!files.includes(markerName)) {
      fs.writeFileSync(marker, markerText, { flag: "wx", mode: 0o600 });
    }
    for (const name of directories) {
      const dir = path.join(root, name);
      if (!files.includes(name)) fs.mkdirSync(dir);
      checkTree(dir);
    }
    binding = { root, ownerId, open: true };
    const dataDir = path.join(root, "data");
    process.env.OH_DATA_DIR = dataDir;
    process.env.OH_ASSETS_DIR = path.join(root, "assets");
    process.env.OH_BUILT_IN_SEED_DIR = path.join(root, "seed");
    delete process.env.OH_ERAFIELD_STOCK_REGIONS_PATH;
    const { DATA_DIR } = await import("../../server/dataDir.js");
    requireValid(DATA_DIR === dataDir, "staging_library_bound");
    const [
      native, { createPortableClient, encodeBackup }, { inspectPortableSave }, { encodeBrowserBackup },
    ] = await Promise.all([
      import("../../server/libraryStore.js"),
      import("../../electron/erafieldPortableSaves.mjs"),
      import("../../community-services/validation/zipEnvelope.mjs"),
      import("../../src/runtime/web/browserBackups.js"),
    ]);
    const version = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
    const directoryInfo = directories.map(name => {
      const dir = path.join(root, name);
      return [dir, canonicalDirectory(dir)];
    });
    let closed = false;
    let busy = false;
    const ownsRoot = () => !closed && exclusive() && directoryInfo.every(([dir, info]) => sameEntry(dir, info));
    const fence = () => ownsRoot() && current() === true;
    const checkSession = () => requireValid(fence(), "session_changed");
    checkSession();
    native.ensureGameStore();
    const noWorkshop = () => { throw new Error("workshop_unavailable"); };
    const storage = native.createNativeCommunityStorageOwner({
      root: dataDir,
      profileId: randomUUID(),
      assertExclusiveProfile: ownsRoot,
      workshopOnly: true,
      ordinaryWorkshop: true,
      portableSaves: true,
      decodeWorkshopFile: noWorkshop,
      encodeWorkshopFile: noWorkshop,
      installRequestId: randomUUID,
    });

    return Object.freeze({
      local() {
        checkSession();
        return native.getGameCatalog().games.map(({ id, name, currentDate }) => ({ id, name, date: currentDate }));
      },
      async perform(operation, id) {
        requireValid(["list", "upload", "restore"].includes(operation), "invalid_input");
        checkSession();
        if (busy) return { phase: "busy" };
        busy = true;
        try {
          let history;
          async function request(action, body, phase) {
            checkSession();
            const result = await send(action, body);
            checkSession();
            requireValid(result?.phase === phase, "invalid_response");
            return result;
          }
          const lane = {
            async portable(input, bytes) {
              if (input.operation === "list") {
                history = await request("history", {}, "history");
                requireValid(Array.isArray(history.value?.revisions), "invalid_response");
                return history;
              }
              if (input.operation === "upload") {
                const result = await request("backup/" + input.id, new Uint8Array(bytes), "uploaded");
                requireValid(uuid(result.value?.revisionId) && ["advanced", "conflict"].includes(result.value.outcome),
                  "invalid_response");
                return result;
              }
              const row = history.value.revisions.find(item => item.revisionId === input.id);
              requireValid(row && /^[a-f0-9]{64}$/.test(row.sha256) && Number.isSafeInteger(row.bytes) &&
                row.bytes > 0 && row.bytes <= 50_000_000, "invalid_response");
              const { value } = await request("restore", { id: input.id, sha256: row.sha256 }, "downloaded");
              const { manifest, bundle, scenario, snapshots } = value;
              requireValid(manifest?.campaignId === row.campaignId && manifest.baseRevisionId === row.baseRevisionId,
                "invalid_save");
              // The gateway returns decoded JSON. Each existing writer has its
              // own ZIP entry order. Return bytes only for the published digest.
              const matches = data => data.length === row.bytes && sha256(data) === row.sha256;
              let archive = await encodeBrowserBackup(value, manifest.campaignId, manifest.baseRevisionId, manifest.gameVersion);
              checkSession();
              if (!matches(archive)) {
                archive = await encodeBackup({ bundle, scenario, snapshotsText: JSON.stringify(snapshots) },
                  manifest, inspectPortableSave);
                checkSession();
                requireValid(matches(archive), "invalid_save");
              }
              return { phase: "downloaded", bytes: archive };
            },
          };
          const perform = createPortableClient({ storage, lane, version, inspect: inspectPortableSave });
          const result = await perform(ownerId, operation, id, fence, async label => await confirm(label) === true);
          checkSession();
          return result;
        } finally {
          busy = false;
        }
      },
      seed() {
        checkSession();
        requireValid(!busy, "busy");
        return createFixture(native);
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          storage.dispose();
        } finally {
          binding.open = false;
          release();
        }
      },
    });
  } catch (error) {
    if (binding?.root === root && binding.ownerId === ownerId) binding.open = false;
    release();
    throw error;
  }
}
