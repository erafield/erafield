/*! erafield | Deployment gestures use the same occupied cells as the live War Room. */
import { planningArea, snapFront, stations, validateStroke, eligibleLines } from "../../runtime/fronts/armyGeometry.js";
import { thinRoute } from "../../runtime/fronts/command.js";
import { toCountryName } from "../../runtime/ownerNames.js";

const key = s => String(s ?? "").trim().toLowerCase();
const valid = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 540 && Math.abs(p[1]) <= 90;
const wrap = ([x,y]) => [Math.abs(x)>180 ? x - 360 * Math.round(x / 360) : x, y];
const clampLine = points => (points.length <= 128 ? points : thinRoute(points,128)).map(wrap);
const delta = x => Math.abs(x) > 180 ? x - 360*Math.round(x/360) : x;
const length = (a,b) => Math.hypot(delta(b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),b[1]-a[1]);

export function battleArea(record, side) {
  if (!record?.frame || !record.field?.mask || !record.sides?.[1]) return null;
  const index = typeof side === "number" ? side : record.sides.findIndex(row=>row.some(owner=>key(owner)===key(side)));
  return index === 0 || index === 1 ? planningArea(record,index) : null;
}

// With a battlefield use the same stationing rule (including step-corner
// corrections) as the soldiers. In a map-only draft space by arc length.
export function distributeLine(points,n,record,side) {
  if (!Number.isInteger(n) || n<1 || n>400 || !points?.length || !points.every(valid)) return [];
  const area = battleArea(record,side);
  if (area) {
    const placed = stations(area,{way:points},n);
    return placed.every(valid) ? placed.map(wrap) : [];
  }
  const spans = [0];
  for (let i=1;i<points.length;i++) spans.push(spans.at(-1)+length(points[i-1],points[i]));
  if (!spans.at(-1)) return Array.from({length:n},()=>wrap(points[0]));
  let end = 1;
  return Array.from({length:n},(_,i)=>{
    const target = spans.at(-1)*(i+.5)/n;
    while (end<points.length-1 && spans[end]<target) end++;
    const t = (target-spans[end-1])/(spans[end]-spans[end-1] || 1);
    const a=points[end-1], b=points[end];
    return wrap([a[0]+delta(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
  });
}

// For worlds with no battlefield yet, trace actual shared edges. Do not
// connect across lakes, unrelated neighbours or mismatched coastline gaps.
// Offset into the owning polygon, using the winding of each exterior ring.
export function mapBoundaries(geo,overrides,sides,activeSide,owner) {
  const members = new Set((owner?[owner]:sides[activeSide]??[]).map(key));
  const others = new Set(sides.flatMap((group,i)=>i===activeSide?[]:group).map(key));
  const outlines = [], shared = new Map(), land = [];
  if (!members.size) return {outlines,lines:[]};
  const vertex = p => p[0].toFixed(6)+","+p[1].toFixed(6);
  for (const f of geo?.features ?? []) {
    const props = f.properties ?? {};
    const name = key(overrides?.[props.id??f.id] ?? props.owner ?? toCountryName(props.gid0));
    const own = members.has(name);
    if (!own && (!name || !others.has(name))) continue;
    const g=f.geometry;
    const polygons = g?.type==="Polygon"?[g.coordinates]:g?.type==="MultiPolygon"?g.coordinates:[];
    for (const [ring] of polygons) {
      if (!ring?.length) continue;
      if (own) {
        outlines.push(ring);
        if (!others.size) continue;
      }
      let area = 0;
      const edges=[];
      for(let i=1;i<ring.length;i++) {
        const a=ring[i-1], b=ring[i];
        if (a[0]===b[0] && a[1]===b[1]) continue;
        area+=a[0]*b[1]-b[0]*a[1];
        const from=vertex(a), to=vertex(b), id=from<to?from+"/"+to:to+"/"+from;
        if (!own) shared.set(id,name);
        else edges.push({a,b,from,to,id});
      }
      for (const edge of edges) {
        edge.sign = area>=0?1:-1;
        land.push(edge);
      }
    }
  }
  const graph=new Map();
  const matches = land.filter(e=>shared.has(e.id));
  for (const edge of matches) {
    for (const id of [edge.from,edge.to]) {
      if (!graph.has(id)) graph.set(id,[]);
      graph.get(id).push(edge);
    }
  }
  const lines=[];
  for(const first of matches) {
    if (first.done) continue;
    let at=first.from, end=first.to;
    const row=[first];
    first.done=true;
    const next = id => graph.get(id).find(e=>!e.done && shared.get(e.id)===shared.get(first.id));
    for (let e=next(at);e;e=next(at)) { e.done=true; row.unshift(e); at=e.from===at?e.to:e.from; }
    for (let e=next(end);e;e=next(end)) { e.done=true; row.push(e); end=e.from===end?e.to:e.from; }
    const inset = (e,p) => {
      const dx=e.b[0]-e.a[0], dy=e.b[1]-e.a[1];
      const offset=e.sign*Math.min(.035/Math.hypot(dx,dy),.1);
      return [p[0]-dy*offset,p[1]+dx*offset];
    };
    const line = [];
    for(const e of row) {
      const forward = e.from===at;
      line.push(inset(e,forward?e.a:e.b));
      at=forward?e.to:e.from;
      if(e===row.at(-1))line.push(inset(e,forward?e.b:e.a));
    }
    lines.push(line);
  }
  return {outlines,lines};
}

export const sharedBorder = (area,geometry) => area ? eligibleLines(area,"front") : geometry.lines;

function coarseBorder(lines,point) {
  let nearest=.65, picked=null;
  for (const line of lines) for (let i=1;i<line.length;i++) {
    const [x,y]=line[i-1], dx=line[i][0]-x, dy=line[i][1]-y;
    const t=Math.max(0,Math.min(1,((point[0]-x)*dx+(point[1]-y)*dy)/(dx*dx+dy*dy||1)));
    const distance=length([x+t*dx,y+t*dy],point);
    if (distance<nearest) {nearest=distance; picked=line;}
  }
  return picked;
}

export function mapOrder(mode,raw,area,lines) {
  if (!raw.length || !raw.every(valid)) return {error:"Choose a location on the map."};
  const points=clampLine(raw);
  if (mode==="attack") {
    const problem=area && (validateStroke(area,raw).error||validateStroke(area,points).error);
    return problem ? {error:problem} : {kind:"attack",points};
  }
  const whole = mode==="border" || raw.length===1;
  if (area) {
    const snapped=snapFront(area,whole?[raw[0]]:raw);
    if (snapped) return {kind:"front",points:clampLine(snapped.way)};
    if (!whole) {
      const error=validateStroke(area,raw,true).error || validateStroke(area,points,true).error;
      return error?{error}:{kind:"fallback",points};
    }
  } else {
    if (!whole) return {kind:"front",points};
    const border=coarseBorder(lines,points[0]);
    if (border) return {kind:"front",points:clampLine(border)};
  }
  return {error:"Choose a highlighted shared border or draw a front by hand."};
}
