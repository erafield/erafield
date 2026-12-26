import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { uuid } from "../../electron/erafieldOrdinaryWorkshopLane.mjs";

function requireValid(value, code) {
  if (!value) throw Object.assign(new Error(code), { code });
}

function pinDirectory(directory) {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  requireValid(stat?.isDirectory() && fs.realpathSync(directory) === directory, "isolated_root_required");
  return () => {
    const next = fs.lstatSync(directory, { throwIfNoEntry: false });
    return next?.isDirectory() && next.dev === stat.dev && next.ino === stat.ino;
  };
}

// The staging entrypoint has already locked this account's private profile
// and started the native server. It supplies current() for that lifetime.
export async function createGameLibrary({ paths, ownerId, send, current, confirm }) {
  requireValid(uuid(ownerId) && [send, current, confirm].every(fn => typeof fn === "function"), "invalid_input");
  const { root, data } = paths ?? {};
  requireValid(typeof root === "string" && path.isAbsolute(root) && path.resolve(root) === root &&
    data === path.join(root, "server", "data"), "isolated_root_required");
  requireValid(current() === true, "session_changed");
  const directories = [root, path.dirname(data), data, path.join(data, "games"), path.join(data, "scenarios")];
  const pins = directories.map(pinDirectory);
  const { DATA_DIR } = await import("../../server/dataDir.js");
  requireValid(DATA_DIR === data, "staging_library_bound");
  const [
    native, { createPortableClient, encodeBackup }, { inspectPortableSave }, { encodeBrowserBackup },
  ] = await Promise.all([
    import("../../server/libraryStore.js"),
    import("../../electron/erafieldPortableSaves.mjs"),
    import("../../community-services/validation/zipEnvelope.mjs"),
    import("../../src/runtime/web/browserBackups.js"),
  ]);
  const version = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

  let closed = false;
  let busy = false;
  const ownsProfile = () => !closed && current() === true && pins.every(matches => matches());
  requireValid(ownsProfile(), "session_changed");
  const noWorkshop = () => { throw new Error("workshop_unavailable"); };
  const storage = native.createNativeCommunityStorageOwner({
    root: data,
    profileId: randomUUID(),
    assertExclusiveProfile: ownsProfile,
    workshopOnly: true,
    ordinaryWorkshop: true,
    portableSaves: true,
    decodeWorkshopFile: noWorkshop,
    encodeWorkshopFile: noWorkshop,
    installRequestId: randomUUID,
  });

  return Object.freeze({
    local() {
      requireValid(ownsProfile(), "session_changed");
      return native.getGameCatalog().games.map(({ id, name, currentDate }) => ({ id, name, date: currentDate }));
    },
    async perform(operation, id, selectionCurrent = () => true, consent = confirm) {
      requireValid(["list", "upload", "restore", "automatic", "tick"].includes(operation) &&
        typeof selectionCurrent === "function" && typeof consent === "function" &&
        (operation === "list" || typeof id === "string"), "invalid_input");
      const fence = () => ownsProfile() && selectionCurrent() === true;
      const checkSession = () => requireValid(fence(), "session_changed");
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
            const { manifest, bundle, scenario, snapshots } = value ?? {};
            requireValid(manifest?.campaignId === row.campaignId && manifest?.baseRevisionId === row.baseRevisionId,
              "invalid_save");

            // The gateway returns decoded JSON. Recover either published ZIP
            // layout and let the native client independently verify the bytes.
            const matches = data => data.length === row.bytes &&
              createHash("sha256").update(data).digest("hex") === row.sha256;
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
        const transfer = operation === "automatic" || operation === "tick" ? "upload" : operation;
        const result = await perform(ownerId, transfer, id, fence, async label => await consent(label) === true);
        checkSession();
        return result;
      } finally {
        busy = false;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      storage.dispose();
    },
  });
}
