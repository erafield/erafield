/*! Open Historia - archive operations within canonical publication. */
// No browser dependencies. A journal carries the accepted plan, never a new
// interpretation of an older snapshot. Append keeps the current archive's
// retained entries; undo is conditional on the precise archive read.
import { runtimeAssetEtag, isRuntimeAssetEtag, assertRuntimeAssetIfMatch, RuntimeAssetVersionConflictError } from "./runtimeAssetEtags.js";
import { restorePointsWithin } from "./restorePointBudget.js";
import { validateCanonicalTurnSourceIfMatch } from "./canonicalTurnSourceIfMatch.js";

const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const fail = message => { throw new Error(message); };
const round = value => Number(value || 1);
const sameCampaign = (snapshot, gameId) => !String(snapshot.campaignId ?? "").trim() || String(snapshot.campaignId).trim() === gameId;
const assets = ["actions", "chat", "events", "game", "colors", "world"];
const auxKeys = ["intercepts", "flags", "advisor"];
const exactKeys = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => own(value,key));
const validAsset = (key, value) => ["actions","chat","events","advisor"].includes(key) ? Array.isArray(value) : object(value);
const validState = state => object(state) && assets.every(key => validAsset(key, state[key]));

export const archiveSourceTag = list => runtimeAssetEtag(list);
export const archiveBeforeRound = (list, current) => list.filter(entry => !Number.isFinite(Number(entry?.round)) || Number(entry.round) < current);

// Multi-turn undo must check EVERY intervening restore point, not just the
// selected one: a shared turn or gap cannot be bypassed via a deeper index.
export const restorePrefixProblem = (list, { round: current, campaignId = "", index = 0 } = {}) => {
  if (!Number.isSafeInteger(index) || index < 0 || !Array.isArray(list) || !list[index]) return "missing";
  for (let i=0;i<=index;i++) {
    const snap = list[i];
    if (!object(snap)) return "missing";
    if (snap.shared === true) return "shared";
    if (campaignId && !sameCampaign(snap,campaignId)) return "missing";
    if (Number.isFinite(Number(snap.round)) && Number.isFinite(Number(current)) && Number(snap.round) !== round(current)-1-i) return "missing";
  }
  return "";
};

// Normal canonical requests retain their existing limit. The larger route
// permits exactly one restore point, NOT a larger canonical document bundle.
export const assertExtendedTurnSize = payload => {
  if (!object(payload) || !object(payload.restorePoint)) fail("A restore-point turn needs an archive operation.");
  const { restorePoint, auxiliary, ...canonical } = payload;
  const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const canonicalBytes = bytes(canonical);
  if (canonicalBytes > 64*1024*1024) fail("Canonical turn exceeds 64 MiB.");
  for (const entry of Object.values(auxiliary ?? {})) {
    if (entry?.value !== undefined && bytes(entry.value) > 64*1024*1024) fail("Turn auxiliary document exceeds 64 MiB.");
  }
  const restoreBytes = bytes(restorePoint);
  if (restoreBytes > 448*1024*1024 || canonicalBytes + restoreBytes + bytes(auxiliary ?? {}) > 512*1024*1024) fail("Restore-point operation exceeds its request budget.");
};

export const assertRestoreTransactionSource = payload => {
  if (payload?.restorePoint === undefined && payload?.auxiliary === undefined && payload?.archiveIfMatch === undefined) return;
  if (payload.archiveIfMatch !== undefined && (!isRuntimeAssetEtag(payload.archiveIfMatch) || payload.restorePoint !== undefined || payload.auxiliary !== undefined)) fail("Invalid read-only archive precondition.");
  if (!String(payload.expectedGameId ?? "").trim() || !validateCanonicalTurnSourceIfMatch(payload.ifMatch)) fail("Archive publication requires a complete originating campaign source.");
};

export const prepareTurnRestoreTransaction = (payload, { gameId, currentGame, archive, readStored }) => {
  const operation = payload.restorePoint;
  const auxiliary = payload.auxiliary;
  assertRestoreTransactionSource(payload);
  if (payload.archiveIfMatch !== undefined) {
    if (!Array.isArray(archive)) fail("Invalid restore-point archive.");
    if (payload.archiveIfMatch !== archiveSourceTag(archive)) throw new RuntimeAssetVersionConflictError("restore-point archive");
    return null;
  }
  if (operation === undefined && auxiliary === undefined) return null;
  if (!gameId || payload.expectedGameId !== gameId) fail("Archive publication belongs to a different campaign.");
  if (!object(operation) || !Array.isArray(archive)) fail("Invalid restore-point operation.");
  const currentRound = round(currentGame?.round);
  const currentDate = currentGame?.gameDate || currentGame?.startDate || "";
  const visible = archiveBeforeRound(archive,currentRound);
  let next;
  if (operation.kind === "append") {
    if (!exactKeys(operation,["kind","snapshot"])) fail("Invalid restore-point append.");
    const snap=operation.snapshot;
    if (!object(snap) || typeof snap.id !== "string" || !snap.id.trim() || snap.campaignId !== gameId
      || snap.round !== currentRound || snap.fromDate !== currentDate || snap.toDate !== payload.game.gameDate
      || typeof snap.capturedAt !== "string" || !snap.capturedAt || !validState(snap.state)
      || round(snap.state.game.round) !== currentRound || (snap.state.game.gameDate || snap.state.game.startDate || "") !== currentDate
      || round(payload.game.round) !== currentRound+1 || archive.some(entry=>entry?.id===snap.id)) fail("Restore point does not belong to this turn.");
    next=restorePointsWithin([snap,...visible]);
  } else if (operation.kind === "undo" || operation.kind === "intervene") {
    const replay = operation.kind === "intervene";
    const keys = ["kind","snapshotId","index","ifMatch", ...(replay ? ["snapshot"] : [])];
    if (!exactKeys(operation,keys) || !isRuntimeAssetEtag(operation.ifMatch) || (replay && operation.index !== 0)) fail("Invalid restore-point replacement.");
    if (operation.ifMatch !== archiveSourceTag(archive)) throw new RuntimeAssetVersionConflictError("restore-point archive");
    const problem=restorePrefixProblem(visible,{round:currentRound,campaignId:gameId,index:operation.index});
    if (problem) fail(problem === "shared" ? "A shared round cannot be undone alone." : "Restore point is no longer available.");
    const snap=visible[operation.index];
    if (typeof operation.snapshotId !== "string" || !operation.snapshotId || snap.id!==operation.snapshotId
      || !validState(snap.state)) fail("Restored generation does not match the selected point.");
    if (!replay) {
      if (round(payload.game.round)!==round(snap.state.game.round) || payload.game.gameDate!==snap.state.game.gameDate) fail("Restored generation does not match the selected point.");
      next=visible.slice(operation.index+1);
    } else {
      const replacement = operation.snapshot;
      if (!object(replacement) || typeof replacement.id !== "string" || !replacement.id.trim()
        || replacement.campaignId !== gameId || replacement.shared === true
        || replacement.round !== currentRound-1 || replacement.fromDate !== snap.state.game.gameDate
        || replacement.toDate !== payload.game.gameDate || typeof replacement.capturedAt !== "string" || !replacement.capturedAt
        || !validState(replacement.state) || round(replacement.state.game.round) !== currentRound-1
        || replacement.state.game.gameDate !== snap.state.game.gameDate || round(payload.game.round) !== currentRound
        || archive.some(entry=>entry?.id===replacement.id)) fail("Invalid intervention restore point.");
      next=restorePointsWithin([replacement,...visible.slice(1)]);
    }
  } else fail("Unknown restore-point operation.");
  if (operation.kind !== "append" && (!object(auxiliary) || !auxKeys.every(key=>own(auxiliary,key)))) fail("Restore requires source preconditions for intercepts, flags and advisor.");
  const acceptedAux={};
  if (auxiliary !== undefined) {
    if (!object(auxiliary) || Object.keys(auxiliary).length===0 || Object.keys(auxiliary).some(key=>!auxKeys.includes(key))) fail("Invalid turn auxiliary documents.");
    for (const [key,entry] of Object.entries(auxiliary)) {
      const writes = own(entry ?? {}, "value");
      if (!exactKeys(entry,writes?["ifMatch","value"]:["ifMatch"]) || !isRuntimeAssetEtag(entry.ifMatch) || (writes && !validAsset(key,entry.value))) fail("Invalid auxiliary source or value: "+key);
      assertRuntimeAssetIfMatch(key,entry.ifMatch,readStored(key));
      if (writes) acceptedAux[key]=entry.value;
    }
  }
  return { archive:next, auxiliary:acceptedAux, receipt:{kind:operation.kind, snapshotId:operation.snapshot?.id ?? operation.snapshotId, remaining:next.length} };
};

export const validateJournalAuxiliary = auxiliary => {
  if (!object(auxiliary) || Object.keys(auxiliary).some(key=>!auxKeys.includes(key)||!validAsset(key,auxiliary[key]))) fail("Invalid accepted journal auxiliary documents.");
};
