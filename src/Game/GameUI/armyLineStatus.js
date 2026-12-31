/*! erafield | Player-facing plan state. AGPL-3.0-or-later (see LICENSE). */
import { trainingOf } from "../../runtime/fronts/recruitment.js";
import { armyPlanTroops } from "../../runtime/fronts/armyPlans.js";

// The sidebar and map shortcut must edit the same slot. A vacant slot is
// reserved for a new plan only after the player selects Add plan.
export function armyPlanChoice(plans,g,selected,manual,slot) {
  const rows = plans.filter(p=>p.command===g.command).map(plan=>({
    plan, slot:plan.slot??0, troops:armyPlanTroops(plans,plan,g.troops),
  })).sort((a,b)=>a.slot-b.slot);
  const taken = new Set(rows.map(r=>r.slot));
  let nextSlot = 0;
  while (taken.has(nextSlot)) nextSlot++;
  const current = slot === nextSlot ? undefined : rows.find(r=>r.slot===slot) ?? rows[0];
  const state = {rows,current,nextSlot,changes:[]};
  if (current) return {...state,options:{slot:current.slot}};

  const adding = rows.length>0;
  if (!adding && (!selected.length || selected.length===g.troops.length)) return {...state,options:{slot:0}};
  const picked = new Set(selected);
  const troops = g.troops.filter(i=>picked.has(i) && !manual.has(i));
  if (!troops.length) return {...state,error:"Select divisions without personal orders."};
  const moved = new Set(troops);
  for (const row of rows) {
    const count = row.troops.filter(i=>moved.has(i)).length;
    if (!count) continue;
    const remaining = row.troops.filter(i=>!manual.has(i)).length-count;
    if (!remaining) return {...state,error:"Leave at least one division on each existing plan."};
    state.changes.push({slot:row.slot,count,remaining});
  }
  return {...state,options:{slot:nextSlot,create:true,troops}};
}

// The War Room is also open for fleets, aircraft and unassigned troops.
// Resolve the entire panel in one pass so no callback needs to dereference
// a missing command (including React Compiler's generated cache keys).
export function armySelection({plans,g,target,selected,manual,chosen,record,side,date}) {
  if (!g) return {rows:[],owners:new Map(),excluded:[],trainingCount:0};
  const choice=armyPlanChoice(plans,g,target ? target.troops??g.troops : selected,manual,chosen);
  const rows=choice.rows.map(row=>({...row,status:armyLineStatus(record,side,{...g,troops:row.troops},manual,date)}));
  const owners=new Map(rows.flatMap(row=>row.troops.map(i=>[i,row])));
  const canAdd=rows.some(row=>row.status.assigned.length>1) || g.troops.some(i=>!manual.has(i) && !owners.has(i));
  const plan=choice.current?.plan;
  const active=choice.current?.slot;
  const adding=rows.length>0 && !plan;
  const assigned=choice.current?.troops ?? target?.troops ?? choice.options?.troops ?? g.troops;
  const status=rows.find(row=>row.slot===active)?.status ?? armyLineStatus(record,side,{...g,troops:assigned},manual,date);
  const excluded=assigned.filter(i=>manual.has(i));
  return {choice,rows,owners,canAdd,plan,active,adding,status,excluded,trainingCount:status.training.length};
}

// Start with the player's exact selection. For a whole army, prefer idle
// divisions. Otherwise divide the active plan, falling back to the largest
// group when the active plan cannot spare a division. Approval is separate.
export function suggestPlanTroops({rows,current},g,selected,manual) {
  const available = g.troops.filter(i=>!manual.has(i));
  if (selected.length && selected.length<g.troops.length) {
    const picked = new Set(selected);
    return available.filter(i=>picked.has(i));
  }
  const claimed = new Set(rows.flatMap(r=>r.troops));
  const idle = available.filter(i=>!claimed.has(i));
  if (idle.length) return idle;
  const assigned = row=>row.troops.filter(i=>!manual.has(i));
  let source = assigned(current);
  if (source.length<2) {
    for (const row of rows) {
      const other = assigned(row);
      if (other.length>source.length) source=other;
    }
  }
  return source.slice(Math.ceil(source.length/2));
}

// The existence of a drawn plan never proves its troops are in position.
// Keep the training/assignment count distinct from individual and held orders.
export function armyLineStatus(record,side,g,manual,date) {
  const carry = record.brief?.carry;
  const assigned = g.troops.filter(i=>!manual.has(i));
  const training = [], moving = [], holding = [];
  for (const index of assigned) {
    const recruit = carry?.recruits?.[side]?.[index];
    if (recruit && trainingOf(recruit,date).days) {
      training.push(index);
      continue;
    }
    const order = record.orders?.[carry?.under?.[side]?.[index]];
    if (!order?.mark?.startsWith("army:"+g.command+":")) continue;
    if (order.order === "hold") holding.push(index);
    else if (order.way?.length) moving.push(index);
  }
  return {assigned,training,moving,holding};
}
