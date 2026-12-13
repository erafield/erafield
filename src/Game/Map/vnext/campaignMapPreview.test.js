import test from "node:test";
import assert from "node:assert/strict";
import {buildCampaignMapPreview,PREVIEW_BUDGET_MS} from "./campaignMapPreview.js";

const box=(id,owner,x0,y0,x1,y1)=>({type:"Feature",properties:{id,owner},
  geometry:{type:"Polygon",coordinates:[[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]]]}});
const rows=(features)=>features.map(f=>{
  const p=f.geometry.coordinates[0];
  return {id:f.properties.id,owner:f.properties.owner,bounds:[p[0],p[2]]};
});
const make=(features,extra={})=>buildCampaignMapPreview({regions:{features},records:rows(features),owner:"A",now:()=>0,...extra});

test("preview frames all owned geometry and nearby actual regions, not capital or arbitrary center",()=>{
 const features=[box("a","A",10,10,11,11),box("b","A",13,11,14,12),box("c","B",11,10,13,12),box("d","D",80,40,81,41)];
 const p=make(features);
 assert.deepEqual(p.extent,{west:10,east:14,south:10,north:12});
 assert.equal(p.targetRegions,2);assert.equal(p.contextRegions,1);
 assert.equal(p.paths.filter(x=>x.selected).length,1);
 assert.equal(p.paths.filter(x=>!x.selected).length,1);
 for(const path of p.paths)assert.match(path.d,/^M[-\d.]+ [-\d.]+L/);
 assert.equal(p.pointCount,12);
});
test("canonical native owner tokens and ownership overrides determine highlights",()=>{
 const features=[box("a","LVA",21,56,22,57),box("b","B",22,56,24,57)];
 const p=make(features,{owner:"Latvia",ownershipOverrides:{a:"Latvia",b:"LVA"}});
 assert.equal(p.targetRegions,2);assert.equal(p.contextRegions,0);
 assert.equal(make(features,{owner:"Latvia",ownershipOverrides:{a:"B"}}),null);
});
test("fictional exact names are accepted; landless and missing or ambiguous geometry use generic",()=>{
 const f=[box("a","New Aster",10,10,11,11)];
 assert.equal(make(f,{owner:"New Aster"}).targetRegions,1);
 assert.equal(make(f,{owner:"Landless Directorate"}),null);
 assert.equal(make(f,{owner:"New Aster",ownershipOverrides:{absent:"New Aster"}}),null);
 assert.equal(make(f,{owner:"New Aster",records:[{id:"a",owner:"New Aster",bounds:null}]}),null);
 assert.equal(make([...f,...f],{owner:"New Aster"}),null);
 const invalid=box("a","A",0,0,1,1);invalid.geometry.coordinates[0][4]=[0,1];
 assert.equal(make([invalid]),null);
});
test("antimeridian bounds frame the wrapped territories, not the opposite hemisphere",()=>{
 const features=[box("a","A",178,10,179,11),box("b","A",-179,10,-178,12),box("c","B",0,10,1,11)];
 const p=make(features);
 assert.deepEqual(p.extent,{west:178,east:182,south:10,north:12});
 assert.equal(p.targetRegions,2);assert.equal(p.contextRegions,0);
});
test("hard work ceiling, bounded paths and no partial target geometry",()=>{
 const features=[box("a","A",0,0,1,1),box("b","B",1,0,2,1)];
 let time=0;
 assert.equal(make(features,{now:()=>++time,budgetMs:2}),null);
 assert.equal(make(Array.from({length:6001},(_,i)=>box("r"+i,"A",0,0,1,1))),null);
 assert.equal(make(Array.from({length:161},(_,i)=>box("r"+i,"A",0,0,1,1))),null);
 const dense=box("a","A",0,0,1,1);const ring=Array.from({length:10000},(_,i)=>[Math.cos(i/10000*Math.PI*2),Math.sin(i/10000*Math.PI*2)]);
 ring.push(ring[0]);dense.geometry.coordinates=[ring];
 const p=make([dense],{records:[{id:"a",owner:"A",bounds:[[-1,-1],[1,1]]}]});
 assert.equal(p,null);assert.ok(PREVIEW_BUDGET_MS<=8);
});

test("compound polity fills preserve full shared edges, holes and distinct context tones",()=>{
 const a=box("a","A",10,10,11,11),b=box("b","A",11,10,12,11);
 b.geometry.coordinates[0].reverse();
 a.geometry.coordinates.push([[10.2,10.2],[10.8,10.2],[10.8,10.8],[10.2,10.8],[10.2,10.2]]);
 const p=make([a,b,box("c","B",10,11,11,12),box("d","C",11,11,12,12)]);
 const selected=p.paths.filter(x=>x.selected);assert.equal(selected.length,1);
 assert.equal((selected[0].d.match(/M/g)||[]).length,3);
 const rings=selected[0].d.split("Z").filter(Boolean).map(r=>[...r.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m=>[+m[1],+m[2]]));
 const area=r=>r.reduce((n,[x,y],i)=>{const [a,b]=r[(i+1)%r.length];return n+x*b-a*y},0);
 assert.ok(area(rings[0])>0&&area(rings[1])<0&&area(rings[2])>0);
 assert.equal(rings[0].filter(([x,y])=>rings[2].some(([a,b])=>x===a&&y===b)).length,2);
 assert.equal(new Set(p.paths.filter(x=>!x.selected).map(x=>x.tone)).size,2);
 assert.equal(p.pointCount,20);
});
