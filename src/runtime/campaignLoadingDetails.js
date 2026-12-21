// Optional, read-only loading presentation. No campaign writes or readiness conditions.
import { capitalCityId, normalizeCapitalMap, capitalNameForReference, capitalMapNames } from "./capitalSeats.js";
import { isPrimaryCityCapital } from "./cityFeatures.js";
import { assessPoliticalLegislativeCoverage } from "./politicalLegislature.js";
import { electionObligationOf } from "./electionSchedule.js";
import { projectAtlasPoint } from "../Game/Map/vnext/campaignAtlasProjection.js";

const clean=value=>typeof value==="string"?value.trim().replace(/\s+/g," "):"";
const fold=value=>clean(value).toLowerCase();
const validPoint=point=>Array.isArray(point)&&point.length>=2&&point.slice(0,2).every(Number.isFinite)&&Math.abs(point[0])<=180&&Math.abs(point[1])<=90;
// Loading-only, owner-reviewed stock Modern Day seat hint. The native city
// dataset marks devolved and dependency capitals as primary too. This is
// NOT a gameplay capital registry; never overrides declared or relocated
// seats; requires the stock scenario/map identity and exact native city ID.
const modernDaySeats=Object.freeze({
    "United Kingdom of Great Britain and Northern Ireland":capitalCityId("London",[-0.12071144016593346,51.523244712710124]),
    "Republic of Latvia":capitalCityId("Rīga",[24.1194,56.94323]),
  });
const STOCK_LOADING_SEATS=Object.freeze({
  "modern-day-world-2026-10-v1":Object.freeze({"United Kingdom":capitalCityId("London",[-0.12071144016593346,51.523244712710124])}),
  // Exact city identities from the adopted authored city collection. Riga
  // lacks a primary marker; London competes with devolved capitals. These
  // hints affect artwork only, never gameplay capitals or city metadata.
  "erafield-modern-day-2026-v2":modernDaySeats,
  "erafield-modern-day-2026-v3":modernDaySeats,
  "erafield-modern-day-2016-v1":Object.freeze({
    "United Kingdom":capitalCityId("London",[-0.12071144016593346,51.523244712710124]),
    "Republic of Latvia":capitalCityId("R?ga",[24.088303962612596,56.95901464964007]),
  }),
});
export function capitalCandidates(world,owner,collection,{scenarioId}={}){
  if(!world||!owner||world.polityOverrides?.[owner]?.status==="dissolved")return [];
  const sheet=world.countryStats?.[owner],declared=clean(sheet?.capital);
  const reference=normalizeCapitalMap(sheet?.capitalMap)?.current;
  if(sheet?.capitalMap?.current&&!reference)return [];
  const retired=new Set(capitalMapNames(world).retired);
  const assignedElsewhere=new Set(Object.entries(world.countryStats??{}).filter(([key])=>key!==owner).map(([,s])=>normalizeCapitalMap(s?.capitalMap)?.current?.id).filter(Boolean));
  const features=collection?.features;
  if(!Array.isArray(features)||features.length>30000)return [];
  const hints=scenarioId==="default"&&Object.hasOwn(STOCK_LOADING_SEATS,world.builtInMap)?STOCK_LOADING_SEATS[world.builtInMap]:null;
  const hint=!reference&&!declared&&hints&&Object.hasOwn(hints,owner)?hints[owner]:null;
  const candidates=new Map();
  for(const f of features){
    const base=clean(f?.properties?.city??f?.properties?.name),point=f?.geometry?.coordinates;
    if(!base||f.geometry.type!=="Point"||!validPoint(point))continue;
    const name=clean(world.cityRenames?.[fold(base)])||base;
    const id=capitalCityId(base,point);
    if(reference?fold(reference.baseName)!==fold(base):declared?![fold(base),fold(name)].includes(fold(declared)):retired.has(fold(base))||(hint?id!==hint:!isPrimaryCityCapital(f.properties)))continue;
    if(!id||assignedElsewhere.has(id)||(reference&&reference.id!==id))continue;
    const label=reference?capitalNameForReference(world,reference,declared||name):name;
    if(label&&label.length<=160)candidates.set(id,{name:label,coordinates:point.slice(0,2)});
  }
  if(hint)return candidates.has(hint)?[candidates.get(hint)]:[];
  return [...candidates.values()];
}

export function capitalInArtwork(map,candidates){
  if(!map?.frame?.projection||!map.pixels||!Array.isArray(candidates))return null;
  const f=map.frame,found=[];
  for(const c of candidates){
    if(!validPoint(c.coordinates))continue;
    if(map.capitalCoordinates&&(c.coordinates[0]!==map.capitalCoordinates[0]||c.coordinates[1]!==map.capitalCoordinates[1]))continue;
    const [x,y]=projectAtlasPoint(f.projection,...c.coordinates);
    const px=f.width/2+(x-f.centerX)*f.sx,py=f.height/2-(y-f.centerY)*f.sy;
    if(![px,py].every(Number.isFinite)||px<0||py<0||px>=map.width||py>=map.height)continue;
    if(map.pixels[Math.floor(py)*map.width+Math.floor(px)]!==9)continue;
    found.push({name:c.name,x:px,y:py});
  }
  return found.length===1?found[0]:null;
}

// Pixel placement uses the same measured contain/cover transform as the
// artwork. Label space is bounded and the bottom-right legend is reserved.
export function capitalCalloutLayout(capital,map,fit,width,height,legend={width:150,height:34,inset:16}){
  if(!capital||!fit||!map||![width,height,fit.scale,capital.x,capital.y].every(Number.isFinite)||width<150||height<100)return null;
  const x=(width-fit.width)/2+capital.x*fit.scale,y=(height-fit.height)/2+capital.y*fit.scale;
  if(x<12||x>width-12||y<12||y>height-12)return null;
  const font=Math.max(12,Math.min(18,width*.015)),margin=12;
  const inset=Math.max(0,legend.inset??16),lw=Math.min(width,Math.max(0,legend.width??150)),lh=Math.min(height,Math.max(0,legend.height??34));
  const overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  const marker={left:x-13,right:x+13,top:y-13,bottom:y+13};
  let fallback=null;
  for(const legendCorner of ["bottom-right","bottom-left","top-right","top-left"]){
    const lx=legendCorner.endsWith("right")?width-inset-lw:inset,ly=legendCorner.startsWith("bottom")?height-inset-lh:inset;
    const reserve={left:lx-5,right:lx+lw+5,top:ly-5,bottom:ly+lh+5};
    if(overlap(marker,reserve))continue;
    fallback??={x,y,font,markerOnly:true,legendCorner};
    for(const [side,vertical] of [[1,-1],[1,1],[-1,-1],[-1,1]]){
      const dx=Math.min(62,Math.max(28,width*.045)),dy=Math.min(35,Math.max(18,height*.045));
      const elbowX=x+side*dx,elbowY=y+vertical*dy,endX=elbowX+side*20;
      const available=side===1?width-margin-endX-7:endX-margin-7;
      const labelWidth=Math.min(available,Math.max(64,Array.from(capital.name).length*font*.72+12));
      if(labelWidth<48||elbowY-font<margin||elbowY+font>height-margin)continue;
      const labelX=side===1?endX+7:endX-7-labelWidth,labelY=elbowY-font*.75;
      const leader={left:Math.min(x,endX)-2,right:Math.max(x,endX)+2,top:Math.min(y,elbowY)-2,bottom:Math.max(y,elbowY)+2};
      const label={left:labelX,right:labelX+labelWidth,top:labelY,bottom:labelY+font*1.5};
      if(overlap(leader,reserve)||overlap(label,reserve))continue;
      const len=Math.hypot(elbowX-x,elbowY-y);
      return {x,y,startX:x+(elbowX-x)*10/len,startY:y+(elbowY-y)*10/len,elbowX,elbowY,endX,labelX,labelY,labelWidth,font,align:side===1?"left":"right",legendCorner};
    }
  }
  return fallback;
}

const tip=(id,category,text,gate="core")=>Object.freeze({id,category,text,gate});
export const LOADING_TIPS=Object.freeze([
  tip("orders","Government","Use Actions for orders and Projects for long-term programmes."),
  tip("review-orders","Government","Review pending Actions before advancing time."),
  tip("one-order","Government","Give major decisions separate Actions rather than combining unrelated orders."),
  tip("time","Government","Advance time in smaller increments during fast-moving crises."),
  tip("events","Government","Read the Events panel before planning your next turn."),
  tip("consult","Advisors","Consult your advisors without advancing time."),
  tip("review-action","Advisors","Review an advisor's proposed Action before choosing Proceed."),
  tip("contacts","Advisors","Create specialist advisor contacts for finance, defence or foreign affairs."),
  tip("council-group","Advisors","Create an advisor group to hear several independent perspectives."),
  tip("speech","Advisors","Review and approve a public statement before it becomes an official address."),
  tip("draft","Diplomacy","Review your advisor's diplomatic draft before sending it."),
  tip("negotiate","Diplomacy","Negotiate with foreign governments without advancing time."),
  tip("agreements","Diplomacy","Check Agreements to see which commitments are formally recorded."),
  tip("project-duration","Projects","Check a project's duration and expected benefits before committing resources."),
  tip("ongoing","Projects","Use ongoing Projects for programmes without a fixed end date."),
  tip("visibility","Projects","Set sensitive Projects to Restricted or Covert visibility."),
  tip("archive","Projects","Archive closed Projects to free board space while preserving their records.","single"),
  tip("clone","Campaigns","Use Clone in Games to experiment without changing the original campaign.","single"),
  tip("lore","Campaigns","Use Campaign Lore to read or export your recorded campaign history.","single"),
  tip("gdp","Economy","GDP measures economic output, not your government's available cash.","monetary"),
  tip("budget","Economy","Review project spending alongside your ordinary government budget.","monetary"),
  tip("cash","Treasury","Check Treasury cash before committing to expensive new programmes.","treasury"),
  tip("rates","Treasury","Use Review future fiscal rates after a recorded tax or spending reform.","treasury"),
  tip("ledger","Treasury","Review the last settled Treasury receipt to see actual cash movements.","treasury"),
  tip("politics","Politics","Open Politics to review your government's political situation.","politics"),
  tip("parliament","Politics","Review parliamentary representation before pursuing major legislation.","parliament"),
  tip("election","Politics","Check the next election date before planning a politically difficult reform.","election"),
  tip("assessment","Statistics","An unassessed statistic is not the same as zero."),
  tip("spy-slots","Intelligence","Use limited intelligence deployments where they matter most.","espionage"),
  tip("spy-orders","Intelligence","Update network orders when your intelligence priorities change.","espionage"),
  tip("spy-reports","Intelligence","Read intelligence reports before planning your next operation.","espionage"),
  tip("war-room","Military","Use the War Room to manage deployed forces directly.","warRoom"),
  tip("war-inspect","Military","Inspect your deployed forces in the War Room before assigning orders.","warRoom"),
]);
export function campaignTipCapabilities({world,owner,features,featuresKnown=false,shared=false,hasWarRoom=false,date}={}){
  if(!world||!owner||shared||!featuresKnown)return {};
  const treasury=world.nationalTreasury,account=Array.isArray(treasury?.accounts)?treasury.accounts.find(a=>a.owner===owner):null;
  const receipts=treasury?.settlement?.receipts;
  const last=Array.isArray(receipts)?receipts.findLast(r=>r.owner===owner):null;
  const monetary=world.projectFundingMode!=="nonmonetary";
  const actor=world.politicalActors?.byPolity?.[owner];
  const legislature=actor?assessPoliticalLegislativeCoverage(actor):null;
  return {single:true,monetary,treasury:Boolean(monetary&&account&&treasury?.settlement&&date&&(last?.toDate??account.cashAsOfDate)===date),
    politics:Boolean(actor),parliament:Boolean(legislature?.capacity>0&&legislature.status!=="overallocated"),election:Boolean(electionObligationOf(actor?.government)),
    espionage:features?.espionage?.enabled===true,warRoom:hasWarRoom===true};
}
export function eligibleLoadingTips(capabilities={}){
  return LOADING_TIPS.filter(t=>t.gate==="core"||capabilities[t.gate]===true);
}
// Stable within one opening, varied across openings. A bounded cache handles
// StrictMode/remounts; selection state is only local presentation history.
export function createLoadingTipSelector(random=Math.random){
  const openings=new Map(),seen=new Set();let previous="";
  return (key,capabilities={})=>{
    if(openings.has(key))return openings.get(key);
    const eligible=eligibleLoadingTips(capabilities);
    let pool=eligible.filter(t=>t.id!==previous&&!seen.has(t.id));
    if(!pool.length){seen.clear();pool=eligible.filter(t=>t.id!==previous);}
    const choice=pool[Math.min(pool.length-1,Math.max(0,Math.floor(random()*pool.length)))]??eligible[0];
    previous=choice.id;seen.add(choice.id);openings.set(key,choice);
    if(openings.size>8)openings.delete(openings.keys().next().value);
    return choice;
  };
}
export const selectLoadingTip=createLoadingTipSelector();
export const LOADING_MILESTONES=Object.freeze([
  {phase:"world",label:"World data"},{phase:"polities",label:"Borders & labels"},{phase:"settling",label:"Map readiness"},
]);
