/*! erafield | Offline, zero-day military preview for scenario authors. AGPL-3.0-or-later (see LICENSE). */
import { regionFactsOf } from "../../server/regionFacts.js";
import { engineMapOf, worldMeasureOf } from "../../server/mapDistance.js";
import { frontCitiesOf } from "./frontCities.js";
import { warfareOf } from "./warSettings.js";
import { TROOP_KINDS } from "./fronts/constants.js";
import { projectorOf } from "./fronts/frame.js";
import { commandOfTroops, commandTitle } from "./fronts/command.js";
import { decodeTroops } from "./fronts/codec.js";
import { normalizeScenarioFronts } from "./fronts/scenarioFronts.js";
import { validateStartingArmies } from "./startingArmies.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? "").trim();
const fold = value => text(value).toLowerCase();
const matches = (front,record) => {
  const members = record.sides.map(group => new Set(group.map(fold)));
  const sides = members.map(names => front.sides.findIndex(side => side.some(name => names.has(fold(name)))));
  return sides[0] >= 0 && sides[1] >= 0 && sides[0] !== sides[1];
};

// Read the exact quantized coordinates, kind, strength and command slots
// that the War Room receives. Never reconstruct placements from the draft.
function describeOpening(record) {
  const projection = projectorOf(record.frame);
  const carry = record.brief?.carry ?? {};
  const units = [];
  for (const side of [0,1]) {
    const named = new Map(record.named.filter(row=>row.s===side).map(row=>[row.i,row]));
    const commands = commandOfTroops(record,side);
    decodeTroops(record.troops[side]).forEach((troop,i)=>{
      if (!(troop.strength > 0)) return;
      const spec = named.get(i);
      const [lng,lat] = projection.toLngLat(troop.x,troop.y);
      const command = commands[i];
      units.push({ id:spec?.unitId ?? "", name:spec?.name ?? "", index:i, side,
        owner:record.sides[side][troop.owner ?? 0], command, lng, lat,
        army:carry.armies?.[side]?.[command] || commandTitle(command),
        general:carry.generals?.[side]?.[command] ?? "",
        type:TROOP_KINDS[troop.kind], strength:troop.strength });
    });
  }
  return { name:record.name, sides:record.sides, status:record.status, units, plans:carry.armyPlans ?? [[],[]] };
}

function checkResult(front, opened, issues) {
  const relevant = opened.filter(row=>matches(front,row));
  if (!relevant.length) {
    issues.push("No shared battlefield opened for this front. Check both countries and their territory.");
    return;
  }
  const admitted = new Map(relevant.flatMap(row=>row.units.filter(unit=>unit.id).map(unit=>[unit.id,{row,unit}])));
  const missing = list(front.deployment).flatMap(plan=>list(plan?.ids)).filter(id=>!admitted.has(id));
  if (missing.length) issues.push("Some assigned formations stayed in reserve. Check their position on friendly land inside the battlefield.");
  for (const armies of list(front.armies)) {
    for (const [command, army] of armies.entries()) {
      const pairs = army.ids.map(id=>admitted.get(id)).filter(Boolean);
      if (pairs.some(({unit})=>unit.command!==command)) issues.push("A formation could not join its assigned army.");
      for (const row of new Set(pairs.map(pair=>pair.row))) {
        const {side,owner} = pairs.find(pair=>pair.row===row).unit;
        const plan = row.plans[side].find(p=>p.command===command && p.by===owner);
        if (army.line?.length && !plan) issues.push("The army line could not be placed. Check the highlighted border or friendly ground.");
        else if (army.attack?.length && (!plan?.attack || (army.execute && !plan.executing)))
          issues.push("An army could not use its offensive objective. Check the opposing land and conflict status.");
      }
    }
  }
}

// Lazy engine imports keep normal editor navigation free of simulation cost.
// The caller provides its own scenario assets, never the active campaign's.
export async function previewStartingArmies({world={},date,regions,cities,front,seed,players=[],groups=true,signal}={}) {
  const [scenario, turn, engine] = await Promise.all([
    import("../Game/AI/frontScenario.js"), import("../Game/AI/frontTurn.js"), import("./fronts/engine.js")
  ]);
  signal?.throwIfAborted?.();
  const day = text(date || world.startDate);
  const game = {gameDate:day, startDate:day, round:1};
  const source = front ? [front] : list(world.scenarioFronts);
  const selected = normalizeScenarioFronts(source);
  const issues = new Set(source.map(row=>validateStartingArmies(row,world.units)).filter(Boolean));
  if (!selected.length || selected.length !== source.length) issues.add("Choose countries for every side of a starting front.");
  const cleanWorld = { ...world, scenarioFronts:selected, battlefields:[] };
  const names = new Map(), baseOwners = new Map();
  for (const feature of list(regions?.features)) {
    const row = regionFactsOf(feature);
    if (!row?.id) continue;
    const id = text(row.id);
    names.set(id,text(row.name) || id);
    baseOwners.set(id,text(row.owner ?? row.country));
  }
  const shapes = turn.engineRegionsOf(regions,{nameOf:id=>names.get(id)});
  if (!shapes.length) throw new Error("Load the scenario map to preview the opening deployment.");
  const map = { key:"editor-opening", cities:frontCitiesOf(cities,cleanWorld,game),
    structures:list(world.markers).map(m=>({name:text(m?.name),kind:text(m?.kind),owner:text(m?.ownerCode),lng:Number(m?.lng),lat:Number(m?.lat)}))
      .filter(m=>m.name && Number.isFinite(m.lng) && Number.isFinite(m.lat)),
    ...engineMapOf(worldMeasureOf(cleanWorld)) };
  const built = await scenario.buildScenarioFronts({
    world:cleanWorld,game,map,createFrontRun:engine.createFrontRun,
    groups,players,regionTypes:list(world.regionTypes),warfare:warfareOf(cleanWorld,day),
    loadRegions:async()=>shapes, baseOwners, regionIds:[...baseOwners.keys()], arenas:new Map(),
    seed:seed || "editor|1|"+day, signal
  });
  signal?.throwIfAborted?.();
  const battlefields = list(built?.battlefields).filter(record=>selected.some(row=>matches(row,record)));
  const fronts = battlefields.map(describeOpening);
  for (const row of selected) {
    const errors = [];
    checkResult(row,fronts,errors);
    for (const error of errors) issues.add(error);
  }
  return {fronts, battlefields, notes:list(built?.notes), wars:list(built?.wars), issues:[...issues]};
}
