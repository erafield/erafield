/*
 * erafield loading artwork: a coverage raster, not a second map or
 * canonical political state. Every polygon uses the same pixel lattice.
 * Never sample neighboring region rings independently or fill unknown land.
 */
import { toCountryName } from "../../../runtime/ownerNames.js";
import { atlasProjection,capitalAtlasProjection,projectAtlasPoint,projectedWorldBounds,projectAtlasRing,emptyProjectedBounds,includeProjected,conicBounds,atlasGraticule } from "./campaignAtlasProjection.js";

export const COVERAGE_SLICE_MS = 6;
export const COVERAGE_CPU_MS = 360;
export const COVERAGE_CACHE_VERSION = 1;
const MAX_CACHE_SPANS=500000,MAX_CACHE_FILL=16000000;
const MAX_WALL_MS = 12000;
// Admit the adopted 6,617-region map; geometry and time ceilings remain independent.
const MAX_REGIONS = 8192;
const MAX_VERTICES = 1200000;
const MAX_EDGE_ROWS = 8000000;
const MAX_RINGS = 40000;
const INVALID = Symbol("invalid-coverage");
const norm = x => ((x % 360) + 360) % 360;
const finite = x => typeof x === "number" && Number.isFinite(x);
const regionId = (f,i) => String(f?.properties?.id ?? f?.properties?.GID_1 ?? f?.id ?? i);
const polygonsOf = g => g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null;


export const COVERAGE_PALETTE = Object.freeze([
  [0,0,0,0], [120,152,139,255], [162,155,121,255], [88,123,135,255],
  [140,147,130,255], [154,133,136,255], [84,123,112,255], [171,179,160,255],
  [119,134,161,255], [185,86,55,255], [176,161,139,255], [101,113,107,255],
  [150,154,174,255], [122,146,117,255],
]);
const CONTEXT_TONES=COVERAGE_PALETTE.map((_,i)=>i).filter(i=>i&&i!==9);
const lab=([r,g,b])=>{
  const [x,y,z]=[r,g,b].map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
  const f=v=>v>.008856?Math.cbrt(v):7.787*v+16/116;
  const a=f((.4124*x+.3576*y+.1805*z)/.95047),l=f(.2126*x+.7152*y+.0722*z),c=f((.0193*x+.1192*y+.9505*z)/1.08883);
  return [116*l-16,500*(a-l),200*(l-c)];
};
const labs=COVERAGE_PALETTE.map(lab),distance=labs.map(a=>labs.map(b=>Math.hypot(...a.map((v,i)=>v-b[i]))));
export function* colorCoverageOwners(adjacency,used,playerCode){
  const palette=new Uint8Array(used.length);palette[playerCode]=9;
  const remaining=Array.from(used.keys()).filter(c=>c&&used[c]&&c!==playerCode);
  while(remaining.length){
    let bestIndex=0,bestRank=-1,bestDegree=-1;
    for(let i=0;i<remaining.length;i++){
      const c=remaining[i],neighbors=adjacency[c],rank=new Set([...neighbors].map(n=>palette[n]).filter(Boolean)).size;
      if(rank>bestRank||(rank===bestRank&&neighbors.size>bestDegree)){bestIndex=i;bestRank=rank;bestDegree=neighbors.size;}
      if((i&63)===0)yield;
    }
    const c=remaining.splice(bestIndex,1)[0],occupied=new Set([...adjacency[c]].map(n=>palette[n]).filter(Boolean));
    let best=0,bestScore=-1;
    for(const tone of CONTEXT_TONES){
      if(occupied.has(tone))continue;
      const score=occupied.size?Math.min(...[...occupied].map(n=>distance[tone][n])):distance[tone][9];
      if(score>bestScore){best=tone;bestScore=score;}
    }
    // Never reuse an occupied tone, even for pathological nonplanar worlds.
    if(!best)return null;
    palette[c]=best;yield;
  }
  return palette;
}

export function coverageDimensions(aspect=1.5,pane){
  const ratio=finite(aspect)?Math.min(3.2,Math.max(.7,aspect)):1.5;
  const valid=pane&&finite(pane.width)&&finite(pane.height)&&pane.width>0&&pane.height>0;
  if(!valid){const h=Math.min(960,Math.round(960/ratio));return {width:Math.min(960,Math.round(h*ratio)),height:h};}
  const dpr=finite(pane.dpr)?Math.max(1,Math.min(2,pane.dpr)):1;
  const h=Math.min(pane.height*dpr,1440,2560/ratio,Math.sqrt(3600000/ratio));
  return {width:Math.max(1,Math.floor(h*ratio+1e-8)),height:Math.max(1,Math.floor(h+1e-8))};
}
export function capitalCoverageFrame(coordinates,aspect,pane,extent){
  const projection=capitalAtlasProjection(coordinates),{width:w,height:h}=coverageDimensions(aspect,pane);
  // R11: a sixteen-degree-tall hero region, aspect-derived horizontal extent.
  const lat=coordinates[1],lon=coordinates[0];
  // Retain a readable small-country view rather than losing microstates to a
  // continental-scale crop. Large/dispersed polities retain R11 framing.
  const span=extent?Math.min(16,Math.max(.06,3.2*Math.max(extent.north-extent.south,(extent.east-extent.west)*Math.cos(lat*Math.PI/180)))):16;
  const scale=h/span,radius=Math.hypot(w/2,h/2)/scale+Math.min(2,span/8);
  const south=Math.max(-90,lat-radius),north=Math.min(90,lat+radius);
  const delta=south<=-90||north>=90?180:Math.asin(Math.min(1,Math.sin(radius*Math.PI/180)/Math.cos(lat*Math.PI/180)))*180/Math.PI;
  return {width:w,height:h,centerX:0,centerY:0,sx:scale,sy:scale,west:lon-delta,east:lon+delta,south,north,mode:"regional",projection,projectedBounds:null};
}
// Even-odd geometry containment in the actual authored longitude domain.
// A capital on an exact boundary is not admitted by a guessed owner.
function* containsCapital(row,point){
  const [lon,lat]=point,b=row.b;
  if(lat<b.south||lat>b.north)return false;
  const x=lon+360*Math.round(((b.west+b.east)/2-lon)/360);
  if(x<b.west||x>b.east)return false;
  let inside=false;
  for(const ring of row.poly){
    for(let i=1;i<ring.length;i++){
      const a=ring[i-1],z=ring[i],cross=(x-a[0])*(z[1]-a[1])-(lat-a[1])*(z[0]-a[0]);
      if(Math.abs(cross)<1e-10&&x>=Math.min(a[0],z[0])&&x<=Math.max(a[0],z[0])&&lat>=Math.min(a[1],z[1])&&lat<=Math.max(a[1],z[1]))return false;
      if((a[1]>lat)!==(z[1]>lat)&&x<(z[0]-a[0])*(lat-a[1])/(z[1]-a[1])+a[0])inside=!inside;
      if((i&127)===0)yield;
    }
  }
  return inside;
}
function* uniqueOwnedCapital(rows,candidates){
  if(!Array.isArray(candidates)||candidates.length>512)return null;
  let found=null;
  for(const c of candidates){
    const point=c?.coordinates;if(!Array.isArray(point)||point.length!==2||!point.every(finite)||Math.abs(point[0])>180||Math.abs(point[1])>90)continue;
    for(const row of rows){
      if(yield* containsCapital(row,point)){
        if(found)return null;
        found=point;break;
      }
    }
    yield;
  }
  return found;
}

/** Minimum circular interval containing all actual polygon longitude spans.
 * Multipart geography on both sides of the seam stays one coherent extent.
 * Full-world authored polygons remain full-world; do not infer a shortcut.
 */
export function circularTerritoryExtent(bounds) {
  const intervals = [];
  let south=90,north=-90;
  for(const b of bounds){
    if(!b||![b.west,b.east,b.south,b.north].every(finite)||b.east<b.west||b.north<b.south)throw INVALID;
    south=Math.min(south,b.south);north=Math.max(north,b.north);
    const span=b.east-b.west;
    if(span>=360) intervals.push([0,360]);
    else {
      const start=norm(b.west),end=start+span;
      if(end<=360)intervals.push([start,end]);
      else intervals.push([start,360],[0,end-360]);
    }
  }
  if(!intervals.length)return null;
  intervals.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const merged=[];
  for(const [a,b] of intervals){
    const last=merged.at(-1);
    if(last&&a<=last[1])last[1]=Math.max(last[1],b);
    else merged.push([a,b]);
  }
  let gap=-1,start=0;
  for(let i=0;i<merged.length;i++){
    const a=merged[i][1],b=merged[(i+1)%merged.length][0]+(i===merged.length-1?360:0);
    if(b-a>gap){gap=b-a;start=norm(b);}
  }
  const span=360-gap;
  let west=start;
  if(west>=180)west-=360;
  if(span>=360-1e-8)west=-180;
  return {west,east:west+span,south,north};
}

export function coverageFrame(extent,aspect=1.5,projectedBounds=null,projection=atlasProjection(extent),pane){
  const {width:w,height:h}=coverageDimensions(aspect,pane);
  const global=projection.mode==="global";
  const box=global?projectedWorldBounds(projection):projectedBounds??(()=>{
    const b=emptyProjectedBounds();
    for(const lon of [extent.west,extent.east])for(const lat of [extent.south,extent.north]){
      const [x,y]=projectAtlasPoint(projection,lon,lat);includeProjected(b,x,y);
    }return b;
  })();
  // Actual projected territorial silhouette, not raw latitude/longitude
  // bbox, determines the centre and equal-axis scale. Conic panoramas
  // get tighter editorial framing than compact local maps.
  const pad=global?1.09:projection.kind==="equidistant-conic"?1.14:1.9;
  const centerX=(box.west+box.east)/2,centerY=(box.south+box.north)/2;
  const scale=Math.min(w/(Math.max(.08,box.east-box.west)*pad),h/(Math.max(.08,box.north-box.south)*pad));
  const west=projection.kind==="local-cylindrical"?Math.max(projection.centralLon-180,projection.centralLon+(centerX-w/(2*scale))/projection.lonScale):projection.centralLon-180;
  const east=projection.kind==="local-cylindrical"?Math.min(projection.centralLon+180,projection.centralLon+(centerX+w/(2*scale))/projection.lonScale):projection.centralLon+180;
  const south=projection.kind==="local-cylindrical"?Math.max(-90,projection.centralLat+centerY-h/(2*scale)):-90;
  const north=projection.kind==="local-cylindrical"?Math.min(90,projection.centralLat+centerY+h/(2*scale)):90;
  return {width:w,height:h,centerX,centerY,sx:scale,sy:scale,west,east,south,north,mode:projection.mode,projection,projectedBounds:box};
}
export function coveragePixel(frame,lon,lat){
  const [x,y]=projectAtlasPoint(frame.projection,lon,lat);
  return [frame.width/2+(x-frame.centerX)*frame.sx,frame.height/2-(y-frame.centerY)*frame.sy];
}

const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const pixelStart = x => Math.ceil(Math.round((x-.5)*1e8)/1e8);
const lex = (a,b) => a<b?-1:a>b?1:0;

function* deriveCoverage({regions,records,owner,ownershipOverrides={},aspect,pane,capitalCandidates,captureSpans}) {
  const features=regions?.features;
  if(!owner||!Array.isArray(features)||!Array.isArray(records)||!features.length||
     features.length>MAX_REGIONS||records.length>MAX_REGIONS)return null;
  const selected=toCountryName(owner),ids=new Map(),featureIds=new Set(),owners=new Map();
  const canonical=raw=>{
    if(!owners.has(raw))owners.set(raw,toCountryName(raw));
    return owners.get(raw);
  };
  for(let i=0;i<records.length;i++){
    const r=records[i],id=String(r?.id??"");
    if(!id||ids.has(id))throw INVALID;
    ids.set(id,{country:canonical(ownershipOverrides[id]??r.owner??""),bounds:r.bounds,rawBounds:r.rawBounds});
    if((i&127)===0)yield;
  }
  if(Object.keys(ownershipOverrides).length>MAX_REGIONS)return null;
  for(const [id,raw] of Object.entries(ownershipOverrides)){
    if(canonical(raw)===selected&&!ids.has(id))return null;
    yield;
  }
  let vertices=0,rings=0,targetRegions=0;
  const targetBounds=[],polygons=[],context=[];
  // Read actual polygon bounds rather than feature-wide dateline extents.
  // Source arrays are retained by reference; no duplicated geography payload.
  function* readPolygons(feature,id,country){
    const parts=polygonsOf(feature?.geometry);
    if(!Array.isArray(parts)||!parts.length)throw INVALID;
    if(country===selected)targetRegions++;
    for(const poly of parts){
      if(!Array.isArray(poly)||!poly.length)throw INVALID;
      const b={west:Infinity,east:-Infinity,south:Infinity,north:-Infinity};
      for(const ring of poly){
        if(!Array.isArray(ring)||ring.length<4||++rings>MAX_RINGS)throw INVALID;
        const n=ring.length,first=ring[0],last=ring[n-1];
        if(!Array.isArray(first)||!Array.isArray(last)||first[0]!==last[0]||first[1]!==last[1]||(vertices+=n)>MAX_VERTICES)throw INVALID;
        for(let j=0;j<n;j++){
          const x=ring[j]?.[0],y=ring[j]?.[1];
          // Native assets can overshoot the antimeridian slightly.
          if(!finite(x)||!finite(y)||x< -360||x>360||y< -90||y>90)throw INVALID;
          b.west=Math.min(b.west,x);b.east=Math.max(b.east,x);b.south=Math.min(b.south,y);b.north=Math.max(b.north,y);
          if((j&127)===0)yield;
        }
      }
      if(b.east-b.west>360.1)throw INVALID;
      polygons.push({id,country,poly,b});
      if(country===selected)targetBounds.push(b);
      yield;
    }
  }
  for(let i=0;i<features.length;i++){
    const feature=features[i],id=regionId(feature,i),record=ids.get(id);
    if(featureIds.has(id)||!record)throw INVALID;
    featureIds.add(id);
    if(record.country===selected)yield* readPolygons(feature,id,record.country);
    else context.push({feature,id,...record});
    if((i&127)===0)yield;
  }
  if(featureIds.size!==ids.size||!targetRegions)return null;
  const extent=circularTerritoryExtent(targetBounds),capital=yield* uniqueOwnedCapital(polygons,capitalCandidates),regional=capital?capitalCoverageFrame(capital,aspect,pane,extent):null,projection=regional?.projection??atlasProjection(extent);
  const seamWest=regional?.west??projection.centralLon-180,seamEast=regional?.east??projection.centralLon+180;
  const projectedTarget=emptyProjectedBounds(),targetEntries=[];
  let projectedVertices=0;
  function* projectRow(row,shift,west=seamWest,east=seamEast){
    const rings=[],bounds=emptyProjectedBounds();
    for(const ring of row.poly){
      const points=yield* projectAtlasRing(ring,shift,projection,west,east,regional?.south,regional?.north);
      if(!points.length)continue;
      projectedVertices+=points.length;if(projectedVertices>MAX_VERTICES*2)throw INVALID;
      for(let i=0;i<points.length;i++){includeProjected(bounds,...points[i]);if((i&127)===0)yield;}
      rings.push(points);
    }
    return rings.length?{...row,shift,projected:rings,bounds}:null;
  }
  for(const row of polygons){
    if(regional&&(row.b.north<regional.south||row.b.south>regional.north)){yield;continue;}
    const lo=Math.ceil((seamWest-row.b.east)/360),hi=Math.floor((seamEast-row.b.west)/360);
    if(hi-lo>2)throw INVALID;
    for(let shift=lo;shift<=hi;shift++){
      const entry=yield* projectRow(row,shift*360);if(!entry)continue;
      const b=entry.bounds;includeProjected(projectedTarget,b.west,b.south);includeProjected(projectedTarget,b.east,b.north);
      targetEntries.push(entry);
    }yield;
  }
  if(!targetEntries.length)return null;
  const frame=regional??coverageFrame(extent,aspect,projectedTarget,projection,pane);
  polygons.length=0;
  // Native catalog latitude bounds are conservative. Its longitude bounds
  // can be wrapped at the dateline and are NOT conservative for a wide
  // authored polygon. Inspect exact polygon longitude spans instead.
  for(const row of context){
    const a=row.bounds?.[0],b=row.bounds?.[1];
    if(Array.isArray(a)&&Array.isArray(b)&&[a[0],a[1],b[0],b[1]].every(finite)&&a[0]<=b[0]&&a[1]<=b[1]){
      if(b[1]<frame.south||a[1]>frame.north){yield;continue;}
    }
    // The catalog also retains the unwrapped coordinate envelope computed from
    // these exact source bytes. Unlike the navigation bbox, it never turns a
    // wide polygon into a short dateline interval. Skip only proven off-frame
    // context; unknown envelopes use the original conservative path.
    const raw=row.rawBounds;
    if(Array.isArray(raw)&&raw.length===4&&raw.every(finite)&&raw[0]<=raw[2]&&raw[1]<=raw[3]){
      const [x0,y0,x1,y1]=raw;
      if(y1<frame.south||y0>frame.north||Math.ceil((frame.west-x1)/360)>Math.floor((frame.east-x0)/360)){yield;continue;}
    }
    yield* readPolygons(row.feature,row.id,row.country);
  }
  const {width:w,height:h,centerX,centerY,sx,sy,west,east,south,north}=frame;
  const entries=[...targetEntries],visibleOwners=new Set([selected]),contextIds=new Set();
  const view={west:centerX-w/(2*sx),east:centerX+w/(2*sx),south:centerY-h/(2*sy),north:centerY+h/(2*sy)};
  for(const row of polygons){
    const b=row.b;
    if(b.north<south||b.south>north){yield;continue;}
    const lo=Math.ceil((west-b.east)/360),hi=Math.floor((east-b.west)/360);
    if(hi-lo>2)throw INVALID;
    for(let shift=lo;shift<=hi;shift++){
      if(projection.kind==="equidistant-conic"){
        const box=conicBounds(projection,row.b,shift*360,west,east);
        if(!box||box.east<view.west||box.west>view.east||box.north<view.south||box.south>view.north)continue;
      }
      const entry=yield* projectRow(row,shift*360);if(!entry)continue;
      const b=entry.bounds;
      if(b.east<view.west||b.west>view.east||b.north<view.south||b.south>view.north)continue;
      entries.push(entry);
      if(row.country)visibleOwners.add(row.country);
      if(row.country!==selected)contextIds.add(row.id);
    }
    yield;
  }
  // 0 is transparent water/unknown. An authored but unowned land polygon
  // receives neutral context, not a fictitious country identity.
  const names=[...visibleOwners].sort(lex);
  if(entries.some(r=>!r.country))names.unshift("");
  const codes=new Map(names.map((name,i)=>[name,i+1]));
  const playerCode=codes.get(selected);
  if(!playerCode)return null;
  const grid=new Uint16Array(w*h);
  const clipL=0,clipR=w,clipT=0,clipB=h;
  let edgeRows=0;
  // Stable owner/region order; current player wins actual overlapping
  // authored coverage, never extends a polygon into a gap.
  entries.sort((a,b)=>Number(a.country===selected)-Number(b.country===selected)||lex(a.country,b.country)||lex(a.id,b.id)||a.shift-b.shift);
  const spanEntries=captureSpans?[]:null;
  for(const row of entries){
    const spans=spanEntries?[]:null;
    if(spans)spanEntries.push({id:row.id,shift:row.shift,spans});
    const scan=new Array(h),code=codes.get(row.country);
    for(const ring of row.projected){
      for(let j=1;j<ring.length;j++){
        const a=ring[j-1],b=ring[j];
        // Orient every edge from lower screen y to higher screen y, ensuring
        // identical shared edges use identical arithmetic and half-open rows.
        const first=a[1]>=b[1]?a:b,last=first===a?b:a;
        const y0=h/2-(first[1]-centerY)*sy,y1=h/2-(last[1]-centerY)*sy;
        if(y1<=y0)continue;
        const x0=w/2+(first[0]-centerX)*sx,x1=w/2+(last[0]-centerX)*sx;
        const from=clamp(pixelStart(y0),clipT,clipB),to=clamp(pixelStart(y1),clipT,clipB);
        edgeRows+=to-from;if(edgeRows>MAX_EDGE_ROWS)throw INVALID;
        for(let y=from;y<to;y++){
          const x=x0+(x1-x0)*(y+.5-y0)/(y1-y0);
          (scan[y]??=[]).push(x);
          if((y&127)===0)yield;
        }
        if((j&63)===0)yield;
      }
    }
    // Even-odd per authored polygon preserves genuine holes independent of
    // ring winding. Shared edges assign pixel centres to exactly one side.
    const yFrom=clamp(pixelStart(h/2-(row.bounds.north-centerY)*sy),clipT,clipB);
    const yTo=clamp(pixelStart(h/2-(row.bounds.south-centerY)*sy),clipT,clipB);
    for(let y=yFrom;y<yTo;y++){
      const crossings=scan[y];
      if(crossings?.length){
        if(crossings.length%2)throw INVALID;
        crossings.sort((a,b)=>a-b);
        for(let i=0;i<crossings.length;i+=2){
          const from=clamp(pixelStart(crossings[i]),clipL,clipR),to=clamp(pixelStart(crossings[i+1]),clipL,clipR);
          if(to>from){grid.fill(code,y*w+from,y*w+to);if(spans)spans.push(y*w+from,to-from);}
        }
      }
      if((y&31)===0)yield;
    }
    yield;
  }
  const result=yield* finishCoverage({records,ids,codes,playerCode,names,grid,w,h,frame,extent,capital,targetRegions,contextIds,vertices});
  if(result&&captureSpans)captureSpans({version:COVERAGE_CACHE_VERSION,frame,capital,extent,spanEntries,targetRegions,pointCount:vertices,graticule:result.graticule});
  return result;
}

function* finishCoverage({records,ids,codes,playerCode,names,grid,w,h,frame,extent,capital,targetRegions,contextIds,vertices,graticule}){
  // Derive visible adjacency on the canonical ownership lattice, including diagonals.
  const adjacency=Array.from({length:names.length+1},()=>new Set());
  const used=new Uint8Array(names.length+1);
  let playerPixels=0;
  const link=(a,b)=>{if(a&&b&&a!==b){adjacency[a].add(b);adjacency[b].add(a);}};
  // A tiny authored seam must not cause matching colors on opposing shores.
  const gapLimit=Math.max(2,Math.min(8,Math.round(w/280))),columnOwner=new Uint16Array(w),columnY=new Int32Array(w).fill(-gapLimit-1);
  for(let y=0;y<h;y++){
    let lastOwner=0,lastX=-gapLimit-1;
    for(let x=0;x<w;x++){
      const i=y*w+x,a=grid[i];if(!a)continue;used[a]=1;
      if(x-lastX<=gapLimit&&lastOwner!==a)link(a,lastOwner);
      if(y-columnY[x]<=gapLimit&&columnOwner[x]!==a)link(a,columnOwner[x]);
      lastX=x;lastOwner=a;columnY[x]=y;columnOwner[x]=a;
      if(a===playerCode)playerPixels++;
      if(x&&grid[i-1]!==a)link(a,grid[i-1]);if(y&&grid[i-w]!==a)link(a,grid[i-w]);
      if(y&&x&&grid[i-w-1]!==a)link(a,grid[i-w-1]);if(y&&x+1<w&&grid[i-w+1]!==a)link(a,grid[i-w+1]);
    }
    if((y&7)===0)yield;
  }
  if(!playerPixels)return null;
  // Include authored adjacency when both owners are represented; the raster is
  // still authoritative for paint. Never color a known touching pair alike.
  for(const r of records){const a=codes.get(ids.get(String(r.id))?.country);if(!a||!used[a])continue;let k=0;for(const id of Array.isArray(r.adjacencies)?r.adjacencies:[]){const c=codes.get(ids.get(String(id))?.country);if(c&&used[c])link(a,c);if((++k&127)===0)yield;}yield;}
  const palette=yield* colorCoverageOwners(adjacency,used,playerCode);if(!palette)return null;
  let adjacentPairs=0;for(let a=1;a<adjacency.length;a++)for(const c of adjacency[a])if(c>a){if(palette[a]===palette[c])throw INVALID;adjacentPairs++;}
  const pixels=new Uint8Array(grid.length),edges=new Uint8Array(grid.length);
  for(let i=0;i<grid.length;i++){
    const code=grid[i];pixels[i]=palette[code];
    // Engrave polity edges on both selected and context land. The coverage
    // lattice stays authoritative; never draw into unknown/water pixels or
    // outline internal provinces that share the same owner.
    if(code){const x=i%w,y=Math.floor(i/w);
      edges[i]=Number((x>0&&grid[i-1]!==code)||(x<w-1&&grid[i+1]!==code)||(y>0&&grid[i-w]!==code)||(y<h-1&&grid[i+w]!==code));}
    if((i&4095)===0)yield;
  }
  if(graticule===undefined)graticule=yield* atlasGraticule(frame);
  return {kind:"coverage-raster",width:w,height:h,pixels,edges,graticule,targetRegions,contextRegions:contextIds.size,
    pointCount:vertices,playerPixels,visibleOwners:used.reduce((n,v)=>n+v,0),adjacentPairs,extent,frame,capitalCoordinates:capital};
}


/** Exact cached scanline spans; no ownership snapshot. */
function* replayCoverage({regions,records,owner,ownershipOverrides={},aspect,pane,capitalCandidates,cache,geometryHash}){
 const selected=toCountryName(owner),ids=new Map(),owners=new Map();
 if(!cache||typeof geometryHash!=="string"||!/^[a-f0-9]{64}$/.test(geometryHash)||cache.version!==COVERAGE_CACHE_VERSION||cache.geometryHash!==geometryHash||cache.selected!==selected||
    !Array.isArray(regions?.features)||!Array.isArray(records)||records.length!==regions.features.length||!records.length||
    records.length>MAX_REGIONS||Object.keys(ownershipOverrides).length>MAX_REGIONS)return null;
 const dims=coverageDimensions(aspect,pane),frame=cache.frame;
 if(!frame||dims.width!==frame.width||dims.height!==frame.height||JSON.stringify(capitalCandidates??[])!==cache.candidateKey)return null;
 const {width:w,height:h}=frame;
 if(![frame.centerX,frame.centerY,frame.sx,frame.sy,frame.west,frame.east,frame.south,frame.north].every(finite)||
    frame.sx<=0||frame.sy<=0||!frame.projection||!cache.extent||
    ![cache.extent.west,cache.extent.east,cache.extent.south,cache.extent.north].every(finite)||
    !Number.isInteger(cache.pointCount)||cache.pointCount<1||cache.pointCount>MAX_VERTICES||
    typeof cache.graticule!=="string"||cache.graticule.length>100000||
    !Array.isArray(cache.spanEntries)||!cache.spanEntries.length||cache.spanEntries.length>MAX_RINGS)return null;
 const canonical=raw=>{if(!owners.has(raw))owners.set(raw,toCountryName(raw));return owners.get(raw);};
 const targetIds=[],featureIds=new Set();
 for(let i=0;i<records.length;i++){
   const r=records[i],id=String(r?.id??"");if(!id||ids.has(id))return null;
   const country=canonical(ownershipOverrides[id]??r.owner??"");ids.set(id,{country});if(country===selected)targetIds.push(id);
   const fid=regionId(regions.features[i],i);if(featureIds.has(fid))return null;featureIds.add(fid);
   if((i&127)===0)yield;
 }
 if(!targetIds.length||targetIds.length!==cache.targetRegions||JSON.stringify(targetIds.sort(lex))!==cache.targetKey)return null;
 for(const id of featureIds){if(!ids.has(id))return null;yield;}
 for(const [id,raw] of Object.entries(ownershipOverrides)){if(canonical(raw)===selected&&!ids.has(id))return null;yield;}
 const {capital,extent,targetRegions,pointCount:vertices}=cache;
 if(capital!==null&&(!Array.isArray(capital)||capital.length!==2||!capital.every(finite)))return null;
 const entries=[],visibleOwners=new Set([selected]),contextIds=new Set();
 let spanCount=0,fill=0;
 for(const entry of cache.spanEntries){
   if(!entry||!ids.has(entry.id)||!Number.isInteger(entry.shift)||Math.abs(entry.shift)>1080||entry.shift%360||
      !Array.isArray(entry.spans)||entry.spans.length%2)return null;
   spanCount+=entry.spans.length/2;if(spanCount>MAX_CACHE_SPANS)return null;
   const country=ids.get(entry.id).country;entries.push({...entry,country});if(country)visibleOwners.add(country);if(country!==selected)contextIds.add(entry.id);
   for(let i=0;i<entry.spans.length;i+=2){
     const start=entry.spans[i],n=entry.spans[i+1];
     if(!Number.isInteger(start)||!Number.isInteger(n)||start<0||start>=w*h||n<1||n>w-start%w||start+n>w*h)return null;
     fill+=n;if(fill>MAX_CACHE_FILL)return null;if((i&255)===0)yield;
   }
   yield;
 }
 const names=[...visibleOwners].sort(lex);if(entries.some(r=>!r.country))names.unshift("");
 const codes=new Map(names.map((name,i)=>[name,i+1])),playerCode=codes.get(selected);if(!playerCode)return null;
 const grid=new Uint16Array(w*h);
 entries.sort((a,b)=>Number(a.country===selected)-Number(b.country===selected)||lex(a.country,b.country)||lex(a.id,b.id)||a.shift-b.shift);
 for(const row of entries){const code=codes.get(row.country);for(let i=0;i<row.spans.length;i+=2){const start=row.spans[i];grid.fill(code,start,start+row.spans[i+1]);if((i&255)===0)yield;}yield;}
 const p=yield* finishCoverage({records,ids,codes,playerCode,names,grid,w,h,frame,extent,capital,targetRegions,contextIds,vertices,graticule:cache.graticule});
 return p?{...p,coverageCache:"hit"}:null;
}
function* deriveWithCache(options){
 if(options.cache){const cached=yield* replayCoverage(options);if(cached)return cached;}
 return yield* deriveCoverage(options);
}
// Explicit offline compiler entry. Never used by the runtime worker.
export function compileCampaignCoverageSpans(options){
 let cache;
 const work=deriveCoverage({...options,captureSpans:c=>{cache=c;}});
 const start=performance.now();
 try{
   let step;do{step=work.next();if(performance.now()-start>5000)return null;}while(!step.done);
   if(!step.value||!cache)return null;
   const selected=toCountryName(options.owner);
   return {...cache,geometryHash:options.geometryHash,selected,candidateKey:JSON.stringify(options.capitalCandidates??[]),
     targetKey:JSON.stringify(options.records.filter(r=>toCountryName(options.ownershipOverrides?.[r.id]??r.owner??"")===selected).map(r=>String(r.id)).sort(lex))};
 }catch(error){if(error===INVALID)return null;throw error;}finally{work.return();}
}

/** Run only optional work in small cooperative slices. Native cartography
 * can proceed between slices; no loading condition awaits this promise.
 * CPU and wall ceilings are independent of the number of owned regions.
 */
export async function buildCampaignCoveragePreview(options,{now=()=>performance.now(),yieldTask=()=>new Promise(r=>setTimeout(r,0)),shouldCancel=()=>false}={}){
  const started=now();
  let cpuMs=0,slices=0,maxSliceMs=0;
  if(options.loadCache&&!shouldCancel()){
    try{const loaded=await options.loadCache();if(loaded){options={...options,cache:loaded.cache,geometryHash:loaded.geometryHash};cpuMs=finite(loaded.decodeCpuMs)&&loaded.decodeCpuMs>=0?loaded.decodeCpuMs:0;}}catch{/* optional cache miss */}
  }
  const work=deriveWithCache(options);
  try{
    while(!shouldCancel()&&now()-started<MAX_WALL_MS&&cpuMs<COVERAGE_CPU_MS){
      const begin=now();let step;
      do{
        step=work.next();
        if(step.done){
          const elapsed=now()-begin;cpuMs+=elapsed;maxSliceMs=Math.max(maxSliceMs,elapsed);
          if(shouldCancel()||cpuMs>COVERAGE_CPU_MS||now()-started>=MAX_WALL_MS)return null;
          return step.value?{...step.value,cpuMs,maxSliceMs,slices:slices+1,elapsedMs:now()-started}:null;
        }
      }while(now()-begin<COVERAGE_SLICE_MS&&!shouldCancel());
      const elapsed=now()-begin;cpuMs+=elapsed;maxSliceMs=Math.max(maxSliceMs,elapsed);slices++;
      await yieldTask();
    }
    return null;
  }catch(error){if(error===INVALID)return null;throw error;}
  finally{work.return();}
}
