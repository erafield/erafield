/*! erafield | War overview and geographic replay. AGPL-3.0-or-later (see LICENSE). */
import { warSideOf } from "../../runtime/warRecord.js";
import { compareGameDates } from "../../runtime/gameDates.js";

export const playerWars = (wars, country) => (Array.isArray(wars) ? wars : [])
  .filter(w => w?.id && warSideOf(w, country))
  .sort((a,b) => Number(a.status === "ended") - Number(b.status === "ended")
    || compareGameDates(b.endedDate || b.startedDate, a.endedDate || a.startedDate));

// Group only the records available to this player. Keep earlier campaigns
// selectable when two sides fight again after a separate peace.
export function warGroups(wars) {
  const groups = new Map();
  for (const war of wars) {
    const key = war.conflict ? "group:" + war.conflict.id : "war:" + war.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(war);
  }
  return [...groups.values()];
}

export const warNumbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
export function measure(value) {
  return Number.isFinite(value) ? (value > 0 && value < 1 ? "<1" : warNumbers.format(value)) : "—";
}

// Positions are fixed to an extent for the whole replay. This keeps small advances
// visible instead of continually refitting the camera to the front.
export const pointOK = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90;
const wrap = delta => ((delta + 180) % 360 + 360) % 360 - 180;
const width = 680, height = 390;
export function theatre(frames, frontName) {
  let anchor, left=Infinity, right=-Infinity, top=-90, bottom=90;
  function see(p) {
    if (!pointOK(p)) return;
    if (anchor == null) anchor = p[0];
    const x = wrap(p[0]-anchor);
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.max(top,p[1]); bottom=Math.min(bottom,p[1]);
  }
  for(const frame of frames){
    for(const f of frame.fronts ?? []){
      if(frontName && frontName !== f.name) continue;
      for(const line of [...(f.lines ?? []), ...(f.points ?? [])]) line.forEach(see);
      for(const battle of f.battles ?? []) see(battle.point);
    }
    if(!frontName) for(const b of frame.seaBattles ?? []) see([b.lng,b.lat]);
  }
  if(anchor == null) return null;
  const lat=(bottom+top)/2, lon=anchor+(left+right)/2;
  const cos=Math.max(.08, Math.cos(lat*Math.PI/180));
  const size=Math.min((width-130)/Math.max(.4,(right-left)*cos),(height-114)/Math.max(.28,top-bottom));
  const project=([x,y])=>[width/2+wrap(x-lon)*cos*size, height/2-(y-lat)*size];
  const km= [1,2,5,10,20,25,50,100,200,500,1000,2000].filter(d=>d*size/111<=105).at(-1) ?? 1;
  return {project,km,span:km*size/111,lat,lon};
}

export function mapPath(points, camera, ring = false) {
  if(!camera) return "";
  let d="", prev;
  for(const p of points){
    if(!pointOK(p))continue;
    const [x,y]=camera.project(p);
    if(prev && Math.abs(prev[0]-x)>width*4 && Math.abs(prev[0]-x)>Math.abs(prev[1]-y)*50 && ring) return "";
    if(prev && Math.hypot(x-prev[0],y-prev[1])<.7)continue;
    d+=(prev?"L":"M")+x.toFixed(1)+" "+y.toFixed(1);
    prev=[x,y];
  }
  return d && ring ? d+"Z" : d;
}

// Use uncoloured scenario geography. Today's borders, intel and unit positions
// must never stand in for past control or a missing historical observation.
export function geography(regions, towns, camera) {
  if(!camera)return {land:[],labels:[]};
  const land=[];
  for(const f of regions?.features ?? []){
    const g=f?.geometry;
    const polygons=g?.type==="Polygon"?[g.coordinates]:g?.type==="MultiPolygon"?g.coordinates:[];
    for(const rings of polygons){
      const edge=rings?.[0];
      if(!edge?.length)continue;
      let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
      for(const p of edge){
        if(!pointOK(p))continue;
        const [x,y]=camera.project(p);
        minX=Math.min(minX,x); maxX=Math.max(maxX,x);
        minY=Math.min(minY,y); maxY=Math.max(maxY,y);
      }
      if(maxX<0||minX>width||maxY<0||minY>height||maxX-minX<.5||maxY-minY<.5) continue;
      const path=rings.map(r=>mapPath(r,camera,true)).join("");
      if(path)land.push(path);
    }
  }
  const candidates=[];
  for(const f of towns?.features ?? []){
    const p=f?.geometry?.coordinates, props=f?.properties;
    const label=props?.city || props?.name;
    if(!label||!pointOK(p))continue;
    const [x,y]=camera.project(p);
    const length=Math.min(175,label.length*7+18);
    if(x<22||x+length>width-22||y<36||y>height-42)continue;
    candidates.push({x,y,label,length,priority:Number(props.population)||0});
  }
  const labels=[];
  for(const c of candidates.sort((a,b)=>b.priority-a.priority)){
    if(labels.every(l=>Math.abs(l.y-c.y)>35||l.x>c.x+c.length+18||c.x>l.x+l.length+18)) labels.push(c);
    if(labels.length>=11)break;
  }
  return {land,labels};
}
