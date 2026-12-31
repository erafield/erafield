/*! erafield | Starting conflicts with independent sides. AGPL-3.0-or-later (see LICENSE). */
import { BATTLEFIELD_NAME_MAX } from "./constants.js";

const pick = (rows, pair) => pair.map(i => rows[i]);
const code = i => String.fromCharCode(65 + i);

// The ledger knows about every hostile pair, including enemies separated
// by water. Only land neighbours share an opening deployment. Splitting
// happens on a copy, so the designer still edits one total for each side.
export function operationalFronts(fronts, contacts, units = []) {
  if (!fronts?.some(front => front.sides.length > 2)) return fronts;
  const byId = new Map(units.map(u => [u.id, u]));
  return fronts.flatMap((front, index) => {
    if (front.sides.length === 2) return [front];
    const title = front.name || front.sides.map(side => side[0]).join(" / ").slice(0, BATTLEFIELD_NAME_MAX);
    const pairs = [];
    const opponents = front.sides.map(() => []);
    for (let a = 0; a < front.sides.length; a++) {
      for (let b = a + 1; b < front.sides.length; b++) {
        const pair = [a,b];
        const border = contacts?.(pick(front.sides,pair));
        const edge = { pair, border };
        pairs.push(edge);
        if (!border || border.length) {
          opponents[a].push(edge);
          opponents[b].push(edge);
        }
      }
    }
    const allocations = opponents.map((edges,i) => distribute(front,i,edges,byId));
    return pairs.map(edge => {
      const pair = edge.pair;
      const suffix = " · " + pair.map(code).join("–");
      const sides = pick(front.sides,pair);
      const shares = pair.map(i => allocations[i].get(edge));
      const split = {
        name: title.slice(0,BATTLEFIELD_NAME_MAX - suffix.length) + suffix,
        sides, war:true, ...(front.armistice && {armistice:true}),
        troops: shares.map(share => share?.total ?? 0),
        stance: pick(front.stance,pair),
        generals: pick(front.generals,pair),
        ...(front.forms && {forms:pick(front.forms,pair)}),
        conflict: { id:"scenario-conflict-" + (index+1), title, pair },
      };
      if (front.deployment) split.deployment = shares.map((share,s) => {
        const plan = front.deployment[pair[s]];
        return plan ? {mode:plan.mode, ids:share?.ids ?? []} : null;
      });
      if (front.armies) split.armies = shares.map((share,s) => {
        const ids = new Set(share?.ids);
        // Keep command indices stable, including empty slots on this border.
        return front.armies[pair[s]].map(army => ({...army, ids:army.ids.filter(id=>ids.has(id))}));
      });
      if (edge.border?.length > 1) {
        // A single pairing may fight on distant stretches of land. Divide
        // its share again, including named formations, without treating
        // an empty share as an invitation to generate a second army.
        const zones = edge.border.map(contact=>({border:[contact]}));
        const parts = pair.map((_,side)=>distribute(split,side,zones,byId));
        split.zones = zones.map((zone,n) => {
          const totals = parts.map(items=>items.get(zone));
          const deployment = totals.map(({ids,total},i)=>{
            const plan = split.deployment?.[i];
            if (plan) return {mode:plan.mode,ids};
            return split.troops[i] && !total ? {mode:"placed",ids:[]} : null;
          });
          const troops = totals.map(share=>share.total);
          const armies = split.armies?.map((rows,i)=>rows.map(army=>({
            ...army,ids:army.ids.filter(id=>totals[i].ids.includes(id)),
          })));
          return {contact:edge.border[n],front:{...split,troops,deployment,armies}};
        });
      }
      return split;
    });
  });
}

// The same contact may be discovered in reverse order when a scenario
// reuses a pre-existing war. Match geographically, never by list index.
export function frontsAtContact(fronts, contact) {
  if (!contact || !fronts?.some(front=>front.zones)) return fronts;
  return fronts.map(front=>front.zones?.find(zone=>
    zone.contact.lng===contact.lng && zone.contact.lat===contact.lat)?.front ?? front);
}

// Keep a formation near its authored position where possible. Resolve
// ties in scenario order. No placement can be issued to two fronts.
function distribute(front, side, edges, byId) {
  const allocations = new Map();
  if (!edges.length) return allocations;
  const plan = front.deployment?.[side];
  const count = plan?.mode === "placed" ? plan.ids.length : front.troops[side];
  edges.forEach((edge,index) => allocations.set(edge,{
    total:Math.floor(count/edges.length) + Number(index < count%edges.length), ids:[],
  }));
  for (const id of plan?.ids ?? []) {
    const unit = byId.get(id);
    let best, nearest = Infinity;
    for (const [edge,share] of allocations) {
      if (share.ids.length >= share.total) continue;
      let distance = Infinity;
      if (unit) for (const p of edge.border ?? []) {
        const dx = (Number(unit.lng)-p.lng+540)%360-180;
        const dy = Number(unit.lat) - p.lat;
        distance = Math.min(distance, dx*dx + dy*dy);
      }
      if (!best || distance < nearest || (distance === nearest && share.ids.length < best.ids.length)) {
        best = share;
        nearest = distance;
      }
    }
    if (best) best.ids.push(id);
  }
  return allocations;
}
