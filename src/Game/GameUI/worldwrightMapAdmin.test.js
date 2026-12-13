/*! erafield Worldwright map administration regression tests. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { mapAdminRegion, mapAdminRegionKey, prepareRegionImpact, mapAdminCoordinates, prepareMapMarkerImpact, markerNameReserved, cityIdentity, citySelection, resolveScenarioCity, readScenarioCityCollection, cityPopulationDraft, prepareScenarioCityEdit } from "./worldwrightMapAdmin.js";
const game={round:1,gameDate:"1912-01-01"};
const catalog=[
    {id:"r1",name:"Borderland",country:"Germany",countryCode:"DEU",bakedOwner:"French Republic",custom:true},
    {id:"r2",name:"Unclaimed",country:"Germany",countryCode:"DEU",bakedOwner:"",custom:true},
    {id:"r3",name:"Madrid",country:"Spain",countryCode:"ESP",bakedOwner:"Spain"},
    {id:"r4",name:"Berlin",country:"Germany",countryCode:"DEU",bakedOwner:"Germany"},
];
const baseWorld=extra=>normalizeWorldState({polityOverrides:{France:{code:"France",name:"France",aliases:["French Republic"]},Spain:{code:"Spain",name:"Spain"},Germany:{code:"Germany",name:"Germany"}},...extra});
const prepare=(world,impacts,expectedKey=mapAdminRegionKey(mapAdminRegion(world,catalog,"r1")))=>prepareRegionImpact({world,catalog,id:"r1",impacts,game,eventId:"admin-region-test",expectedKey});
test("region inspection uses baked political owner rather than geographic provenance, including explicit unclaimed",()=>{
    const world=baseWorld();
    const r1=mapAdminRegion(world,catalog,"r1");
    assert.equal(r1.baseGeography,"Germany");assert.equal(r1.baseGid0,"DEU");
    assert.equal(r1.controller,"France");assert.equal(r1.sovereign,"France");
    assert.equal(mapAdminRegion(world,catalog,"r2").controller,"");
    assert.throws(()=>mapAdminRegion(world,catalog,"missing"),/uniquely identifiable/);
    assert.throws(()=>mapAdminRegion(world,[...catalog,catalog[0]],"r1"),/uniquely identifiable/);
});
test("native control preview, occupied legal transfer, and sovereign restoration preserve distinct meanings",()=>{
    const world=baseWorld(), original=structuredClone(world);
    const occupied=prepare(world,{regionControlOps:[{op:"control",regionId:"r1",fromCode:"France",toCode:"Spain"}]});
    assert.equal(occupied.after.controller,"Spain");assert.equal(occupied.after.sovereign,"France");
    assert.deepEqual(occupied.after.claimants,["France"]);assert.deepEqual(world,original);
    const transferred=prepare(occupied.world,{regionTransfers:[{regionId:"r1",fromCode:"France",toCode:"Germany"}]});
    assert.equal(transferred.after.controller,"Spain");assert.equal(transferred.after.sovereign,"Germany");
    assert.deepEqual(transferred.after.claimants,["Germany"]);
    const restored=prepare(transferred.world,{regionControlOps:[{op:"control",regionId:"r1",fromCode:"Spain",toCode:"Germany"},{op:"clear_contest",regionId:"r1",fromCode:"Germany",claimantCode:"Spain",clearAll:false}]});
    assert.equal(restored.after.controller,"Germany");assert.equal(restored.after.sovereign,"Germany");assert.deepEqual(restored.after.claimants,[]);
});
test("legacy registry rekey is reflected in the actual native projection",()=>{
    const world=baseWorld({polityOverrides:{France:{code:"France",name:"French Republic",aliases:["French Republic"]},Spain:{code:"Spain",name:"Spain"}}});
    const occupied=prepare(world,{regionControlOps:[{op:"control",regionId:"r1",fromCode:"France",toCode:"Spain"}]});
    assert.equal(occupied.before.controller,"France");
    assert.equal(occupied.after.controller,"Spain");
    assert.equal(occupied.after.sovereign,"French Republic");
    assert.deepEqual(occupied.after.claimants,["French Republic"]);
});
test("stale territory, another region, unknown and dissolved destinations fail before mutation",()=>{
    const world=baseWorld({regionOwnershipOverrides:{r1:"Spain"}});
    assert.throws(()=>prepare(world,{regionTransfers:[{regionId:"r1",toCode:"Germany"}]},mapAdminRegionKey(mapAdminRegion(baseWorld(),catalog,"r1"))),/territorial state changed/);
    assert.throws(()=>prepare(world,{regionTransfers:[{regionId:"r2",toCode:"Germany"}]}),/selected region/);
    assert.throws(()=>prepare(world,{regionTransfers:[{regionId:"r1",toCode:"Unknown"}]}),/no longer available/);
    const dissolved=baseWorld({polityOverrides:{Germany:{code:"Germany",name:"Germany",status:"dissolved"}}});
    assert.throws(()=>prepare(dissolved,{regionTransfers:[{regionId:"r1",toCode:"Germany"}]}),/no longer available/);
});
test("claim and group previews use the native seam without conflating them with sovereignty",()=>{
    const world=baseWorld({groups:{Union:{name:"Union",color:"#123456"}}});
    const claimed=prepare(world,{regionClaims:[{regionId:"r1",claimantCode:"Spain"}]});
    assert.deepEqual(claimed.after.claimants,["Spain"]);assert.equal(claimed.after.sovereign,"France");
    const taken=prepare(claimed.world,{groupOps:[{op:"take",name:"Union",regionIds:["r1"]}]});
    assert.equal(taken.after.group,"Union");assert.equal(taken.after.controller,"France");assert.deepEqual(taken.after.claimants,["Spain"]);
    const released=prepare(taken.world,{groupOps:[{op:"release",name:"Union",regionIds:["r1"]}]});
    assert.equal(released.after.group,"");assert.equal(released.after.sovereign,"France");
});
const marker={id:"stable-marker",name:"Old Fort",aliases:["Former Fort"],kind:"fortress",ownerCode:"France",lng:10,lat:20,note:"original",status:"active",createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-01T00:00:00.000Z",foundedAt:"1900-01-01"};
const markerPlan=(world,ops,expectedMarkers=world.markers,removeAll=false)=>prepareMapMarkerImpact({world,catalog,ops,expectedMarkers,removeAll,game,eventId:"admin-marker-test"});
test("marker lifecycle updates preserve ID and alias provenance; build cannot touch an existing alias",()=>{
    const world=baseWorld({markers:[marker]}), before=structuredClone(world);
    assert.equal(markerNameReserved(world.markers,"former fort"),true);
    assert.throws(()=>markerPlan(world,[{op:"build",marker:{name:"former fort",kind:"landmark",lng:12,lat:22}}]),/alias is already in use/);
    const next=markerPlan(world,[{op:"rename",markerId:marker.id,name:marker.name,newName:"New Fort"},{op:"update",markerId:marker.id,name:"New Fort",status:"destroyed"}]);
    assert.equal(next.markers.length,1);assert.equal(next.markers[0].id,marker.id);assert.equal(next.markers[0].status,"destroyed");assert.equal(next.markers[0].name,"New Fort");
    assert.ok(next.markers[0].aliases.includes("Old Fort"));assert.deepEqual(world,before);
    const removed=markerPlan(next,[{op:"remove",markerId:marker.id,name:"New Fort"}]);
    assert.equal(removed.markers.length,0);
});
test("runtime marker stale/missing IDs and stale bulk membership fail closed",()=>{
    const world=baseWorld({markers:[marker]}), snapshot=structuredClone(world.markers);
    const drift=baseWorld({markers:[{...marker,note:"different"}]});
    assert.throws(()=>markerPlan(drift,[{op:"rename",markerId:marker.id,name:marker.name,newName:"No"}],snapshot),/changed or disappeared/);
    assert.throws(()=>markerPlan(world,[{op:"rename",markerId:"missing",name:marker.name,newName:"No"}]),/changed or disappeared/);
    assert.throws(()=>markerPlan(world,[{op:"update",name:marker.name,status:"active"}]),/stable marker ID/);
    assert.throws(()=>markerPlan(world,[{op:"remove",markerId:marker.id,name:marker.name}],[],true),/registry changed/);
    assert.deepEqual(world.cityRenames,{},"a stale marker rename cannot create a stock city rename");
});
test("marker native rejection cannot be reported as a successful edit",()=>{
    const world=baseWorld({polityOverrides:{France:{code:"France",name:"France",status:"dissolved"}},markers:[{...marker,status:"destroyed"}]});
    assert.throws(()=>markerPlan(world,[{op:"update",markerId:marker.id,name:marker.name,status:"active"}]),/not fully accepted/);
});
const city=(name,extra={})=>({type:"Feature",geometry:{type:"Point",coordinates:[12,34]},properties:{city:name,name,tier:2,...extra}});
const collection=features=>({type:"FeatureCollection",metadata:{keep:true},features});
test("legacy city identity follows exact row across reordering; ambiguous or changed rows are refused",()=>{
    const a=city("A"),b=city("B"),selected=citySelection(a);
    assert.equal(resolveScenarioCity([b,a],selected).index,1);
    assert.throws(()=>resolveScenarioCity([a,a],selected),/ambiguous/);
    const identified={...a,id:"a"}, idSelection=citySelection(identified);
    assert.equal(cityIdentity(identified),"id:a");
    assert.throws(()=>resolveScenarioCity([{...identified,properties:{...a.properties,population:5}}],idSelection),/changed/);
    assert.throws(()=>readScenarioCityCollection({features:[]}),/could not be read/);
});
test("city edits preserve unknown population and authored metadata, and do not rewrite another city",()=>{
    const a=city("A",{custom:"preserve"}),b=city("B"),world=baseWorld(), loadedPopulation=cityPopulationDraft(a,world,game.gameDate);
    const next=prepareScenarioCityEdit({collection:collection([b,a]),world,selection:citySelection(a),fields:{name:"A",tier:"3",population:""},coords:null,date:game.gameDate,loadedPopulation});
    assert.deepEqual(next.collection.metadata,{keep:true});assert.deepEqual(next.collection.features[0],b);
    assert.equal(next.collection.features[1].properties.custom,"preserve");
    assert.equal(Object.hasOwn(next.collection.features[1].properties,"population"),false);
    assert.equal(next.populationPatch,null);
});
test("historical series stays authored; explicit zero becomes a native live override",()=>{
    const a=city("A",{populationByYear:{"1900":100,"1920":200},population:100}),world=baseWorld(), loadedPopulation=cityPopulationDraft(a,world,game.gameDate);
    assert.equal(loadedPopulation.source,"series");
    const next=prepareScenarioCityEdit({collection:collection([a]),world,selection:citySelection(a),fields:{name:"A",tier:"2",population:"0"},date:game.gameDate,loadedPopulation});
    assert.deepEqual(next.collection,collection([a]));
    assert.equal(next.populationPatch.key,"a");assert.equal(next.populationPatch.value,0);
    const drift=baseWorld({cityPopulations:{a:400}});
    assert.throws(()=>prepareScenarioCityEdit({collection:collection([a]),world:drift,selection:citySelection(a),fields:{name:"A",tier:"2",population:"0"},date:game.gameDate,loadedPopulation}),/live city population changed/);
});
test("city identity changes cannot silently orphan a live native reference",()=>{
    const a=city("A"),world=baseWorld({cityPopulations:{a:1}}),loadedPopulation=cityPopulationDraft(a,world,game.gameDate);
    assert.throws(()=>prepareScenarioCityEdit({collection:collection([a]),world,selection:citySelection(a),fields:{name:"B",tier:"2",population:loadedPopulation.value},date:game.gameDate,loadedPopulation}),/native owner/);
});
test("coordinates refuse empty, nonfinite, out-of-range and native invalid marker origin",()=>{
    for(const args of [["",12],[12," "],[181,12],[12,91],[NaN,12],[0,0]])assert.throws(()=>mapAdminCoordinates(...args),/valid map coordinates/);
    assert.deepEqual(mapAdminCoordinates("0","12"),{lng:0,lat:12});
    assert.deepEqual(mapAdminCoordinates(0,0,{allowOrigin:true}),{lng:0,lat:0});
});
test("map UI uses detached preview and fenced serialized native application",()=>{
    const source=readFileSync(new URL("./cheats.jsx",import.meta.url),"utf8");
    const region=source.slice(source.indexOf('if (tool === "regions")'),source.indexOf('if (tool === "edit-feature")',source.indexOf('if (tool === "regions")')));
    const preview=region.slice(region.indexOf("const applyTerritoryImpacts ="),region.indexOf("const infoRow ="));
    assert.match(preview,/prepareRegionImpact\(/);assert.match(preview,/setRegionReview\(pending\)/);
    assert.doesNotMatch(preview,/writeWorldState|writeJson|mutateWorldState/);
    assert.match(region,/mutateWorldState\(async world/);assert.match(region,/mapAdminRegionKey\(plan\.after\) !== pending\.afterKey/);
    assert.match(source,/prepareMapMarkerImpact\(\{world,catalog,ops:markerOps,expectedMarkers:items\.markers/);
    assert.match(source,/readScenarioCityCollection\(await readJson\(url,\{force:true\}\)\)/);
    assert.match(source,/resolveScenarioCity\(collection\.features,citySelection\(feature\)\)/);
    assert.match(source,/const plan=prepareScenarioCityEdit\(/);
});
test("clearing third-party claims retains the occupied legal sovereign stripe",()=>{
    const occupied=prepare(baseWorld(),{regionControlOps:[{op:"control",regionId:"r1",fromCode:"France",toCode:"Spain"}]});
    const claimed=prepare(occupied.world,{regionClaims:[{regionId:"r1",claimantCode:"Germany"}]});
    assert.ok(claimed.after.claimants.includes("Germany"));
    const cleared=prepare(claimed.world,{regionClaims:[{regionId:"r1",drop:true,allClaimants:true}]});
    assert.equal(cleared.after.sovereign,"France");
    assert.equal(cleared.after.controller,"Spain");
    assert.deepEqual(cleared.after.claimants,["France"]);
});
test("native marker build and sparse coordinate update preserve unrelated stable features",()=>{
    const world=baseWorld({markers:[marker]});
    const built=markerPlan(world,[{op:"build",marker:{name:"New Port",kind:"port",lng:12,lat:22}}]);
    assert.equal(built.markers.length,2);
    assert.deepEqual(built.markers.find(m=>m.id===marker.id),world.markers[0]);
    const created=built.markers.find(m=>m.name==="New Port");
    assert.ok(created.id);
    const moved=markerPlan(built,[{op:"update",markerId:created.id,name:created.name,lng:13,lat:22}]);
    assert.equal(moved.markers.find(m=>m.id===created.id).lng,13);
    assert.deepEqual(moved.markers.find(m=>m.id===marker.id),world.markers[0]);
});
test("registry selection is independent of bounded filtered results and placement is staged",()=>{
    const source=readFileSync(new URL("./cheats.jsx",import.meta.url),"utf8");
    assert.match(source,/markerRows=filteredMarkers\.slice\(0,80\),cityRows=filteredCities\.slice\(0,80\)/);
    assert.match(source,/renderMarkerEditor\(featureRecord\)/);
    assert.match(source,/renderCityEditor\(featureRecord\)/);
    const add=source.slice(source.indexOf('if (tool === "add-feature")'),source.indexOf('if (tool === "clear-features")',source.indexOf('if (tool === "add-feature")')));
    const placement=add.slice(add.indexOf("const beginPlacement"),add.indexOf("const createFeature"));
    assert.match(placement,/setFields\(current=>\(\{\.\.\.current,placement\}\)\)/);
    assert.doesNotMatch(placement,/applyAdminMarkerOps|saveScenarioCities|writeJson|mutateWorldState/);
    assert.match(add,/onClick=\{createFeature\}/);
    assert.match(source,/allClaimants:true/);
});
