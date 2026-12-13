/*
 * erafield campaign-loading preview: bounded presentation derived solely
 * from the native cartography worker's already-loaded region geometry.
 * Never a source of ownership, topology, readiness or gameplay state.
 */
import { toCountryName } from "../../../runtime/ownerNames.js";

export const PREVIEW_WIDTH = 900;
export const PREVIEW_HEIGHT = 600;
export const PREVIEW_BUDGET_MS = 8;
const MAX_RECORDS = 6000;
const MAX_REGIONS = 160;
const MAX_RINGS = 220;
const MAX_POINTS = 6000;
const expired = Symbol("preview-budget");
const invalid = Symbol("preview-invalid");
const finite = value => typeof value === "number" && Number.isFinite(value);
const wrapNear = (lon, anchor) => lon + 360 * Math.round((anchor - lon) / 360);

function boundsOf(record, anchor = null) {
  const b = record?.bounds;
  if (!Array.isArray(b) || b.length !== 2 || !Array.isArray(b[0]) || !Array.isArray(b[1]) || b[0].length !== 2 || b[1].length !== 2 || !finite(b[0][0]) || !finite(b[0][1]) || !finite(b[1][0]) || !finite(b[1][1])) return null;
  let [[west, south], [east, north]] = b;
  if (east < west || east - west > 180 || west < -180 || east > 360 || south < -90 || north > 90 || north < south) return null;
  if (anchor !== null) {
    const mid = (west + east) / 2;
    const shift = wrapNear(mid, anchor) - mid;
    west += shift; east += shift;
  }
  return { west, east, south, north };
}

const intersects = (a,b) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
const featureId = feature => String(feature?.properties?.id ?? feature?.properties?.GID_1 ?? "");
const ringsOf = geometry => geometry?.type === "Polygon" ? [geometry.coordinates]
  : geometry?.type === "MultiPolygon" ? geometry.coordinates : [];

export function buildCampaignMapPreview({ regions, records, owner, ownershipOverrides = {}, now = () => performance.now(), budgetMs = PREVIEW_BUDGET_MS } = {}) {
  const started = now();
  const deadline = started + Math.max(0, Math.min(PREVIEW_BUDGET_MS, budgetMs));
  const check = () => { if (now() >= deadline) throw expired; };
  const features = regions?.features;
  if (!owner || !Array.isArray(records) || !Array.isArray(features) || !records.length ||
      records.length > MAX_RECORDS || features.length > MAX_RECORDS) return null;
  const targetOwner = toCountryName(owner);
  const owners = new Map([[targetOwner,targetOwner]]);
  const ownerOf = record => {
    const raw = ownershipOverrides?.[record.id] ?? record.owner ?? "";
    if (!owners.has(raw)) owners.set(raw,toCountryName(raw));
    return owners.get(raw);
  };

  try {
    check();
    let anchor = null, extent = null;
    const target = new Map();
    for (let i=0; i<records.length; i++) {
      if ((i & 31) === 0) check();
      const record = records[i];
      if (!record?.id || ownerOf(record) !== targetOwner) continue;
      const b = boundsOf(record,anchor);
      if (!b || target.has(record.id) || target.size >= MAX_REGIONS) throw invalid;
      anchor ??= (b.west + b.east) / 2;
      extent = extent ? {west:Math.min(extent.west,b.west),east:Math.max(extent.east,b.east),
        south:Math.min(extent.south,b.south),north:Math.max(extent.north,b.north)} : {...b};
      target.set(record.id,{bounds:b,owner:targetOwner,selected:true,index:i});
    }
    // A landless player, missing territory or an ambiguous globe-spanning
    // extent is not a reason to synthesize territory or center on a capital.
    if (!extent || extent.east-extent.west > 180) return null;
    // A hybrid map may omit known overridden stock regions. Never imply that
    // a known missing player-held region is absent from the player's territory.
    let overrides = 0;
    for (const id in ownershipOverrides) {
      if ((overrides++ & 31) === 0) check();
      if (overrides > MAX_RECORDS) throw invalid;
      const raw = ownershipOverrides[id];
      if (!owners.has(raw)) owners.set(raw,toCountryName(raw));
      if (owners.get(raw) === targetOwner && !target.has(id)) return null;
    }

    const centerX = (extent.west+extent.east)/2, centerY = (extent.south+extent.north)/2;
    const lonScale = Math.max(.25, Math.cos(centerY*Math.PI/180));
    const dx = Math.max(.08,(extent.east-extent.west)*lonScale);
    const dy = Math.max(.08,extent.north-extent.south);
    const scale = Math.min(PREVIEW_WIDTH/(dx*1.95),PREVIEW_HEIGHT/(dy*1.95));
    const frame = {
      west:centerX-PREVIEW_WIDTH/(2*scale*lonScale), east:centerX+PREVIEW_WIDTH/(2*scale*lonScale),
      south:centerY-PREVIEW_HEIGHT/(2*scale), north:centerY+PREVIEW_HEIGHT/(2*scale),
    };
    const nearby = new Map();
    for (let i=0; i<records.length; i++) {
      if ((i & 31) === 0) check();
      const record = records[i];
      if (!record?.id || target.has(record.id)) continue;
      const rawBounds = record.bounds;
      if (!rawBounds || rawBounds[0]?.[1] > frame.north || rawBounds[1]?.[1] < frame.south) continue;
      const b = boundsOf(record,centerX);
      if (!b || !intersects(b,frame)) continue;
      if (target.size + nearby.size >= MAX_REGIONS || nearby.has(record.id)) { nearby.clear(); break; }
      nearby.set(record.id,{bounds:b,owner:ownerOf(record),selected:false,index:i});
    }
    const selectedFeatures = new Map();
    const wanted = [...target,...nearby];
    const aligned = features.length === records.length && wanted.every(([id,row])=>featureId(features[row.index]) === id);
    if (aligned) for (const [id,row] of wanted) selectedFeatures.set(id,features[row.index]);
    else for (let i=0; i<features.length; i++) {
      if ((i & 31) === 0) check();
      const feature = features[i], id = featureId(feature);
      if (!target.has(id) && !nearby.has(id)) continue;
      if (selectedFeatures.has(id)) throw invalid;
      selectedFeatures.set(id,feature);
    }

    // Use the source vertices, not independently sampled rings. Identical
    // shared edges therefore project to identical coordinates. A compound
    // nonzero fill per owner removes internal strokes and antialias seams;
    // consistent winding preserves holes and unions overlapping exteriors.
    // This is presentation only, not a canonical polygon dissolve.
    let pointCount=0, ringCount=0;
    const projectRegion = (row, feature) => {
      let d="";
      const polygons=ringsOf(feature?.geometry);
      if (!Array.isArray(polygons)||!polygons.length) throw invalid;
      const mid=(row.bounds.west+row.bounds.east)/2;
      for(const polygon of polygons){
        if(!Array.isArray(polygon)||!polygon.length) throw invalid;
        for(let j=0;j<polygon.length;j++){
          check();
          const ring=polygon[j];
          if(!Array.isArray(ring)||ring.length<4||++ringCount>MAX_RINGS) throw invalid;
          const n=ring.length-1, first=ring[0],last=ring[n];
          if(!Array.isArray(first)||!Array.isArray(last)||first[0]!==last[0]||first[1]!==last[1]||(pointCount+=n)>MAX_POINTS) throw invalid;
          const points=new Array(n);let area=0;
          for(let i=0;i<n;i++){
            if((i&63)===0)check();
            const lon=ring[i]?.[0],lat=ring[i]?.[1];
            if(!finite(lon)||!finite(lat)||lon< -180||lon>360||lat< -90||lat>90)throw invalid;
            const x=Math.round((PREVIEW_WIDTH/2+(wrapNear(lon,mid)-centerX)*lonScale*scale)*10);
            const y=Math.round((PREVIEW_HEIGHT/2-(lat-centerY)*scale)*10);
            points[i]=[x,y];
            if(i)area+=points[i-1][0]*y-x*points[i-1][1];
          }
          area+=points[n-1][0]*points[0][1]-points[0][0]*points[n-1][1];
          // Subpixel zero-area rings cannot contribute to this display.
          if(area===0)continue;
          if((area>0)!==(j===0))points.reverse();
          let segment="";
          for(let i=0;i<n;i++){const [x,y]=points[i];segment+=(i?"L":"M")+(x/10)+" "+(y/10);}
          d+=segment+"Z";
        }
      }
      return d;
    };
    let player="";
    for(const [id,row] of target)player+=projectRegion(row,selectedFeatures.get(id));
    if(!player)return null;
    check();
    const playerPoints=pointCount, groups=new Map();
    let contextRegions=0;
    try {
      for(const [id,row] of nearby){
        const d=projectRegion(row,selectedFeatures.get(id));
        if(!d)continue;
        groups.set(row.owner,(groups.get(row.owner)||"")+d);contextRegions++;
      }
      check();
    } catch(error){
      if(error!==expired&&error!==invalid)throw error;
      groups.clear();contextRegions=0;pointCount=playerPoints;
    }
    // Stable ordering, distinct visible polity tones within the palette.
    // Beyond eight context owners, colors repeat; no historical color claims.
    const paths=[...groups].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([owner,d],i)=>({owner,d,selected:false,tone:i%8}));
    paths.push({owner:targetOwner,d:player,selected:true,tone:0});
    return {paths,targetRegions:target.size,contextRegions,pointCount,extent,elapsedMs:Math.max(0,now()-started)};
  } catch (error) {
    if (error === expired || error === invalid) return null;
    throw error;
  }
}
