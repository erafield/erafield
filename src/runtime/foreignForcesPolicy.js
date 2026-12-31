/*! erafield | Foreign posting authority, shared by mobilization and combat. AGPL-3.0-or-later. */
import { volunteerLimitOf } from "./warfareLimits.js";
import { compatibleVolunteerHosts, defenceRights } from "./defenceAgreements.js";
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { personnelOfFormation } from "./fronts/formationPersonnel.js";

export const foldPost = name => String(name ?? "").trim().replace(/\s+/g," ").toLowerCase();
export const postPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90 && (p[0] !== 0 || p[1] !== 0);
const text = v => typeof v === "string" && v.length <= 200 && !/[\p{Cc}]/u.test(v) ? v.trim() : "";
const same = (a,b) => foldPost(a) === foldPost(b);
export const modes = ["hold","dig in","advance"];
export function readPost(p) {
  if (!p || !text(p.host) || !["posting","volunteers","station","return"].includes(p.kind)) return null;
  const post = {kind:p.kind,host:text(p.host),order:modes.includes(p.order) ? p.order : "hold"};
  if (p.kind==="volunteers" || (p.kind==="return" && p.warId)) {
    if (!text(p.warId)) return null;
    post.warId=text(p.warId);
  }
  if (p.arrive) {
    if (!isCanonicalGameDate(p.arrive) || !postPoint(p.to) || !text(p.region)) return null;
    post.arrive=p.arrive;
    post.to=[...p.to];
    post.region=text(p.region);
    if (p.sea===true) post.sea=true;
    if (Array.isArray(p.via) && p.via.length<=32 && p.via.every(v=>text(v))) post.via=p.via.map(text);
  }
  if (p.withdraw) post.withdraw=true;
  return post;
}

// Return trips keep a place until the division has actually come home.
export function postedFormations(world,sender,kind,exceptId) {
  return (world.units??[]).filter(u=>u.id!==exceptId && same(u.ownerCode,sender)
    && (u.frontService?.post?.kind===kind || (kind==="volunteers" && u.frontService?.post?.kind==="return" && u.frontService.post.warId)));
}

// Enforce the agreed quota and the national limit separately. Count every
// assigned formation including those travelling, understrength or attached
// to another front. A renamed or upgraded formation never earns another slot.
export function postPermission(world,unit,p,date,standard) {
  if (!p || p.withdraw || !unit?.id || !unit.ownerCode || !isCanonicalGameDate(date)) return false;
  const sender=unit.ownerCode;
  if (p.kind==="return") return true;
  if (!p.host || same(sender,p.host)) return false;
  const opposed = (world.wars??[]).some(w=>w.status!=="ended" && [[w.sideA,w.sideB],[w.sideB,w.sideA]]
    .some(([a,b])=>a?.some(n=>same(n,sender)) && b?.some(n=>same(n,p.host))));
  if (opposed) return false;
  if (p.kind==="station") return true; // An existing security posting authorizes no combat.
  const rights=defenceRights(world,sender,p.host,date);
  const volunteer=p.kind==="volunteers";
  const limit=volunteer ? rights.warId===p.warId && rights.volunteers : rights.divisions;
  if (!limit || (p.via??[]).some(n=>!defenceRights(world,sender,n,date).transit)) return false;
  const assigned=postedFormations(world,sender,p.kind,unit.id);
  const here=assigned.filter(u=>same(u.frontService.post.host,p.host));
  if (here.length>=limit) return false;
  if (!volunteer) return true;
  const war=(world.wars??[]).find(w=>w.id===p.warId);
  if (!war || assigned.some(({frontService:{post}}) =>
    !compatibleVolunteerHosts(world,war,p.host,post.warId,post.host))) return false;
  const men=u=>personnelOfFormation(u)??standard;
  const national = volunteerLimitOf(world);
  return Number.isFinite(standard) && standard>0 && assigned.length<national
    && [unit,...assigned].reduce((n,u)=>n+men(u),0)<=national*standard
    && [unit,...here].reduce((n,u)=>n+men(u),0)<=limit*standard;
}

export function dutyOnFront(run, battle, unit, day) {
  const post=unit.frontService?.post;
  if (!post || post.kind==="return" || post.kind==="station" || battle.home || !battle.warId) return null;
  const date=run.dateOf(day);
  if (post.arrive && !(diffGameDays(post.arrive,date)>=0)) return null;
  const wars=Array.from(run.wars.values(),w=>({id:w.id,status:w.status,sideA:w.sides[0],sideB:w.sides[1],conflict:w.conflict}));
  const war=wars.find(w=>w.id===battle.warId);
  if (!war || war.status!=="active") return null;
  const sender=unit.ownerCode;
  const standard=run.mech.military && run.militaryOf(sender)?.menPerCounter || run.menEach;
  if (!postPermission({...run.input,wars},unit,post,date,standard)) return null;
  const side=battle.sides.findIndex(names=>names.some(n=>same(n,post.host)));
  if (side<0) return null;
  const members=battle.sides[side];
  const volunteer=post.kind==="volunteers";
  if (volunteer ? post.warId!==war.id : !members.some(n=>same(n,sender))) return null;
  const fighting=[war.sideA,war.sideB].find(names=>names.some(n=>same(n,post.host)));
  if (!fighting || (!volunteer && !fighting.some(n=>same(n,sender)))) return null;
  // Volunteers use host-side ground and supply access. Their service and
  // command still belong to the sender, who never joins the war ledger.
  return {side,member:volunteer ? post.host : sender,volunteer,standard};
}
