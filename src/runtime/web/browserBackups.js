import {checkCredentialFields} from "../../../community-services/validation/cloudSaveManifest.mjs";

const status = phase => ({phase});
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) &&
  value !== "00000000-0000-0000-0000-000000000000";
const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const requireValid = value => { if (!value) throw Error("invalid_save"); };
const encode = value => new TextEncoder().encode(JSON.stringify(value));
async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
}

export async function encodeBrowserBackup({bundle,scenario,snapshots}, campaignId, baseRevisionId, gameVersion) {
  checkCredentialFields({bundle,scenario,snapshots});
  requireValid(uuid(campaignId) && (baseRevisionId === null || uuid(baseRevisionId)) &&
    typeof gameVersion === "string" && gameVersion.trim() && gameVersion.length <= 128 &&
    Array.isArray(snapshots) && snapshots.length <= 64 && scenario?.assets &&
    !Object.values(scenario.assets).some(a => ["file","reference"].includes(a?.mode)));
  const {default:JSZip} = await import("jszip");
  const zip = new JSZip();
  const add = (file, value, limit) => {
    const data = encode(value);
    if (data.length > limit) throw Error("too_large");
    zip.file(file, data, {createFolders:false, date:new Date("2000-01-01T00:00:00Z")});
  };
  add("cloud.json", {schema:"erafield-portable-save/1", campaignId, baseRevisionId, gameVersion}, 65536);
  add("game.json", bundle, 32000000);
  add("snapshots.json", snapshots, 32000000);
  const region = scenario.assets.regionsGeojson;
  if (region?.mode === "embedded") {
    const {data,...descriptor} = region;
    requireValid(data?.type === "FeatureCollection" && !descriptor.encoding);
    const file = "assets/regions.geojson";
    add(file, data, 80000000);
    scenario = {...scenario, assets:{...scenario.assets,regionsGeojson:{...descriptor, mode:"file",format:"json",file}}};
  }
  add("scenario.json", scenario, 96000000);
  const bytes = await zip.generateAsync({type:"uint8array",compression:"DEFLATE",compressionOptions:{level:3}});
  if (bytes.length > 50000000) throw Error("too_large");
  return bytes;
}

export function createBrowserBackups(controller, send) {
  let timer, mode = null, lastBackup = null, busy = false;
  function stop() {
    clearInterval(timer);
    timer = mode = lastBackup = null;
    return status("stopped");
  }
  const list = () => send("history");
  async function perform(action, id, automatic = null) {
    if (busy) return status("busy");
    const account = controller.getSnapshot();
    if (account.phase !== "verified" || !account.presentationEpoch) return status("sign_in_required");
    const fence = () => {
      if (controller.getSnapshot() !== account || (automatic && mode !== automatic)) throw Error("session_changed");
    };
    async function transfer() {
      // Vite sets the flag to false for desktop. Direct Node callers have no Vite environment.
      const storage = import.meta.env?.VITE_OH_WEB === false ? null : await import("./libraryStore.js");
      if (!storage) return status("unavailable");
      fence();
      const history = await send("history", undefined, account);
      fence();
      if (history.phase !== "history") return history;
      const {scope, revisions, gameVersion} = history.value;
      requireValid(sha256(scope));
      const key = (localId, created) => "ef:portable:" + JSON.stringify([scope, localId, created]);
      if (action === "restore") {
        const row = revisions.find(r => r.revisionId === id);
        if (!row) return status("not_found");
        if (!confirm("Restore a new local copy of " + row.name + " and its map?")) return status("cancelled");
        fence();
        const response = await send("restore", {id,sha256:row.sha256}, account);
        fence();
        if (response.phase !== "downloaded") return response;
        const {manifest,bundle} = response.value;
        requireValid(manifest.campaignId === row.campaignId && manifest.baseRevisionId === row.baseRevisionId);
        const localId = await storage.restoreBrowserBackup(response.value, fence);
        localStorage.setItem(key(localId,bundle.game.createdAt), JSON.stringify({campaignId:row.campaignId, revisionId:id}));
        return status("restored");
      }
      const capture = await storage.captureBrowserBackup(id);
      const {game} = capture.bundle;
      const linkKey = key(id,game.createdAt);
      fence();
      const previous = localStorage.getItem(linkKey);
      const link = JSON.parse(previous ?? "{}");
      if (previous !== null) {
        requireValid(uuid(link?.campaignId) && (link.revisionId == null || uuid(link.revisionId)) &&
          (!Object.hasOwn(link,"pending") || (sha256(link.pending) && uuid(link.requestId))));
      }
      const content = await digest(encode(capture));
      fence();
      if (!link.pending && link.content === content && revisions.some(r => r.revisionId === link.revisionId))
        return status(link.conflict ? "conflict" : "unchanged");
      if (!automatic && !confirm("Back up " + game.name + ", including its private messages, map and restore points?")) return status("cancelled");
      const campaignId = link.campaignId ?? crypto.randomUUID();
      const bytes = await encodeBrowserBackup(capture,campaignId,link.revisionId ?? null,gameVersion);
      const sha = await digest(bytes);
      const requestId = link.pending === sha ? link.requestId : crypto.randomUUID();
      if (await digest(encode(await storage.captureBrowserBackup(id))) !== content || localStorage.getItem(linkKey) !== previous)
        return status("selection_changed");
      fence();
      const pending = JSON.stringify({...link,campaignId,pending:sha,requestId});
      localStorage.setItem(linkKey,pending);
      const response = await send("backup/" + requestId,bytes,account);
      fence();
      if (response.phase !== "uploaded") return response;
      const {revisionId,outcome} = response.value;
      requireValid(uuid(revisionId) && ["advanced","conflict"].includes(outcome));
      if (localStorage.getItem(linkKey) === pending)
        localStorage.setItem(linkKey, JSON.stringify({campaignId,revisionId,content,conflict:outcome==="conflict"}));
      return status(outcome);
    }
    busy = true;
    try {
      // Hold the lock through history and the receipt so another tab can't
      // decide from a revision list it fetched before the current upload.
      const locks = globalThis.navigator?.locks;
      if (!locks?.request) return await transfer();
      const lockKey = action === "restore" ? "ef:portable:restore" : "ef:portable:save:" + id;
      return await locks.request(lockKey, {ifAvailable:true}, lock => lock ? transfer() : status("busy"));
    } catch (error) {
      if (["CLOUD_CREDENTIAL_FIELD","INVALID_CLOUD_KEY"].includes(error.code)) return status("invalid_save");
      return status(["too_large","session_changed","invalid_save"].includes(error.message) ? error.message : "unavailable");
    } finally { busy = false; }
  }
  return {
    list, stop, save:id=>perform("save",id), restore:id=>perform("restore",id),
    async status() {
      if (mode && mode.account !== controller.getSnapshot()) stop();
      return {phase:"status",id:mode?.id ?? null,lastBackup};
    },
    automatic(id) {
      const account = controller.getSnapshot();
      if (account.phase !== "verified" || !account.presentationEpoch) return status("sign_in_required");
      if (!confirm("Back up this game and its private messages every five minutes while this tab is open?")) return status("cancelled");
      if (controller.getSnapshot() !== account) return status("session_changed");
      stop();
      const consent = { id, account };
      mode = consent;
      timer = setInterval(async () => {
        if (mode !== consent) return;
        if (controller.getSnapshot() !== account) { stop(); return; }
        if (busy) return;
        const result = await perform("save",id,consent);
        if (mode !== consent || result.phase === "busy") return;
        if (!["advanced","unchanged"].includes(result.phase)) stop();
        lastBackup = result.phase;
      },300000);
      return status("enabled");
    }
  };
}
