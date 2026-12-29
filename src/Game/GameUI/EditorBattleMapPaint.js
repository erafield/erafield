/*! erafield | The editor map has a single pointer-transparent canvas above the scenario geography. */
import { fromLonLat } from "ol/proj";
import { previewRing } from "./designerAirGeometry.js";
import { worldMeasureOf } from "../../../server/mapDistance.js";

const ink = "#0e1e21", gold = "#f3d288", paper = "#fff6db";
const colours = ["#9de2de","#fba18f","#dce2d5"];
export const coord = u => [u.lng,u.lat];
export const project = p => fromLonLat(p);
export const located = u => Number.isFinite(u.lng) && Number.isFinite(u.lat);
const arc = (ctx,x,y,r) => {ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);};
const near = (a,b,dx,dy) => Math.abs(a[0]-b[0])<dx && Math.abs(a[1]-b[1])<dy;
const inView = ([x,y],w,h) => x>=-25 && y>=-10 && x<w+25 && y<h+10;
const middle = a => a[Math.floor(a.length/2)];
const segment = (ctx,path,width,colour,dash=[]) => {
  ctx.lineWidth=width; ctx.strokeStyle=colour; ctx.setLineDash(dash); ctx.beginPath();
  path.forEach(([x,y],i)=>i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
  ctx.stroke(); ctx.setLineDash([]);
};
function arrow(ctx,a,b,colour) {
  const size=Math.hypot(a[0]-b[0],a[1]-b[1]);
  if(size<12) return;
  segment(ctx,[a,b],5,ink);
  segment(ctx,[a,b],2.7,colour,[8,5]);
  ctx.save();ctx.translate(...b);ctx.rotate(Math.atan2(b[1]-a[1],b[0]-a[0]));
  segment(ctx,[[-10,-5],[2,0],[-10,5],[-8,0],[-10,-5]],1.5,ink);
  ctx.fillStyle=colour;ctx.fill();ctx.restore();
}

function orders(ctx,pixel,{boundaries,armies,activeArmyId,mode,preview,area},drawing) {
  for (const line of boundaries) {
    const path=line.map(pixel);
    if (!preview && (mode==="border"||mode==="front")) {
      segment(ctx,path,6,ink);segment(ctx,path,3,gold);
    } else if (area) {
      segment(ctx,path,3.8,ink);segment(ctx,path,1.8,paper);
    }
  }
  armies.forEach((side,i)=>side?.forEach(army=>{
    const line=army.line?.map(pixel),objective=army.attack?.map(pixel);
    if (!line?.length) return;
    const active=activeArmyId && activeArmyId===army.id;
    const colour=active?gold:colours[i];
    segment(ctx,line,5,ink);
    segment(ctx,line,active?3:2.4,colour,army.kind==="fallback"?[6,4]:[]);
    if (objective?.length) {
      segment(ctx,objective,5,ink);segment(ctx,objective,3,colour);
      arrow(ctx,middle(line),middle(objective),colour);
    }
    for (const p of [line[0],line.at(-1),objective?.[0],objective?.at(-1)]) if (p) {
      arc(ctx,...p,3); ctx.fillStyle=colour; ctx.fill();ctx.strokeStyle=ink;ctx.lineWidth=1.5;ctx.stroke();
    }
  }));
  if (drawing?.length) {
    const path=drawing.map(pixel);
    segment(ctx,path,6,ink);segment(ctx,path,3,gold,[7,3]);arc(ctx,...path.at(-1),4);ctx.fillStyle=gold;ctx.fill();
  }
}

function symbol(ctx,type,icon,colour) {
  ctx.strokeStyle=colour; ctx.fillStyle=colour; ctx.lineWidth=1.25;
  if (icon || type==="air") {
    ctx.font="13px system-ui";ctx.fillText(icon || "\u2708",0,0,18);return;
  }
  if (type==="naval") {
    segment(ctx,[[-9,0],[-5,4],[5,4],[9,0],[-9,0]],1,colour);ctx.fill();
    ctx.fillRect(-5,-3,9,3);ctx.fillRect(-2,-6,2,4);return;
  }
  if (type==="airfield") {
    arc(ctx,0,0,7);ctx.stroke();segment(ctx,[[-3,4],[3,-4]],2,colour);return;
  }
  if (type==="garrison") {
    segment(ctx,[[-8,5],[-8,-5],[-5,-5],[-5,-2],[-2,-2],[-2,-5],[2,-5],[2,-2],[5,-2],[5,-5],[8,-5],[8,5],[2,5],[2,0],[-2,0],[-2,5],[-8,5]],1.35,colour);return;
  }
  ctx.strokeRect(-8,-5,16,10);
  if(type==="armor") {ctx.beginPath();ctx.ellipse(0,0,6,3,0,0,Math.PI*2);ctx.stroke();}
  else if(type==="artillery"){arc(ctx,0,0,2.4);ctx.fill();}
  else {segment(ctx,[[-8,-5],[8,5]],1.2,colour);segment(ctx,[[-8,5],[8,-5]],1.2,colour);}
}

function drawCounter(ctx,group) {
  const {p,items}=group, lead=items.find(it=>it.selected)??items[0];
  const colour=colours[lead.side], active=lead.selected;
  if (!near(p,lead.position,2,2)) {
    segment(ctx,[p,lead.position],2.6,ink);
    segment(ctx,[p,lead.position],1.2,colour);
    arc(ctx,...lead.position,2.6);ctx.fillStyle=colour;ctx.fill();ctx.strokeStyle=ink;ctx.stroke();
  }
  ctx.save();ctx.translate(Math.round(p[0]),Math.round(p[1]));
  ctx.textAlign="center";ctx.textBaseline="middle";
  const label=items.length>1?"\u00d7"+items.length:Math.round(lead.unit.strength??100)+"%";
  const tint=active?gold:colour;
  if (active) {
    ctx.strokeStyle=ink;ctx.lineWidth=4;ctx.strokeRect(-25,-13,50,26);
    ctx.strokeStyle=gold;ctx.lineWidth=2;ctx.strokeRect(-25,-13,50,26);
  }
  ctx.fillStyle=lead.side===1?"#3a2422":"#0e2427";ctx.fillRect(-23,-11,46,22);
  ctx.strokeStyle=tint;ctx.lineWidth=1.2;ctx.strokeRect(-21.5,-9.5,43,19);
  ctx.fillStyle=paper; ctx.font="600 9px Montserrat, sans-serif";ctx.fillText(label,9,0,21);
  ctx.translate(-11,0);symbol(ctx,lead.unit.type,lead.icon,tint);ctx.restore();
}

// Stack like units together. Sparse markers stay attached to their own
// coordinates. Separate sides into independent lanes when a front is crowded.
export function groupCounters(items,w,h) {
  const groups=[];
  for(const item of items) {
    const [x,y]=item.position;
    if(!inView(item.position,w,h))continue;
    const nearGroup=groups.find(g=>g.key===item.key && near(g.source,item.position,42,19));
    if(nearGroup){ nearGroup.items.push(item); continue; }
    const group={key:item.key,items:[item],source:item.position,p:item.position};
    const direction=item.side===1?1:-1;
    const p0=Math.min(w-25,Math.max(25,x));
    for (const off of [0,1,-1,2,-2,3,-3,4,-4]) {
      const row=Math.min(h-13,Math.max(13,y+off*direction*24));
      const target=[p0,row];
      if (!groups.some(g=>near(g.p,target,47,23))) {group.p=target;break;}
    }
    groups.push(group);
  }
  return groups;
}
const itemKind = ({type}) => type==="naval" || type==="airfield" || type==="air" ? type : "land";
export function prepareMarkers(units,sides,selectedIds,types,activeOwner,activeSide,world){
  const selection=new Set(selectedIds);
  const icons=new Map(types.map(t=>[t.id,t.icon]));
  const owners=new Map(sides.flatMap((side,i)=>side.map(code=>[code,i])));
  const ranges=[];
  const markers=units.filter(located).map(unit=>{
    const owner=unit.ownerCode??unit.owner;
    const side=owners.get(owner)??unit.side??(owner===activeOwner?activeSide:2);
    const selected=selection.has(unit.id);
    if (unit.type==="airfield" && selected) {
      const measure=worldMeasureOf(world);
      if (unit.reach>0) ranges.push([previewRing(measure,unit,unit.reach),colours[side]]);
      if (unit.patrol?.radius>0) ranges.push([previewRing(measure,unit.patrol,unit.patrol.radius),gold]);
    }
    return {unit,icon:icons.get(unit.unitType),selected,side,key:owner+"|"+itemKind(unit),xy:project(coord(unit))};
  });
  return {markers,ranges};
}

export function mapCities(cities) {
  const list=cities?.features??cities;
  if (!Array.isArray(list)) return [];
  return list.flatMap(f=>{
    const p=f.properties??f, c=f.geometry?.coordinates??coord(p);
    if(!c.every(Number.isFinite) || !(p.city||p.name))return [];
    return [{xy:project(c),capital:["primary",true].includes(p.capital),population:Number(p.population)||0,name:p.city||p.name}];
  }).sort((a,b)=>Number(b.capital)-Number(a.capital)||b.population-a.population);
}

function labels(ctx,map,cities,w,h,groups) {
  const used=groups.map(g=>g.p);
  ctx.textAlign="left";ctx.textBaseline="middle";ctx.strokeStyle="#102024da";ctx.lineWidth=3;
  const zoom=map.getView().getZoom();
  for(const city of cities) {
    const capital=city.capital;
    if(!capital && (zoom<4 || (zoom<6 && city.population<200000))) continue;
    const p=map.getPixelFromCoordinate(city.xy);
    if (!inView(p,w,h)) continue;
    const [x,y]=p;
    const anchor=[x+22,y];
    if(used.some(q=>near(q,anchor,78,27)))continue;
    used.push(anchor);
    ctx.fillStyle=capital?gold:paper;arc(ctx,x,y,capital?3:2);ctx.stroke();ctx.fill();
    ctx.font=capital?"bold 15px 'Crimson Text', Georgia, serif":"600 12px Georgia, serif";
    ctx.strokeText(city.name,x+7,y,110);ctx.fillText(city.name,x+7,y,110);
  }
}

export function paintBattle(canvas,map,scene,drawing) {
  const [w,h]=map.getSize()??[];
  if(!w||!h||!map.getPixelFromCoordinate([0,0])) return [];
  const ctx=canvas.getContext("2d"),scale=Math.min(2,window.devicePixelRatio || 1);
  // Match the exact frame rendered by OpenLayers, including during a resize.
  if(canvas.style.width!==w+"px")canvas.style.width=w+"px";
  if(canvas.style.height!==h+"px")canvas.style.height=h+"px";
  if (canvas.width!==Math.round(w*scale))canvas.width=Math.round(w*scale);
  if (canvas.height!==Math.round(h*scale))canvas.height=Math.round(h*scale);
  ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
  ctx.lineCap="round";ctx.lineJoin="round";
  const pixel=p=>map.getPixelFromCoordinate(project(p));
  for (const [ring,colour] of scene.ranges) {
    segment(ctx,ring.map(pixel),1.7,colour,[7,5]);
    ctx.fillStyle=colour+"17";ctx.fill();
  }
  orders(ctx,pixel,scene,drawing);
  const groups=groupCounters(scene.markers.map(m=>({...m,position:map.getPixelFromCoordinate(m.xy)})),w,h);
  labels(ctx,map,scene.cities,w,h,groups);
  for(const g of groups)drawCounter(ctx,g);
  return groups;
}
