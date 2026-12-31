/*! erafield | Ordinary units remain clickable MapLibre features, separate from battlefield formations. */
import { FLEET_SYMBOL, installFleetSymbol } from "./fleetSymbol.js";

const SIZE=64;
const neutral="#9bd1cb";
const tints={pending:"#97bed9",moving:"#e6c470",engaged:"#ed907f"};
const atlases=new WeakMap();

// Keep a stable slot for each distinct design on the current map. No
// positions, strengths, labels or actual troop ids become image keys.
function counterPixels({icon,base,rgb,tint}) {
  const canvas=document.createElement("canvas");
  canvas.width=104;canvas.height=52;
  const c=canvas.getContext("2d");
  if(!c)return null;
  c.scale(2,2);
  c.lineJoin="round";c.lineCap="round";
  const line=(points,colour,width=1,fill=false)=>{
    c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
    c.lineWidth=width;c.strokeStyle=colour;c.stroke();
    if(fill){c.fillStyle=colour;c.fill();}
  };
  c.fillStyle="#0a171a";c.fillRect(0,0,52,26);
  c.fillStyle="#132f32";c.fillRect(2,2,48,22);
  c.strokeStyle=tint;c.lineWidth=1.5;c.strokeRect(1.7,1.7,48.6,22.6);
  c.fillStyle=rgb;c.fillRect(30,7,17,12);
  const chalk="#e3f1df";
  c.textAlign="center";c.textBaseline="middle";
  if(icon) {
    c.font="600 15px system-ui";c.fillStyle=chalk;c.fillText(icon,15,13,21);
  } else if(base==="air"){
    line([[16,4],[17,10],[25,14],[25,15],[17,13],[17,18],[20,20],[20,21],[15,20],[10,21],[10,20],[13,18],[13,13],[5,15],[5,14],[13,10],[14,4]],chalk,1,true);
  } else if(base==="garrison") {
    line([[7,20],[7,7],[10,7],[10,10],[13,10],[13,7],[17,7],[17,10],[20,10],[20,7],[23,7],[23,20],[17,20],[17,15],[13,15],[13,20],[7,20]],chalk,1.4);
  } else {
    c.strokeStyle=chalk;c.lineWidth=1.4;c.strokeRect(6,7,18,12);
    if(base==="armor"){c.beginPath();c.ellipse(15,13,6.8,3.8,0,0,2*Math.PI);c.stroke();}
    else if(base==="artillery"){c.beginPath();c.arc(15,13,3,0,2*Math.PI);c.fillStyle=chalk;c.fill();}
    else {line([[6,7],[24,19]],chalk,1.4);line([[6,19],[24,7]],chalk,1.4);}
  }
  return c.getImageData(0,0,canvas.width,canvas.height);
}

export const dimensions = (k=1) => ["interpolate",["linear"],["zoom"],
  ...[[2,.48],[6,.8],[12,1.1]].flatMap(([z,size])=>[z,["case",["get","covert"],size*.76*k,size*k]])];

export const opacity = ["case",["==",["get","status"],"pending"],.58,["get","covert"],.66,1];
export const flagScale=18/SIZE;
const fleet=["==",["get","counter"],FLEET_SYMBOL];
export const flagOffset=["case",fleet,["literal",[17/flagScale,0]],["literal",[12.5/flagScale,0]]];

export function artwork(unit,custom,rgb) {
  const icon=custom?.icon || "";
  const tint=unit.covert?"#a7b3b2":Object.hasOwn(tints,unit.status)?tints[unit.status]:neutral;
  return {icon,base:unit.type,rgb,tint};
}

export function installCampaignCounters(map,units,customOf,colour) {
  const result=new Map();
  if (!map?.style || !map?.hasImage || !map?.addImage) return result;
  let atlas=atlases.get(map);
  if (!atlas) { atlas={keys:[],busy:false}; atlases.set(map,atlas); }
  if(atlas.busy)return null;
  atlas.busy=true;
  try {
    const designs=new Map();
    for(const unit of units) {
      const design=artwork(unit,customOf(unit),colour(unit));
      if(design.base==="naval"&&!design.icon){
        installFleetSymbol(map);
        result.set(unit.id,FLEET_SYMBOL);
        continue;
      }
      const key=JSON.stringify(design);
      if(!designs.has(key))designs.set(key,{design,ids:[]});
      designs.get(key).ids.push(unit.id);
    }
    const slots=new Map();
    const free=[];
    atlas.keys.forEach((key,i)=>{if(designs.has(key))slots.set(key,i);else free.push(i);});
    for(const [key,{design,ids}] of designs) {
      const i=slots.get(key)??free.pop()??atlas.keys.length;
      const image="ef-unit-"+i;
      const present=map.hasImage(image);
      if(!present||atlas.keys[i]!==key){
        const pixels=counterPixels(design);
        if(!pixels)continue;
        if(present)map.updateImage(image,pixels);
        else map.addImage(image,pixels,{pixelRatio:2});
        atlas.keys[i]=key;
      }
      for(const id of ids)result.set(id,image);
    }
  } catch {
    // Style reloads recreate the atlas. The next styledata retries installation.
    return null;
  } finally {atlas.busy=false;}
  return result;
}

const picked=new WeakMap();
// Only already rendered ids participate. Repeated clicks move through
// overlapping counters without querying private or undiscovered formations.
export function cycleUnitHit(map,hits){
  const ids=[...new Set(hits.map(hit=>hit.properties?.id).filter(Boolean))];
  const last=picked.get(map);
  const index=last && ids.length===last.ids.length && ids.every((id,i)=>id===last.ids[i])
    ? (last.index+1)%ids.length : 0;
  picked.set(map,{ids,index});
  return ids[index];
}

export function campaignTarget(hit,frontKeys,player) {
  if (!hit?.battlefield || hit.context || !player || !frontKeys) return "";
  const row=frontKeys.split("\n").find(k=>k===k[0]+":active:"+hit.battlefield || k===k[0]+":standing:"+hit.battlefield);
  if (!row) return "";
  if (hit.what==="formation" && Number(hit.side)===Number(row[0]) && hit.owner===player) return hit.battlefield;
  if (hit.what!=="summary")return "";
  let owners=hit.owners;
  if(typeof owners==="string"){
    try{owners=JSON.parse(owners);}catch{return "";}
  }
  return Array.isArray(owners)&&owners.includes(player)?hit.battlefield:"";
}
