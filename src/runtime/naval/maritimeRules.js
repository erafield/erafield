/*! erafield | Maritime missions and scenario settings. AGPL-3.0-or-later. */
import { defenceRights } from "../defenceAgreements.js";
import { fleetRegistry } from "./fleetRegistry.js";
import { isCanonicalGameDate } from "../gameDates.js";

const rows = v => Array.isArray(v) ? v : [];
const text = v => typeof v === "string" ? v.trim().slice(0,160) : "";
const key = v => text(v).toLowerCase();
const point = p => Number.isFinite(p?.lng) && Math.abs(p.lng)<=180 && Number.isFinite(p.lat) && Math.abs(p.lat)<=90;
const used = (set, id) => set.has(id) || !set.add(id);

export function maritimeRules(input) {
  const names = new Set(), passages = [];
  for (const p of rows(input?.passages)) {
    const name = text(p?.name);
    if (!name || !point(p) || !Number.isInteger(p.radius) || p.radius < 25 || p.radius > 500 || used(names,key(name))) continue;
    passages.push({name, lng:p.lng, lat:p.lat, radius:p.radius});
    if (passages.length===32) break;
  }
  if (input?.trade!==false && !passages.length) return null;
  return { ...(input?.trade===false?{trade:false}:{}), ...(passages.length?{passages}:{}) };
}

export function maritimeOrders(input, units) {
  const owners = new Map(), seen = new Set(), result = [];
  for (const u of fleetRegistry(units)) owners.set(u.id,u.ownerCode);
  for (const raw of rows(input)) {
    const unit=text(raw?.unit), owner=text(raw?.owner), mission=raw?.mission, warId=text(raw?.warId), country=text(raw?.country);
    if (!unit || !owner || !point(raw) || !isCanonicalGameDate(raw.date) || key(owners.get(unit))!==key(owner)
      || !["restrict","screen","ports"].includes(mission) || (mission!=="screen" && !warId)
      || (mission==="ports" && !country) || used(seen,unit)) continue;
    result.push({unit,owner,mission,warId,country:mission==="ports"?country:"",lng:raw.lng,lat:raw.lat,date:raw.date});
  }
  return result;
}

export function missionWar(wars, owner, country="", id="") {
  return rows(wars).find(w=>{
    if (!w?.id || (id && w.id!==id) || w.status!=="active") return false;
    const a=rows(w.sideA).map(key), b=rows(w.sideB).map(key);
    if (a.includes(key(owner))===b.includes(key(owner))) return false;
    return !country || (a.includes(key(owner))?b:a).includes(key(country));
  });
}

export function shipRestrictions(world, orders) {
  const byId = new Map(orders.map(o=>[o.unit,o]));
  return (fleet,country,date)=>{
    const task=byId.get(fleet.id);
    if (task && (task.mission!=="ports" || key(task.owner)!==key(fleet.owner) || key(task.country)!==key(country)
      || !missionWar(world.wars,task.owner,country,task.warId))) return false;
    return !defenceRights(world,fleet.owner,country,date).liftBlockade;
  };
}

export function afterMaritimeTurn(world, date) {
  if (!world?.maritimeOrders?.length) return world;
  const cancel = new Set(), atRest = new Set(), arrived = new Set();
  const kept=maritimeOrders(world.maritimeOrders,world.units).filter(order=>{
    const unit=world.units.find(u=>u.id===order.unit);
    const relief=order.mission==="ports" && defenceRights(world,order.owner,order.country,date).liftBlockade;
    const end=order.warId && !missionWar(world.wars,order.owner,order.country,order.warId);
    const expected=order.mission==="ports"?"blockade":"transit";
    if(unit.posture!==expected && unit.posture!=="withdrawing")return false;
    if (unit.posture==="withdrawing" || end || relief || (world.warSettings?.maritime?.trade===false && order.mission!=="ports")) {
      cancel.add(unit.id);
      if (unit.posture!=="withdrawing") atRest.add(unit.id);
      return false;
    }
    if(Math.abs(unit.lng-order.lng)<.001 && Math.abs(unit.lat-order.lat)<.001)arrived.add(unit.id);
    return true;
  });
  return {...world,maritimeOrders:kept,...(cancel.size || arrived.size ? {
    pendingUnitOrders:rows(world.pendingUnitOrders).filter(o=>!cancel.has(o.unitId) && !arrived.has(o.unitId)),
    units:world.units.map(u=>atRest.has(u.id)?{...u,posture:"holding",status:"idle"}:arrived.has(u.id)&&u.status==="moving"?{...u,status:"idle"}:u)
  }:{})};
}

export function readTraffic(raw) {
  if (!isCanonicalGameDate(raw?.date)) return null;
  const lanes=[];
  for(const p of rows(raw.lanes).slice(0,32)){
    if (!point(p) || !text(p.name) || !Number.isInteger(p.flow) || p.flow<0 || p.flow>100 ||
        !Number.isInteger(p.diverted) || p.diverted<0 || p.diverted>100-p.flow) continue;
    const countries=[...new Set(rows(p.countries).map(text).filter(Boolean))].slice(0,160);
    lanes.push({name:text(p.name),lng:p.lng,lat:p.lat,flow:p.flow,diverted:p.diverted,countries,
      warIds:rows(p.warIds).map(text).filter(Boolean).slice(0,16), protected:p.protected===true, restricted:p.restricted===true});
  }
  return {date:raw.date,lanes};
}

export function shippingBrief(world) {
  const report=readTraffic(world?.maritimeTraffic);
  if (!report?.lanes.length) return "";
  return "Commercial traffic on "+report.date+" (engine estimates of normal flow). Diversions still deliver some cargo. Disruption affects neutral trade without joining any war.\n"+
    report.lanes.slice(0,8).map(l=>l.name+" · "+l.flow+"% passing, "+l.diverted+"% diverted. Affected markets: "+(l.countries.slice(0,12).join(", ")||"none")).join("\n");
}
