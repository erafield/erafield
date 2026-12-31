/*! erafield | Reorganising the units already in the field. AGPL-3.0-or-later (see LICENSE). */
import { armyStyle, readStyles } from "./divisionDesigns.js";
import { decodeTroops } from "./codec.js";
import { MAX_COMMANDS, GENERAL_NAME_MAX } from "./constants.js";
import { armyName, commandOfTroops, generalsOf, readGenerals, releaseTroops, orderTroops } from "./command.js";
import { remapPlanTroops } from "./armyPlanAssignments.js";
import { refreshArmyPlans } from "./armyPlans.js";

const label = value => typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, GENERAL_NAME_MAX) : "";
const same = (a,b) => label(a).toLowerCase() === label(b).toLowerCase();
const invalid = { error: "The army has changed. Select your divisions again." };
export const reserveOf = (record,side) => record?.brief?.carry?.reserveCommands?.[side] ?? -1;

export function editArmyRoster(record,side,player,op,date) {
  if (!["standing","active"].includes(record?.status) || !player || ![0,1].includes(side)) return invalid;
  const owner = record.sides[side].findIndex(x => same(x,player));
  if (owner < 0 || !["create","transfer","rename","reserve"].includes(op.kind)) return invalid;
  const carry = record.brief?.carry ?? {};
  const units = decodeTroops(record.troops[side]);
  const roster = generalsOf(record,side,{member:player});
  const commands = commandOfTroops(record,side);
  const own = i => Number.isInteger(i) && units[i]?.strength > 0 && (units[i].owner ?? 0) === owner;
  const exclusive = n => !commands.some((value,i) => value === n && !own(i));
  const styles = readStyles(carry.armyStyles,MAX_COMMANDS);
  const names = readGenerals(carry.generals);
  const armies = readGenerals(carry.armies);
  const selected = [...new Set(Array.isArray(op.troops) ? op.troops : [])];
  const renaming = op.kind === "rename", reserve = op.kind === "reserve";
  if (!renaming && (!selected.length || !selected.every(own))) return invalid;
  const slots = [reserveOf(record,0),reserveOf(record,1)];
  let target = op.command;
  const creating = op.kind === "create" || (reserve && (!roster.some(r=>r.command === slots[side]) || !exclusive(slots[side])));
  if (creating) {
    const used = new Set([...commands,...(carry.swarms?.[side] ?? [])]);
    target = Array.from({length:MAX_COMMANDS},(_,i)=>i).find(n=>!used.has(n));
    if (target == null) return { error:"No free army commands on this front. Merge two existing armies first." };
    if (reserve) slots[side] = target;
    else if (target === slots[side]) slots[side] = -1;
  } else {
    if (reserve) target = slots[side];
    if (!roster.some(r=>r.command === target) || !exclusive(target) || (!reserve && target === slots[side])) return invalid;
  }
  if (renaming || creating) {
    if (creating || op.style !== undefined) {
      if (!reserve && op.style != null && !armyStyle(op.style)) return invalid;
      styles[side][target] = reserve ? null : armyStyle(op.style);
    }
    const army = reserve ? "Reserve" : armyName(op.army);
    const general = reserve ? "" : label(op.general);
    if (!reserve && label(op.army) && !army && label(op.army) !== armies[side][target]) return {error:"Give this army a distinctive name or leave the name blank."};
    if (army && armies[side].some((n,i)=>i!==target && same(n,army))) return {error:"An army already uses this name."};
    if (general && names[side].some((n,i)=>i!==target && same(n,general))) return {error:"That general already commands another army."};
    for (const [row,value] of [[names[side],general],[armies[side],army]]) {
      while (row.length <= target) row.push("");
      row[target] = value;
    }
  }
  const moving = renaming ? [] : selected.filter(i=>commands[i]!==target);
  if (!renaming && !moving.length) return {error:"These divisions already belong to this army."};
  // Army and staff routes belong to the old command. Player routes and Hold stay with the unit.
  const available = moving.filter(i=>{
    const order = record.orders[carry.under?.[side]?.[i]];
    return !carry.manual?.[side]?.[i] && (!order?.chosen || /^(general:|army:|reserve:)/.test(order.mark ?? ""));
  });
  let next = available.length ? releaseTroops(record,{side,troops:available}) : record;
  const old = new Set(moving.map(i=>commands[i]));
  for (const i of moving) commands[i] = target;
  const emptied = [...old].filter(n=>n>=0 && !commands.includes(n));
  for (const n of emptied) {
    if (n < styles[side].length) styles[side][n] = null;
    if (n === slots[side]) slots[side] = -1;
    if (n < armies[side].length) armies[side][n] = "";
    if (n < names[side].length) names[side][n] = "";
  }
  const updated = {...next.brief.carry, generals:names, armies,
    command:[0,1].map(s=>s===side ? commands : commandOfTroops(record,s))};
  if (styles.some(row=>row.some(Boolean))) updated.armyStyles=styles;
  else delete updated.armyStyles;
  if (slots.some(n=>n>=0)) updated.reserveCommands=slots;
  else delete updated.reserveCommands;
  if (updated.armyPlans && moving.length) {
    updated.armyPlans = updated.armyPlans.map((row,s) => s !== side ? row :
      remapPlanTroops(row.filter(p => !emptied.includes(p.command)),i => moving.includes(i) ? undefined : i));
    if (!updated.armyPlans.some(row => row.length)) delete updated.armyPlans;
  }
  next = {...next,brief:{...next.brief,carry:updated}};
  if (reserve && available.length) next = orderTroops(next,{side,troops:available,order:"hold",by:player,since:date,mark:"reserve:"+target});
  return {record:renaming ? next : refreshArmyPlans(next,side,player,date)};
}
