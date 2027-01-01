/*! erafield | Mobilization, orders and travel on friendly soil. AGPL-3.0-or-later. */
import { availableSlots, callUp, rosterOf, slotId } from "./nationalRoster.js";
import { recruitForces } from "./formationIntake.js";
import { issueVolunteerKit } from "./fronts/groundEquipment.js";
import { defenceRights } from "./defenceAgreements.js";
import { volunteerLimitOf } from "./warfareLimits.js";
import { foldPost as fold, modes, postPermission, postPoint, postedFormations } from "./foreignForcesPolicy.js";
import { addGameDays, diffGameDays, gameDateYear, isCanonicalGameDate } from "./gameDates.js";
import { eraOf, kmPerDay } from "./unitMotion.js";
import { warSettingsOf } from "./warSettings.js";
import { unitSpeedCalendar } from "./militaryModifiers.js";
import { militaryLookup } from "./militaryStats.js";
import { LAND_UNIT_TYPES, normalizeUnitTypes, unitFigures } from "./unitTypes.js";
import { decodeTroops, encodeTroops, hashKey } from "./fronts/codec.js";
import { holderAt } from "./fronts/record.js";
import { projectorOf, unwrapLng } from "./fronts/frame.js";
import { wayKm, kmBetween } from "./fronts/worldGrid.js";
import { findWay } from "./fronts/wayfinder.js";
import { landingPorts } from "./fronts/landingPlan.js";
import { menPerFormation } from "./fronts/manpower.js";
import { recruitOf, trainingOf } from "./fronts/recruitment.js";
import { readyForLandDuty } from "./fronts/formationPersonnel.js";
import { MAX_TROOPS_PER_SIDE } from "./fronts/constants.js";

const rows=v=>Array.isArray(v)?v:[];
const same=(a,b)=>fold(a)===fold(b);
const here=u=>[u.lng,u.lat];
const holder=(map,p)=>{const region=map?.locate?.(...p);return region?map.holderOf(region):"";};
const check=(ok,message)=>{if(!ok)throw new Error(message);};
const changed="The posting or the agreement changed. Review these orders again.";
const noRoute="No open route. Ask for transit rights or use countries with connected ports.";
const pointOf=(f,t)=>{
  const [lng,lat]=projectorOf(f.frame).toLngLat(t.x,t.y);
  return [unwrapLng(lng),lat];
};

export function postingLimit(world,owner,date,rules=warSettingsOf(world),militaryOf=null) {
  return Math.round((rules.mechanics.military && (militaryOf ?? militaryLookup(world))(owner)?.menPerCounter)
      || rules.menPerCounter || menPerFormation(eraOf(date,rules.era)));
}

export function destinations(world,owner,date) {
  const names=new Set(rows(world.agreements).filter(a=>a?.effects?.defence && same(a.parties?.[0],owner))
    .map(a=>a.parties[1]).filter(Boolean));
  return [...names].flatMap(host=>{
    const rights=defenceRights(world,owner,host,date);
    const out=[];
    if (rights.posting) out.push({host,kind:"posting",limit:rights.divisions,guarantee:rights.guarantee});
    if (rights.volunteers) out.push({host,kind:"volunteers",limit:rights.volunteers,warId:rights.warId});
    return out;
  });
}

// Vacate a home slot, never copy a division. A zero-strength slot is compacted
// on the next front morning, as when a home army transfers into a war.
export function homeContingents(world,owner,date) {
  const out=[];
  for (const front of rows(world.battlefields)) {
    if (!front.home || front.status!=="standing" || !same(front.sides?.[0]?.[0],owner) || !front.frame || !front.troops?.[0]) continue;
    const records=front.brief?.carry?.recruits?.[0];
    const held=new Set(rows(world.scenarioFronts).flatMap(f=>rows(f.deployment).flatMap(p=>rows(p.ids))));
    decodeTroops(front.troops[0]).forEach((troop,index)=>{
      if (!(troop.strength>0)) return;
      const named=front.named?.find(n=>n.s===0&&n.i===index);
      const recruit=recruitOf(records?.[index],troop.kind);
      if ((!named && !recruit) || (recruit && trainingOf(recruit,date).days)) return;
      const [lng,lat]=pointOf(front,troop);
      if (!postPoint([lng,lat])) return;
      let unit;
      if (named) {
        const ids=rows(world.units).filter(u=>u.id===named.unitId);
        if (held.has(named.unitId) || ids.length!==1 || ids[0].committedTo!==front.name) return;
        unit={...ids[0],lng,lat,strength:troop.strength};
        delete unit.committedTo;
      } else {
        const id="detachment-"+hashKey([owner,front.name,index,front.asOf,front.troops[0],recruit.raised]);
        if (rows(world.units).some(u=>u.id===id)) return;
        unit={id,ownerCode:owner,source:"player",type:recruit.base,name:recruit.name || (index+1)+". "+recruit.base,
          status:"idle",strength:troop.strength,lng,lat,frontService:{kind:"home",raisedOn:recruit.raised,
            personnel:postingLimit(world,owner,date),division:recruit}};
      }
      if (!unit.covert && !unit.raisedForWar && !unit.frontService?.post && readyForLandDuty(unit,date)
          && !rows(world.pendingUnitOrders).some(o=>o.unitId===unit.id))
        out.push({unit,index,front});
    });
  }
  return out;
}

export function stationedForces(world,owner) {
  const out=[];
  for (const unit of rows(world.units)) {
    const p=unit.frontService?.post;
    if (unit.covert || !unit.strength || unit.status==="defeated" || unit.status==="pending") continue;
    if(!p){
      if(unit.frontService?.stationedIn && same(owner,unit.frontService.stationedIn) && !same(owner,unit.ownerCode) && !unit.committedTo)
        out.push({unit,guest:true});
      continue;
    }
    const host=same(owner,p.host);
    if (!host && !(same(owner,unit.ownerCode) && unit.committedTo)) continue;
    const front=unit.committedTo && rows(world.battlefields).find(f=>f.name===unit.committedTo && f.status!=="closed");
    const entry=front && rows(front.named).find(e=>e.unitId===unit.id);
    const t=entry && decodeTroops(front.troops[entry.s])[entry.i];
    if (t && !t.strength) continue;
    const [lng,lat]=t?pointOf(front,t):here(unit);
    out.push({unit:t?{...unit,lng,lat,strength:t.strength}:unit,guest:host});
  }
  return out;
}

function source(world,game,request) {
  if (Number.isInteger(request.index)) {
    const row=homeContingents(world,game.country,game.gameDate).find(e=>e.index===request.index&&e.unit.id===request.id);
    check(row,changed);
    return row;
  }
  const matches=rows(world.units).filter(u=>u.id===request.id);
  const unit=matches[0];
  check(matches.length===1 && unit?.id && same(unit.ownerCode,game.country) &&
    LAND_UNIT_TYPES.includes(unit.type) && !unit.covert && !unit.raisedForWar && !unit.storyVessel && unit.strength>0 &&
    unit.status!=="pending" && unit.status!=="defeated" && readyForLandDuty(unit,game.gameDate) &&
    !rows(world.pendingUnitOrders).some(o=>o.unitId===unit.id) &&
    !rows(world.scenarioFronts).some(f=>rows(f.deployment).some(p=>rows(p.ids).includes(unit.id))),changed);
  const front=rows(world.battlefields).find(f=>f.status!=="closed" && rows(f.named).some(e=>e.unitId===unit.id));
  if (front || unit.committedTo) {
    check(front?.name && front.name===unit.committedTo && unit.frontService?.post,changed);
    return {unit,attached:front};
  }
  check(unit.status==="idle" || !!unit.frontService?.post?.arrive,changed);
  return {unit};
}

// A strategic transfer stays unavailable in transit. Land must be connected
// by permitted soil. If it isn't, the only fallback is a real port at each
// end, reached on land and linked by the campaign's navigable shipping grid.
function passage(world,unit,p,date,map,target) {
  const grid=map.grid,from=here(unit),sender=unit.ownerCode;
  const perms=new Map(),via=new Set();
  const allowed=name=>{
    if (!name) return false;
    if (same(name,sender)||same(name,p.host)) return true;
    if (p.kind==="station") return false;
    if (!perms.has(name)) perms.set(name,defenceRights(world,sender,name,date).transit);
    return perms.get(name);
  };
  const walk=(start,end)=>{
    const examined=new Set();
    function clear(a,b) {
      const n=Math.max(1,Math.ceil(kmBetween(...a,...b,grid)/2));
      if (n>20000) return false;
      for(let j=0;j<=n;j++){
        const point=[unwrapLng(a[0]+(unwrapLng(b[0],a[0])-a[0])*j/n),a[1]+(b[1]-a[1])*j/n];
        const nation=holder(map,point);
        if (!allowed(nation) || (p.kind==="station" && !same(nation,p.host))) return false;
        if(!same(nation,sender)&&!same(nation,p.host)) examined.add(nation);
      }
      return true;
    }
    if (clear(start,end)) {
      for (const n of examined) via.add(n);
      return kmBetween(...start,...end,grid);
    }
    if (!grid) return null;
    examined.clear();
    const trip=findWay(grid,{medium:"land",from:start,to:end,holderOf:map.holderOf,
      friendly:n=>p.kind==="station"?same(n,p.host):allowed(n)});
    if (!trip.arrived || !trip.way?.length) return null;
    const path=[start,...trip.way,end];
    for(let i=1;i<path.length;i++) if(!clear(path[i-1],path[i]))return null;
    for (const n of examined) via.add(n);
    return wayKm(path,grid);
  };
  const over=walk(from,target);
  if(over!==null) return {km:over,share:0,via:[...via]};
  if(!grid || p.kind==="station" || same(holder(map,from),holder(map,target))) return null;
  const ports=(n,point)=>landingPorts(map,n).filter(port=>same(holder(map,here(port)),n))
    .sort((a,b)=>grid.km(...here(a),...point)-grid.km(...here(b),...point)).slice(0,4);
  const origins=ports(holder(map,from),from), arrivals=ports(holder(map,target),target);
  for (const a of origins) for(const b of arrivals) {
    via.clear();
    const first=walk(from,here(a)), last=walk(here(b),target);
    if(first==null || last==null) continue;
    const sea=findWay(grid,{medium:"sea",from:here(a),to:here(b),year:gameDateYear(date)});
    if(sea.error || !sea.way?.length || !sea.km) continue;
    const km=first+last+sea.km;
    return {km,share:sea.km/km,via:[...via]};
  }
  return null;
}

function travel(world,unit,p,date,map,to) {
  const trip=passage(world,unit,p,date,map,to);
  check(trip && trip.via.length<=32,noRoute);
  const speed=kmPerDay(unit.type==="garrison"?"infantry":unit.type,date,
    {era:warSettingsOf(world).era,remainingKm:trip.km,seaShare:trip.share})*unitFigures(normalizeUnitTypes(world.unitTypes),unit).speed;
  check(speed>0,noRoute);
  const days=Math.max(1,unitSpeedCalendar(world)?.journeyDays(unit.ownerCode,date,trip.km,speed)??Math.ceil(trip.km/speed));
  check(Number.isFinite(days),"Unit speed is zero. This formation cannot move until the penalty lifts.");
  const arrive=addGameDays(date,days);
  check(arrive,"The journey would end outside the calendar.");
  const region=map.locate(...to);
  return {km:Math.round(trip.km),post:{...p,arrive,to,region,
    ...(trip.share>0?{sea:true}:{}),...(trip.via.length?{via:trip.via}:{})}};
}

function restore(world,unit,date,map) {
  const p=unit.frontService?.post;
  if (!map?.locate || !p) return unit;
  if (same(holder(map,here(unit)),unit.ownerCode)) {
    const service={...unit.frontService,kind:"home"};
    delete service.post;
    delete service.stationedIn;
    return {...unit,frontService:service,status:"idle",posture:"holding"};
  }
  const choices=rows(map.cities).filter(c=>postPoint(here(c)) && same(holder(map,here(c)),unit.ownerCode))
    .sort((a,b)=>Number(!!b.capital)-Number(!!a.capital)||(b.population||0)-(a.population||0));
  for (const city of choices.slice(0,4)) {
    try {
      const trip=travel(world,unit,{kind:"return",host:p.host,order:"hold",...(p.warId?{warId:p.warId}:{})},date,map,here(city));
      return {...unit,frontService:{...unit.frontService,post:trip.post},status:"moving",posture:"withdrawing"};
    } catch { /* Another held city may still be reachable. */ }
  }
  return {...unit,frontService:{...unit.frontService,post:{kind:p.kind,host:p.host,order:"hold",
    ...(p.warId?{warId:p.warId}:{}),withdraw:true}},status:"idle",posture:"withdrawing"};
}

function reviewState(world,game,request,chart) {
  const {country:sender,gameDate:date}=game;
  check(isCanonicalGameDate(date) && sender && request?.id,changed);
  const {unit,front,index,attached}=source(world,game,request);
  const old=unit.frontService?.post;
  const snapshot=JSON.stringify([unit,front?.asOf,front?.troops?.[0],attached?.name,attached?.asOf,attached?.troops]);
  const map=chart?.landingMap;
  const post=next=>{
    const frontService={...unit.frontService,kind:unit.type==="garrison"?"garrison":"expedition",post:next};
    delete frontService.stationedIn;
    return {...unit,frontService};
  };
  const response=(next,km=0)=>({review:{request,snapshot,post:next.frontService?.post??null,km},next,front,index});
  if(request.kind==="recall"){
    const host=holder(map,here(unit));
    check(map?.locate && old?.kind!=="return" && (old || (!front && host && !same(host,sender) &&
      ["expedition","garrison"].includes(unit.frontService?.kind))),changed);
    const stationed=old?unit:post({kind:"station",host,order:"hold"});
    return response(attached ? post({...old,withdraw:true}) : restore(world,stationed,date,map));
  }
  if(request.kind==="order"){
    check(old && !old.arrive && !old.withdraw && modes.includes(request.order),changed);
    check(old.kind==="volunteers" && (!attached || attached.status==="active") && postPermission(world,unit,old,date,postingLimit(world,sender,date)),changed);
    return response(post({...old,order:request.order}));
  }
  check(!attached && !old?.arrive && !old?.withdraw && postPoint(request.to) && map?.locate,changed);
  const home=holder(map,here(unit)),host=holder(map,request.to);
  check(host && home && !same(host,sender),"Choose a point on the host country's land.");
  const local=!same(home,sender);
  check(!local || same(host,home),"Recall this formation before changing its host.");
  let basis;
  if(local){
    check(!old || same(old.host,home),changed);
    basis=old??{kind:"station",host:home,order:"hold"};
  } else {
    check(!old && unit.type!=="garrison" && same(host,request.host),changed);
    const rights=defenceRights(world,sender,host,date);
    check(["posting","volunteers"].includes(request.kind),changed);
    basis={host,kind:request.kind,order:"hold",...(request.kind==="volunteers"?{warId:rights.warId}:{})};
  }
  const limit=postingLimit(world,sender,date);
  check(postPermission(world,unit,basis,date,limit),basis.kind==="volunteers"
    ? "Check the agreement and the national limit on volunteer divisions and personnel across all hosts."
    : "No spare places under this agreement.");
  const {km,post:target}=travel(world,unit,basis,date,map,request.to);
  check(postPermission(world,unit,target,target.arrive,limit),"The agreement or a transit right ends before arrival.");
  return response({...post(target),status:"moving",posture:"transit"},km);
}

export const previewPost=(world,game,request,chart)=>reviewState(world,game,request,chart).review;

export function applyPost(world,game,review,chart) {
  const {review:fresh,next,front,index}=reviewState(world,game,review.request,chart);
  check(JSON.stringify(fresh)===JSON.stringify(review),changed);
  const found=rows(world.units).some(u=>u.id===next.id);
  const units=found ? world.units.map(u=>u.id===next.id?next:u) : [...rows(world.units),next];
  if (!front) return {...world,units};
  if (!found) check(units.filter(u=>same(u.ownerCode,game.country)&&LAND_UNIT_TYPES.includes(u.type)).length<=MAX_TROOPS_PER_SIDE,
    "The ground roster is full.");
  const [home,other]=front.troops;
  const troops=decodeTroops(home);
  troops[index]={...troops[index],strength:0,named:false};
  const named=rows(front.named).filter(n=>n.s!==0||n.i!==index);
  const carry={...front.brief?.carry};
  if (carry.recruits?.[0]) carry.recruits=[carry.recruits[0].map((r,i)=>index===i?null:r),carry.recruits[1]];
  const saved={...front,named,troops:[encodeTroops(troops),other],brief:{...front.brief,carry}};
  return {...world,units,battlefields:world.battlefields.map(b=>b===front?saved:b)};
}

// A paid recruit can have a destination before training ends. The same
// dated post holds a treaty slot during training, travel and active service.
// The front checks both readyOn and arrive before admitting a formation.
function sendToHost(world, game, chart, grant, points, unit) {
  const depart = readyForLandDuty(unit, game.gameDate) ? game.gameDate : unit.frontService?.readyOn;
  if (!isCanonicalGameDate(depart)) return null;
  const departure = {...game, gameDate: depart};
  let seaRoute;
  for (const to of points) {
    const request = {id:unit.id, host:grant.host, kind:grant.kind, to};
    try {
      const review = previewPost(world, departure, request, chart);
      if (depart !== game.gameDate && !postPermission(world, unit, review.post, game.gameDate,
          postingLimit(world, game.country, game.gameDate))) continue;
      if (review.post.sea && grant.kind==="volunteers") {
        if (!seaRoute || review.km < seaRoute.km) seaRoute = review;
        continue;
      }
      return applyPost(world, departure, review, chart);
    } catch { /* A destination may be blocked or the grant may expire in transit. */ }
  }
  if (!seaRoute) return null;
  return applyPost(world, departure, seaRoute, chart);
}

// A custom map may have regions but no cities. A grid cell is only a
// suggestion: the full-resolution owner check still decides placement.
function homeSites(map, country) {
  const cities = rows(map.cities).filter(c => postPoint(here(c)) && same(holder(map, here(c)), country))
    .sort((a,b) => Number(!!b.capital)-Number(!!a.capital) || (b.population||0)-(a.population||0));
  if (cities.length) return cities.slice(0,4);
  const grid = map.grid;
  if (!grid?.region || !grid.centreOf) return [];
  const own = new Set();
  grid.ids.forEach((id,i) => { if (id && same(map.holderOf(id), country)) own.add(i); });
  if (!own.size) return [];
  for (let i=0; i<grid.region.length && cities.length<4; i++) {
    if (!own.has(grid.region[i])) continue;
    const [lng,lat] = grid.centreOf(i);
    if (!same(holder(map,[lng,lat]), country)) continue;
    cities.push({lng,lat});
    own.delete(grid.region[i]);
    if (!own.size) break;
  }
  return cities;
}

export function activateStanding(world, game, chart, id) {
  const site = chart?.landingMap && homeSites(chart.landingMap, game.country)[0];
  check(site, "No controlled home territory is available for this formation.");
  const draft = callUp(world, game.country, game.gameDate, id, site.lng, site.lat);
  check(draft, "The national roster changed. Review availability again.");
  const equipped = issueVolunteerKit(draft, game.country);
  check(equipped, "Insufficient equipment to activate this formation.");
  return equipped;
}

function dispatchStanding(world, game, chart, grant, points, sites) {
  const row = rosterOf(world,game.country);
  if (!availableSlots(row,game.gameDate)) return null;
  for (const {lng,lat} of sites) {
    const draft = callUp(world,game.country,game.gameDate,slotId(row),lng,lat);
    if (!draft) return null;
    const sent = sendToHost(draft,game,chart,grant,points,draft.units.at(-1));
    if (sent) return issueVolunteerKit(sent,game.country);
  }
  return null;
}

function raiseVolunteer(world, game, chart, grant, points, readers, sites) {
  const {country, gameDate:date} = game;
  // Anonymous populations have no finite ceiling in ordinary recruitment.
  // Never treat that compatibility fallback as a blank cheque for an AI.
  const people = readers?.peopleOf?.(country);
  if (!Number.isFinite(people) || people <= 0 || !points.length) return null;
  const serial = rows(world.units).filter(u => same(u.ownerCode, country)).length + 1;
  const stem = hashKey([country, grant.host, grant.warId, date, serial]);
  const names = new Set(rows(world.units).filter(u => same(u.ownerCode, country)).map(u => fold(u.name)));
  let number = serial;
  while (names.has(fold("Volunteer Infantry " + number))) number++;
  for (const {lng,lat} of sites) {
    let draft;
    try {
      draft = recruitForces(world, {
        id:"volunteer-" + stem, type:"infantry", name:"Volunteer Infantry " + number, lng, lat,
      }, {country, date, chart, readers, wars:{battlefields:true}});
    } catch { return null; } // The national roster, manpower or funds cannot support another unit.
    const posted = sendToHost(draft, game, chart, grant, points, draft.units.at(-1));
    if (posted) return issueVolunteerKit(posted, country);
  }
  return null;
}

// A front-line unit's current square may be contested by the time a
// contingent gets there. Prefer a friendly town behind the line, close
// enough to join this battle, and verify both territorial and field control.
function assemblyTowns(battle, side, host, map) {
  if (!battle.field?.mask || !battle.frame) return [];
  const projection = projectorOf(battle.frame);
  const enemies = decodeTroops(battle.troops[1-side]).filter(t => t.strength > 0);
  if (!enemies.length) return [];
  const towns = [];
  for (const city of rows(map.cities)) {
    const point = here(city);
    if (!postPoint(point) || holderAt(battle,...point)!==side) continue;
    const [x,y] = projection.toCell(...point);
    let distance = Infinity;
    for (const t of enemies) distance = Math.min(distance, (x-t.x)**2 + (y-t.y)**2);
    const km = Math.sqrt(distance)*projection.kmAt(y);
    if (km<25 || km>120 || !same(holder(map,point),host)) continue;
    towns.push({point, score:Math.abs(km-75)});
  }
  return towns.sort((a,b) => a.score-b.score).slice(0,8).map(row=>row.point);
}

function mobilize(world,date,chart,players,readers) {
  if (!Array.isArray(players) || !players.length) return world;
  const map=chart.landingMap;
  const senders=new Set(rows(world.agreements).filter(a=>a?.status==="active" &&
    (a.effects?.defence?.posting || a.effects?.defence?.volunteers)).map(a=>a.parties?.[0]).filter(Boolean));
  let next=world;
  for (const country of senders) {
    if (players.some(seat=>same(country,seat))) continue;
    const game={gameDate:date,country};
    let sites;
    for (const grant of destinations(next,country,date)) {
      const posted=rows(next.units).filter(u=>same(u.ownerCode,country)&&same(u.frontService?.post?.host,grant.host)
        && u.frontService.post.kind===grant.kind).length;
      let remaining=grant.limit-posted;
      if (grant.kind==="volunteers") {
        const assigned=postedFormations(next,country,"volunteers");
        remaining=Math.min(remaining,volunteerLimitOf(next)-assigned.length);
      }
      if (remaining<=0) continue;
      const points=[];
      const towns=[];
      for (const b of rows(next.battlefields)) {
        if (b.status!=="active" || (grant.warId&&b.warId!==grant.warId)) continue;
        const s=b.sides.findIndex(names=>names.some(n=>same(n,grant.host)));
        if (s<0) continue;
        if (grant.kind==="volunteers") towns.push(...assemblyTowns(b,s,grant.host,map));
        const troops=decodeTroops(b.troops[s]);
        for (const t of troops) if (t.strength>0 && same(b.sides[s][t.owner],grant.host)) {
          const point=pointOf(b,t);
          if (same(holder(map,point),grant.host)) points.push(point);
          if (points.length>=3) break;
        }
      }
      for (const c of rows(map.cities)) {
        if (points.length>=5) break;
        if (postPoint(here(c)) && same(holder(map,here(c)),grant.host)) points.push(here(c));
      }
      points.unshift(...towns);
      if (!points.length && grant.kind==="volunteers") points.push(...homeSites(map,grant.host).map(here));
      const candidates = rows(next.units).filter(u => same(u.ownerCode,country) && u.status==="idle" &&
        !u.frontService?.post && !u.committedTo && !u.covert && !u.raisedForWar && u.strength>0 &&
        LAND_UNIT_TYPES.includes(u.type) && u.type!=="garrison" && same(holder(map,here(u)),country));
      const volunteers = grant.kind === "volunteers";
      const available = candidates.filter(u => readyForLandDuty(u,date));
      const training = volunteers ? candidates.filter(u => u.frontService?.readyOn && !readyForLandDuty(u,date)) : [];
      for (const unit of available) {
        if (!remaining) break;
        const sent = sendToHost(next, game, chart, grant, points, unit);
        if (!sent) continue;
        next = sent;
        remaining--;
      }
      while (remaining > 0 && availableSlots(rosterOf(next,country),date)) {
        sites ??= homeSites(map,country);
        const sent = dispatchStanding(next,game,chart,grant,points,sites);
        if (!sent) break;
        next = sent;
        remaining--;
      }
      for (const unit of training) {
        if (!remaining) break;
        const sent = sendToHost(next,game,chart,grant,points,unit);
        if (!sent) continue;
        next = sent;
        remaining--;
      }
      while (volunteers && remaining>0) {
        sites ??= homeSites(map,country);
        const sent = raiseVolunteer(next, game, chart, grant, points, readers, sites);
        if (!sent) break;
        next = sent;
        remaining--;
      }
    }
  }
  return next;
}

export function advanceForeignForces(world,date,chart,{players,readers}={}) {
  const map=chart?.landingMap;
  if (!map?.locate || !map?.holderOf || !isCanonicalGameDate(date)) return world;
  let changed=false;
  const units=rows(world.units).map(unit=>{
    const post=unit.frontService?.post;
    if (!post) return unit;
    const due=post.arrive&&diffGameDays(post.arrive,date)>=0;
    const allowed=postPermission(world,unit,post,date,postingLimit(world,unit.ownerCode,date));
    if (unit.committedTo) {
      if (!due) return unit;
      changed=true;
      const standing={kind:post.kind,host:post.host,order:post.order,...(post.warId?{warId:post.warId}:{}),...(post.withdraw?{withdraw:true}:{})};
      return {...unit,status:"idle",posture:"holding",frontService:{...unit.frontService,post:standing}};
    }
    const destination=post.kind==="return"?unit.ownerCode:post.host;
    if (!allowed || (post.arrive && (!same(holder(map,post.to),destination) ||
        (post.via??[]).some(n=>!defenceRights(world,unit.ownerCode,n,date).transit)))) {
      changed=true;
      return restore(world,unit,date,map);
    }
    if (!due) return unit;
    changed=true;
    const {lng,lat}={lng:post.to[0],lat:post.to[1]};
    const rest={...unit.frontService};
    delete rest.post;
    const service=post.kind==="return"?{...rest,kind:"home"}:{...rest,post:{kind:post.kind,host:post.host,order:post.order,
      ...(post.warId?{warId:post.warId}:{})}};
    return {...unit,lng,lat,regionId:post.region,status:"idle",posture:"holding",frontService:service};
  });
  return mobilize(changed?{...world,units}:world,date,chart,players,readers);
}
