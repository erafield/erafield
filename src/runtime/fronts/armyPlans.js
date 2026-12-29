/*! erafield | Standing army plans. AGPL-3.0-or-later (see LICENSE). */
import { decodeTroops, savedWaypoint } from "./codec.js";
import { commandOfTroops, generalsOf, orderTroops, releaseTroops, thinRoute } from "./command.js";
import { armyPlanTroops, planIndex, validDivisionList } from "./armyPlanAssignments.js";
export { armyPlanTroops } from "./armyPlanAssignments.js";
import { MAX_COMMANDS, MAX_TROOPS_PER_SIDE, OBJECTIVE_BEYOND_KM } from "./constants.js";
import { personalTroopsOf } from "./warHandover.js";
import { trainedForDuty } from "./recruitment.js";
import { giveRoute } from "./way.js";
import { standingOf } from "./orders.js";
import { growToHold } from "./day.js";
import { savedReach } from "./armyReach.js";
import { terrain, borderRuns, snapFront, pathTo, stations, planningArea, validateStroke, eligibleLines, borderError } from "./armyGeometry.js";

const same = (a,b) => typeof a === "string" && typeof b === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();
const match = (plan,by,command) => same(plan.by,by) && plan.command === command;
const commandSlot = n => Number.isInteger(n) && n >= 0 && n < MAX_COMMANDS;
const attackKind = kind => kind === "offensive" || kind === "spearhead";
const isArmy = order => order?.mark?.startsWith("army:");
const validWay = (way, max = 512) => Array.isArray(way) && way.length > 0 && way.length <= max
  && way.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 540 && Math.abs(p[1]) <= 90);
const deployed = record => !record.home && record.status === "active" && Boolean(record.warId);
const noground = { error: "Draw the objective on opposing land inside this front." };
const noarmy = { error: "Select one of your armies first." };

export function readArmyPlans(value, sides) {
  return [0,1].map(side => {
    const rows = [], reserved = new Set();
    if (!Array.isArray(value?.[side])) return rows;
    for (const raw of value[side].slice(0,MAX_TROOPS_PER_SIDE + MAX_COMMANDS * (sides?.[side]?.length ?? 0))) {
      const by = sides[side].find(member => same(member, raw?.by));
      const slot = raw?.slot === undefined ? 0 : raw.slot;
      if (!by || !commandSlot(raw.command) || !planIndex(slot) || !["front","fallback"].includes(raw.kind) || !validWay(raw.way)
        || rows.some(p => match(p,by,raw.command) && (p.slot ?? 0) === slot)) continue;
      const plan = { by, command:raw.command, kind:raw.kind, way:raw.way, executing:false };
      if (slot) plan.slot = slot;
      if (slot || raw.troops !== undefined) {
        if (!validDivisionList(raw.troops) || raw.troops.some(i => reserved.has(i))) continue;
        plan.troops = [...raw.troops];
        for (const i of plan.troops) reserved.add(i);
      }
      if (raw.suspended === true) plan.suspended = true;
      if (raw.kind === "front") {
        plan.neighbor = typeof raw.neighbor === "string" ? raw.neighbor.slice(0,120) : "";
        plan.full = raw.full === true;
        if (attackKind(raw.attack?.kind) && validWay(raw.attack.way)) {
          plan.attack = { kind:raw.attack.kind, way:raw.attack.way };
          plan.executing = !plan.suspended && raw.executing === true;
        }
      }
      rows.push(plan);
    }
    return rows;
  });
}

export function savedArmyPlans(battle, run, sides) {
  const armyPlans = readArmyPlans(battle.armyPlans,sides);
  const fields = battle.home ? { armyBorders:borderRuns(battle,sides) } : {};
  const reach = battle.home && savedReach(battle,run,sides);
  if (reach) fields.armyReach = reach;
  if (armyPlans.some(rows => rows.length)) fields.armyPlans = armyPlans;
  return fields;
}
export function armyPlansOf(record,side,player) {
  return readArmyPlans(record?.brief?.carry?.armyPlans, record?.sides)[side]?.filter(p => same(p.by,player)) ?? [];
}

export function previewArmyPlan(record,side,player,op) {
  if (!["active","standing"].includes(record?.status) || ![0,1].includes(side) || !record.field?.mask) return noarmy;
  const { command, kind } = op;
  const by = record.sides[side]?.find(member => same(member,player));
  if (!by || !commandSlot(command)) return noarmy;
  const plans = armyPlansOf(record,side,by).filter(p => p.command === command);
  const stale = { error:"Select the plan you want to change." };
  if (op.slot === undefined && plans.length > 1) return stale;
  const slot = op.slot === undefined ? plans[0]?.slot ?? 0 : op.slot;
  if (!planIndex(slot)) return stale;
  const prior = plans.find(p => (p.slot ?? 0) === slot);
  const create = op.create === true;
  if (op.create !== undefined && typeof op.create !== "boolean") return stale;
  if (create && (prior || !["front","fallback","offensive","spearhead"].includes(kind))) return stale;
  if (!create && (op.troops !== undefined || (!prior && (slot || plans.length)))) return stale;
  if (kind === "clear" && prior) return { plan:null, slot };
  if (record.brief?.carry?.reserveCommands?.[side] === command) return noarmy;
  const army = generalsOf(record,side,{member:by}).find(g => g.command === command && g.troops.length);
  if (!army) return noarmy;
  let assigned = prior?.troops;
  if (create && (plans.length || slot || op.troops !== undefined)) {
    if (!validDivisionList(op.troops) || !op.troops.every(i => army.troops.includes(i))) {
      return { error:"Select divisions from this army for the new plan." };
    }
    const selected = new Set(op.troops);
    const manual = new Set(personalTroopsOf(record,side,by));
    if (op.troops.some(i => manual.has(i))) return { error:"Select divisions without personal orders." };
    for (const other of plans) {
      const current = armyPlanTroops(plans,other,army.troops).filter(i => !manual.has(i));
      if (current.length && current.every(i => selected.has(i))) {
        return { error:"Leave at least one division on each existing plan." };
      }
    }
    assigned = [...op.troops];
  }
  const troops = armyPlanTroops(plans,{by,command,troops:assigned},army.troops);
  if (!troops.length) return { error:"This plan has no divisions left." };
  const result = planOnGround(record,planningArea(record,side),by,op,prior,{ ...army, troops });
  if (result.plan) {
    if (slot) result.plan.slot = slot;
    if (assigned) result.plan.troops = assigned;
  }
  return result;
}

// An objective with no explicit front needs a staging line. Use the span
// actually covered by this command on that continuous border. Assigning the
// whole theatre here sends divisions to distant sectors before Execute.
function armySector(area,record,line,army) {
  if (!line || !army || !deployed(record)) return line;
  const troops = decodeTroops(record.troops[area.side]);
  const cells = line.way.map(p => area.place.toCell(...p));
  let first = cells.length, last = -1;
  for (const index of army.troops) {
    const {x,y} = troops[index];
    let best = Infinity, at = -1;
    for (let i=0; i<cells.length; i++) {
      const dx = cells[i][0]-x, dy = cells[i][1]-y;
      const d = dx*dx+dy*dy;
      if (d < best) { best=d; at=i; }
    }
    if (at >= 0) {
      first = Math.min(first,at);
      last = Math.max(last,at);
    }
  }
  if (last < first || (first === 0 && last === cells.length-1)) return line;
  return { ...line, full:false, way:line.way.slice(first,last+1) };
}

// A world designer and the player must pass the same terrain checks, including
// the rounded version of every leg, before either can start an attack.
export function planOnGround(record,area,by,op,prior,army) {
  const {command,kind} = op;
  if (["front","fallback"].includes(kind) || attackKind(kind)) {
    if (!validWay(op.way,10000)) return { error:"Choose the line or target on the map." };
    const way = thinRoute(op.way,128).map(p => savedWaypoint(...p));
    const base = { by, command, kind, way, executing:false };
    if (kind === "fallback") {
      if (way.length < 2) return {error:"Drag to draw a fallback line.",invalid:way};
      const drawn = validateStroke(area,op.way,true);
      if (drawn.error) return drawn;
      const saved = validateStroke(area,way,true);
      if (saved.error) return saved;
      return { plan:base };
    }
    if (kind === "front") {
      const line = snapFront(area,way);
      if (!line) return borderError(area,way);
      return { plan:{ ...base, ...line, way:thinRoute(line.way,512) } };
    }
    const drawn = validateStroke(area,op.way);
    if (drawn.error) return drawn;
    const saved = validateStroke(area,way);
    if (saved.error) return saved;
    const country = saved.country;
    const line = prior?.kind === "front" && (!record.home || prior.neighbor === country)
      ? prior : armySector(area,record,snapFront(area,way,country,true),army);
    if (!line) return { error:"Choose an objective across a shared land border.", invalid:[way[0]] };
    return { plan:{ ...base, ...line, way:thinRoute(line.way,512), attack:{kind,way}, executing:false, suspended:false } };
  }
  if (!prior) return { error:"Set a line for this army first." };
  const plan = { ...prior, executing:false, suspended:false };
  if (kind === "execute") {
    if (!deployed(record)) return { error:"This plan can only start during an active war." };
    if (!plan.attack || !area.inside(plan.attack.way,plan.neighbor)) return noground;
    plan.executing = true;
  } else if (kind === "cancelAttack") delete plan.attack;
  else if (!["pause","resume"].includes(kind)) return { error:"Choose a valid army order." };
  return { plan };
}

// Separate standing instructions from a player's individual overrides.
// Reorganising the army changes its slots but never commandeers a division.
function withPlans(record, armyPlans) {
  const carry = { ...record.brief.carry, armyPlans };
  if (!armyPlans.some(entries => entries.length)) delete carry.armyPlans;
  return { ...record, brief:{ ...record.brief, carry } };
}
export function editArmyPlan(record,side,player,op,date) {
  const {plan,error,slot} = previewArmyPlan(record,side,player,op);
  if (error) return {error};
  const rows = readArmyPlans(record.brief.carry.armyPlans,record.sides);
  const target = plan?.slot ?? slot ?? 0;
  const at = rows[side].findIndex(p => match(p,player,op.command) && (p.slot ?? 0) === target);
  const roster = plan?.troops ?? rows[side][at]?.troops;
  const affected = roster && new Set(roster);
  if (op.create && plan?.troops) {
    // Freeze both halves on the first split. Clearing one attack must not
    // silently send its divisions to the remaining objective.
    const army = generalsOf(record,side,{member:player}).find(g => g.command === op.command);
    const picked = new Set(plan.troops);
    for (const other of rows[side]) {
      if (!match(other,player,op.command)) continue;
      const group = armyPlanTroops(rows[side],other,army.troops);
      if (!group.some(i => picked.has(i))) continue;
      other.troops = group.filter(i => !picked.has(i));
      for (const i of group) affected.add(i);
    }
  }
  if (!plan) rows[side].splice(at,1);
  else if (at >= 0) rows[side][at] = plan;
  else rows[side].push(plan);
  const next = refreshArmyPlans(withPlans(record,rows),side,player,date,affected);
  return {record:next};
}
export function suspendArmyPlans(record,side,player,date) {
  const rows = readArmyPlans(record.brief?.carry?.armyPlans,record.sides);
  if (!rows[side].some(p => same(p.by,player))) return record;
  rows[side] = rows[side].map(p => same(p.by,player) ? { ...p, suspended:true, executing:false } : p);
  return refreshArmyPlans(withPlans(record,rows),side,player,date);
}

// Slot assignment is deterministic. Nearest troops take the next station
// along the line. An existing order is kept if its goal is unchanged.
function allocate(area, plan, roster, troops) {
  const available = new Set(roster);
  const mark = "army:" + plan.command + ":" + (plan.slot ? plan.slot + ":" : "") + (plan.executing ? plan.attack.kind : plan.kind);
  const result = [];
  for (const goal of stations(area,plan,available.size)) {
    if (!goal) continue;
    const [x,y] = area.place.toCell(...goal);
    let at = -1, distance = Infinity;
    for (const i of available) {
      const dx = troops[i].x-x, dy = troops[i].y-y, d = Math.sqrt(dx*dx+dy*dy);
      if (d < distance) { at = i; distance = d; }
    }
    if (at < 0) continue;
    available.delete(at);
    result.push({ at, goal, mark, here:distance < .42 });
  }
  return result;
}
const current = (previous, {mark,goal,here}) => previous?.mark === mark && (
  previous.order === "hold" ? here : previous.way?.at(-1)?.every((v,i) => v === goal[i]));
const canIssue = order => !order?.chosen || isArmy(order) || order.mark === "delegated" || order.mark?.startsWith("general:");

// Editing one plan must not reset route progress on an unrelated attack.
export function refreshArmyPlans(record,side,player,date,affected) {
  if (!["standing","active"].includes(record?.status)) return record;
  const carry = record.brief?.carry ?? {};
  const all = armyPlansOf(record,side,player);
  const plans = all.filter(plan => !plan.suspended && plan.command !== carry.reserveCommands?.[side]);
  if (!plans.length && !record.orders?.some(isArmy)) return record;
  const troops = decodeTroops(record.troops[side]);
  const commands = commandOfTroops(record,side);
  const personal = new Set(personalTroopsOf(record,side,player));
  const owned = [], release = new Set();
  const prior = i => record.orders[carry.under?.[side]?.[i]];
  troops.forEach((t,i) => {
    if (t.strength <= 0 || !same(record.sides[side][t.owner ?? 0],player)) return;
    if (affected && !affected.has(i)) return;
    if (isArmy(prior(i))) release.add(i);
    if (!personal.has(i) && canIssue(prior(i))) owned.push(i);
  });
  const area = terrain(record,side);
  let next = record;
  for (const plan of plans) {
    if (!deployed(record)) plan.executing = false;
    const roster = armyPlanTroops(all,plan,owned.filter(i => commands[i] === plan.command));
    if (!roster.length) continue;
    for (const slot of allocate(area,plan,roster,troops)) {
      const { at, goal, here, mark } = slot;
      if (!trainedForDuty({recruit:carry.recruits?.[side]?.[at]},date)) continue;
      if (current(prior(at),slot)) { release.delete(at); continue; }
      const way = here ? null : pathTo(area,troops[at],goal,plan.executing);
      if (!here && !way) continue;
      next = orderTroops(next,{side,troops:[at],order:here ? "hold":"advance",way,by:plan.by,since:date,mark});
      release.delete(at);
    }
  }
  return release.size ? releaseTroops(next,{side,troops:[...release]}) : next;
}

// Native daily hook. Trained replacements can take their stations without
// another click. A completed station becomes a hold, never a new attack.
export function followArmyPlans(run,battle,day) {
  if (!battle.armyPlans?.some(rows => rows.length) || battle.closing || !["active","standing"].includes(battle.status)) return;
  const date = run.dateOf(day);
  for (const side of [0,1]) {
    const troops = battle.troops[side];
    if (!battle.armyPlans[side].length) continue;
    const area = terrain(battle,side);
    for (const plan of battle.armyPlans[side]) {
      if (plan.suspended || battle.reserveCommands?.[side] === plan.command) continue;
      if (!deployed(battle)) plan.executing = false;
      const owner = battle.sides[side].findIndex(name => same(name,plan.by));
      const roster = [];
      troops.forEach((t,i) => {
        if (t.strength > 0 && t.command === plan.command && t.owner === owner && !t.manual && canIssue(standingOf(battle,t))) roster.push(i);
      });
      if (!roster.length) continue;
      const assigned = armyPlanTroops(battle.armyPlans[side],plan,roster);
      for (const slot of allocate(area,plan,assigned,troops)) {
        const {at,goal,mark,here} = slot;
        const troop = troops[at], previous = standingOf(battle,troop);
        if (!trainedForDuty(troop,date) || current(previous,slot) || (previous?.mark === mark && previous.way && troop.order && !troop.order.done)) continue;
        const way = here ? null : pathTo(area,troop,goal,plan.executing);
        if (!here && !way) continue;
        const standing = {s:side,sector:"all",by:plan.by,chosen:true,order:here ? "hold" : "advance",mark,since:date,age:0,...(way && {way})};
        battle.orders.push(standing);
        troop.heldOrder = null;
        troop.goal = -1;
        if (here) {
          troop.heldOrder = standing;
          troop.order = null;
        } else giveRoute(battle,side,[at],{day:day-1, standing, way:way.map(p => battle.place.toCell(...p))});
        battle.ordersChanged++;
      }
    }
  }
}

// A different war cannot inherit this border's target. Keep the line
// ready, require explicit execution, and validate it in the new frame.
export function handOverPlans(home,battle,side,country,transferred,moved) {
  if (!home.armyPlans?.[0]?.length || !transferred?.size || !deployed(battle)) return;
  battle.armyPlans ??= [[],[]];
  const area = terrain(battle,side);
  for (const plan of home.armyPlans[0]) {
    const command = transferred.get(plan.command);
    if (!same(plan.by,country) || !commandSlot(command) || battle.armyPlans[side].some(p =>
      match(p,country,command) && (p.slot ?? 0) === (plan.slot ?? 0))) continue;
    if (plan.neighbor && !battle.sides[1-side].some(member => same(member,plan.neighbor))) continue;
    const next = { ...plan, command, executing:false };
    if (plan.troops) {
      next.troops = plan.troops.map(i => moved.get(i)?.index).filter(i => battle.troops[side][i]?.command === command);
      if (!next.troops.length) continue;
    }
    if (plan.kind === "front") {
      const line = snapFront(area, plan.full ? [plan.way[0]] : plan.way);
      if (line) next.way = thinRoute(line.way,512);
      else if (!plan.way.some(p => area.valid([p],side))) continue;
      if (plan.attack && !area.inside(plan.attack.way,plan.neighbor)) {
        battle.incomingProposals ??= [];
        battle.incomingProposals.push({side,plan:next});
      }
    } else if (!area.valid(plan.way,side)) continue;
    battle.armyPlans[side].push(next);
  }
}

export function armyPlanArea(record,side,kind) {
  if (!record?.frame || !record.field?.mask || ![0,1].includes(side)) return [];
  const area = planningArea(record,side);
  const key = attackKind(kind) ? "objectives" : kind;
  area.lines ??= new Map();
  if (!area.lines.has(key)) area.lines.set(key,eligibleLines(area,kind));
  return area.lines.get(key);
}

// A proposal accepted in peace may extend beyond the initial contact
// frame. Wait for keepStart, then use the same bounded growth as a named
// city. Recheck the new war's real mask before retaining the objective.
// This never activates it. Unrelated or invalid land stays off limits.
export function finishArmyHandover(run,battle,day) {
  const pending = battle.incomingProposals;
  if (!pending) return;
  delete battle.incomingProposals;
  for (const {side,plan} of pending) {
    const way = plan.attack.way;
    if (!deployed(battle) || !battle.sides[1-side].some(n => same(n,plan.neighbor))) {
      delete plan.attack;
      continue;
    }
    const cells = way.map(p => battle.place.toCell(...p));
    const {cols,rows,km} = battle.frame;
    if (cells.some(([x,y]) => Math.max(-x,-y,x-cols,y-rows)*km > OBJECTIVE_BEYOND_KM)) {
      delete plan.attack;
      continue;
    }
    for (const p of way) {
      const [x,y] = battle.place.toCell(...p);
      if (x>=0 && x<battle.frame.cols && y>=0 && y<battle.frame.rows) continue;
      if (!growToHold(battle,run,day,...p)) break;
    }
  }
  for (const {side,plan} of pending) {
    if (plan.attack && !terrain(battle,side).inside(plan.attack.way,plan.neighbor)) delete plan.attack;
  }
}
