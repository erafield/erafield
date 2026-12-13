import test from "node:test";
import assert from "node:assert/strict";
import {buildCampaignCoveragePreview,circularTerritoryExtent,coverageFrame,coveragePixel,COVERAGE_SLICE_MS,COVERAGE_CPU_MS,COVERAGE_PALETTE,coverageDimensions,capitalCoverageFrame,colorCoverageOwners} from "./campaignCoveragePreview.js";
const box=(id,owner,x0,y0,x1,y1)=>({type:"Feature",properties:{id,owner},
 geometry:{type:"Polygon",coordinates:[[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]]]}});
const rows=features=>features.map(f=>({id:f.properties.id,owner:f.properties.owner}));
const make=(features,extra={},runner={})=>buildCampaignCoveragePreview({regions:{features},records:rows(features),owner:"A",aspect:1.5,...extra},runner);
const at=(p,lon,lat)=>{
 const f=p.frame;
 const [px,py]=coveragePixel(f,lon,lat),x=Math.floor(px),y=Math.floor(py);
 assert.ok(x>=0&&x<f.width&&y>=0&&y<f.height,"probe in frame");
 return p.pixels[y*f.width+x];
};
test("shared lattice preserves owned land, adjacent polities and actual holes",async()=>{
 const a=box("a","A",10,10,12,12),b=box("b","B",12,10,14,12),c=box("c","C",12,12,14,14);
 a.geometry.coordinates.push([[10.4,10.4],[11.3,10.4],[11.3,11.3],[10.4,11.3],[10.4,10.4]]);
 b.geometry.coordinates[0].reverse();
 const p=await make([a,b,c]);
 assert.equal(p.kind,"coverage-raster");
 assert.ok(p.graticule.startsWith("M")&&p.graticule.length<100000);
 assert.equal(p.edges.length,p.pixels.length);
 assert.ok(p.edges.some(x=>x===1));
 assert.ok(p.edges.every((x,i)=>!x||p.pixels[i]>0));
 assert.ok(p.edges.some((x,i)=>x&&p.pixels[i]===9));
 assert.equal(at(p,10.2,11),9);
 assert.equal(at(p,10.8,10.8),0);
 assert.equal(at(p,11.9,11.5),9);
 assert.ok(at(p,12.1,11.5)>0&&at(p,12.1,11.5)<9);
 // Every sampled point across the shared edge is covered, no false seam.
 for(let i=0;i<30;i++)assert.notEqual(at(p,11.95+i*.0035,11.5),0);
 assert.notEqual(at(p,12.2,11.8),at(p,12.2,12.2));
 assert.equal(p.targetRegions,1);assert.equal(p.contextRegions,2);
});
test("dateline multipart bounds wrap the actual territory, not the opposite hemisphere",async()=>{
 const a=box("a","A",178,10,179,11),b=box("b","A",-179,10,-178,12);
 const p=await make([a,b,box("c","B",0,10,1,11)]);
 assert.ok(Math.abs(p.extent.west-178)<1e-8&&Math.abs(p.extent.east-182)<1e-8);
 assert.equal(p.frame.mode,"regional");assert.equal(p.targetRegions,2);
 assert.equal(at(p,178.5,10.5),9);assert.equal(at(p,181.5,11),9);
 assert.equal(p.contextRegions,0);
});
test("globally dispersed and dominant polities adapt to world coverage",async()=>{
 const features=Array.from({length:360},(_,i)=>box("r"+i,i%2?"A":"B",-180+i,-10,-179+i,10));
 const p=await make(features);
 assert.equal(p.frame.mode,"global");assert.equal(p.targetRegions,180);
 assert.equal(p.contextRegions,180);assert.equal(p.frame.east-p.frame.west,360);
 assert.ok(p.playerPixels>1000);
 const all=await make(features,{ownershipOverrides:Object.fromEntries(features.map(f=>[f.properties.id,"A"]))});
 assert.equal(all.targetRegions,360);assert.equal(all.contextRegions,0);
 assert.equal(all.visibleOwners,1);assert.equal(all.frame.mode,"global");
 assert.ok(all.playerPixels>p.playerPixels);
});
test("fictional, landless, ambiguous and missing territory are handled without stock assumptions",async()=>{
 const f=[box("a","New Aster",10,10,11,11)];
 assert.equal((await make(f,{owner:"New Aster"})).targetRegions,1);
 assert.equal(await make(f,{owner:"Landless Directorate"}),null);
 assert.equal(await make(f,{owner:"New Aster",ownershipOverrides:{absent:"New Aster"}}),null);
 assert.equal(await make([...f,...f],{owner:"New Aster"}),null);
 const invalid=box("a","A",0,0,1,1);invalid.geometry.coordinates[0][4]=[0,1];
 assert.equal(await make([invalid]),null);
});
test("frame is bounded across compact and ultrawide panes, never clips selected extent",()=>{
 const e=circularTerritoryExtent([{west:10,east:14,south:10,north:12}]);
 for(const ratio of [.1,.7,1.08,1.56,2,9]){
  const f=coverageFrame(e,ratio);
  assert.ok(f.width<=960&&f.height<=960);
  assert.ok(f.west<=e.west&&f.east>=e.east&&f.south<=e.south&&f.north>=e.north);
 }
});
test("bounded cancellation aborts optional work before it can publish obsolete ownership",async()=>{
 let time=0,cancelled=false;
 const p=await make([box("a","A",0,0,1,1)],{},{
  now:()=>++time,yieldTask:async()=>{cancelled=true;},shouldCancel:()=>cancelled
 });
 assert.equal(p,null);assert.ok(COVERAGE_SLICE_MS<8);
});
test("identical inputs are deterministic and native ownership overrides drive exact selection",async()=>{
 const f=[box("a","LVA",21,56,22,57),box("b","B",22,56,24,57)];
 const o={owner:"Latvia",ownershipOverrides:{a:"Latvia",b:"LVA"}};
 const p=await make(f,o),q=await make(f,o);
 assert.equal(p.targetRegions,2);assert.equal(p.contextRegions,0);
 assert.deepEqual(p.pixels,q.pixels);
 assert.equal(await make(f,{owner:"Latvia",ownershipOverrides:{a:"B"}}),null);
});

test("wrapped native metadata never culls a genuinely wide authored context polygon",async()=>{
 const a=box("a","A",0,0,1,1),b=box("b","B",-170,1,170,3);
 const p=await make([a,b],{records:[{id:"a",owner:"A",bounds:[[0,0],[1,1]]},{id:"b",owner:"B",bounds:[[170,1],[190,3]]}]});
 assert.ok(p);assert.equal(p.contextRegions,1);assert.ok(at(p,.5,1.2)>0&&at(p,.5,1.2)<9);
});

test("engraving follows ownership rather than internal province borders",async()=>{
 const p=await make([box("a","A",10,10,12,12),box("b","A",12,10,14,12),box("c","B",14,10,16,12)]);
 const edgeAt=(lon,lat)=>{const [x,y]=coveragePixel(p.frame,lon,lat);return p.edges[Math.floor(y)*p.width+Math.floor(x)];};
 assert.equal(edgeAt(12,11),0);assert.ok(p.edges.some((v,i)=>v&&p.pixels[i]===9));assert.ok(p.edges.some((v,i)=>v&&p.pixels[i]!==9));
});

test("capital regional framing intentionally crops dispersed territory without moving ownership",async()=>{
 const p=await make([box("a","A",10,10,12,12),box("island","A",175,-30,176,-29),box("b","B",12,10,14,12),box("c","C",14,10,16,12)],{capitalCandidates:[{name:"Seat",coordinates:[11,11]}],pane:{width:1200,height:800,dpr:1}});
 assert.ok(p);assert.equal(p.frame.projection.kind,"capital-azimuthal");assert.equal(p.targetRegions,2);
 assert.deepEqual(p.capitalCoordinates,[11,11]);assert.deepEqual(coveragePixel(p.frame,11,11),[600,400]);
 assert.equal(at(p,11,11),9);assert.notEqual(at(p,13,11),at(p,15,11));assert.equal(p.width,1200);assert.equal(p.height,800);
 assert.ok(p.cpuMs<=COVERAGE_CPU_MS);
});
test("capital missing, foreign, or ambiguous preserves the whole-territory fallback",async()=>{
 const f=[box("a","A",10,10,12,12),box("b","A",175,-30,176,-29),box("c","B",12,10,14,12)];
 for(const candidates of [[],[{coordinates:[13,11]}],[{coordinates:[11,11]},{coordinates:[175.5,-29.5]}]]){
  const p=await make(f,{capitalCandidates:candidates});assert.ok(p);assert.notEqual(p.frame.projection.kind,"capital-azimuthal");assert.equal(p.capitalCoordinates,null);
 }
});
test("actual ultrawide pane dimensions, bounded device density and microstate framing",()=>{
 assert.deepEqual(coverageDimensions(2236/1440,{width:2236,height:1440,dpr:1}),{width:2236,height:1440});
 for(const ratio of [.1,.7,1.56,2,9]){const r=coverageDimensions(ratio,{width:9000,height:9000,dpr:4});assert.ok(r.width<=2560&&r.height<=1440&&r.width*r.height<=3600000);}
 const small=capitalCoverageFrame([12,42],1.5,{width:900,height:600,dpr:1},{west:11.99,east:12.01,south:41.99,north:42.01});
 assert.ok(small.north-small.south<1);assert.deepEqual(COVERAGE_PALETTE[9],[185,86,55,255]);
});
test("palette separates all detected neighbors or refuses an exhausted graph",()=>{
 const run=g=>{let s;do{s=g.next();}while(!s.done);return s.value;};
 const clique=n=>Array.from({length:n+1},(_,i)=>new Set(i?Array.from({length:n},(_,j)=>j+1).filter(j=>j!==i):[]));
 const colors=run(colorCoverageOwners(clique(13),new Uint8Array(14).fill(1),1));
 assert.equal(colors[1],9);assert.equal(new Set(colors.slice(1)).size,13);
 assert.equal(run(colorCoverageOwners(clique(14),new Uint8Array(15).fill(1),1)),null);
});

test("adopted 6617-region catalog fits bounded artwork without reading off-frame context",async()=>{
 const a=box("a","A",10,10,12,12),b=box("b","B",12,10,14,12);
 const features=[a,b,...Array.from({length:6615},(_,i)=>box("far-"+i,"Far",100,10,101,11))];
 const records=rows(features).map((r,i)=>({...r,rawBounds:i===0?[10,10,12,12]:i===1?[12,10,14,12]:[100,10,101,11]}));
 const ownershipOverrides=Object.fromEntries(features.map(f=>[f.properties.id,f.properties.owner]));
 const p=await make(features,{records,ownershipOverrides,capitalCandidates:[{coordinates:[11,11]}]});
 assert.ok(p);assert.equal(p.targetRegions,1);assert.equal(p.contextRegions,1);assert.equal(p.pointCount,10);
 assert.equal(at(p,11,11),9);assert.ok(at(p,13,11)>0);
 // Same geometry can become player-owned; the envelope may never cull it.
 const moved=await make(features,{records,ownershipOverrides:{...ownershipOverrides,b:"A"},capitalCandidates:[{coordinates:[11,11]}]});
 assert.ok(moved);assert.equal(moved.targetRegions,2);assert.equal(at(moved,13,11),9);
 assert.equal(await make([...features,...Array.from({length:1576},(_,i)=>box("overflow-"+i,"Far",100,10,101,11))]),null);
});
test("raw catalog envelope is conservative across seam and wide authored polygons",async()=>{
 const a=box("a","A",0,0,1,1),b=box("b","B",-170,1,170,3),c=box("c","C",359,0,360,1);
 const records=[{id:"a",owner:"A",rawBounds:[0,0,1,1]},{id:"b",owner:"B",bounds:[[170,1],[190,3]],rawBounds:[-170,1,170,3]},{id:"c",owner:"C",rawBounds:[359,0,360,1]}];
 const p=await make([a,b,c],{records});
 assert.ok(p);assert.equal(p.contextRegions,2);assert.ok(at(p,.5,1.2)>0);assert.ok(at(p,-.2,.5)>0);
});
