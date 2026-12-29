/*! Open Historia — the war room's writes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
//
// Everything the war room (GameUI/warRoom.jsx) changes goes through here as an
// op (runtime/fronts/warRoomOps.js): an order for troops picked out, a route
// drawn for them, what was said to the generals and what they took from it, a
// diversion, a Board operation's arrow redrawn; and a fortified line to be
// built (fronts/fortifyOps.js), an order for a fleet (naval/fleetOps.js) or an
// air strike (fronts/airStrikeOps.js).
//
// Through the write queue, on the world as it stands when the write's turn
// comes, so it cannot put back a world another writer has changed since. A
// turn that is running is working on the world it began with and will write
// over anything written under it: nothing is written until it has landed, and
// the caller is told so.
//
// In a shared game the world is the host's: the page asks (request
// "warroom"), the host checks the troops are the asker's and writes the same
// op, and the next view shows it. A refusal is thrown with the host's reason.
//
// Runs under bare node: the world store and the ops both do.

import { inSharedGame, requestFromHost } from "../multiplayer/client/sharedGameBridge.js";
import { JSON_URLS, readJson } from "./assets.js";
import { frontCitiesOf } from "./frontCities.js";
import { availableDesign, changeLibrary } from "./fronts/divisionDesigns.js";
import { equipFormation, formationPlan, recruitDraft, renameRecruit } from "./fronts/recruitment.js";
import { applyAirStrikeOp, cleanAirStrikeOp } from "./fronts/airStrikeOps.js";
import { applyBasingOrder } from "./fronts/airBases.js";
import { applyHomeAir } from "./fronts/homeAir.js";
import { applyAirPriority } from "./fronts/airPriority.js";
import { applyFortifyOp, cleanFortifyOp } from "./fronts/fortifyOps.js";
import { assertActorStamp } from "../../server/runtimeActorTransition.js";
import { foldBattlefieldName, normalizeBattlefield } from "./fronts/record.js";
import { routeArea, ROUTE_BLOCKED } from "./fronts/routeAccess.js";
import { applyImmediateRoute, applyRouteDrafts, applyWarRoomOp, cleanWarRoomOp, WAR_ROOM_WAY_MOST } from "./fronts/warRoomOps.js";
import { activeTransportMedia, activeWars } from "./gameFeatures.js";
import { mutateWorldState, readGameData } from "./gameState.js";
import { transportFiguresOf } from "./militaryStats.js";
import { applyFleetOp, cleanFleetOp } from "./naval/fleetOps.js";
import { eraSettingOf } from "./warSettings.js";

export const TURN_RUNNING_REFUSAL = "A turn is being resolved: the generals take orders once it has landed.";

export async function sendCommission(choice, {turnRunning, expectedActor, expectedGameId, expectedDate, readChart, strengthOf}) {
  if (!expectedActor || !expectedGameId || inSharedGame()) throw new Error("Open a local campaign to commission a service unit.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  const {commissionService}=await import("./serviceIntake.js");
  await mutateWorldState(async world => {
    const game = await readGameData({force:true,strict:true});
    assertActorStamp(expectedActor,game);
    const wars=activeWars();
    if (!wars.battlefields || !(choice?.type==="air" ? wars.air : wars.navies) || expectedDate!==(game.gameDate||game.startDate))
      throw new Error("Refresh the War Room before commissioning a service unit.");
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    const chart = await readChart({world,game});
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    return commissionService(world,game,{type:"naval",...choice,source:"player"},chart,strengthOf(world,game.country));
  },{strictRead:true,matchWorld:true,expectedActor,expectedGameId});
}

export async function saveFormationDesign(original, choice, expected, { turnRunning, expectedActor, expectedGameId, expectedDate }) {
  if (!expectedActor || !expectedGameId || inSharedGame()) throw new Error("Open a local campaign to edit designs.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (!activeWars().battlefields || expectedDate !== (game.gameDate || game.startDate))
      throw new Error("Refresh the War Room before editing designs.");
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    return changeLibrary(world, game.country, expected, original, choice);
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
}

// Campaign-local home recruitment. The map reader is injected by the page
// so ordinary War Room writes stay independent of the gameplay bundle.
export async function sendRecruitment(choice, { turnRunning, expectedActor, expectedGameId, expectedDate, raise, expectedHome }) {
  const plan = formationPlan(choice);
  if (!plan || !expectedActor || !expectedGameId || inSharedGame()) throw new Error("Open a local campaign to recruit.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (!activeWars().battlefields || expectedDate !== (game.gameDate || game.startDate)) throw new Error("Refresh the War Room before recruiting.");
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    const home = world.battlefields.find(row => row.home && row.status === "standing" && row.sides[0][0] === game.country);
    if (expectedHome !== undefined && JSON.stringify(home ? normalizeBattlefield(home) : null) !== JSON.stringify(expectedHome ? normalizeBattlefield(expectedHome) : null)) {
      throw new Error("The home roster changed. Check the army and try again.");
    }
    if (!availableDesign(world,choice,game.country))
      throw new Error("This formation type is unavailable in this scenario.");
    const warResources = equipFormation(world.warResources, game.country, plan, choice.count);
    const next = await raise(world, game, choice);
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    return { ...next, warResources };
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
}

// A name change and a saved recruitment draft never call up troops, rerun
// movement or spend equipment. Reject an index from an obsolete roster.
async function editRecruitment(op, { turnRunning, expectedActor, expectedGameId, expectedDate, expectedRecord }, draftOnly) {
  if (!expectedActor || !expectedGameId || !expectedRecord || inSharedGame()) throw new Error("Open a local campaign to edit divisions.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  await mutateWorldState(async world => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    const rows = world.battlefields.filter(row => row.name === expectedRecord.name);
    const record = rows[0];
    if (!activeWars().battlefields || expectedDate !== (game.gameDate || game.startDate) || rows.length !== 1 ||
        JSON.stringify(normalizeBattlefield(record)) !== JSON.stringify(normalizeBattlefield(expectedRecord))) {
      throw new Error("The roster changed. Select the division again.");
    }
    let next;
    if (draftOnly) {
      if (!record.home || record.status !== "standing" || record.sides[0][0] !== game.country) throw new Error("Choose your home army.");
      const carry = { ...record.brief.carry };
      const draft = recruitDraft(op);
      if (draft && availableDesign(world,draft,game.country)) carry.recruitDraft = draft;
      else if (op === null) delete carry.recruitDraft;
      else throw new Error("Check your recruitment plan.");
      next = { ...record, brief: { ...record.brief, carry } };
    } else next = renameRecruit(record, game.country, op.side, op.index, op.name);
    return { ...world, battlefields: world.battlefields.map(row => row === record ? next : row) };
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
}

export const sendDivisionName = (op, context) => editRecruitment(op, context, false);
export const saveRecruitDraft = (op, context) => editRecruitment(op, context, true);

// Applies one op for the player. Resolves with nothing; throws with a reason a
// person can read when it was refused. `turnRunning` says whether a turn is
// being resolved on this page (the caller has the flag: AI/simulationStatus.js).
export const sendWarRoomOp = async (op, { turnRunning = () => false, expectedActor, expectedGameId, expectedRecord } = {}) => {
  // Do not lose an out-of-bounds detour when reducing a pointer stroke
  // to the wire budget. The host still checks what it receives on its map.
  if ((op?.op === "route" || op?.op === "plan") && op.way?.length && expectedRecord?.status === "active"
      && (op.way.length > WAR_ROOM_WAY_MOST * 25 || !routeArea(expectedRecord)(op.way))) {
    throw new Error(ROUTE_BLOCKED);
  }
  const sent = cleanWarRoomOp(op, { local: !inSharedGame() });
  if (!sent) throw new Error("Nothing was asked.");
  if (inSharedGame()) {
    const answer = await requestFromHost("warroom", { op: sent });
    if (!answer.ok) throw new Error(answer.error || "The host did not take that.");
    return;
  }
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  if (!expectedActor || !expectedGameId) throw new Error("Open a local campaign to issue orders.");
  let refusal = "";
  let taken;
  await mutateWorldState(async (world) => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    // (What may carry troops: the Wars feature's switches, and the player's navy and air force: transports.js transportBar.)
    if (["talk", "delegate", "release", "armyRoster", "armyPlan", "landing"].includes(sent.op) || sent.invasion === true) {
      const rows = world.battlefields.filter((row) => foldBattlefieldName(row?.name) === foldBattlefieldName(sent.battlefield));
      if (!expectedRecord || rows.length !== 1 || JSON.stringify(normalizeBattlefield(rows[0])) !== JSON.stringify(expectedRecord)) {
        throw new Error(sent.op === "talk" ? "The front changed. Ask the generals again." : "The front changed. Check command again.");
      }
    }
    const result = applyWarRoomOp(world?.battlefields, sent, { wars: world?.wars, player: game?.country, date: game?.gameDate || game?.startDate, transports: world?.transports, era: eraSettingOf(world), media: activeTransportMedia(), military: transportFiguresOf(world, game?.country) });
    if (result.error) {
      refusal = result.error;
      return null;
    }
    taken = result.taken;
    // (An op for a transporter changes the world's transporters, and no battlefield.)
    return { ...world, battlefields: result.battlefields, ...(result.transports ? { transports: result.transports } : null) };
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
  if (refusal) throw new Error(refusal);
  return taken;
};

// The war room's fortified lines (runtime/fronts/fortifyOps.js) and fleets
// (runtime/naval/fleetOps.js) go the same way, each by an op of its own and a
// request of its own to the host ("fortify", "fleet"). Both are held to the
// map (runtime/warRoomChart.js: where the sea is, whose the ground is), which
// the caller reads (`readChart`, resolving with a chart or null) and which is
// asked for only where this page writes the world itself: the host of a shared
// game reads its own. So are a city struck and how many live in it, read here
// from the map's cities (`needsCities`; runtime/frontCities.js) as the world
// has them when the op is written.
const sendHeldToMap = async (sent, { request, apply, needsChart, needsCities = false }, { turnRunning, readChart }) => {
  if (inSharedGame()) {
    const answer = await requestFromHost(request, { op: sent });
    if (!answer.ok) throw new Error(answer.error || "The host did not take that.");
    return;
  }
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  const [chart, cityMap] = await Promise.all([
    needsChart ? Promise.resolve().then(readChart).catch(() => null) : null,
    needsCities ? readJson(JSON_URLS.citiesGeojson, { defaultValue: null }).catch(() => null) : null,
  ]);
  // (The map can take a moment to read: a turn may have begun meanwhile.)
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  const game = await readGameData();
  let refusal = "";
  await mutateWorldState((world) => {
    const cities = cityMap ? frontCitiesOf(cityMap, world, game) : null;
    const result = apply(world, sent, { player: game?.country, date: game?.gameDate || game?.startDate, round: game?.round, chart, cities });
    if (result.error) {
      refusal = result.error;
      return null;
    }
    return result.world;
  });
  if (refusal) throw new Error(refusal);
};

// A line drawn to be built, or one of the player's being built given up.
export const sendFortifyOp = async (op, { turnRunning = () => false, readChart = async () => null } = {}) => {
  const sent = cleanFortifyOp(op);
  if (!sent) throw new Error("Nothing was asked.");
  await sendHeldToMap(sent, { request: "fortify", apply: applyFortifyOp, needsChart: sent.op === "fortify" }, { turnRunning, readChart });
};

// An order for one of the player's fleets.
export const sendFleetOp = async (op, { turnRunning = () => false, readChart = async () => null, expectedActor, expectedGameId } = {}) => {
  const sent = cleanFleetOp(op);
  if (!sent) throw new Error("Nothing was asked.");
  if(!inSharedGame() && expectedActor && expectedGameId) {
    return sendAirChange(sent,{turnRunning,expectedActor,expectedGameId,readChart},(world,order,ctx)=>{
      if(ctx.naval===false)throw new Error("Naval operations are disabled.");
      return applyFleetOp(world,order,ctx);
    });
  }
  await sendHeldToMap(sent, { request: "fleet", apply: applyFleetOp, needsChart: ["station", "blockade", "escort"].includes(sent.op) }, { turnRunning, readChart });
};

// An air strike for one of the player's air units, or its strike called off. The map is read for a city struck:
// whose the ground is, and the city itself with how many live there. (None in a scenario without air units: the
// Wars feature.)
export const sendAirStrikeOp = async (op, { turnRunning = () => false, readChart = async () => null, expectedActor, expectedGameId } = {}) => {
  const sent = cleanAirStrikeOp(op);
  if (!sent) throw new Error("Nothing was asked.");
  const apply = (world, given, context) => applyAirStrikeOp(world, given, { ...context, air: activeWars().air });
  if (!inSharedGame() && sent.op === "unairstrike" && (expectedActor || expectedGameId))
    return sendAirChange(sent, { turnRunning, expectedActor, expectedGameId }, apply);
  if (!inSharedGame() && sent.kind === "structure" && (expectedActor || expectedGameId))
    return sendAirChange(sent, { turnRunning, expectedActor, expectedGameId, readChart }, apply);
  const city = sent.op === "airstrike" && sent.kind === "city";
  await sendHeldToMap(sent, { request: "airstrike", apply, needsChart: city, needsCities: city }, { turnRunning, readChart });
};

// Commit the priority against the same actor and campaign as the visible front.
// Never post a new, unsupported command to older multiplayer hosts.
const sendAirChange = async (op, { turnRunning = () => false, expectedActor, expectedGameId, readChart }, apply) => {
  if (inSharedGame() || !expectedGameId || !expectedActor) throw new Error("Open a local campaign to direct aircraft.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  await mutateWorldState(async (world) => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    const needsChart = ["airbase","airstrike","station","blockade","escort"].includes(op?.op);
    const chart = needsChart ? await readChart?.({ world, game }) : null;
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    if (needsChart && !chart) throw new Error("Wait for the map to finish loading and try again.");
    const result = apply(world, op, { player: game.country, date: game.gameDate || game.startDate,
      round: game.round, enabled: activeWars().air, naval: activeWars().navies, chart });
    if (result.error) throw new Error(result.error);
    return result.world;
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
};

export const sendAirbaseOp = (op, options = {}) => sendAirChange({ ...op }, options, applyBasingOrder);
export const sendHomeAirOp = (op, options = {}) => sendAirChange({ ...op }, options, applyHomeAir);
export const sendAirPriorityOp = (op, options = {}) => sendAirChange({ ...op }, options, applyAirPriority);

// Drafts are local UI state. Commit all routes on one fresh world or none.
// No new saved order format, separate clock, or client authority in shared games.
const sendRoutes = async ({ record, drafts, expectedActor, expectedGameId, turnRunning }, apply) => {
  if (inSharedGame() || !expectedGameId || !expectedActor) throw new Error("Open a local campaign to plan routes.");
  if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);
  await mutateWorldState(async (world) => {
    const game = await readGameData({ force: true, strict: true });
    assertActorStamp(expectedActor, game);
    if (turnRunning() || inSharedGame()) throw new Error(TURN_RUNNING_REFUSAL);
    const result = apply(world.battlefields, record, drafts, { player: game.country, date: game.gameDate, wars: world.wars });
    if (result.error) throw new Error(result.error);
    return { ...world, battlefields: result.battlefields };
  }, { strictRead: true, matchWorld: true, expectedActor, expectedGameId });
};

export const sendRouteDrafts = (request) => sendRoutes(request, applyRouteDrafts);
export const sendImmediateRoute = ({ stroke, ...request }) =>
  sendRoutes({ ...request, drafts: stroke }, applyImmediateRoute);
