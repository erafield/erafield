/*! Open Historia — battlefields and fronts: a battlefield while a run works on it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A saved battlefield is short strings (record.js). To be fought over it is
// opened out into what the engine works on: the field as numbers, the troops
// as objects, the ground and who is on which side of it. That is a `battle`.
// Here one is made (from a saved record, or new where two sides at war touch),
// kept in step with what the rest of the world did to the map, and written
// back as a record when the run ends.
//
// Whatever others did to the map wins over the field, by one rule: a region
// the world gives to a side that holds less than four tenths of it is
// repainted for that side, and one whose controller is no longer in the war
// becomes wall. The engine never writes who controls a region itself: it
// reports each change of hands and the game applies it the ordinary way.
//
// A region has two holders. Who holds it IN NAME is what the world says: its
// controller, or the group in whose area it lies. Who it is SHOWN as belonging
// to is what the map draws, and that changes only when the whole of the region
// is held: a region taken in name is drawn as its old holder's, with the
// taker's ground painted over it, until the last of it has changed hands.

import { availableSlots, rosterOf, slotId, standingUnit } from "../nationalRoster.js";
import { beginReplacements, saveReplacements } from "./replacement.js";
import { readStyles, typeForDesign } from "./divisionDesigns.js";
import { recruitOf, savedRecruits, trainFormation, recruitDraft } from "./recruitment.js";
import { beginPersonnel, savePersonnel, takeLoss } from "./casualties.js";
import { addGameDays, diffGameDays } from "../gameDates.js";
import { decodeLevels, decodeTroops, encodeLevels, encodeLines, encodeMask, encodeTroops } from "./codec.js";
import { readChronicle, chronicleAfter } from "./chronicle.js";
import { skiesAhead } from "./weather.js";
import {
  BATTLEFIELD_VERSION,
  CONTROL_RADIUS_MAX_KM,
  DEFAULT_EFFORT,
  FAR_CELLS,
  HAND_STALL_DAYS,
  HOLDER_SIDE_A,
  HOLDER_SIDE_B,
  MAX_COMMANDS,
  THAW_LOSS,
  THAW_REACH_CELLS,
  MAX_CONTESTED_REGIONS,
  MAX_LOG_ENTRIES,
  MAX_AUTO_NAMED_TROOPS,
  MAX_NAMED_TROOPS,
  MAX_TROOPS_PER_SIDE,
  NAMED_WITHIN_KM,
  POOL_PER_TROOP,
  LINE_MARKS,
  REDISTANCE_REACH_CELLS,
  REPAINT_BELOW,
  TROOP_UNITS,
} from "./constants.js";
import { nearestHeld, nearestOnContour, openField, ownCell, packField, redistance, setGround, takeCells, traceContour, unpackField } from "./field.js";
import { awayOf, cellAt, downhill, measure } from "./ground.js";
import { placeBehind } from "./move.js";
import { readGenerals, readTalk } from "./command.js";
import { FAIR_EDGE, handicapOf, shortEdge, sideShortage } from "./handicap.js";
import { readDelegation } from "./warHandover.js";
import { standingOf } from "./orders.js";
import { loadMotion, saveMotion } from "./motion.js";
import { leftOnLeg } from "./way.js";
import { saveAssault, watchAssault } from "./frontage.js";
import { draw, formationsLeft, menOf, partLeft, sideFormationsLeft } from "./manpower.js";
import { landWorth, mixOf } from "./military.js";
import { headStartOf, levyOwed, levyPending, musterDurationOf, MUSTER_DURATION_NEUTRAL, musterShare, mustersFor, readLevy, spreadPick } from "./muster.js";
import { remapPlanTroops } from "./armyPlanAssignments.js";
import { readArmyPlans, savedArmyPlans } from "./armyPlans.js";
import { hasDeploy, readDeploy } from "./deploy.js";
import { marchKept, marchesFor, readMarch, sendInland } from "./march.js";
import { authoredForms, authoredTroops } from "./scenarioFronts.js";
import { SWARM_FORM, raiseSwarms, readSwarms, swarmsKept } from "./swarms.js";
import { dutyOnFront } from "../foreignForcesPolicy.js";
import { isPostedFormation, personnelOfFormation, readyForLandDuty, validPersonnel } from "./formationPersonnel.js";
import { ORDINARY, unitFigures } from "../unitTypes.js";
import { readGroundCondition } from "../adminFormationDetails.js";
import { projectorOf } from "./frame.js";
import { saveEngagements } from "./frontEngagement.js";
import { drawLine, measureLine } from "./line.js";
import { loadSupply, nearestOwner, saveSupply } from "./supply.js";
import { KIND_ARMOUR, KIND_ARTILLERY, KIND_INFANTRY, createTroop, drawTraits, dropTheDead, isAttack, isLive, kindsFor, liveCount, planLanes, shareOut, sideRadiusKm, sizeSides, standAtPlaces, standOff, stands, troopsLeast } from "./troops.js";

const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const round3 = (value) => Math.round(value * 1000) / 1000;

// Which side a name fights on in a battle: 0, 1, or -1.
export const sideOfName = (battle, name) => {
  const wanted = fold(name);
  if (!wanted) return -1;
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
    if (battle.sides[side].some((member, index) => fold(member) === wanted && !battle.gone[side].has(index))) return side;
  }
  return -1;
};

// The side a group's area fights on: the group's own where it is in the war,
// else that of the country whose force it is (runtime/groups.js `owner`), else
// -1. A country's force holding ground on a third country's land is its side's
// ground in the wars that country fights (day.js settleRegions).
export const groupSideOf = (battle, run, group) => {
  const own = sideOfName(battle, group);
  if (own >= 0 || !group) return own;
  const owner = run.groupOwnerOf?.(group);
  return owner ? sideOfName(battle, owner) : -1;
};

// Who holds a region in name: the group in whose area it lies if that group
// is in the war, or the country whose force that group is if that country is
// (groupSideOf), else its controller.
export const holderOf = (battle, run, id) => {
  const group = run.groupOf(id);
  if (group && sideOfName(battle, group) >= 0) return group;
  const owner = group ? run.groupOwnerOf?.(group) : "";
  return owner && sideOfName(battle, owner) >= 0 ? owner : run.controllerOf(id);
};

// The side each region of the arena fights on, from who holds it in name. And
// whose home ground it is for supply: the same for a group's area, else the
// side of its lawful sovereign. And who the map draws it as belonging to: a
// region new to the battle is shown as whoever holds it in name, and so is
// one outside the war, where the engine has no say. So is every region of a
// battlefield standing in peace: nothing is fought there, so nothing would
// ever take a region in full, and one the story handed over (an annexation)
// would be drawn as its old holder's, colour and name, for good.
export const readRegions = (battle, run) => {
  const { arena } = battle;
  const count = arena.ids.length;
  const regionSide = new Int8Array(count).fill(-1);
  const homeSide = new Int8Array(count).fill(-1);
  const atPeace = battle.status === "standing";
  for (let index = 1; index < count; index += 1) {
    const id = arena.ids[index];
    const group = groupSideOf(battle, run, run.groupOf(id));
    regionSide[index] = group >= 0 ? group : sideOfName(battle, run.controllerOf(id));
    homeSide[index] = group >= 0 ? group : sideOfName(battle, run.sovereignOf(id));
    if (!battle.shown.has(id) || regionSide[index] < 0 || atPeace) battle.shown.set(id, holderOf(battle, run, id));
  }
  battle.regionSide = regionSide;
  battle.homeSide = homeSide;
  // For the map: the side whose home ground each cell is (2 for neither), which
  // is the side of the name its region is shown under. The map lays a side's
  // paint over the region's own colour wherever the side holding a cell is
  // not its home side.
  const homeOfRegion = new Uint8Array(count).fill(2);
  for (let index = 1; index < count; index += 1) {
    const side = sideOfName(battle, battle.shown.get(arena.ids[index]));
    if (side >= 0) homeOfRegion[index] = side;
  }
  battle.homes = Uint8Array.from(arena.region, (region) => homeOfRegion[region]);
  battle.iceSide = iceSides(arena, regionSide);
};

// Whose each cell of frozen water is: the side whose ground is nearest it, by a
// search out from both sides' ground over the ice, in the order of the cells
// (the same on every machine). null where nothing is frozen.
export const iceSides = (arena, regionSide) => {
  if (!arena.iced) return null;
  const { cols, rows } = arena;
  const side = new Int8Array(arena.size).fill(-1);
  const queue = [];
  for (let cell = 0; cell < arena.size; cell += 1) {
    if (arena.iced[cell] === 1 || !(arena.speed[cell] > 0)) continue;
    const own = regionSide[arena.region[cell]];
    if (own !== 0 && own !== 1) continue;
    side[cell] = own;
    queue.push(cell);
  }
  for (let at = 0; at < queue.length; at += 1) {
    const cell = queue[at];
    const col = cell % cols;
    const row = (cell - col) / cols;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = col + dx;
      const y = row + dy;
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      const next = y * cols + x;
      if (arena.iced[next] !== 1 || side[next] >= 0) continue;
      side[next] = side[cell];
      queue.push(next);
    }
  }
  return side;
};

// One region changed hands during a run: its side is read again, and whose
// home it is. Nothing else about the ground can have changed, so nothing else
// is read: a war in which hundreds of regions change hands would otherwise
// read every region of the arena for each of them.
export const readRegion = (battle, run, id) => {
  const index = battle.arena.indexOf.get(id);
  if (index === undefined || !battle.regionSide) return;
  const group = groupSideOf(battle, run, run.groupOf(id));
  battle.regionSide[index] = group >= 0 ? group : sideOfName(battle, run.controllerOf(id));
  const home =group >= 0 ? group : sideOfName(battle, run.sovereignOf(id));
  if (home === battle.homeSide[index]) return;
  // A list of its own, so that what was worked out from the old one is worked out again.
  battle.homeSide = Int8Array.from(battle.homeSide);
  battle.homeSide[index] = home;
};

// The place of a name among a side's members, or -1.
export const memberIndex = (battle, side, name) => {
  const wanted = fold(name);
  return wanted ? battle.sides[side].findIndex((member) => fold(member) === wanted) : -1;
};

// The same for a holder that may be a country's force (groupSideOf): the member it is the force of.
export const memberFor = (battle, run, side, name) => {
  const own = memberIndex(battle, side, name);
  if (own >= 0 || !name) return own;
  const owner = run.groupOwnerOf?.(name);
  return owner ? memberIndex(battle, side, owner) : -1;
};

// Whose colour each cell a side holds is painted in, worked out afresh: at
// home, whoever its region is shown as belonging to; elsewhere whoever the
// world says holds the region, if that is a member of the side holding the
// cell, else the member whose troops are nearest. Only the map reads it, and
// it is never saved: a run begins by working it out again.
export const paintGround = (battle, run) => {
  const { field, arena } = battle;
  const near = [nearestOwner(battle, HOLDER_SIDE_A), nearestOwner(battle, HOLDER_SIDE_B)];
  const shownAs = [new Int16Array(arena.ids.length).fill(-1), new Int16Array(arena.ids.length).fill(-1)];
  const holder = [new Int16Array(arena.ids.length).fill(-1), new Int16Array(arena.ids.length).fill(-1)];
  for (let region = 1; region < arena.ids.length; region += 1) {
    const id = arena.ids[region];
    for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
      shownAs[side][region] = memberIndex(battle, side, battle.shown.get(id));
      const group = memberFor(battle, run, side, run.groupOf(id));
      holder[side][region] = group >= 0 ? group : memberIndex(battle, side, run.controllerOf(id));
    }
  }
  for (let index = 0; index < field.size; index += 1) {
    const side = field.holders[index];
    if (side !== HOLDER_SIDE_A && side !== HOLDER_SIDE_B) continue;
    const region = arena.region[index];
    const known = battle.homes[index] === side ? Math.max(0, shownAs[side][region]) : holder[side][region];
    field.painter[index] = known >= 0 ? known : near[side](index);
  }
};

// What the difficulty gives each side of a battle, by who is fighting on it
// now and who is played by a person: read when the battle is made, and again
// whenever a country comes into it or leaves.
export const setHandicap = (battle, run) => {
  const sides = battle.sides.map((members, side) => members.filter((member, at) => !battle.gone[side].has(at)));
  const edges = handicapOf({ difficulty: run.input?.difficulty, sides, players: run.input?.players }).edges;
  // And what a side is short of because its countries are cut off from the
  // sea (handicap.js shortEdge): the same four figures, weighed down.
  // (Kept, for what the weather takes from a side short of what it needs: weather.js weatherLoss.)
  battle.short = [0, 1].map((side) => sideShortage(sides[side], run.shortageOf, run.strengthOf));
  battle.edge = edges.map((edge, side) => shortEdge(edge, battle.short[side]));
  // Weighing countries' own military figures (military.js), what each member's
  // troops fight with on land, against what every country had before: by its
  // place in its side's list, as a troop's owner is. Not kept: read again with the edge.
  battle.worth = run.mech?.military ? battle.sides.map((members) => members.map((member) => landWorth(run.militaryOf(member)))) : null;
};

const createBattle = (run, { name, warId, sides, frame, arena, openedDate, openedDay }) => ({
  // Re-read the scenario on every restore. Combat rules never come from an order.
  sustainedCombat: run.input?.warSettings?.sustainedCombat === true,
  name,
  warId,
  status: "active",
  sides: [sides[0].slice(), sides[1].slice()],
  gone: [new Set(), new Set()],
  openedDate,
  openedDay,
  frame,
  arena,
  place: projectorOf(frame),
  field: null,
  regionSide: null,
  homeSide: null,
  // Who the map draws each region as belonging to, by the region's id, and
  // what the recorder was told of it since the last day was recorded.
  shown: new Map(),
  said: [],
  troops: [[], []],
  named: [],
  pool: [0, 0],
  // What its reserves have sent each member's troops to make good their losses, in points of strength, this run (manpower.js).
  mendedBy: [[], []],
  base: [0, 0],
  quality: [1, 1],
  // What the game's difficulty gives each side here (handicap.js): not kept
  // with the record, read again by every run (setHandicap).
  edge: [FAIR_EDGE, FAIR_EDGE],
  effort: [DEFAULT_EFFORT, DEFAULT_EFFORT],
  orders: [],
  ordersChanged: 0,
  halts: [],
  // What each side's members are still owed of their levies (muster.js): [{ o, t, r, f }] a side.
  levy: [[], []],
  haltsToday: [],
  views: [[], []],
  plans: null,
  // Where each side's countries' new troops come in, where one drew a line for them (deploy.js).
  deploy: null,
  planKey: "",
  pockets: [],
  pocketOf: null,
  pocketTurns: -1,
  // The ground to be closed on (closing.js), and the distances over the ground (ground.js).
  close: null,
  toSide: null,
  fed: null,
  bodyOf: null,
  // Whose home each cell is as the map is told it: as the run began, until its last day.
  drawnHomes: null,
  // Whether the record said which troops serve which standing order.
  served: false,
  // What its generals are called, a list a side in the order of their commands (command.js).
  generals: [[], []],
  armies: [[], []],
    armyStyles: [[], []],
  // Which of its generals' commands are swarms (swarms.js), a set a side.
  swarms: [new Set(), new Set()],
  // What was said in each side's war room: kept with the battlefield, and nothing here reads it.
  talk: [[], []],
  // A side whose troops have all withdrawn from here, and the formations of
  // the world that left it so (unit id -> side): they are not taken in again
  // until their side comes back (engine.js withdrawWhoLeft).
  away: [false, false],
  sentHome: new Map(),
  // A border fortified in peace: the days nothing has been ordered there, and
  // which of its sides have been told to leave it.
  quiet: 0,
  leaving: [false, false],
  // Whether its first side fights on the second side of its war.
  swap: false,
  // The sieges that stand, and the ground each side's steps leave alone (orders.js).
  sieges: [],
  spared: [[], []],
  siegeKey: "",
  // And the cells of the places each side is besieging, which it leaves alone (supply.js).
  kept: [null, null],
  supplied: [null, null],
  supply: null,
  supplyTurns: -1,
  anchors: [],
  log: [],
  // How much of the log was there when the run began: what comes after is the
  // run's own news (engine.js snapshot). And the days of fighting it has had.
  logFrom: 0,
  daysRun: 0,
  claims: { stamp: new Int32Array(arena.size), power: new Float32Array(arena.size), moment: 0 },
  // The field as the run found it: what a repulsed attack is put back to, and
  // what the brief measures the run's gains from.
  startPhi: null,
  startHolders: null,
  lastFlip: new Int32Array(arena.ids.length).fill(-1000000),
  settledTurns: -1,
  taken: [[], []],
  citiesTaken: [[], []],
  cityHolder: null,
  recorder: null,
  drawn: null,
  drawnFlags: null,
  drawnContour: null,
  closing: "",
  closedDate: "",
  lineKm: 0,
  fresh: true,
  autoNamed: false,
  // A turn boundary must not reroll the same formation or restart its steering.
  seed: run.input?.landSeed || run.seed,
  elapsed: run.input?.landSeed ? Math.max(0, diffGameDays(openedDate, run.input.fromDate) || 0) : 0,
  even: run.steer.even === true,
  radiusKm: [CONTROL_RADIUS_MAX_KM, CONTROL_RADIUS_MAX_KM],
  watch: typeof run.input?.watch === "function" ? run.input.watch : null,
  homes: null,
});

export const keepStart = (battle) => {
  battle.startPhi = Float64Array.from(battle.field.phi);
  battle.startHolders = Uint8Array.from(battle.field.holders);
  battle.cityHolder = Int8Array.from(battle.arena.cities, (city) => battle.field.holders[city.cell]);
};

// The length of a battle's line as it stands, in kilometres.
export const lineLength = (battle) => {
  battle.lineKm = measureLine(battle.field, traceContour(battle.field)).total;
  return battle.lineKm;
};

// Each side's control radius for the run, from how close its troops stand
// along the line as the run finds them. Worked out once: a side that loses
// troops does not paint a wider strip for it.
export const setRadii = (battle) => {
  lineLength(battle);
  // (Counting the levies still to come, muster.js: the first few to arrive do not each hold a vast stretch.)
  battle.radiusKm = [HOLDER_SIDE_A, HOLDER_SIDE_B].map((side) => sideRadiusKm(battle.lineKm, liveCount(battle.troops[side]) + levyPending(battle.levy, side)));
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) for (const troop of battle.troops[side]) troop.radiusKm = battle.radiusKm[side];
};

// ---- what the world did --------------------------------------------------------

// Brings a battle's field into step with who controls what now. true when the
// field changed.
export const reconcile = (battle, run) => {
  readRegions(battle, run);
  const { field, arena, regionSide } = battle;
  let changed = setGround(field, regionSide, battle.iceSide);
  const held = new Int32Array(arena.ids.length);
  for (let index = 0; index < field.size; index += 1) {
    if (field.play[index] && field.holders[index] === regionSide[arena.region[index]]) held[arena.region[index]] += 1;
  }
  const repaint = new Uint8Array(arena.ids.length);
  let any = false;
  for (let region = 1; region < arena.ids.length; region += 1) {
    if (regionSide[region] < 0 || arena.regionSpeed[region] <= 0) continue;
    const whole = arena.cells[region] + arena.outside[region];
    if ((held[region] + arena.outside[region]) / whole >= REPAINT_BELOW) continue;
    repaint[region] = 1;
    any = true;
  }
  if (any) {
    const cells = [[], []];
    for (let index = 0; index < field.size; index += 1) {
      if (field.play[index] && repaint[arena.region[index]]) cells[regionSide[arena.region[index]]].push(index);
    }
    for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
      if (cells[side].length === 0) continue;
      // Painted for whoever the world gave the region to, if that is one of the side's own.
      const near = nearestOwner(battle, side);
      takeCells(field, side, cells[side], (index) => {
        const id = arena.ids[arena.region[index]];
        const group = run.groupOf(id);
        const named = group ? memberFor(battle, run, side, group) : memberIndex(battle, side, run.controllerOf(id));
        return named >= 0 ? named : near(index);
      });
    }
    changed = true;
  }
  if (changed) redistance(field);
  // Only restore supply after the war, anchors and ground have been reconciled.
  if (battle.savedSupply) {
    const { record, troops } = battle.savedSupply;
    delete battle.savedSupply;
    if (!changed) loadSupply(battle, record, troops, run);
  }
  return changed;
};

// ---- raising -------------------------------------------------------------------

// A side's strength on a battle: what each of its members brings to it, a
// member on several battlefields splitting itself among them by the length of
// their lines.
export const memberWeights = (battle, run, side) => battle.sides[side].map((member, index) => {
  if (battle.gone[side].has(index)) return 0;
  let elsewhere = 0;
  for (const other of run.battles) {
    if (other !== battle && other.status !== "closed" && sideOfName(other, member) >= 0) elsewhere += other.lineKm;
  }
  const share = battle.lineKm + elsewhere > 0 ? battle.lineKm / (battle.lineKm + elsewhere) : 1;
  return Math.max(0, Number(run.strengthOf(member)) || 0) * share;
});

// A troop that has just been raised is stood where it would stay: not nearer
// the other side's ground than it would bear, nor further back than it would
// leave be. So a front nobody pushes is at rest from its first day.
const settleRaised = (battle, side, raised) => {
  const { field, place } = battle;
  const toOther = measure(battle)[1 - side];
  const toward = [0, 0];
  for (const troop of raised) {
    const depth = standOff(troop, place.kmAt);
    for (let round = 0; round < 6; round += 1) {
      const onOwn = stands(field, side, troop.x, troop.y);
      const away = onOwn ? awayOf(battle, side, troop.x, troop.y) : 0;
      if (!onOwn || away < depth * 0.6) {
        const behind = placeBehind(battle, side, troop, depth);
        if (!behind || (behind[0] === troop.x && behind[1] === troop.y)) break;
        [troop.x, troop.y] = behind;
      } else if (away > depth * 3 && downhill(field, toOther, troop.x, troop.y, toward)) {
        const step = away - depth * 2;
        if (!stands(field, side, troop.x + toward[0] * step, troop.y + toward[1] * step)) break;
        troop.x += toward[0] * step;
        troop.y += toward[1] * step;
      } else break;
    }
  }
};

// A side's counters shared among its members by their weights (shareOut),
// each held to what it can raise itself (`caps`): what one cannot take goes to
// the next that can, in the order of the side's list.
const capQuota = (quota, caps) => {
  const kept = quota.map((count, at) => Math.min(count, caps[at]));
  let spare = quota.reduce((sum, count) => sum + count, 0) - kept.reduce((sum, count) => sum + count, 0);
  for (let at = 0; spare > 0 && at < kept.length; at += 1) {
    const room = caps[at] - kept[at];
    if (room > 0) {
      const take = Math.min(room, spare);
      kept[at] += take;
      spare -= take;
    }
  }
  return kept;
};

// Raises both sides' troops on a battle that has just opened, and stands them
// along the line: nobody has ordered anything yet, so the weight is even, and
// what makes the line uneven is the troops themselves.
export const raiseTroops = (battle, run, only = -1, fronts = run.input?.authored) => {
  const line = measureLine(battle.field, traceContour(battle.field));
  battle.lineKm = line.total;
  const members = [memberWeights(battle, run, 0), memberWeights(battle, run, 1)];
  const strengths = members.map((list) => list.reduce((sum, weight) => sum + weight, 0));
  const { counts, quality } = sizeSides(line.total, strengths, battle.effort, run.troops);
  // A scenario may say how many each side of a front begins with
  // (scenarioFronts.js): only while a new game's fronts are being built.
  const said = authoredTroops(fronts, battle.sides);
  // And how they stand there: along the line, or in swarms (swarms.js). Where it does not say, as the run's wars are fought.
  const forms = authoredForms(fronts, battle.sides);
  if (said) for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) if (said[side] > 0) counts[side] = said[side];
  // Explicit placements were admitted before filling. A rejected or distant
  // placement may leave a gap, never a generated substitute in placed mode.
  for (const side of [0, 1]) {
    const plan = battle.openingDeployment?.[side];
    if (plan?.mode === "placed") counts[side] = 0;
    else if (plan?.mode === "fill") counts[side] = Math.max(counts[side], plan.ids.length);
  }
  // (Troops that are there already, come from a country's forces at home, are part of them: home.js.)
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) counts[side] = Math.max(0, counts[side] - liveCount(battle.troops[side]));
  battle.quality = quality.map((value, side) => (only >= 0 && side !== only ? battle.quality[side] : round3(value)));
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
    // (On a border fortified in peace only the side that deploys there raises troops.)
    if (only >= 0 && side !== only) continue;
    // (No more than its members have the men for: manpower.js. Weighing countries' own military figures,
    // each member only what it has itself, its last men as a counter at part strength, and a member with
    // no army nothing: military.js.)
    const military = run.mech?.military === true;
    const wholes = battle.sides[side].map((member, at) => (battle.gone[side].has(at) || (military && landWorth(run.militaryOf(member)) === 0) ? 0 : formationsLeft(run, member) + readyOnFront(battle, run, member)));
    const parts = military ? battle.sides[side].map((member, at) => (battle.gone[side].has(at) || landWorth(run.militaryOf(member)) === 0 ? 0 : partLeft(run, member))) : null;
    const caps = military ? wholes.map((whole, at) => whole + (parts[at] > 0 ? 1 : 0)) : wholes;
    const room = Math.max(0, Math.min(counts[side], MAX_TROOPS_PER_SIDE - battle.troops[side].length, military ? caps.reduce((sum, cap) => sum + cap, 0) : sideFormationsLeft(run, battle, side)));
    battle.base[side] = round3(members[side].reduce((sum, weight) => sum + weight, 0));
    battle.pool[side] += room * POOL_PER_TROOP * battle.edge[side].reserves;
    const first = battle.troops[side].length;
    for (const kind of kindsFor(room, run.era)) battle.troops[side].push(createTroop({ kind }));
    const raised = battle.troops[side].slice(first);
    if (raised.length === 0) continue;
    // New troops begin on their own ground along the line, in the order they
    // are listed, so that each body of ground has its share of them; then each
    // is stood at the place an evenly held line gives its rank, shifted and
    // set back by what it drew: there is nowhere for it to have come from.
    const own = side === HOLDER_SIDE_A ? line.contour.cellA : line.contour.cellB;
    const fallback = battle.field.holders.indexOf(side);
    raised.forEach((troop, index) => {
      let vertex = Math.min(line.count - 1, Math.floor(((index + 0.5) * line.count) / raised.length));
      while (vertex > 0 && own[vertex] < 0) vertex -= 1;
      const home = own[vertex] >= 0 ? own[vertex] : fallback;
      troop.x = (home % battle.field.cols) + 0.5;
      troop.y = Math.floor(home / battle.field.cols) + 0.5;
      drawTraits(troop, battle.seed, battle.name, side, first + index, battle.even);
    });
    planLanes(battle, side, line);
    // Keep an author's coordinates when generated formations join the line.
    if (battle.openingDeployment?.[side] || first > 0) {
      const troops = battle.troops.slice();
      troops[side] = raised;
      standAtPlaces({ ...battle, troops }, side);
    } else standAtPlaces(battle, side);
    settleRaised(battle, side, raised);
    // Each member's share of the counters, the ally whose ground a counter
    // stands on taking it where it still has some to take.
    const shared = shareOut(raised.length, members[side].some((weight) => weight > 0) ? members[side] : members[side].map((weight, index) => (battle.gone[side].has(index) ? 0 : 1)));
    const quota = capQuota(shared, caps);
    const waiting = [];
    for (const troop of raised) {
      const cell = Math.max(0, ownCell(battle.field, side, troop.x, troop.y));
      const local = battle.sides[side].findIndex((member) => fold(member) === fold(run.controllerOf(battle.arena.ids[battle.arena.region[cell]])));
      if (local >= 0 && quota[local] > 0) {
        troop.owner = local;
        quota[local] -= 1;
      } else waiting.push(troop);
    }
    let owner = 0;
    for (const troop of waiting) {
      while (owner < quota.length - 1 && quota[owner] <= 0) owner += 1;
      troop.owner = owner;
      quota[owner] -= 1;
    }
    // Weighing countries' own military figures, each member's counters are of its
    // own unit mix, and the last of a member that had only part of one more is at that part.
    if (military) {
      battle.sides[side].forEach((member, owner) => {
        const mine = raised.filter((troop) => troop.owner === owner);
        if (mine.length === 0) return;
        const kinds = kindsFor(mine.length, run.era, mixOf(run.militaryOf(member)));
        mine.forEach((troop, index) => { troop.kind = kinds[index]; });
        if (mine.length > wholes[owner] && parts[owner] > 0) mine[mine.length - 1].strength = Math.round(100 * parts[owner]);
      });
    }
    // Weighing a war's mustering (muster.js): of each member's counters only those its curve has brought
    // in by now stand on the line; the rest are owed, and come in day by day (engine.js musterDay).
    let present = raised;
    const war = run.wars.get(battle.warId);
    // (A border built up in peace musters too, from the day it was ordered: march.js.)
    const building = battle.status === "standing" && run.mech?.muster === true && marchesFor(run, battle);
    if (mustersFor(run, war) || building) {
      const today = run.dateOf(run.day);
      // (The side that began the war is the war's first: it called up its levies before it declared.)
      const starter = !building && (battle.swap ? 1 - side : side) === HOLDER_SIDE_A;
      const keep = new Set();
      const owed = [];
      battle.sides[side].forEach((member, owner) => {
        const mine = raised.filter((troop) => troop.owner === owner);
        if (mine.length === 0) return;
        const began = building ? today : war.began;
        // A new front in an older war must not rescale its past elapsed days.
        const d = diffGameDays(began, today) === 0 ? musterDurationOf(run, member) : MUSTER_DURATION_NEUTRAL;
        const head = headStartOf(run, member, starter, d);
        const since = head > 0 ? addGameDays(began, -head) || began : began;
        const days = diffGameDays(since, today);
        const share = days === null ? 1 : musterShare(run, member, days, d);
        const now = Math.min(mine.length, Math.floor(mine.length * share));
        for (const at of spreadPick(mine.length, now)) keep.add(mine[at]);
        owed.push({ o: owner, t: mine.length, r: now, f: since, mine, ...(d !== MUSTER_DURATION_NEUTRAL ? { d } : {}) });
      });
      // (A side stands with no fewer than the least it may, troops.js troopsLeast: the largest levy gives them.)
      const least = Math.min(raised.length, troopsLeast(run.troops));
      for (const entry of owed.slice().sort((a, b) => b.t - a.t || a.o - b.o)) {
        for (const troop of entry.mine) {
          if (keep.size >= least) break;
          if (keep.has(troop)) continue;
          keep.add(troop);
          entry.r += 1;
        }
      }
      present = raised.filter((troop) => keep.has(troop));
      if (present.length < raised.length) {
        battle.troops[side] = [...battle.troops[side].slice(0, first), ...present];
        battle.pool[side] -= (raised.length - present.length) * POOL_PER_TROOP * battle.edge[side].reserves;
        for (const entry of owed) if (entry.r < entry.t) battle.levy[side].push({ o: entry.o, t: entry.t, r: entry.r, f: entry.f, ...(entry.d !== undefined ? { d: entry.d } : {}) });
      }
    }
    // Where the side fights in swarms they gather behind the line, each swarm under a general of its own (swarms.js).
    if ((forms?.[side] || run.warfare) === SWARM_FORM) raiseSwarms(battle, side, present);
    // And they are called up inside their country, and march there (march.js).
    if (marchesFor(run, battle, war)) sendInland(battle, run, side, present);
    // Each is drawn from the people of the country it is.
    for (const troop of present) if (!callStanding(battle,run,side,troop)) draw(run, battle.sides[side][troop.owner], military ? (troop.strength / 100) * menOf(run, battle.sides[side][troop.owner]) : run.menEach);
  }
  battle.planKey = "";
};

// ---- named formations ----------------------------------------------------------

const KIND_OF_TYPE = { __proto__:null, infantry: KIND_INFANTRY, garrison: KIND_INFANTRY, armor: KIND_ARMOUR, artillery: KIND_ARTILLERY };
export const isLandFormation = (unit) => KIND_OF_TYPE[String(unit?.type ?? "")] !== undefined;

// A named troop of one of the scenario's own unit types (runtime/unitTypes.js: a formation whose unitType is one of
// input.unitTypes) hits, holds and goes by its type's figures: kept on the troop for every morning (dawn.js), and its
// punch, guard and legs where no morning sets them (a run with none of the newer mechanics on). A troop of no such
// type is left as it is.
export const stampUnitType = (troop, figures) => {
  if (!troop || !figures || figures === ORDINARY) return;
  troop.typeAttack = figures.attack;
  troop.typeToughness = figures.toughness;
  troop.typeSpeed = figures.speed;
  troop.punch = figures.attack;
  troop.guard = figures.toughness;
  troop.legs = figures.speed;
};

export function stampRecruitType(troop, types, owner) {
  if (typeForDesign(types,troop.recruit,owner)) stampUnitType(troop, unitFigures(types,troop.recruit));
}

// Strength remains a percentage of the formation itself. A detachment at
// 100% has its own full complement, not a division's men, kit or firepower.
// The same cursor is shared by all fronts. run.taken also survives an
// engine continuation. The saved world advances only on applying the result.
function nextStanding(battle, run, member) {
  if (!run.input?.nationalRosters?.length || battle.home || battle.named.length >= MAX_NAMED_TROOPS) return null;
  const row = rosterOf(run.input,member);
  if (!row) return null;
  const cursor = {...row};
  while (cursor.used < cursor.count && run.taken.has(slotId(cursor))) cursor.used++;
  if (!availableSlots(cursor,run.dateOf(run.day)) || run.input.units?.some(u=>u.id===slotId(cursor))) return null;
  return cursor;
}
export function readyOnFront(battle, run, member) {
  const row = nextStanding(battle,run,member);
  return row ? Math.min(MAX_NAMED_TROOPS - battle.named.length, availableSlots(row,run.dateOf(run.day))) : 0;
}
export function callStanding(battle,run,side,troop) {
  if (troop.strength !== 100) return false;
  const owner = battle.sides[side][troop.owner];
  const row = nextStanding(battle,run,owner);
  if (!row) return false;
  const [lng,lat] = battle.place.toLngLat(troop.x,troop.y);
  const unit = standingUnit(row,lng,lat);
  troop.kind = 0;
  troop.named = true;
  stampPersonnel(troop,run,owner,row.personnel);
  battle.named.push({s:side,i:battle.troops[side].indexOf(troop),name:unit.name,unitId:unit.id,personnel:row.personnel});
  run.taken.add(unit.id);
  run.unitChanges.push({unitId:unit.id,committedTo:battle,standing:{country:owner,date:run.dateOf(run.day),lng,lat}});
  return true;
}

function stampPersonnel(troop, run, name, personnel) {
  if (!validPersonnel(personnel)) return;
  troop.personnel = personnel;
  troop.counterWeight = personnel / menOf(run, name);
}

// Apply to fresh or newly decoded named troops after normal unit-type figures.
// No scale accumulates over days. Supply follows local conditions up to the
// formation's ceiling, while rest and movement change fatigue and entrenchment.
export function stampFormationCondition(troop, unit, entering) {
  const raw = unit?.frontService?.condition;
  if (!raw) return;
  const {condition:values} = readGroundCondition(raw);
  if (!values) return;
  troop.formationCondition = values;
  stampDeploymentCondition(troop,values,entering);
  if (values.readiness != null || values.training != null) {
    const readiness = (values.readiness ?? 100) / 100;
    // Use formationPower's training scale. Training quality does not
    // change the date a recruit finishes its mandatory training.
    const effectiveness = readiness * (0.25 + 0.75 * ((values.training ?? 100) / 100));
    stampUnitType(troop, {
      attack: (troop.typeAttack ?? 1) * effectiveness,
      toughness: (troop.typeToughness ?? 1) * effectiveness,
      speed: (troop.typeSpeed ?? 1) * readiness,
    });
  }
}

export function stampDeploymentCondition(troop, values, entering) {
  if (entering) {
    if (values.fatigue != null) troop.fatigue = values.fatigue / 100;
    if (values.entrenchment != null) troop.dig = values.entrenchment / 100;
  }
  if (values.supply != null) {
    troop.supplyLimit = values.supply / 100;
    troop.supply = Math.min(troop.supply ?? 1, troop.supplyLimit);
  }
}

// Recover the original complement before restoring replacements or charging
// losses on thawed ground. Existing saves may only have the backing unit.
function stampNamedTypes(battle, run, read, named) {
  const units = run.input?.units;
  const types = run.input?.unitTypes;
  if (!named.length) return;
  const byId = new Map((Array.isArray(units) ? units : []).map(unit => [unit?.id, unit]));
  for (const entry of named) {
    const troop = read[entry.s]?.[entry.i];
    if (!troop?.named) continue;
    const unit = byId.get(entry.unitId);
    if (entry.sender) {
      troop.sender=entry.sender;
      troop.manual=true;
    }
    if (unit && Array.isArray(types) && types.length) stampUnitType(troop, unitFigures(types, unit));
    stampFormationCondition(troop, unit, false);
    const personnel = entry.personnel ?? personnelOfFormation(unit);
    stampPersonnel(troop, run, troop.sender || battle.sides[entry.s][troop.owner], personnel);
  }
}

// Takes a formation of the world's into a battle as a named troop, at its own
// place and strength. false when it does not belong here: not a land
// formation, not a member's, off the frame, too far from the line, or no room.
export const absorbUnit = (battle, run, unit, { anyDistance = false, day = Math.max(run.day, battle.openedDay) } = {}) => {
  const kind = KIND_OF_TYPE[String(unit?.type ?? "")];
  const unitId = String(unit?.id ?? "").trim();
  const post=unit?.frontService?.post;
  const duty=post && dutyOnFront(run,battle,unit,day);
  if (post && !duty) return false;
  const serving=duty?.member || unit?.ownerCode || unit?.owner;
  const side = sideOfName(battle,serving);
  if (kind === undefined || !unitId || side < 0 || unit.covert || unit.status === "pending" || unit.status === "defeated" || unit.strength === 0) return false;
  // (Weighing countries' own military figures, one with no army fields none: military.js.)
  if (run.mech?.military && landWorth(run.militaryOf(unit?.ownerCode ?? unit?.owner)) === 0) return false;
  if (battle.named.some((entry) => entry.unitId === unitId)) return false;
  if (!readyForLandDuty(unit, run.dateOf?.(day)) || run.unavailableUnits?.has(unitId)) return false;
  if (isPostedFormation(unit) && unit.status && unit.status !== "idle" && !(post?.arrive && unit.status==="moving")) return false;
  if (unit.frontService?.kind==="garrison" && !anyDistance) return false;
  if (battle.troops[side].length >= MAX_TROOPS_PER_SIDE || battle.named.length >= (anyDistance || isPostedFormation(unit) ? MAX_NAMED_TROOPS : MAX_AUTO_NAMED_TROOPS)) return false;
  const [lng,lat]=post?.arrive ? post.to : [Number(unit.lng),Number(unit.lat)];
  if (post?.arrive && fold(run.controllerOf(post.region)) !== fold(post.host)) return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  const [x, y] = battle.place.toCell(lng, lat);
  if (!(x >= 0) || !(y >= 0) || x >= battle.field.cols || y >= battle.field.rows) return false;
  // A foreign posting confers no right to fight across a border. Only a
  // friendly holder on this front can receive troops from the reserve.
  if ((isPostedFormation(unit) || (anyDistance && battle.openingArmiesById?.[side]?.has(unitId)))
      && battle.field.holders[cellAt(battle.field,x,y)] !== side) return false;
  if (!anyDistance) {
    const contour = traceContour(battle.field);
    const reach = NAMED_WITHIN_KM / battle.place.kmAt(y);
    const near = reach <= REDISTANCE_REACH_CELLS ? nearestOnContour(battle.field, contour, x, y, reach) : nearestVertexDistance(contour, x, y);
    if (!(near <= reach)) return false;
  }
  const owner = battle.sides[side].findIndex((member) => fold(member) === fold(serving));
  const strength = Math.min(100, Math.max(1, Number(unit.strength) || 100));
  const troop = createTroop({ x, y, strength, kind, owner, named: true });
  // (A formation of one of the scenario's own unit types fights by its type's figures.)
  stampUnitType(troop, unitFigures(run.input?.unitTypes, unit));
  const recruit=recruitOf(unit.frontService?.division,kind);
  if (recruit) {
    troop.recruit=recruit;
    stampRecruitType(troop,run.input?.unitTypes,unit.ownerCode);
    trainFormation(troop,run.dateOf(day),run.shortageOf(unit.ownerCode));
  }
  if (duty?.volunteer) {
    troop.sender=unit.ownerCode;
    troop.manual=true;
  }
  stampFormationCondition(troop, unit, true);
  stampPersonnel(troop, run, unit.ownerCode ?? serving, personnelOfFormation(unit)??duty?.standard);
  battle.troops[side].push(troop);
  battle.named.push({ s: side, i: battle.troops[side].length - 1, ...(troop.sender ? {sender:troop.sender}:{}), name: String(unit.name ?? "").trim(), unitId, ...(troop.personnel ? {personnel:troop.personnel} : {}) });
  // The battle itself, not its name: a battlefield may still be named by its first order.
  run.unitChanges.push({ unitId, committedTo: battle, ...(post?.arrive ? {lng,lat} : {}) });
  battle.planKey = "";
  return true;
};

const nearestVertexDistance = (contour, x, y) => {
  let best = Infinity;
  for (let vertex = 0; vertex < contour.x.length; vertex += 1) {
    const dx = contour.x[vertex] - x;
    const dy = contour.y[vertex] - y;
    if (dx * dx + dy * dy < best) best = dx * dx + dy * dy;
  }
  return Math.sqrt(best);
};

// A battle is over: its named formations go back to the world where they
// stand, and the ones that fell are struck off.
export const releaseNamed = (battle, run) => {
  for (const entry of battle.named) {
    const troop = battle.troops[entry.s][entry.i];
    if (!troop || entry.reported) continue;
    entry.reported = true;
    if (!isLive(troop)) {
      run.unitChanges.push({ unitId: entry.unitId, committedTo: "", remove: true });
      continue;
    }
    const [lng, lat] = battle.place.toLngLat(troop.x, troop.y);
    run.unitChanges.push({ unitId: entry.unitId, committedTo: "", lng, lat, strength: Math.round(troop.strength) });
  }
};

// A named formation that fell during the run is struck off the world's list
// when the run is saved; its counter stays in the record until the next run.
const reportTheFallen = (battle, changes) => {
  for (const entry of battle.named) {
    const troop = battle.troops[entry.s][entry.i];
    if (troop && !isLive(troop) && !entry.reported) changes.push({ unitId: entry.unitId, committedTo: "", remove: true });
  }
};

// ---- from a record, and back ---------------------------------------------------

// A saved battlefield opened out to be worked on. `arena` is its frame's.
export const loadBattle = (run, record, arena) => {
  const battle = createBattle(run, {
    name: record.name,
    warId: record.warId,
    sides: record.sides,
    frame: record.frame,
    arena,
    openedDate: record.openedDate,
    openedDay: 0,
  });
  battle.status = record.status;
  battle.fresh = false;
  // A country's forces at home (home.js).
  battle.home = record.home === true;
  beginPersonnel(battle, run, record);
  setHandicap(battle, run);
  // Who the map draws each region as: the names the last run left for the
  // regions it listed. A region it did not list is shown as its holder in name.
  const carry = record.brief?.carry ?? {};
  if (Array.isArray(carry.mapReserves)) battle.mapReserves = new Set(carry.mapReserves.filter(id => typeof id === "string" && id.length <= 120));
  for (const entry of Array.isArray(record.contested) ? record.contested : []) {
    if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string" && entry[0] && entry[1]) battle.shown.set(entry[0], entry[1]);
  }
  readRegions(battle, run);
  battle.field = unpackField(arena, record.field, battle.regionSide, battle.iceSide);
  const read = [decodeTroops(record.troops[0]).map(createTroop), decodeTroops(record.troops[1]).map(createTroop)];
  // Which standing order each troop was serving when the last run ended.
  battle.served = Array.isArray(carry.under) && carry.under.length === 2;
  if (battle.served) {
    read.forEach((list, side) => list.forEach((troop, index) => {
      const serves = Array.isArray(carry.under[side]) ? carry.under[side][index] : -1;
      troop.serves = Number.isInteger(serves) ? serves : -1;
      if (carry.manual?.[side]?.[index] === true) troop.manual = true;
    }));
  }
  // And, of those on a route drawn for them, which of its points each was making for.
  read.forEach((list, side) => list.forEach((troop, index) => {
    const next = Array.isArray(carry.next) && Array.isArray(carry.next[side]) ? carry.next[side][index] : -1;
    troop.next = Number.isInteger(next) && next >= 0 ? next : -1;
  }));
  // Which general each troop is under, and what the generals are called.
  read.forEach((list, side) => list.forEach((troop, index) => {
    const recruit = recruitOf(carry.recruits?.[side]?.[index], troop.kind);
    if (recruit && troop.strength > 0) {
      troop.recruit = recruit;
      stampRecruitType(troop,run.input?.unitTypes,troop.sender ?? battle.sides[side][troop.owner]);
      trainFormation(troop, run.dateOf(0), run.shortageOf(battle.sides[side][troop.owner]));
    }
    const command = Array.isArray(carry.command) && Array.isArray(carry.command[side]) ? carry.command[side][index] : -1;
    troop.command = Number.isInteger(command) && command >= 0 && command < MAX_COMMANDS ? command : -1;
  }));
  // How worn out each troop was (fatigue.js), where the last run kept it: fresh where it did not.
  if (Array.isArray(carry.tired)) {
    read.forEach((list, side) => {
      const levels = decodeLevels(carry.tired[side]);
      list.forEach((troop, index) => { troop.fatigue = levels[index] ?? 0; });
    });
  }
  // The day a country's forces at home were last called up (home.js): once a day at most.
  if (battle.home) battle.recruitDraft = recruitDraft(carry.recruitDraft);
  battle.calledOn = typeof carry.called === "string" ? carry.called : "";
  // When each side's own staff last called up troops (engine.js staffCallUp): it waits its days across runs.
  battle.mobilised = [0, 1].map((side) => (Array.isArray(carry.mobilised) && typeof carry.mobilised[side] === "string" ? carry.mobilised[side] : ""));
  // Where each troop still on its way to the line is going (march.js).
  if (Array.isArray(carry.march)) {
    read.forEach((list, side) => {
      const goals = readMarch(carry.march[side], list.length);
      list.forEach((troop, index) => { if (goals[index] >= 0) troop.goal = goals[index]; });
    });
  }
  battle.generals = readGenerals(carry.generals);
  battle.armies = readGenerals(carry.armies);
  battle.armyStyles = readStyles(carry.armyStyles,MAX_COMMANDS);
  battle.talk = readTalk(carry.talk);
  battle.delegation = readDelegation(carry.delegation, battle.sides);
  // Which generals' troops are swarms (swarms.js).
  battle.swarms = readSwarms(carry.swarms).map((list) => new Set(list));
  // The plans a side keeps (plans.js) are not the engine's: it hands them on.
  battle.plans = Array.isArray(carry.plans) ? carry.plans : null;
  // Where a side's countries' new troops come in (deploy.js): drawn in the war room, handed on.
  battle.reserveCommands = [0,1].map(s => {
    const n = carry.reserveCommands?.[s];
    return Number.isInteger(n) && n >= 0 && n < MAX_COMMANDS ? n : -1;
  });
  battle.deploy = Array.isArray(carry.deploy) ? readDeploy(carry.deploy) : null;
  // What each side's own staff last said its plan was (engine.js noteStaffPlan), handed on.
  battle.staffPlans = readStaffPlans(carry.staff);
  // What this battlefield's war has come to so far (chronicle.js), for its report once it is over.
  battle.chronicle = readChronicle(record.chronicle);
  // What the members are still owed of their levies (muster.js).
  battle.levy = readLevy(carry.levy);
  if (run.input?.landSeed && (record.status === "active" || record.status === "frozen") && record.asOf === run.input.fromDate) {
    loadMotion(battle, record, read);
  }
  stampNamedTypes(battle, run, read, record.named);
  beginReplacements(battle, run, record, read);
  // Troops left on ice that has thawed since (climate.js) get off it as they can: to the nearest ground of
  // their side, at a cost; one with none within reach is lost with it.
  read.forEach((list, side) => list.forEach((troop) => {
    if (!(troop.strength > 0)) return;
    const cell = cellAt(battle.field, troop.x, troop.y);
    if (cell >= 0 && battle.field.play[cell]) return;
    const to = nearestHeld(battle.field, side, troop.x, troop.y, THAW_REACH_CELLS);
    if (to < 0) {
      takeLoss(battle, side, troop, 0);
      return;
    }
    troop.x = (to % battle.field.cols) + 0.5;
    troop.y = Math.floor(to / battle.field.cols) + 0.5;
    takeLoss(battle, side, troop, troop.strength * (1 - THAW_LOSS));
  }));
  const kept = dropTheDead(read, record.named);
  battle.troops = kept.troops;
  battle.armyPlans = readArmyPlans(carry.armyPlans, battle.sides).map((plans,side) =>
    remapPlanTroops(plans,(i,plan) => {
      const t = read[side][i];
      if (t?.command === plan.command && battle.sides[side][t.owner] === plan.by) return kept.moved[side].get(i);
    }));
  battle.named = kept.named;
  battle.pool = record.pool.slice();
  battle.base = record.base.slice();
  battle.quality = record.quality.slice();
  battle.effort = record.effort.slice();
  if (Array.isArray(record.mind)) battle.mind = record.mind.map((list) => (Array.isArray(list) ? list.slice() : []));
  battle.orders = record.orders.map((order, index) => {
    const stood = Array.isArray(carry.ages) && Number.isFinite(carry.ages[index]) ? carry.ages[index] : diffGameDays(order.since, run.input.fromDate);
    return { ...order, age: Math.max(0, Math.floor(Number(stood) || 0)) };
  });
  watchAssault(battle);
  battle.halts = (Array.isArray(carry.halts) ? carry.halts : [])
    .filter((halt) => (halt?.s === 0 || halt?.s === 1) && halt.days > 0)
    .map((halt) => ({ s: halt.s, sector: String(halt.sector ?? "all"), days: Math.floor(halt.days) }));
  battle.anchors = (Array.isArray(carry.anchors) ? carry.anchors : [])
    .filter((anchor) => (anchor?.s === 0 || anchor?.s === 1) && Number.isFinite(anchor.x) && Number.isFinite(anchor.y))
    .map((anchor) => ({ s: anchor.s, x: anchor.x, y: anchor.y }));
  battle.pockets = (Array.isArray(carry.pockets) ? carry.pockets : [])
    .filter((pocket) => (pocket?.s === 0 || pocket?.s === 1) && Number.isInteger(pocket.cell))
    .map((pocket) => ({ s: pocket.s, cell: pocket.cell, days: Math.max(0, Math.floor(Number(pocket.days) || 0)), km2: 0, siege: "", told: pocket.told === true }));
  battle.log = record.log.map((entry) => ({ ...entry }));
  battle.logFrom = battle.log.length;
  battle.quiet = Math.max(0, Math.floor(Number(carry.quiet) || 0));
  battle.away = [carry.away?.[0] === true, carry.away?.[1] === true];
  battle.sentHome = new Map((Array.isArray(carry.sentHome) ? carry.sentHome : [])
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === "string" && entry[0] && (entry[1] === 0 || entry[1] === 1))
    .slice(0, MAX_NAMED_TROOPS)
    .map(([unitId, side]) => [unitId, side]));
  return battle;
};

// A new battle on a frame, where two sides at war touch. null when they do not
// touch on this ground after all.
//   home   a country's forces at home (home.js): they may stand where its land touches nobody's of the other side
export const openBattle = (run, { name, warId, sides, frame, arena, day, home = false }) => {
  const battle = createBattle(run, { name, warId, sides, frame, arena, openedDate: run.dateOf(day), openedDay: day });
  battle.home = home === true;
  beginPersonnel(battle, run);
  beginReplacements(battle, run);
  setHandicap(battle, run);
  readRegions(battle, run);
  battle.field = openField(arena, run.input.map.regions, battle.regionSide, battle.iceSide);
  if (!battle.field || (!battle.home && traceContour(battle.field).segments === 0)) return null;
  lineLength(battle);
  return battle;
};

// The rings round the ground each side holds that is not its home ground, by
// who each region is shown as belonging to: what the map hatches. A ring is
// marked with the side that holds the ground.
const takenRings = (battle) => {
  const { field } = battle;
  const { cols, rows, size } = field;
  const rings = [];
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
    // A field of its own: inside where this side holds another's ground, and a
    // cell further out all round, so the hatch covers every such cell whole.
    const taken = new Uint8Array(size);
    let any = false;
    for (let index = 0; index < size; index += 1) {
      if (field.holders[index] !== side || battle.homes[index] === side) continue;
      taken[index] = 1;
      any = true;
    }
    if (!any) continue;
    const scratch = {
      cols,
      rows,
      size,
      edits: 0,
      contour: null,
      contourEdits: -1,
      play: new Uint8Array(size).fill(1),
      holders: new Uint8Array(size).fill(HOLDER_SIDE_B),
      phi: new Float64Array(size).fill(FAR_CELLS),
      ghost: Int32Array.from({ length: size }, (_, index) => index),
      pieceFrom: new Int32Array(size * 2).fill(-1),
      pieceTo: new Int32Array(size * 2).fill(-1),
    };
    for (let index = 0; index < size; index += 1) {
      const col = index % cols;
      const row = (index - col) / cols;
      if (col === 0 || row === 0 || col === cols - 1 || row === rows - 1) continue;
      let inside = taken[index] === 1;
      for (let dy = -1; dy <= 1 && !inside; dy += 1) {
        for (let dx = -1; dx <= 1 && !inside; dx += 1) inside = taken[index + dy * cols + dx] === 1;
      }
      if (!inside) continue;
      // Against the other side the edge of the hatch is the front line itself:
      // both keep the distances the field has. A wall beside it is simply inside.
      const other = field.holders[index] === 1 - side;
      const distance = field.play[index] ? Math.max(1 / 64, Math.abs(field.phi[index])) : 0.5;
      scratch.phi[index] = other ? distance : -distance;
      scratch.holders[index] = other ? HOLDER_SIDE_B : HOLDER_SIDE_A;
    }
    const contour = traceContour(scratch);
    const flags = new Uint8Array(contour.x.length).fill(side);
    for (const strand of drawLine(contour, flags)) if (strand.closed) rings.push(strand);
  }
  return rings;
};

// The orders given by hand that send troops somewhere (an attack of any kind,
// a route drawn for them) and have stopped getting them anywhere: not one of
// the troops that serve it has got further in HAND_STALL_DAYS. Such an order
// has been carried out as far as it can be: it is given up, and its troops go
// back to what their stretch of the line is told. A troop drawn off to close
// on a pocket or to storm a place is at work, and comes back to its way.
// `serving` says which standing order each troop serves, a list a side.
const stuckOrders = (battle, serving, day) => {
  const going = new Map();
  battle.troops.forEach((list, side) => list.forEach((troop, index) => {
    const standing = serving[side][index];
    if (!standing || !standing.chosen || !isAttack(standing.order)) return;
    const live = troop.order && !troop.order.done ? troop.order : null;
    const way = live && live.kind === "way" ? live : null;
    const moves = troop.speedFactor === 0 || !way || day - (way.markDay ?? way.since) < HAND_STALL_DAYS;
    going.set(standing, going.get(standing) === true || moves);
  }));
  const stuck = new Set();
  for (const [order, moves] of going) if (!moves) stuck.add(order);
  return stuck;
};

// A campaign may run for one day or a month between saves. A hand order
// that stalled on Tuesday must end on Tuesday in either case. Leave troops
// actively reducing a pocket or assaulting a place alone (see stuckOrders).
export const releaseStalledOrders = (battle, day) => {
  if (!battle.orders.some((o) => o.chosen && isAttack(o.order))) return null;
  const serving = battle.troops.map((side) => side.map((t) => standingOf(battle, t)));
  const stuck = stuckOrders(battle, serving, day);
  if (!stuck.size) return null;
  for (const order of stuck) if (battle.openingAssault?.has(order)) order.stalled = true;
  battle.orders = battle.orders.filter((o) => !stuck.has(o));
  battle.ordersChanged += 1;
  return serving.map((side, s) => {
    const released = new Set();
    side.forEach((order, i) => {
      if (!stuck.has(order)) return;
      battle.troops[s][i].order = null;
      released.add(i);
    });
    return released;
  });
};

// The plans a side keeps, as they are handed on. A diversion is a movement
// drawn to be stolen while it is still to come: once days of fighting have
// passed over it there is nothing left of it to steal, and it is not kept. (A
// Board operation's entry is kept: it says the operation was sent, and is not
// to be sent again.)
const plansKept = (battle) => {
  if (!Array.isArray(battle.plans) || battle.daysRun <= 0) return battle.plans;
  return battle.plans.map((list) => (Array.isArray(list) ? list.filter((plan) => plan?.kind !== "diversion") : list));
};

// The record of a battle as it stands. `day` is the day of the run it is
// written on; `changes` takes the named formations that fell.
// What a side's own staff last said its plan was, as a record keeps it (engine.js noteStaffPlan): [plan | null, plan | null].
const readStaffPlans = (value) => {
  if (!Array.isArray(value)) return null;
  const read = [0, 1].map((side) => {
    const plan = value[side];
    if (!plan || typeof plan !== "object" || typeof plan.plan !== "string" || !plan.plan) return null;
    return {
      plan: plan.plan.slice(0, 80),
      ...(typeof plan.at === "string" && plan.at ? { at: plan.at.slice(0, 120) } : {}),
      since: String(plan.since ?? "").slice(0, 40),
      n: Number(plan.n) > 0 ? Math.floor(Number(plan.n)) : 0,
    };
  });
  return read.some(Boolean) ? read : null;
};

// How well supplied each cell a side holds is, for the War Room's map (GameUI/warRoom.jsx): 1 supplied, 2 stretched
// (past where supplies come in full: supply.js), 3 cut off; 0 where neither side holds it. Packed as the mask is.
const SUPPLY_STRETCHED = 0.9;
const supplyLevels = (battle) => {
  const { field } = battle;
  const levels = new Uint8Array(field.size);
  for (let cell = 0; cell < field.size; cell += 1) {
    const holder = field.holders[cell];
    if (holder !== HOLDER_SIDE_A && holder !== HOLDER_SIDE_B) continue;
    if (battle.fed?.[holder] && battle.fed[holder][cell] !== 1) {
      levels[cell] = 3;
      continue;
    }
    const supply = battle.supply?.[holder]?.[cell] ?? 0;
    levels[cell] = supply > 0 && supply < SUPPLY_STRETCHED ? 2 : 1;
  }
  return levels;
};

const within = (value) => Math.min(Math.floor(value) + 1 - 1 / TROOP_UNITS, Math.max(Math.floor(value), Math.round(value * TROOP_UNITS) / TROOP_UNITS));

const nextWaypoints = (battle, serving, orders) => {
  return battle.troops.map((list, side) => list.map((troop, index) => {
    const standing = serving[side][index];
    if (!standing || !orders.includes(standing) || !Array.isArray(standing.way) || standing.way.length === 0) return -1;
    let way = troop.order && !troop.order.done ? troop.order : null;
    if (way && way.kind !== "way") way = way.resume && !way.resume.done ? way.resume : null;
    if (!way || way.kind !== "way" || way.word !== "path" || !Number.isInteger(way.skip)) return -1;
    // A leg whose end it has crossed today is behind it, though it has not yet turned onto the next.
    let leg = way.leg;
    while (leg < way.legs.length - 1 && leftOnLeg(way.legs[leg], troop) <= 0) leg += 1;
    return way.skip + leg;
  }));
};

// Read current orders as the same board a reopened front would present.
// Keep this free of saveBattle's casualty, recorder and supply work.
// An advance is reported as one arrow per general. Reassigning commands
// from current positions would send the defenders to a different arrow.
const commandRows = (battle) => battle.troops.map((list) => list.map((troop) => (isLive(troop) ? troop.command : -1)));

export const watchRecord = (battle) => {
  const serving = battle.troops.map((list) => list.map((troop) => standingOf(battle, troop)));
  const orders = battle.orders;
  return {
    sides: battle.sides, frame: battle.frame, field: { mask: encodeMask(battle.field.holders) },
    troops: battle.troops.map((list) => encodeTroops(list.map((t) => ({ ...t, x: within(t.x), y: within(t.y) })))),
    orders, brief: { carry: {
      under: serving.map((list) => list.map((order) => order ? orders.indexOf(order) : -1)),
      ages: orders.map((order) => order.age), plans: plansKept(battle), command: commandRows(battle),
      next: nextWaypoints(battle, serving, orders),
    } },
  };
};

export const saveBattle = (battle, run, day, changes, brief) => {
  const { arena, field } = battle;
  // Members that left are struck off, and every troop's owner follows.
  const owners = [[], []];
  const sides = [[], []];
  for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
    battle.sides[side].forEach((member, index) => {
      owners[side].push(battle.gone[side].has(index) ? 0 : sides[side].length);
      if (!battle.gone[side].has(index)) sides[side].push(member);
    });
  }
  // A troop's place is kept to a sixteenth of a cell. Rounded to the nearest,
  // one standing at the very edge of its cell would be saved in the cell next
  // door, which may be a wall or the other side's: it is kept in its own.
  const troops = battle.troops.map((list, side) => encodeTroops(list.map((troop) => ({ ...troop, x: within(troop.x), y: within(troop.y), owner: owners[side][troop.owner] ?? 0 }))));
  reportTheFallen(battle, changes);
  const closed = battle.status === "closed";
  // The regions the map draws as someone else's than the world says they are:
  // taken in name, and not yet whole. If there are too many to list, the
  // largest are kept.
  let disputed = [];
  for (let region = 1; region < arena.ids.length && !closed; region += 1) {
    const name = battle.shown.get(arena.ids[region]) ?? "";
    if (battle.regionSide[region] >= 0 && name && fold(name) !== fold(holderOf(battle, run, arena.ids[region]))) disputed.push(region);
  }
  if (disputed.length > MAX_CONTESTED_REGIONS) {
    const largest = new Set(disputed.slice().sort((a, b) => arena.cells[b] - arena.cells[a] || a - b).slice(0, MAX_CONTESTED_REGIONS));
    disputed = disputed.filter((region) => largest.has(region));
  }
  const contested = disputed.map((region) => [arena.ids[region], battle.shown.get(arena.ids[region])]);
  const swarms = swarmsKept(battle);
  // Which standing order each troop is carrying out. An order given to troops
  // picked out that none of them is carrying out any more has been done, or
  // its troops are gone: it is not kept. (An order for a stretch of line
  // stands whether or not anybody is carrying it out.)
  const serving = battle.troops.map((list) => list.map((troop) => standingOf(battle, troop)));
  const served = new Set();
  for (const list of serving) for (const order of list) if (order) served.add(order);
  // Nor is one that sends them somewhere they have stopped getting any nearer.
  const stuck = stuckOrders(battle, serving, day);
  const orders = battle.orders.filter((order) => !order.chosen || (served.has(order) && !stuck.has(order)));
  const plans = plansKept(battle);
  // Which point of its route each troop on one is making for, so that the next
  // run sends it on from there and not from wherever on the route lies nearest:
  // a route may cross itself, or come back to where it began.
  const next = nextWaypoints(battle, serving, orders);
  const record = {
    v: BATTLEFIELD_VERSION,
    name: battle.name,
    warId: battle.warId,
    status: battle.status,
    ...(battle.home ? { home: true } : {}),
    sides,
    openedDate: battle.openedDate,
    asOf: closed ? battle.closedDate : run.dateOf(day),
    frame: battle.frame,
    troops,
    named: battle.named.map(({ s, i, name, unitId, sender }) => {
      const personnel = battle.troops[s]?.[i]?.personnel;
      return { s, i, name, unitId, ...(sender ? {sender} : {}), ...(personnel ? { personnel } : {}) };
    }),
    pool: battle.pool.map(round3),
    base: battle.base.slice(),
    quality: battle.quality.slice(),
    effort: battle.effort.slice(),
    ...(Array.isArray(battle.mind) ? { mind: battle.mind.map((list) => (Array.isArray(list) ? list.slice() : [])) } : {}),
    orders: orders.map(({ s, sector, order, objective, effort, by, since, chosen, way, mark, attacks }) => ({
      s,
      sector,
      order,
      since,
      ...(objective ? { objective } : {}),
      ...(effort ? { effort } : {}),
      ...(by ? { by } : {}),
      ...(chosen ? { chosen: true } : {}),
      // (What wrote an order for troops picked out; and, of an order for a stretch of line, that the side's own staff did.)
      ...((chosen || LINE_MARKS.includes(mark)) && mark ? { mark } : {}),
      ...(Array.isArray(way) && way.length > 0 ? { way } : {}),
      ...(chosen && Array.isArray(attacks) && attacks.length > 0 ? { attacks: attacks.slice() } : {}),
    })),
    replay: battle.replay ?? battle.recorder.finish({ date: run.input.fromDate, days: day }),
    held: "",
    contested,
    brief: {
      ...brief,
      // How well supplied its ground is, and the weather of the days ahead (weather.js): the War Room's.
      ...(closed ? {} : { supply: encodeMask(supplyLevels(battle)) }),
      ...(!closed && run.mech?.weather ? { forecast: skiesAhead(run, battle, day) } : {}),
      carry: {
        // Which of the standing orders each troop is serving, so that the next
        // run finds the same group under each.
        under: serving.map((list) => list.map((order) => (order ? orders.indexOf(order) : -1))),
        ages: orders.map((order) => order.age),
        ...(next.some((list) => list.some((point) => point >= 0)) ? { next } : {}),
        // Which general each troop is under, and what the generals are called.
        ...savedRecruits(battle),
        ...(battle.home && battle.recruitDraft ? { recruitDraft: battle.recruitDraft } : {}),
        ...savedArmyPlans(battle, run, sides),
        ...(battle.reserveCommands?.some(n=>n>=0) ? {reserveCommands:battle.reserveCommands} : {}),
        command: commandRows(battle),
        ...(battle.troops.some((list) => list.some((troop) => troop.manual && isLive(troop)))
          ? { manual: battle.troops.map((list) => list.map((troop) => troop.manual === true && isLive(troop))) } : {}),
        ...(battle.generals.some((names) => names.some(Boolean)) ? { generals: battle.generals } : {}),
        ...(battle.armyStyles?.some(row => row.some(Boolean)) ? { armyStyles:battle.armyStyles } : {}),
    ...(battle.armies.some((names) => names.some(Boolean)) ? { armies: battle.armies } : {}),
        // Which generals' troops are swarms (swarms.js): those with troops left.
        ...(swarms.some((list) => list.length > 0) ? { swarms } : {}),
        // What each member is still owed of its levy (muster.js), by its place in the side's list as saved.
        ...(levyOwed(battle.levy)
          ? { levy: battle.levy.map((list, side) => list.filter((entry) => entry.r < entry.t && !battle.gone[side].has(entry.o)).map((entry) => [owners[side][entry.o], entry.t, entry.r, entry.f, ...(entry.d !== undefined ? [entry.d] : [])])) }
          : {}),
        // How worn out each troop is (fatigue.js), a letter a troop: only where the run tires troops and one is tired.
        ...(run.mech?.fatigue && battle.troops.some((list) => list.some((troop) => isLive(troop) && troop.fatigue > 0))
          ? { tired: battle.troops.map((list) => encodeLevels(list.map((troop) => (isLive(troop) ? troop.fatigue : 0)))) }
          : {}),
        ...(battle.delegation?.some(entries => entries.length)
          ? { delegation: readDelegation(battle.delegation, sides) } : {}),
        ...(battle.talk.some((lines) => lines.length > 0) ? { talk: battle.talk } : {}),
        ...(battle.home && battle.calledOn ? { called: battle.calledOn } : {}),
        ...(Array.isArray(battle.mobilised) && battle.mobilised.some(Boolean) ? { mobilised: battle.mobilised.slice() } : {}),
        // Where each troop still on its way to the line is going (march.js).
        ...(battle.troops.some((list) => list.some((troop) => isLive(troop) && troop.goal >= 0)) ? { march: battle.troops.map(marchKept) } : {}),
        ...(plans ? { plans } : {}),
        ...(hasDeploy(battle.deploy) ? { deploy: battle.deploy } : {}),
        ...(Array.isArray(battle.staffPlans) && battle.staffPlans.some(Boolean) ? { staff: battle.staffPlans } : {}),
        ...(battle.status === "standing" ? { quiet: battle.quiet } : {}),
        ...(battle.away[0] || battle.away[1] ? { away: battle.away.slice() } : {}),
        ...(battle.mapReserves?.size ? { mapReserves: [...battle.mapReserves] } : {}),
        ...(battle.sentHome.size > 0 ? { sentHome: [...battle.sentHome] } : {}),
        halts: battle.halts.map(({ s, sector, days }) => ({ s, sector, days })),
        anchors: battle.anchors.map(({ s, x, y }) => ({ s, x, y })),
        pockets: battle.pockets.map(({ s, cell, days, told }) => ({ s, cell, days, ...(told ? { told: true } : {}) })),
      },
    },
    log: battle.log.slice(-MAX_LOG_ENTRIES),
    // What its war has come to, run by run (chronicle.js): for its report once it is over.
    chronicle: chronicleAfter(battle, closed ? battle.closedDate : run.dateOf(day)),
  };
  saveEngagements(battle, record, owners);
  savePersonnel(battle, record);
  saveAssault(battle, record, orders, stuck, day);
  if (closed) record.closedDate = battle.closedDate;
  else {
    record.field = packField(field);
    const pending = saveReplacements(battle,record,run);
    if (pending) record.brief.carry.replacements = pending;
    if (run.input?.landSeed && (record.status === "active" || record.status === "frozen") && battle.gone.every((set) => !set.size)) {
      record.brief.carry.motion = saveMotion(battle, record, day);
      if (battle.supply) record.brief.carry.motion.supply = saveSupply(battle, record, run, day);
    }
    record.held = encodeLines(takenRings(battle));
  }
  return record;
};
