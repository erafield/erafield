import test from "node:test";
import assert from "node:assert/strict";
import Feature from "ol/Feature.js";
import Polygon from "ol/geom/Polygon.js";
import MultiPolygon from "ol/geom/MultiPolygon.js";
import VectorSource from "ol/source/Vector.js";
import GeoJSON from "ol/format/GeoJSON.js";
import clipping from "polygon-clipping";
import { waterCommand, waterInput } from "./waterBrush.js";
import { planWater, MAX_BRUSH_POINTS } from "./waterGeometry.js";
import { EDITOR_REGION_GEOJSON_OPTIONS as projection } from "./editorZoomPrecision.js";
import { diffScenarioBundles } from "../runtime/scenarioChanges.js";
import { worldWithPlayerGroup } from "../runtime/newGameWorld.js";
import { fromLonLat } from "ol/proj.js";
import { buildGameSeed } from "./exportPreset.js";
import { packMap, parseCompactMap } from "./compactMap.js";
import { applyGroupOps, groupFlag, importGroupFlags, normalizeGroups } from "../runtime/groups.js";
import { normalizeRegionTypes, isWaterType } from "../runtime/regionTypes.js";
import { pickableGroupsOf, groupBannerDataUrl } from "../Game/GameUI/groupBanner.js";

const box = (x,y,w=1,h=w) => [[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const land = (id, rings, typeId = "land", owner = null) => {
  const f = new Feature({ geometry: new Polygon(rings), name: id, typeId, owner });
  f.setId(id);
  return f;
};
const [sea] = normalizeRegionTypes([{ id:"blue", name:"Mer", water:true, interactable:false, passable:true }]);
const create = (source, output, target=null) => waterCommand({
  source, target, type: sea, name:"Island Sea", output, makeId:()=>"s", select:()=>{},
});
const format = new GeoJSON();
const serialise = source => format.writeFeaturesObject(source.getFeatures().sort((a,b)=>a.getId().localeCompare(b.getId())), projection);
const plan = (source, points, radius, target=null) => planWater(waterInput(source, points, radius, target));
const inside = (mp,p) => new MultiPolygon(mp).intersectsCoordinate(p);

test("one continuous sweep protects a dense island chain, unowned land and authored seas", () => {
  const features = Array.from({length:80}, (_,i) => land(String(i),[box(i*5,0,i===3?.05:1)],i===0?"blue":"land",i%2?"A":null));
  const source = new VectorSource({features});
  const old = JSON.stringify(serialise(source));
  const result = plan(source,[[-10,0],[420,0]],20);
  assert.equal(JSON.stringify(serialise(source)),old);
  assert.equal(result.output[0].length,81);
  assert.equal(inside(result.output,[230,-2]),true);
  const step = create(source,result.output);
  step.redo();
  const after = serialise(source);
  const restored = format.readFeatures(after, projection);
  const water = restored.find(f=>f.getId()==="s");
  assert.equal(water.get("owner"),null);
  for(const f of restored) if(f!==water) {
    assert.equal(clipping.intersection(water.getGeometry().getCoordinates(),f.getGeometry().getCoordinates()).length,0);
  }
  step.undo();
  assert.equal(JSON.stringify(serialise(source)),old);
  step.redo();
  assert.deepEqual(serialise(source),after);
});

test("extension joins disconnected areas under one ID and preserves ownership, holes, type and edited state", () => {
  const target=land("s",[box(-40,-10,20),box(-36,-6,5).reverse()],"blue","A");
  target.set("edited",false);
  target.set("group","Fleet");
  const source=new VectorSource({features:[target]});
  const before=serialise(source);
  const {output}=plan(source,[[0,0]],8,target);
  assert.equal(output.length,2);
  assert.equal(inside(output,[-34,-4]),false);
  const step=create(source,output,target);
  step.redo();
  assert.equal(source.getFeatureById("s"),target);
  assert.equal(target.get("group"),"Fleet");
  assert.equal(target.get("owner"),"A");
  assert.equal(target.get("edited"),true);
  step.undo();
  assert.deepEqual(serialise(source),before);
  assert.throws(()=>create(source,output,land("s",[box(0,0)])));
  assert.throws(()=>waterCommand({ type:{id:"water",name:"Ocean"},output }));
});

test("an island lake is eligible only inside its hole and a channel divides the painted water", () => {
  const island=land("island",[box(-8,-8,16),box(-4,-4,8).reverse()]);
  const source=new VectorSource({features:[island]});
  const {output}=plan(source,[[0,0]],12);
  assert.ok(inside(output,[0,0]));
  assert.ok(!inside(output,[6,2]));
  assert.equal(output.length,2);
  const divide=new VectorSource({features:[land("channel",[box(-1,-30,2,60)],"blue")]});
  assert.equal(plan(divide,[[-12,0],[12,0]],10).output.length,2);
});

test("oblique cuts stay clear after rounding in the actual editor serializer", () => {
  const coast=land("coast",[[[-50,-50],[9,-50],[3,40],[-50,50],[-50,-50]]]);
  const source=new VectorSource({features:[coast]});
  create(source,plan(source,[[0,0],[1,2],[5,4]],12).output).redo();
  const fc=serialise(source);
  const reloaded=format.readFeatures(fc,projection);
  for(const pair of [source.getFeatures(),reloaded]) {
    assert.deepEqual(clipping.intersection(...pair.map(f=>f.getGeometry().getCoordinates())),[]);
  }
});

test("empty, malformed, collapsed, excessive and date line strokes fail before any mutation", () => {
  const source=new VectorSource({features:[land("coast",[box(-100,-100,200)])]});
  const before=serialise(source);
  assert.throws(()=>plan(source,[[0,0]],10),/uncovered/);
  assert.throws(()=>planWater({points:[[20037500,0]],radius:60,masks:[]}),/date line/);
  assert.throws(()=>planWater({points:[[-19000000,0],[19000000,0]],radius:10,masks:[]}),/date line/);
  for(const points of [[],[[NaN,0]],Array(MAX_BRUSH_POINTS+1).fill([0,0])]) assert.throws(()=>planWater({points,radius:5,masks:[]}));
  assert.throws(()=>planWater({points:[[0,0]],radius:.0001,masks:[]}));
  assert.throws(()=>planWater({points:[[0,0]],radius:10,masks:[[[[[0,0],[5,5],[0,5],[5,0],[0,0]]]]]}));
  assert.deepEqual(serialise(source),before);
});

test("spatial lookup skips distant polygons and sees a small obstacle wholly inside a fast drag", () => {
  const source=new VectorSource({features:Array.from({length:4000},(_,i)=>land(String(i),[box(i*5,0)]))});
  const input=waterInput(source,[[50,0],[60,0]],2,null);
  assert.equal(input.masks.length,3);
  assert.equal(inside(planWater(input).output,[55.5,.5]),false);
});

test("custom flags stay in static assets across scenario export and reopen, separate from same-name countries", () => {
  const flag="data:image/png;base64,AAAA", stock="https://flagcdn.com/lv.svg";
  const groups={Fleet:{name:"Fleet",flag,color:"#435465"},Guard:{name:"Guard",flag:stock}};
  const source=new VectorSource();
  create(source,plan(source,[[0,0]],45).output).redo();
  const countryBorders={style:"dotted",colour:"#565656",width:1,opacity:80};
  const doc={version:1,name:"Water",metadata:{kind:"import-world",countryBorders},types:[sea],groups,regions:serialise(source),
    flags:{Fleet:stock,"@group-flag/1":stock},polities:{Fleet:{name:"Fleet"}}};
  const copy=parseCompactMap(JSON.stringify(packMap(doc)));
  assert.equal(JSON.stringify(copy),JSON.stringify(doc));
  const seed=buildGameSeed(copy,copy.regions);
  assert.deepEqual(seed.world.countryBorders,countryBorders);
  assert.equal(seed.hasCustomGeometry,true);
  assert.ok(isWaterType(seed.world.regionTypes.find(t=>t.id===sea.id)));
  assert.equal(seed.regions.features[0].properties.typeId,"blue");
  assert.equal(seed.world.regionTypes[0].interactable,false);
  assert.equal(seed.flags.Fleet,stock);
  assert.equal(seed.flags["@group-flag/1"],stock);
  assert.equal(seed.flags[seed.world.groups.Fleet.flagKey],flag);
  assert.equal(JSON.stringify(seed.world).includes("base64"),false);
  const restored=importGroupFlags(seed.world.groups,seed.flags,doc.polities);
  assert.deepEqual(restored.groups,normalizeGroups(groups));
  assert.deepEqual(restored.flags,doc.flags);
  const renamed=applyGroupOps(seed.world,[{op:"update",name:"Fleet",newName:"Armada"}]);
  assert.equal(seed.flags[renamed.groups.Armada.flagKey],flag);
  assert.equal(pickableGroupsOf(renamed).find(g=>g.name==="Armada").flagKey,seed.world.groups.Fleet.flagKey);
  assert.equal(groupBannerDataUrl("#000000",flag),flag);
  assert.match(groupBannerDataUrl("#000000",stock),/flags\/lv.svg$/);
  assert.match(groupBannerDataUrl("#000000"),/^data:image\/svg/);
});

test("invalid flag URLs are dropped and no external content is needed for a fallback", () => {
  for(const value of ["javascript:alert(1)","https://invalid.example/file.png","data:text/html;base64,AAAA","data:image/png;base64,....."]) {
    assert.equal(groupFlag(value),null);
    assert.equal(normalizeGroups({Fleet:{flag:value}}).Fleet.flag,undefined);
  }
});

test("group images produce a group-only scenario edit and follow a playable group", () => {
  const bundle = flag => ({ data:{world:{groups:{Group:{flagKey:"@group-flag/1"}}}},
    assets:{ flags:{mode:"embedded",data:{"@group-flag/1":flag}} } });
  const a=bundle("https://flagcdn.com/lv.svg"), b=bundle("https://flagcdn.com/ee.svg");
  const changes=diffScenarioBundles(a,b);
  assert.deepEqual(changes.map(c=>c.id),["group-change:Group"]);
  assert.equal(changes[0].to.flag,"https://flagcdn.com/ee.svg");
  const {world}=worldWithPlayerGroup(a.data.world,{name:"Group",existing:true});
  assert.equal(world.groups.Group.flagKey,"@group-flag/1");
});

test("high latitude partial shore cuts are protected in both Mercator and saved longitude/latitude", () => {
  const ring=[[20,59],[22.5,59],[22,61],[20,61],[20,59]].map(p=>fromLonLat(p));
  const source=new VectorSource({features:[land("shore",[ring])]});
  const result=plan(source,[[22.2,60],[22.8,60]].map(p=>fromLonLat(p)),25000);
  create(source,result.output).redo();
  const fc=serialise(source);
  assert.equal(clipping.intersection(...fc.features.map(f=>f.geometry.coordinates)).length,0);
  assert.equal(clipping.intersection(...format.readFeatures(fc,projection).map(f=>f.getGeometry().getCoordinates())).length,0);
});

test("dense curved drag survives coalescing adjacent samples at save precision", () => {
  for (const radius of [10,100,1000]) {
    const points = Array.from({length:20}, (_,i) =>
      [2500430+i*radius/4,6800020+radius*Math.sin((i+1)*.15)]);
    const {output} = planWater({points,radius,masks:[]});
    assert.equal(output.length,1);
    const ring = output[0][0];
    assert.deepEqual(ring[0],ring.at(-1));
  }
});
test("a click near harmless repeated coastline vertices protects land without editing it", () => {
  const masks = [[[[[0,0],[10,0],[10,0],[10,10],[0,10],[0,0]]]]];
  const snapshot = structuredClone(masks);
  const {output} = planWater({points:[[12,4]],radius:4,masks});
  assert.equal(clipping.intersection(output,masks[0]).length,0);
  assert.deepEqual(masks,snapshot);
});

test("wide connected drags across coasts preserve earlier water and protected shores",()=>{
  const island=[[12.87488,55.54894],[12.92013,55.43913],[13.2,55.65],[13,55.76],[12.87488,55.54894]].map(p=>fromLonLat(p));
  const [x,y]=fromLonLat([13,55]);
  const masks=[[ [island] ]];
  const before=structuredClone(masks);
  let target=null;
  for(const radius of [56000,90840,139000]){
    const points=Array.from({length:42},(_,i)=>[x+radius*(i-20)/13,y+radius*Math.sin(i/16)]);
    const {output}=planWater({points,radius,masks,target});
    if(target)assert.equal(clipping.difference(target,output).length,0);
    assert.equal(clipping.intersection(output,masks[0]).length,0);
    target=output;
  }
  assert.deepEqual(masks,before);
});

test("an invalid imported island only blocks a stroke that can reach it",()=>{
  const masks=[[[[[9,12],[12,9],[9,9],[12,12],[9,12]]]]];
  assert.ok(planWater({masks,points:[[0,0]],radius:10}).output.length);
  assert.throws(()=>planWater({masks,points:[[9,8]],radius:10}),/Invalid/);
});
