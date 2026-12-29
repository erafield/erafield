/*! erafield | Aggregate trade corridors on the campaign sea chart. AGPL-3.0-or-later. */
import { nearestCell } from "../fronts/worldGrid.js";
import { shippingCanals } from "../fronts/wayfinder.js";
import { gameDateYear } from "../gameDates.js";
import { maritimeRules } from "./maritimeRules.js";

const fold = v=>String(v??"").trim().toLowerCase();
const point = p=>Number.isFinite(p?.lng) && Number.isFinite(p?.lat);
const rows = v=>Array.isArray(v)?v:[];
const cache = new WeakMap();

// Names are suggestions only on a globe where both shores and the water
// between them exist. A custom passage always wins. No name affects ownership.
const named = [
  ["Strait of Hormuz",56.45,26.55,110],["Bab el-Mandeb",43.32,12.58,90],
  ["Strait of Gibraltar",-5.56,35.99,85],["Strait of Malacca",102.3,2.1,170],
  ["Bosporus",29.06,41.13,75],["Danish Straits",11.3,55.55,115],
  ["Suez Canal",32.5,30.5,145],["Panama Canal",-79.7,9.1,105],
  ["Taiwan Strait",119.5,24.3,150],["Dover Strait",1.5,51,70],
];

export function passageAt(grid, requested, custom=[], seas=[]) {
  const distance = p=>grid.km(requested.lng,requested.lat,p.lng,p.lat);
  const local = custom.filter(p=>distance(p)<=p.radius).sort((a,b)=>distance(a)-distance(b))[0];
  if (local) return local;
  if (!grid.flat && grid.wrap) {
    for(const [name,lng,lat,radius] of named) {
      if(distance({lng,lat})>radius) continue;
      const cell=grid.cellOf(lng,lat);
      if (cell<0 || nearestCell(grid,cell,5,c=>grid.land[c]>0)<0 ||
          nearestCell(grid,cell,5,c=>grid.land[c]<grid.full)<0) continue;
      return {name,lng,lat,radius};
    }
  }
  const sea=rows(seas).filter(s=>s.name && point(s) && distance(s)<225).sort((a,b)=>distance(a)-distance(b))[0];
  const [lng,lat]=grid.centreOf(grid.cellOf(requested.lng,requested.lat));
  return {name:sea?.name||[lat.toFixed(2)+"°",lng.toFixed(2)+"°"].join(", "),lng,lat,radius:120};
}

// A named port takes precedence. Large coastal towns fill gaps on older
// maps. Verify the holder on today's grid. Never move an inland city to sea.
export function shippingPorts(grid, controllerOf, markers, cities) {
  const ports=new Map();
  if (!grid || typeof controllerOf!=="function") return [];
  const add=(p,explicit)=>{
    if(!point(p)) return;
    const here=grid.cellOf(p.lng,p.lat);
    const land=nearestCell(grid,here,explicit?2:1,c=>!!grid.region[c]);
    const cell=nearestCell(grid,here,explicit?2:1,c=>grid.land[c]<grid.full);
    if(land<0 || cell<0) return;
    const country=controllerOf(grid.ids[grid.region[land]]);
    if(!country || (explicit && p.ownerCode && fold(p.ownerCode)!==fold(country))) return;
    const row={country,cell,explicit,population:Math.max(1,Number(p.population)||1),weight:explicit?1e10:Math.max(1,Number(p.population)||1),name:String(p.name||country)};
    const id=fold(country)+"|"+cell;
    if(!ports.has(id)||ports.get(id).weight<row.weight) ports.set(id,row);
  };
  for (const p of rows(markers)) if (p?.kind==="port" && !["removed","destroyed"].includes(p.status)) add(p,true);
  for (const p of rows(cities)) add(p,false);
  const result=[],counts=new Map();
  for(const p of [...ports.values()].sort((a,b)=>b.weight-a.weight || a.cell-b.cell)){
    const k=fold(p.country);
    if((counts.get(k)||0)>=4) continue;
    counts.set(k,(counts.get(k)||0)+1);
    result.push(p);
  }
  return result.slice(0,800);
}

// A single breadth-first pass from a passage gives sea distances to all
// terminals in grid steps. Different approaches suggest through traffic.
// Repeat from a representative port with the corridor avoided to price a
// real alternative. A gulf with a single exit cannot reroute around land.
function distances(grid, cuts, start, closed, needBearing=false){
  const {cols, rows, land, full, wrap}=grid;
  const n=land.length, cost=new Int32Array(n), queue=new Int32Array(n);
  const exit=needBearing?new Int32Array(n):null;
  let end=0;
  if (start<0 || closed?.has(start)) return {cost,exit};
  queue[end++]=start;
  cost[start]=1;
  for(let i=0;i<end;i++){
    const c=queue[i], col=c%cols,row=(c-col)/cols;
    const cut=cuts.get(c);
    if(cut!==undefined && !cost[cut] && !closed?.has(cut)){
      cost[cut]=cost[c]+1;
      if(exit)exit[cut]=exit[c]||cut+1;
      queue[end++]=cut;
    }
    for(let dy=-1;dy<=1;dy++){
      const y=row+dy;
      if(y<0||y>=rows)continue;
      for(let dx=-1;dx<=1;dx++){
        let x=col+dx;
        if(x<0||x>=cols){if(!wrap)continue;x=(x+cols)%cols;}
        const next=y*cols+x;
        if(cost[next] || land[next]>=full || closed?.has(next))continue;
        queue[end++]=next;
        cost[next]=cost[c]+1;
        if(exit)exit[next]=cost[c] <= 5 ? next+1 : exit[c];
      }
    }
  }
  return {cost,exit};
}

function routes(grid,gate,ports,cuts){
  const centre=grid.cellOf(gate.lng,gate.lat);
  const start=nearestCell(grid,centre,6,c=>grid.land[c]<grid.full);
  if(start<0)return [];
  const reach=Math.min(96,Math.max(1,Math.ceil(gate.radius/Math.max(1,grid.km(gate.lng,gate.lat,gate.lng+grid.step,gate.lat)))));
  const closed=new Set();
  nearestCell(grid,start,reach,c=>{
    if(grid.land[c]<grid.full && grid.km(gate.lng,gate.lat,...grid.centreOf(c))<=gate.radius)closed.add(c);
    return false;
  });
  closed.add(start);
  const {cost,exit}=distances(grid,cuts,start,null,true);
  const bearing=c=>{
    const col=c%grid.cols,x0=start%grid.cols;
    let dx=col-x0;
    if(grid.wrap && Math.abs(dx)>grid.cols/2)dx-=Math.sign(dx)*grid.cols;
    return Math.atan2(Math.floor(c/grid.cols)-Math.floor(start/grid.cols),dx);
  };
  const usable=ports.filter(p=>cost[p.cell] && !closed.has(p.cell)).sort((a,b)=>cost[a.cell]-cost[b.cell]);
  const pairs=[], covered=new Set();
  // Bound work independently of fleet count and scenario size.
  for(const a of usable.slice(0,12)){
    if(covered.size>=3)break;
    const dir=bearing(exit[a.cell]-1);
    if(covered.has(a.country))continue;
    const others=usable.filter(b=>a.country!==b.country && Math.cos(dir-bearing(exit[b.cell]-1))<.32);
    if(!others.length)continue;
    const direct=distances(grid,cuts,a.cell).cost;
    const through=others.filter(b=>direct[b.cell] && direct[b.cell]*1.12+2>=cost[a.cell]+cost[b.cell]-1);
    if(!through.length){covered.add(a.country);continue;}
    const reroute=distances(grid,cuts,a.cell,closed).cost;
    covered.add(a.country);
    // Sample primary trading partners. Big ports attract more traffic,
    // but proximity matters. A possible sea path alone cannot establish
    // dependence of every coastal country on every other country.
    const share=p=>(1+Math.log10(1+Math.min(p.population,1e8))+(p.explicit?3:0)) /
      (1+direct[p.cell]/120);
    const seen=new Set();
    for(const b of through.sort((p,q)=>share(q)-share(p)||p.cell-q.cell)){
      if(seen.size===6)break;
      if(seen.has(b.country))continue;
      seen.add(b.country);
      const detour=reroute[b.cell];
      const ratio=detour ? Math.min(1,direct[b.cell]/Math.max(1,detour)) : 0;
      pairs.push({from:a.country,to:b.country,bypass:ratio,local:cost[b.cell]<100});
    }
  }
  return pairs;
}

export function shippingSurvey(input) {
  const {grid,controllerOf,ports:markers,cities,seas}=input;
  if(!grid?.land || input.maritime?.trade===false)return null;
  let terminals=null;
  const custom=maritimeRules(input.maritime)?.passages??[];
  if(!cache.has(grid))cache.set(grid,new Map());
  const saved=cache.get(grid);
  return (station,date)=>{
    if(!point(station) || grid.cellOf(station.lng,station.lat)<0)return null;
    const gate=passageAt(grid,station,custom,seas);
    terminals??=shippingPorts(grid,controllerOf,markers,cities);
    const year=gameDateYear(date);
    const id=JSON.stringify([gate,year>=1869,year>=1914,terminals.map(p=>[p.cell,p.country])]);
    if(!saved.has(id)){
      if(saved.size>=24)saved.delete(saved.keys().next().value);
      saved.set(id,{...gate,links:routes(grid,gate,terminals,shippingCanals(grid,year))});
    }
    return saved.get(id);
  };
}
