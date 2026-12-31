/*! Open Historia — unit orders & deployment controller © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared troop interaction state + mutations.
//
// Holds the current unit list in memory (read once, then refreshed from each
// oh:world-updated / oh:game-updated event a write dispatches, so AI-spawned
// and moved units appear; there is no poll) and applies player mutations
// immediately for snappy feedback, persisting them to world.json. A tiny
// pub/sub lets the map layer, the selection popup and the Forces panel
// re-render on change.
//
// War Fronts admits recruits, wings and fleets through their native services.
// Pending map requests are retained for scenarios that disable War Fronts.

import {
  readWorldState,
  readWorldStateView,
  mutateWorldState,
  readGameData,
  readActionsState,
  mutatePlayerActionsState,
  mutateUnitOrderState,
  clearStaleUnitMotion,
  normalizeUnitEntry,
  recenterPatrolOrders,
  UNIT_TYPES,
  UNIT_STATUSES,
} from "../../runtime/gameState.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { wingTrainingUntil } from "../../runtime/fronts/airReadiness.js";
import { fittingUntilDate } from "../../runtime/naval/fleetRegistry.js";
import { activeWars } from "../../runtime/gameFeatures.js";
import { wrapLng } from "../../runtime/unitMotion.js";
import { normalizeUnitTypes, unitTypeOf, mayFieldUnitType } from "../../runtime/unitTypes.js";
import { TURN_RUNNING_NOTE, isSimulationBusy, beginSimulation, endSimulation } from "../AI/simulationStatus.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { actorOwnerResolver } from "../../runtime/playerControlOwnership.js";
import { buildOwnerAliasMap, createOwnerResolver, ownerIdentityKey } from "../../runtime/ownerNames.js";
import { removeOrderFrom } from "../../runtime/actionEdit.js";
import { inSharedGame, isSharedMultiplayerSession, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { ORDER_MAX_CHARS } from "../../multiplayer/game/messages.js";

// A turn reads world.json when it starts and writes it back whole when it
// lands, so a unit placed, disbanded or moved in between would be undone
// without a word. While one runs (or waits to be retried) the map's unit
// changes are refused, and the Forces panel and the unit card say why.
// Requested orders are not: they go to the queue, which the turn reads again
// before it writes it (runtime/turnCommit.js).
export const unitsLocked = () => {
  if (!isSimulationBusy()) return false;
  console.warn("[units] a turn is running; the change was not made.");
  return true;
};

let units = [];
// Standing orders the ENGINE is advancing (world.pendingUnitOrders).
let pendingOrders = [];
let playerCode = "";
let actorGame = null;
let campaignEpoch = 0;
let worldAdopted = false;
// Read-side alias projection of the adopted world; not a new ownership store.
let unitOwnerAliases = new Map();
let resolveUnitOwner = createOwnerResolver(unitOwnerAliases);
const adoptUnitOwnerAliases = world => {
  const next = buildOwnerAliasMap(world?.polityOverrides);
  if (next.size === unitOwnerAliases.size && [...next].every(([key, owner]) => unitOwnerAliases.get(key) === owner)) return false;
  unitOwnerAliases = next;
  resolveUnitOwner = createOwnerResolver(next);
  return true;
};
let round = 1;
let gameDate = "";
let allowedUnitTypes = null; // null = all types allowed; else the scenario's whitelist
// The scenario's own unit types (world.unitTypes, runtime/unitTypes.js): what the Forces panel and the unit card call a
// unit of one, and the mark they show it with.
let unitTypes = [];
let interactionMode = { kind: "idle" }; // idle | deploy | admin-place
let syncRefCount = 0;
let syncInstalled = false;
let bootstrapPromise = null;
let busy = false; // suppress external adoption mid-commit

const listeners = new Set();
const emit = () => {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch (error) {
      console.error("units listener failed:", error);
    }
  }
};

export const subscribeUnits = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// Visual override for the staged event reveal (see time.jsx): while a turn's
// events are being revealed one by one, the map shows the units as of the last
// revealed event rather than the final post-jump list. null = live state.
//
// The standing orders of that same moment ride with them. The map draws a
// patrol's ring and a march's heading line from the orders, and the saved ones
// belong to another moment — the pre-jump world while a skip streams its events,
// the finished turn while a past one is replayed — so a patrolling unit moved
// off to its new station while its ring stayed at the old one.
let unitsOverride = null;
let ordersOverride = null;
export const setUnitsOverride = (list, orders = null) => {
  unitsOverride = Array.isArray(list) ? list : null;
  ordersOverride = unitsOverride && Array.isArray(orders) ? orders : null;
  emit();
};

export const getUnits = () => unitsOverride ?? units;
export const getUnitById = (id) => (unitsOverride ?? units).find((unit) => unit.id === id) ?? null;
// Standing orders the ENGINE is advancing — a move still under way, or a patrol
// working its station. Read by the map (heading lines and station rings) and by
// the unit popup, which turns them into "en route to ..., about N km to go".
export const getPendingUnitOrders = () => ordersOverride ?? pendingOrders;
export const getUnitOrder = (unitId) =>
  (ordersOverride ?? pendingOrders).find((order) => order.unitId === unitId) ?? null;
export const getPlayerCode = () => playerCode;
export const unitReadyOn = (unit,date=gameDate) => {
  if (!activeWars().battlefields) return null;
  if (unit?.type==="air") return wingTrainingUntil(unit,date);
  const until=unit?.frontService?.readyOn;
  if (until && (diffGameDays(date,until)??1)>0) return until;
  return unit?.type==="naval" ? fittingUntilDate(unit,date) : null;
};
const matchesUnitActor = (unit, actor, resolve) => {
  const owner = ownerIdentityKey(resolve(unit?.ownerCode));
  return Boolean(owner) && owner === ownerIdentityKey(resolve(actor));
};
// Same canonical comparison as the mutation fence; only classifies admitted rows.
export const partitionUnitOwnership = (rows, actor, resolve) => {
  const myUnits = [], otherUnits = [];
  for (const unit of rows) (matchesUnitActor(unit, actor, resolve) ? myUnits : otherUnits).push(unit);
  return { myUnits, otherUnits };
};
export const getUnitOwnershipView = () => partitionUnitOwnership(actorGame && worldAdopted ? getUnits() : [], playerCode, resolveUnitOwner);
export const getUnitOwnerCode = unit => resolveUnitOwner(unit?.ownerCode);
export const getUnitOwnerKey = unit => ownerIdentityKey(getUnitOwnerCode(unit));
export const warRoomManaged = unit => activeWars().battlefields && Boolean(unit?.committedTo || unit?.frontService?.kind === "wing");
export const pendingPlayerFormation = unit => unit?.status==="pending" && unit?.source==="player";
// Capture the exact admitted row and its campaign/actor clock; no writer can
// reinterpret a selected ID against a later campaign or historical reveal.
export const unitAdminContextKey = () => JSON.stringify([campaignEpoch,getLibraryState()?.activeGameId,playerCode,actorGame?.playerControl?.revision??0,round,gameDate]);
export const unitAdminReadOnly = () => !actorGame || !worldAdopted || unitsOverride!==null || isSharedMultiplayerSession();
// Normalization supplies missing legacy timestamps on read. A timestamp-only
// touch is not a semantic edit and must not make legacy formations uneditable.
const unitSnapshot = unit => JSON.stringify(Object.fromEntries(Object.keys(unit??{}).filter(key=>key!=="createdAt"&&key!=="updatedAt").sort().map(key=>[key,unit[key]])));
export const captureUnitAdminTarget = unit => {
  if (unitAdminReadOnly() || warRoomManaged(unit) || pendingPlayerFormation(unit) || !unit?.id || units.filter(row=>row.id===unit.id).length!==1 || unitSnapshot(units.find(row=>row.id===unit.id))!==unitSnapshot(unit)) return null;
  try {return {id:unit.id,context:unitAdminContextKey(),snapshot:unitSnapshot(unit),writeOptions:currentActorOptions()};} catch {return null;}
};
export const unitAdminTargetCurrent = target => Boolean(target && !unitAdminReadOnly() && target.context===unitAdminContextKey() && units.filter(row=>row.id===target.id).length===1 && !warRoomManaged(units.find(row=>row.id===target.id)) && !pendingPlayerFormation(units.find(row=>row.id===target.id)) && unitSnapshot(units.find(row=>row.id===target.id))===target.snapshot);
// The scenario's allowed deployable troop types, or null when unrestricted.
// The scenario's allowed types, less what its wars are fought without (the Wars feature: no air units, no navies).
// null when every type is allowed.
const effectiveAllowedUnitTypes = () => {
  const wars = activeWars();
  if (wars.air && wars.navies) return allowedUnitTypes;
  return (allowedUnitTypes ?? UNIT_TYPES).filter((type) => (wars.air || type !== "air") && (wars.navies || type !== "naval"));
};
export const getAllowedUnitTypes = () => effectiveAllowedUnitTypes();
// The scenario's own unit types, and the one a unit is of (null for an ordinary unit).
export const getUnitTypes = () => unitTypes;
export const getUnitTypeOf = (unit) => unitTypeOf(unitTypes, unit);
// Whether `type` may be deployed under `allowed` (null or empty: any type).
export const isDeployableType = (type, allowed) =>
  !Array.isArray(allowed) || allowed.length === 0 || allowed.includes(String(type ?? "").trim().toLowerCase());
export const getInteractionMode = () => interactionMode;
export const setInteractionMode = (next) => {
  interactionMode = next && next.kind ? next : { kind: "idle" };
  emit();
};
export const clearInteractionMode = () => setInteractionMode({ kind: "idle" });

// A placement armed in one save belongs to that save: left armed, the first
// click on the next map deployed the other save's unit there — an air wing in
// 1200 AD — past that scenario's allowed types.
const onActiveGameChanged = () => {
  campaignEpoch+=1;
  actorGame=null;playerCode="";worldAdopted=false;
  units=[];pendingOrders=[];unitTypes=[];allowedUnitTypes=null;
  unitsOverride=null;ordersOverride=null;
  adoptUnitOwnerAliases(null);
  // Even an idle mode must get a new identity: an in-flight failed map click
  // must not re-arm the previous campaign after the switch.
  clearInteractionMode();
  if(syncRefCount>0 && !busy) void bootstrap();
};
if (typeof window !== "undefined") {
  window.addEventListener("oh:active-game-changed", onActiveGameChanged);
}

const sameUnits = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index] || {};
    const right = b[index] || {};
    if (
      left.id !== right.id ||
      left.type !== right.type ||
      left.unitType !== right.unitType ||
      left.ownerCode !== right.ownerCode ||
      left.name !== right.name ||
      left.strength !== right.strength ||
      left.status !== right.status ||
      left.lng !== right.lng ||
      left.lat !== right.lat ||
      left.orderId !== right.orderId ||
      left.composition !== right.composition || left.note !== right.note || left.posture !== right.posture ||
      left.regionId !== right.regionId || left.committedTo !== right.committedTo ||
      left.eventId !== right.eventId || left.updatedAt !== right.updatedAt ||
      unitSnapshot(left) !== unitSnapshot(right)
    ) {
      return false;
    }
  }
  return true;
};

const sameAllowedUnitTypes = (a, b) => {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
};

const sameOrders = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index] || {};
    const right = b[index] || {};
    if (
      left.id !== right.id ||
      left.unitId !== right.unitId ||
      left.kind !== right.kind ||
      left.toLng !== right.toLng ||
      left.toLat !== right.toLat ||
      left.radiusKm !== right.radiusKm ||
      left.untilRound !== right.untilRound
    ) {
      return false;
    }
  }
  return true;
};

const adoptWorld = (world, { notify = true } = {}) => {
  if (!world || typeof world !== "object" || busy) return false;

  const nextUnits = Array.isArray(world.units) ? world.units : [];
  const nextAllowed =
    Array.isArray(world.allowedUnitTypes) && world.allowedUnitTypes.length
      ? world.allowedUnitTypes
      : null;

  const nextOrders = Array.isArray(world.pendingUnitOrders) ? world.pendingUnitOrders : [];
  const nextUnitTypes = normalizeUnitTypes(world.unitTypes);

  const firstWorld = !worldAdopted;
  worldAdopted = true;
  const unitsChanged = !sameUnits(units, nextUnits);
  const typesChanged = !sameAllowedUnitTypes(allowedUnitTypes, nextAllowed);
  const ordersChanged = !sameOrders(pendingOrders, nextOrders);
  const ownTypesChanged = JSON.stringify(unitTypes) !== JSON.stringify(nextUnitTypes);

  if (unitsChanged) units = nextUnits;
  if (typesChanged) allowedUnitTypes = nextAllowed;
  if (ordersChanged) pendingOrders = nextOrders;
  if (ownTypesChanged) unitTypes = nextUnitTypes;

  const aliasesChanged = adoptUnitOwnerAliases(world);
  const changed = firstWorld || unitsChanged || typesChanged || ordersChanged || ownTypesChanged || aliasesChanged;
  if (notify && changed) emit();
  return changed;
};

const adoptGame = (game, { notify = true } = {}) => {
  if (!game || typeof game !== "object" || busy) return false;

  const nextPlayerCode = game.country ?? "";
  const nextRound = game.round ?? 1;
  const nextGameDate = game.gameDate || game.startDate || "";

  const actorChanged = nextPlayerCode !== playerCode ||
    (actorGame?.playerControl?.revision??0)!==(game.playerControl?.revision??0);
  const changed = !actorGame || actorChanged || nextRound !== round || nextGameDate !== gameDate;

  if (actorGame && changed) interactionMode={kind:"idle"};
  actorGame=game;
  playerCode = nextPlayerCode;
  round = nextRound;
  gameDate = nextGameDate;

  if (notify && changed) emit();
  return changed;
};

// Once per session, on the first sync: clear the stale "moving" status that older
// saves carry on units nothing is actually moving. See clearStaleUnitMotion for
// what produced them and why a unit under a queued order is left alone. Written
// back rather than merely displayed, so the save stops lying about it too.
//
// Not on a page playing a shared game: the world is the host's, and it is
// repaired when its host plays it alone (a guest's view holds only its own
// queue, so every other player's unit under orders would read as stale). The
// write went nowhere and was answered "saved" (the review of 2026-11-18, door
// 3). Not marked done, so the page's own game is repaired once it is back.
let motionRepaired = false;
const repairStaleUnitMotion = async () => {
  if (motionRepaired || inSharedGame()) return;
  motionRepaired = true;
  busy = true;
  const epoch=campaignEpoch;
  try {
    const options=currentActorOptions();
    const saved=await mutateWorldState(async world=>{
      const actions=await readActionsState({force:true});
      const queuedUnitIds=actions.map(action=>action?.unitRevert?.unitId).filter(Boolean);
      const repaired=clearStaleUnitMotion(world,{queuedUnitIds});
      return repaired===world?null:repaired;
    },options);
    if (!saved || epoch!==campaignEpoch) return;
    units = saved.units ?? [];
    adoptUnitOwnerAliases(saved);
    emit();
  } catch (error) {
    console.error("Failed to clear stale unit motion:", error);
  } finally {
    busy = false;
    if(epoch!==campaignEpoch && syncRefCount>0) void bootstrap();
  }
};

const bootstrap = async () => {
  if (bootstrapPromise) return bootstrapPromise;

  const epoch=campaignEpoch;
  bootstrapPromise = Promise.all([
    // Read-only normalized view is cached/stable and does NOT force a network
    // round-trip or build a fresh mutable world every five seconds.
    readWorldStateView({ force: false }),
    readGameData({ force: false }),
  ])
    .then(([world, game]) => {
      if(epoch!==campaignEpoch) return;
      const unitsChanged = adoptWorld(world, { notify: false });
      const gameChanged = adoptGame(game, { notify: false });
      if (unitsChanged || gameChanged) emit();
      void repairStaleUnitMotion();
    })
    .catch((error) => {
      console.error("Failed to bootstrap units:", error);
    })
    .finally(() => {
      bootstrapPromise = null;
      if(epoch!==campaignEpoch && syncRefCount>0) void bootstrap();
    });

  return bootstrapPromise;
};

// Explicit read-only reload for a stale inspector; unlike bootstrap this does
// not run any maintenance writer or create a new state owner.
export const reloadUnitAdminView = async () => {
  const epoch=campaignEpoch;
  if(busy||isSimulationBusy()||unitsOverride!==null||isSharedMultiplayerSession())return false;
  try{
    const [world,game]=await Promise.all([readWorldState({force:true,strict:true}),readGameData({force:true})]);
    if(epoch!==campaignEpoch||busy||isSimulationBusy()||unitsOverride!==null||isSharedMultiplayerSession())return false;
    adoptWorld(world,{notify:false});adoptGame(game,{notify:false});emit();
    return true;
  }catch(error){console.error("Failed to reload formations:",error);return false;}
};

const onWorldUpdated = (event) => {
  adoptWorld(event?.detail?.world);
};

const onGameUpdated = (event) => {
  adoptGame(event?.detail?.game);
};

const installUnitSync = () => {
  if (syncInstalled || typeof window === "undefined") return;
  syncInstalled = true;
  window.addEventListener("oh:world-updated", onWorldUpdated);
  window.addEventListener("oh:game-updated", onGameUpdated);
};

const uninstallUnitSync = () => {
  if (!syncInstalled || typeof window === "undefined") return;
  syncInstalled = false;
  window.removeEventListener("oh:world-updated", onWorldUpdated);
  window.removeEventListener("oh:game-updated", onGameUpdated);
};

export const startUnitsSync = () => {
  syncRefCount += 1;
  installUnitSync();
  void bootstrap();

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    syncRefCount = Math.max(0, syncRefCount - 1);
    if (syncRefCount === 0) {
      uninstallUnitSync();
      // No map left to take the placement's click.
      if (interactionMode.kind !== "idle") clearInteractionMode();
    }
  };
};

const currentActorOptions = () => playerWriteOptions(actorGame,getLibraryState()?.activeGameId);
const ownsUnit = (unit,game,world) => matchesUnitActor(unit,game?.country,actorOwnerResolver(world));

// Read-modify-write world.units while preserving the rest of world state.
// `orders`, when given, rewrites world.pendingUnitOrders in the same write from
// the new unit list, so a unit and its standing order never disagree on disk.
// Resolves to the saved units, or null when the write failed: the caller must
// know, because an order queued beside a unit that was never saved sends the
// next jump to rule on a formation that is not on the map.
const commit = async (mutator, { orders = null, target = null } = {}) => {
  if (busy || unitsLocked() || unitAdminReadOnly()) return null;
  if (target && !unitAdminTargetCurrent(target)) return null;
  const epoch=campaignEpoch;
  beginSimulation();busy=true;
  try {
    const options=target?.writeOptions ?? currentActorOptions();
    const saved=await mutateWorldState(async world=>{
      if(epoch!==campaignEpoch || options.expectedGameId!==getLibraryState()?.activeGameId || isSharedMultiplayerSession() || unitsOverride!==null) throw new Error("Formation editing context changed.");
      assertActorStamp(options.expectedActor,await readGameData({force:true}));
      if(epoch!==campaignEpoch || options.expectedGameId!==getLibraryState()?.activeGameId) throw new Error("Formation editing context changed.");
      const nextUnits=mutator(world.units??[],world);
      if(!nextUnits) return null;
      const nextOrders=orders?orders(world.pendingUnitOrders??[],nextUnits):null;
      return {...world,units:nextUnits,...(nextOrders?{pendingUnitOrders:nextOrders}:{})};
    },{...options,strictRead:true});
    if(!saved) return null;
    if(epoch===campaignEpoch){
      units=saved.units??[];pendingOrders=saved.pendingUnitOrders??[];adoptUnitOwnerAliases(saved);emit();
    }
    return saved.units??[];
  } catch(error){console.error("Failed to commit units:",error);return null;}
  finally{busy=false;endSimulation();if(epoch!==campaignEpoch && syncRefCount>0)void bootstrap();}
};

// Authoritative editor seam used by Cheats 2.0 / Force Manager. Unlike normal
// player move/deploy/attack functions below, this does NOT queue an Action and
// does not apply movement leashes or AI adjudication. The explicit admin surface
// is allowed to repair the canonical unit record directly while still sharing
// the same normalized world.units persistence path.
export const updateUnitAdmin = async (unitId, patch = {}, target = null) => {
  const id = String(unitId ?? "").trim();
  if (!id || !patch || typeof patch !== "object" || Array.isArray(patch) || (target && target.id!==id)) return null;
  if (unitsLocked() || unitAdminReadOnly()) return null;
  const fields=new Set(["name","type","unitType","strength","status","lng","lat","note"]);
  if(!Object.keys(patch).length || Object.keys(patch).some(key=>!fields.has(key))) return null;
  if(Object.hasOwn(patch,"name") && (typeof patch.name!=="string" || !patch.name.trim())) return null;
  if(Object.hasOwn(patch,"note") && typeof patch.note!=="string") return null;
  if(Object.hasOwn(patch,"strength") && (!Number.isInteger(patch.strength) || patch.strength<0 || patch.strength>100)) return null;
  if(Object.hasOwn(patch,"status") && !UNIT_STATUSES.includes(patch.status)) return null;
  if(Object.hasOwn(patch,"type") && !UNIT_TYPES.includes(patch.type)) return null;
  if(Object.hasOwn(patch,"unitType") && typeof patch.unitType!=="string") return null;
  if(Object.hasOwn(patch,"lng")!==Object.hasOwn(patch,"lat")) return null;
  if(Object.hasOwn(patch,"lng") && (!Number.isFinite(patch.lng) || !Number.isFinite(patch.lat) || patch.lat<-90 || patch.lat>90 || (wrapLng(patch.lng)===0 && patch.lat===0))) return null;
  const moved = Object.prototype.hasOwnProperty.call(patch, "lng") || Object.prototype.hasOwnProperty.call(patch, "lat");
  // A patrolling unit placed somewhere else takes its station with it
  // (recenterPatrolOrders): the ring follows it, and the next turn's patrol step
  // works the new station instead of pulling the unit back to the old one. Same
  // write as the unit, so the two never disagree on disk.
  const orders = moved
    ? (list, nextUnits) => {
      const unit = nextUnits.find((entry) => entry.id === id);
      return unit ? recenterPatrolOrders(list, id, unit.lng, unit.lat) : list;
    }
    : null;

  const saved = await commit((list,world) => {
    const matches=list.filter(unit=>unit.id===id);
    if(matches.length!==1 || (target && unitSnapshot(matches[0])!==target.snapshot)) throw new Error("The selected formation changed or disappeared. Reload the inspector.");
    const live=matches[0];
    if (warRoomManaged(live)) throw new Error("Manage this formation in the War Room.");
    // Pending player deployment and its Action are a paired intent. Editing the
    // formation alone would change or bypass the request that is still queued.
    if(pendingPlayerFormation(live) || (patch.status==="pending" && live.status!=="pending")) throw new Error("Pending deployments must be resolved through their queued order.");
    const nextType=patch.type??live.type,nextCustom=patch.unitType??live.unitType??"";
    if (activeWars().battlefields && nextType!==live.type && [nextType,live.type].some(t=>t==="naval"||t==="air"))
      throw new Error("Create a formation in the correct service instead.");
    if(nextType!==live.type || nextCustom!==(live.unitType??"")){
      const allowed=world.allowedUnitTypes, featureAllowed=effectiveAllowedUnitTypes();
      if((Array.isArray(allowed)&&allowed.length&&!allowed.includes(nextType)) || (Array.isArray(featureAllowed)&&!featureAllowed.includes(nextType))) throw new Error(UNIT_TYPE_NOT_ALLOWED);
      if(nextCustom){
        const custom=normalizeUnitTypes(world.unitTypes).find(type=>type.id===nextCustom);
        if(!custom || custom.base!==nextType || !mayFieldUnitType(custom,actorOwnerResolver(world)(live.ownerCode))) throw new Error(UNIT_TYPE_NOT_ALLOWED);
      }
    }
    return list.map((unit, index) => {
      if (unit.id !== id) return unit;

      const next = normalizeUnitEntry({
        ...unit,
        ...(Object.prototype.hasOwnProperty.call(patch, "name") ? { name: patch.name } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "type") ? { type: patch.type } : {}),
        // (One of the scenario's own unit types by its id, or "" for none: runtime/unitTypes.js.)
        ...(Object.prototype.hasOwnProperty.call(patch, "unitType") ? { unitType: patch.unitType } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "strength") ? { strength: patch.strength } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "status") ? { status: patch.status } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "lng") ? { lng: patch.lng } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "lat") ? { lat: patch.lat } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, "note") ? { note: patch.note } : {}),
        id: unit.id,
        ownerCode: unit.ownerCode,
        source: unit.source,
        orderId: unit.orderId,
        createdAt: unit.createdAt,
        updatedAt: new Date().toISOString(),
      }, index);

      if(!next) throw new Error("Invalid formation repair.");
      return next;
    });},
    { orders,target },
  );

  return saved ? saved.find((unit) => unit.id === id) ?? null : null;
};

// Authoritative map-placement seam for Cheats 2.0. This is deliberately NOT a
// normal move order: no movement leash, no status mutation, no queued player
// Action, and no AI permission step. It only changes the selected canonical
// unit's coordinates while preserving its identity, owner, strength and status.
export const placeUnitAdmin = async (unitId, lng, lat, target = null) => {
  const id = String(unitId ?? "").trim();
  if(lng==null || lat==null || !String(lng).trim() || !String(lat).trim()) return null;
  const nextLng = wrapLng(Number(lng));
  const nextLat = Number(lat);
  if (!id || !Number.isFinite(nextLng) || !Number.isFinite(nextLat)) return null;
  if (nextLat < -90 || nextLat > 90) return null;
  if (!units.some((unit) => unit.id === id)) return null;
  return updateUnitAdmin(id, { lng: nextLng, lat: nextLat }, target);
};

// What the player is told when an order could not be written: the map and the
// AI's picture of the war would drift apart without a word.
export const ORDER_NOT_SAVED = "The order could not be saved; the next time skip would not see it. Try again.";
export const UNIT_TYPE_NOT_ALLOWED = "This scenario does not allow that kind of unit.";
// The Force Manager's edits are not orders, so the next skip is not involved.
export const UNIT_NOT_SAVED = "The unit could not be saved. Try again.";

// unitRevert records how to undo the order if the player deletes the queued
// action before the next jump (#368): without it, a manual move stayed on the
// map while the AI was never told about it.
const orderAction = (text, unitRevert = null) => ({
  kind: "action",
  source: "order",
  status: "planned",
  text,
  title: text.length > 60 ? `${text.slice(0, 57)}...` : text,
  ...(unitRevert ? { unitRevert } : {}),
});

// A stated intent changes only the queue and can still be submitted while
// a turn runs; it carries the issuing actor's epoch into storage.
const queueOrder = async (text, options) => {
  try {
    return Boolean(await mutatePlayerActionsState(actions=>[...actions,orderAction(text)],options));
  } catch(error) {
    console.error("Failed to queue order:",error);
    return false;
  }
};

// Immediate map effects and the associated Action must be one transaction.
// Never compensate by overwriting a previous queue snapshot.
const commitWithActions = async (change,options=null) => {
  if (unitsLocked()) return null;
  try { options??=currentActorOptions(); } catch(error) { console.error("Failed to identify order actor:",error); return null; }
  const epoch=campaignEpoch;
  beginSimulation();
  busy=true;
  try {
    const saved=await mutateUnitOrderState(change,options);
    if (!saved) return null;
    if(epoch===campaignEpoch){
      units=saved.world.units??[];
      pendingOrders=saved.world.pendingUnitOrders??[];
      worldAdopted=true;
      adoptUnitOwnerAliases(saved.world);
      emit();
    }
    return saved;
  } catch(error) {
    console.error("Failed to commit unit order:",error);
    return null;
  } finally {busy=false;endSimulation();if(epoch!==campaignEpoch && syncRefCount>0)void bootstrap();}
};

const revertedUnitWorld = (world,revert) => {
  const unitId=String(revert?.unitId??"").trim();
  if (!unitId) throw new Error("Missing unit identity.");
  const list=world.units??[];
  let next;
  if (revert.remove) next=list.filter(u=>u.id!==unitId);
  else if (revert.restore) {
    const restore=revert.restore;
    const unit={...restore,id:unitId,...(restore.orderId?{orderId:"",posture:"",...(restore.status==="moving"?{status:"idle"}:{})}:{})};
    next=list.some(u=>u.id===unitId)?list:[...list,unit];
  } else next=list.map(u=>u.id!==unitId?u:{
    ...u,
    ...(Number.isFinite(revert.lng)&&Number.isFinite(revert.lat)?{lng:revert.lng,lat:revert.lat}:{}),
    ...(revert.status?{status:revert.status}:{}),
    ...(revert.pendingOrderId?{orderId:""}:{}),
    updatedAt:new Date().toISOString(),
  });
  return {...world,units:next,pendingUnitOrders:(world.pendingUnitOrders??[]).filter(order=>order.id!==revert.pendingOrderId)};
};

// The panel withdraws by stored ID, not a stale revert object. The stored
// order and its physical effect disappear together, or neither does.
export const withdrawUnitOrder = async (id,options) => commitWithActions(({actions,world,game})=>{
  const taken=removeOrderFrom(actions,id);
  if (!taken.next || !taken.removed?.unitRevert || (taken.removed.status??"planned")!=="planned") return null;
  const revert=taken.removed.unitRevert;
  const live=world.units.find(unit=>unit.id===revert.unitId);
  if ((live&&!ownsUnit(live,game,world)) || (revert.restore&&!ownsUnit(revert.restore,game,world))) throw new Error("Unit order belongs to another government.");
  if (!live&&!revert.restore) throw new Error("Queued unit no longer exists.");
  if (live&&revert.restore) throw new Error("Unit identity already exists.");
  if (revert.pendingOrderId && (world.pendingUnitOrders??[]).some(order=>order.id===revert.pendingOrderId&&order.unitId!==revert.unitId)) throw new Error("Standing order belongs to another unit.");
  return {actions:taken.next,world:revertedUnitWorld(world,revert)};
},options);

// Retained internal helper: the Actions panel now uses withdrawUnitOrder.
export const revertUnitOrder = async revert => {
  if (!revert?.unitId) return false;
  if (inSharedGame()) return true;
  if (unitsLocked()) return false;
  try {
    const epoch=campaignEpoch;
    const saved=await mutateWorldState(world=>revertedUnitWorld(world,revert),currentActorOptions());
    if (!saved) return false;
    if(epoch===campaignEpoch) adoptWorld(saved);
    return true;
  } catch(error) {console.error("Failed to revert unit order:",error);return false;}
};

// Only report success after the selected service has persisted the deployment.
// Null when a turn is running and nothing was placed.
// A type the scenario does not allow (world.allowedUnitTypes) is refused,
// placing nothing: the Forces panel only offers those, and this holds the rule
// for every other caller too (the advisor's one-click deployments).
export const deployUnit = async ({ type, strength, name, composition, lng, lat }) => {
  // Canonicalize first so e.g. "Infantry" cannot bypass service selection.
  type=String(type??"").trim().toLowerCase();
  if (!UNIT_TYPES.includes(type)) return {ok:false,error:UNIT_TYPE_NOT_ALLOWED};
  // The host applies its own campaign rules in shared games.
  if (inSharedGame()) {
    const answer = await requestFromHost("deploy", {
      type: String(type ?? "").trim().toLowerCase(),
      strength: Math.max(1, Math.min(100, Number(strength) || 100)),
      name: String(name ?? "").trim().slice(0, 80),
      composition: String(composition ?? "").trim().slice(0, 200),
      lng: wrapLng(Number(lng)),
      lat: Number(lat),
    });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  if (unitsLocked()) return null;
  if (!playerCode) await bootstrap();
  const allowed=effectiveAllowedUnitTypes();
  if (allowed && !allowed.includes(type)) return { ok: false, error: UNIT_TYPE_NOT_ALLOWED };
  const native=activeWars().battlefields;
  if (native && (type==="naval" || type==="air")) {
    if (!actorGame || !playerCode || unitsOverride !== null || isSharedMultiplayerSession()) return {ok:false,error:ORDER_NOT_SAVED};
    const epoch=campaignEpoch;
    try {
      const expected=currentActorOptions(), expectedDate=actorGame.gameDate||actorGame.startDate;
      const [{sendCommission},{warRoomChart},{frontWorldReaders}]=await Promise.all([
        import("../../runtime/warRoomWrites.js"),import("../AI/gameplayLazy.js"),import("../AI/frontTurn.js")
      ]);
      await sendCommission({id:(type==="air"?"wing-":"fleet-")+crypto.randomUUID(),type,name,composition,lng,lat},{
        ...expected,expectedDate,readChart:warRoomChart,strengthOf:(world,country)=>frontWorldReaders(world).strengthOf(country),
        turnRunning:()=>epoch!==campaignEpoch || isSimulationBusy() || Boolean(unitsOverride) || isSharedMultiplayerSession()
      });
      return type==="air"?{ok:true,training:true}:{ok:true,fitting:true};
    } catch (error) {return {ok:false,error:error?.message||ORDER_NOT_SAVED};}
  }
  // A local army uses the same training, funding and location rules as the
  // War Room. Never queue a second text action for this deployment.
  if (native) {
    if (!actorGame || !playerCode || unitsOverride !== null || isSharedMultiplayerSession()) return {ok:false,error:ORDER_NOT_SAVED};
    const epoch=campaignEpoch;
    try {
      const expected=currentActorOptions(), expectedDate=actorGame.gameDate||actorGame.startDate;
      const [{sendRecruitment},{raiseDivision},{divisionName}] = await Promise.all([
        import("../../runtime/warRoomWrites.js"),import("../AI/gameplayLazy.js"),import("../../runtime/fronts/recruitment.js")
      ]);
      if(epoch!==campaignEpoch || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90)
        return {ok:false,error:ORDER_NOT_SAVED};
      const chosen=divisionName(name);
      await sendRecruitment({base:type,specialty:"line",support:"none",count:1,names:chosen?[chosen]:[],point:[lng,lat]},{
        ...expected,expectedDate,raise:raiseDivision,
        turnRunning:()=>epoch!==campaignEpoch || isSimulationBusy() || Boolean(unitsOverride) || isSharedMultiplayerSession()
      });
      return {ok:true,training:true};
    } catch (error) {return {ok:false,error:error?.message||ORDER_NOT_SAVED};}
  }
  // War Fronts disabled. Deploy as PENDING (rendered translucent): the player states an intent, and the
  // AI confirms, relocates or rejects it on the next time-jump.
  // Built outside the commit so the queued order can reference its id.
  const unit = normalizeUnitEntry({
    type,
    strength,
    name,
    composition,
    lng,
    lat,
    ownerCode: playerCode || "PLAYER",
    source: "player",
    status: "pending",
  });
  if (!unit) return { ok: false, error: ORDER_NOT_SAVED };
  // The scenario's allowed types (no air wing in 1200), whoever asks: the
  // Forces panel offers only those, but the advisor names its own.
  const allowedNow = effectiveAllowedUnitTypes();
  if (allowedNow && !allowedNow.includes(unit.type)) return { ok: false, error: UNIT_TYPE_NOT_ALLOWED };
  // i18n-ignore: the order as the model reads it.
  const text =
    `Deploy request: ${name || type} (${type}, strength ${strength}% of establishment` +
    `${composition ? `, ${composition}` : ""}, owner ${playerCode || "PLAYER"}) at ` +
    `lat ${unit.lat.toFixed(2)}, lng ${unit.lng.toFixed(2)}. Currently pending — confirm it into the order of battle, ` +
    `reposition it, or reject it as the front and logistics allow.`;
  const saved = await commitWithActions(({actions,world,game})=>{
    if (activeWars().battlefields || !ownsUnit(unit,game,world)) throw new Error("Deployment actor changed.");
    if (!isDeployableType(unit.type,world.allowedUnitTypes)) throw new Error(UNIT_TYPE_NOT_ALLOWED);
    return {actions:[...actions,orderAction(text,{unitId:unit.id,remove:true})],world:{...world,units:[...world.units,unit]}};
  });
  return saved ? { ok: true } : { ok: false, error: ORDER_NOT_SAVED };
};

// ---- beta system: stated intent ------------------------------------------

// The player asks for something to be done with a formation, in their own words.
// This is intent, not control: it queues an ordinary action for the AI to weigh
// against the front, the era and everyone else's plans on the next jump — the
// same treatment every other action they plan gets. Nothing on the map moves now.
// Resolves to { ok: true } once the order is written, else { ok: false, error }:
// in a shared game the host's own reason ("At most 12 orders a round."), which
// the card shows where the player asked. It kept only whether, and the card
// said the order could not be saved whatever the host had answered (the gap
// audit of 2026-11-18), as deployUnit and disbandUnit already said why.
// i18n-ignore: the order as the model reads it.
const unitOrderWording = (unit, request) => `Orders requested for ${unit.name} (${unit.type}, owner ${unit.ownerCode}), ` +
  `currently at lat ${unit.lat.toFixed(2)}, lng ${unit.lng.toFixed(2)}: ${request} — ` +
  `carry this out over the coming period as far as the era, terrain, logistics and the wider ` +
  `situation allow, or explain in an event why it could not be done.`;
// How many characters of their own a player may ask of a formation in a shared
// game: what the host's order request takes (game/messages.js), less the words
// the order is wrapped in. The card's box holds it; null in single player,
// whose orders are free text.
export const unitOrderRoom = (unitId) => {
  const unit = getUnitById(unitId);
  return unit && inSharedGame() ? Math.max(0, ORDER_MAX_CHARS - unitOrderWording(unit, "").length) : null;
};
const WAR_ROOM_ONLY = "Use the War Room to command this formation.";
export const requestUnitOrders = async (unitId, text) => {
  if (activeWars().battlefields) return {ok:false,error:WAR_ROOM_ONLY};
  const request = String(text ?? "").trim();
  const unit = getUnitById(unitId);
  if (!unit || !request) return { ok: false, error: ORDER_NOT_SAVED };
  const wording = unitOrderWording(unit, request);
  // In a shared game an order is asked of the host, like any other
  // (multiplayer/): the same words, under this player's country. Whole: it was
  // cut to what the request takes without a word, and the card cleared its box
  // once the host took the rest (the review of 2026-11-18, door 4). One too
  // long is refused in words, and stays in the box.
  if (inSharedGame()) {
    const answer = await requestFromHost("order", { text: wording });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  const issuingGame=actorGame;
  let options;
  try {options=currentActorOptions();} catch {return {ok:false,error:ORDER_NOT_SAVED};}
  if (!issuingGame || !ownsUnit(unit,issuingGame,await readWorldState({force:false}))) return {ok:false,error:ORDER_NOT_SAVED};
  return (await queueOrder(wording,options)) ? { ok: true } : { ok: false, error: ORDER_NOT_SAVED };
};

// The player stands one of their formations down. The unit leaves the map now
// and a Disband order rides with the next jump, so the AI narrates the
// stand-down instead of never learning of it. The order carries the unit as it
// was (unitRevert.restore): deleting the order before the jump brings it back.
//
// A unit still pending — deployed, not yet confirmed by a jump — was never in
// the order of battle: its Deploy request is withdrawn with it, and no Disband
// order is queued, or the next skip would raise the brigade the player just
// dismissed.
//
// Resolves to { ok: true } once both halves are saved, else to
// { ok: false, error } with the unit and the queue as they were (while a turn
// runs, nothing is changed and the error says so).
// i18n-ignore: the order as the model reads it.
export const disbandUnit = async (unitId) => {
  if (activeWars().battlefields) return {ok:false,error:WAR_ROOM_ONLY};
  const unit = getUnitById(unitId);
  if (!unit) return { ok: false, error: ORDER_NOT_SAVED };
  // In a shared game the host stands it down (multiplayer/host/forces.js).
  if (inSharedGame()) {
    const answer = await requestFromHost("disband", { unit: String(unit.id) });
    return answer.ok ? { ok: true } : { ok: false, error: answer.error || ORDER_NOT_SAVED };
  }
  if (unitsLocked()) return { ok: false, error: TURN_RUNNING_NOTE };
  const saved = await commitWithActions(({actions,world,game})=>{
    const live=world.units.find(u=>u.id===unit.id);
    if (activeWars().battlefields || !live || !ownsUnit(live,game,world)) return null;
    const nextActions=live.status==="pending"
      ? actions.filter(action=>!(action?.unitRevert?.remove&&action.unitRevert.unitId===live.id&&(action.status??"planned")==="planned"))
      : [...actions,orderAction("Disband order: "+live.name+" ("+live.type+", owner "+live.ownerCode+") is decommissioned and stood down.",{unitId:live.id,restore:live})];
    if (live.status==="pending" && nextActions.length===actions.length) throw new Error("Pending unit has no queued deploy request.");
    return {actions:nextActions,world:{...world,units:world.units.filter(u=>u.id!==live.id)}};
  });
  return saved ? { ok: true } : { ok: false, error: ORDER_NOT_SAVED };
};
