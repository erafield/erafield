/*! erafield | Daily maritime traffic and trade exposure. AGPL-3.0-or-later. */
import { fleetRegistry, fittingUntilDate } from "./fleetRegistry.js";
import { missionWar, readTraffic } from "./maritimeRules.js";
import { defenceRights } from "../defenceAgreements.js";
import { findWay } from "../fronts/wayfinder.js";
import { placeAlong } from "../fronts/worldGrid.js";
import { kmPerDay, yearInEra } from "../unitMotion.js";
import { diffGameDays,gameDateYear } from "../gameDates.js";

const key = s=>String(s||"").trim().toLowerCase();
const ready = (u,m,world,date,clocks) => u && key(u.ownerCode)===key(m.owner) &&
  !clocks.has(u.id) && !fittingUntilDate(u,date) && (diffGameDays(m.date,date)??-1)>=0 &&
  u.posture===(m.mission==="ports"?"blockade":"transit") &&
  (m.mission==="screen" || (missionWar(world.wars,m.owner,m.country,m.warId) &&
    !(m.mission==="ports" && defenceRights(world,m.owner,m.country,date).liftBlockade)));

// One passage per day of movement. A detached fleet cannot project its
// future presence back to the beginning of a week-long skip.
export function steamToStation(input, units, tasks, date, clocks, movementDate = date) {
  const {grid,era}=input;
  if(!grid || !tasks.length)return [];
  const afloat=new Map(fleetRegistry(units).map(u=>[u.id,u]));
  const moves=[];
  for(const order of tasks){
    const u=afloat.get(order.unit);
    if(!ready(u,order,input,date,clocks))continue;
    const from=[Number(u.lng),Number(u.lat)], to=[order.lng,order.lat];
    if(grid.km(...from,...to)<0.1)continue;
    const route=findWay(grid,{medium:"sea",from,to,year:yearInEra(gameDateYear(date),era)});
    if(!route?.way?.length)continue;
    const travel=kmPerDay("naval",date,{era})*(input.speedAt?.(u.ownerCode,movementDate)??1);
    if(!(travel>0))continue;
    const p=route.km<=travel?order:placeAlong(route.way,travel,grid);
    if(p && grid.cellOf(p.lng,p.lat)>=0 && grid.land[grid.cellOf(p.lng,p.lat)]<grid.full)
      moves.push({unitId:u.id,lng:p.lng,lat:p.lat});
  }
  return moves;
}

// Capacity and GDP impact are game estimates. Route shares, fleet strength
// and diversion distance determine them, never a language model.
export function shippingDay(input, units, tasks, date, clocks, survey) {
  const gates = new Map(), costs = new Map(), lanes=[];
  const afloat=new Map(fleetRegistry(units).map(u=>[u.id,u]));
  if(survey)for(const m of tasks){
    const u=afloat.get(m.unit);
    if(m.mission==="ports" || !ready(u,m,input,date,clocks) ||
       input.grid.km(+u.lng,+u.lat,m.lng,m.lat)>50)continue;
    const gate=survey(m,date);
    if(!gate?.links?.length)continue;
    if(!gates.has(gate))gates.set(gate,[]);
    gates.get(gate).push({...m,power:Math.max(0,Math.min(1,u.strength/100))});
  }
  for(const [gate,ships] of gates){
    const guards=ships.filter(s=>s.mission==="screen").reduce((n,s)=>n+s.power,0);
    const deny=ships.filter(s=>s.mission==="restrict");
    const affected=new Set(), clearances=new Map();
    const safe=(s,c)=>{
      const k=JSON.stringify([s.owner,c]);
      if(!clearances.has(k))clearances.set(k,defenceRights(input,s.owner,c,date).passage);
      return clearances.get(k);
    };
    let stopped=0, diverted=0;
    for(const {from,to,bypass,local} of gate.links){
      let power=0;
      for(const s of deny)if(!safe(s,from) && !safe(s,to))power+=s.power;
      const denied=Math.min(.95,power/(.55+power+1.5*guards));
      if(!denied)continue;
      stopped+=denied;
      diverted+=denied*bypass;
      for(const c of [from,to]){
        affected.add(c);
        // Distant markets are less dependent on this single passage.
        const cost=denied*(1-.8*bypass)*(local ? .12 : .035);
        costs.set(c,Math.max(costs.get(c)||0,cost));
      }
    }
    const size=Math.max(1,gate.links.length);
    const flow=100-Math.round(100*stopped/size);
    lanes.push({name:gate.name,lng:gate.lng,lat:gate.lat,flow,
      diverted:Math.min(100-flow,Math.round(100*diverted/size)),
      countries:[...affected].sort(),warIds:[...new Set(deny.map(s=>s.warId))].sort(),
      protected:guards>0,restricted:deny.length>0});
  }
  return {report:readTraffic({date,lanes}),pressure:[...costs].map(([country,n])=>({country,pressure:Math.round(n*10000)/10000}))};
}
