import test from "node:test";
import assert from "node:assert/strict";
import {capitalCandidates,capitalInArtwork,capitalCalloutLayout,campaignTipCapabilities,eligibleLoadingTips,createLoadingTipSelector,LOADING_TIPS} from "./campaignLoadingDetails.js";
import {capitalCityId} from "./capitalSeats.js";
import {coverageFrame,coveragePixel} from "../Game/Map/vnext/campaignCoveragePreview.js";
const city=(name,coordinates,capital="primary")=>({geometry:{type:"Point",coordinates},properties:{city:name,capital}});
const collection=(...features)=>({features});
const raster=extent=>{
 const frame=coverageFrame(extent,1.5);
 return {frame,width:frame.width,height:frame.height,pixels:new Uint8Array(frame.width*frame.height).fill(9)};
};
test("canonical relocation wins over old and acquired capitals, including a renamed city",()=>{
 const world={countryStats:{A:{capital:"New Seat",capitalMap:{current:{id:capitalCityId("Town",[11,11]),baseName:"Town",regionId:"a"},retired:["old"]}}},cityRenames:{town:"New Seat"}};
 const cities=collection(city("Old",[10,10]),city("Town",[11,11],""),city("Foreign",[12,12]));
 assert.deepEqual(capitalCandidates(world,"A",cities),[{name:"New Seat",coordinates:[11,11]}]);
 const map=raster({west:9,east:13,south:9,north:13});
 const point=capitalInArtwork(map,capitalCandidates(world,"A",cities));
 assert.equal(point.name,"New Seat");assert.deepEqual([point.x,point.y],coveragePixel(map.frame,11,11));
});
test("only a unique marked capital on actual selected land is used; missing, ambiguous or stale capital is omitted",()=>{
 const map=raster({west:9,east:13,south:9,north:13}),cities=collection(city("Seat",[10,10]),city("Other",[12,12]),city("Town",[11,11],""));
 assert.equal(capitalInArtwork(map,capitalCandidates({},"A",cities)),null);
 const [x,y]=coveragePixel(map.frame,12,12);map.pixels[Math.floor(y)*map.width+Math.floor(x)]=2;
 assert.equal(capitalInArtwork(map,capitalCandidates({},"A",cities)).name,"Seat");
 assert.equal(capitalInArtwork(map,capitalCandidates({countryStats:{A:{capital:"Missing"}}},"A",cities)),null);
 assert.deepEqual(capitalCandidates({countryStats:{A:{capitalMap:{current:{id:"invalid"}}}}},"A",cities),[]);
 assert.deepEqual(capitalCandidates({},"A",collection(city("Town",[11,11],""))),[]);
});
test("conic and global callout projection agrees with exact raster transform; safe layout clips neither label nor marker",()=>{
 for(const extent of [{west:20,east:170,south:42,north:75},{west:-150,east:150,south:-45,north:65}]){
  const map=raster(extent),coordinates=[(extent.west+extent.east)/2,(extent.south+extent.north)/2];
  const p=capitalInArtwork(map,[{name:"Capital city",coordinates}]);
  assert.ok(p);assert.deepEqual([p.x,p.y],coveragePixel(map.frame,...coordinates));
  for(const [w,h] of [[900,850],[1400,600],[420,220]]){
   const scale=Math.min(w/map.width,h/map.height),fit={scale,width:map.width*scale,height:map.height*scale};
   const layout=capitalCalloutLayout(p,map,fit,w,h);assert.ok(layout);
   assert.ok(layout.x>0&&layout.x<w&&layout.y>0&&layout.y<h);
   if(!layout.markerOnly){assert.ok(layout.labelX>=0&&layout.labelX+layout.labelWidth<=w&&layout.labelY>=0&&layout.labelY+layout.font*1.5<=h);}
  }
 }
});
test("tip catalogue is short, uniquely identified and feature gated; unknown and shared campaigns use core only",()=>{
 assert.ok(LOADING_TIPS.length>=30);assert.equal(new Set(LOADING_TIPS.map(t=>t.id)).size,LOADING_TIPS.length);
 assert.ok(LOADING_TIPS.every(t=>t.text.split(/\s+/).length<=18));
 const base={world:{},owner:"A",features:{espionage:{enabled:true}},featuresKnown:true,date:"2016-01-01"};
 for(const cap of [campaignTipCapabilities({...base,featuresKnown:false}),campaignTipCapabilities({...base,shared:true})])assert.ok(eligibleLoadingTips(cap).every(t=>t.gate==="core"));
 const gates=campaignTipCapabilities(base);assert.ok(gates.espionage);assert.ok(!gates.treasury&&!gates.warRoom&&!gates.politics);
 const disabled=campaignTipCapabilities({...base,world:{projectFundingMode:"nonmonetary"},features:{espionage:{enabled:false}}});assert.ok(!disabled.monetary&&!disabled.espionage);
 const enabled=campaignTipCapabilities({...base,world:{politicalActors:{byPolity:{A:{}}},nationalTreasury:{accounts:[{owner:"A",cashAsOfDate:base.date}],settlement:{receipts:[]}}},hasWarRoom:true});
 assert.ok(enabled.politics&&enabled.treasury&&enabled.warRoom);
 assert.equal(campaignTipCapabilities({...base,world:{nationalTreasury:{accounts:[{owner:"B",cashAsOfDate:base.date}],settlement:{receipts:[]}}}}).treasury,false);
});
test("each opening holds one tip, avoids consecutive duplicates and rotates through eligible tips",()=>{
 const choose=createLoadingTipSelector(()=>0),seen=[];
 for(let i=0;i<30;i++){const t=choose(i,{});assert.equal(choose(i,{}),t);assert.notEqual(t.id,seen.at(-1));assert.equal(t.gate,"core");seen.push(t.id);}
 assert.equal(new Set(seen.slice(0,eligibleLoadingTips().length)).size,eligibleLoadingTips().length);
});

test("a capital near the default legend relocates the legend instead of suppressing the annotation",()=>{
 const map={width:960,height:600},fit={width:420,height:262.5,scale:.4375};
 const l=capitalCalloutLayout({name:"Seat",x:800,y:480},map,fit,420,262.5,{width:150,height:34,inset:16});
 assert.ok(l);assert.notEqual(l.legendCorner,"bottom-right");
});
test("political tips require actual parliament and election data, not merely a polity actor",()=>{
 const base={world:{politicalActors:{byPolity:{A:{government:{}}}}},owner:"A",featuresKnown:true};
 const cap=campaignTipCapabilities(base);assert.ok(cap.politics);assert.ok(!cap.parliament&&!cap.election);
});

test("stock Modern Day presentation hint resolves devolved capitals without overriding canonical seats",()=>{
 const london=[-0.12071144016593346,51.523244712710124],cities=collection(city("London",london),city("Cardiff",[-3,51]),city("Edinburgh",[-3,55]));
 const world={builtInMap:"modern-day-world-2026-10-v1",customRegions:true,customCities:true};
 const opts={scenarioId:"default"};
 assert.deepEqual(capitalCandidates(world,"United Kingdom",cities,opts),[{name:"London",coordinates:london}]);
 assert.equal(capitalCandidates(world,"United Kingdom",cities,{scenarioId:"custom"}).length,3);
 assert.equal(capitalCandidates({...world,builtInMap:"custom"},"United Kingdom",cities,opts).length,3);
 assert.equal(capitalCandidates({...world,countryStats:{"United Kingdom":{capital:"Cardiff"}}},"United Kingdom",cities,opts)[0].name,"Cardiff");
 assert.deepEqual(capitalCandidates(world,"United Kingdom",collection(city("London",[1,2]),city("Cardiff",[-3,51])),opts),[]);
});

test("adopted map exact city hints restore Riga and London without overriding live seats",()=>{
 const riga=[24.1194,56.94323],london=[-0.12071144016593346,51.523244712710124];
 const cities=collection(city("Rīga",riga,""),city("London",london),city("Cardiff",[-3,51]));
 const world={builtInMap:"erafield-modern-day-2026-v2"},opts={scenarioId:"default"};
 assert.deepEqual(capitalCandidates(world,"Republic of Latvia",cities,opts),[{name:"Rīga",coordinates:riga}]);
 assert.deepEqual(capitalCandidates(world,"United Kingdom of Great Britain and Northern Ireland",cities,opts),[{name:"London",coordinates:london}]);
 assert.deepEqual(capitalCandidates({...world,countryStats:{"Republic of Latvia":{capital:"Cardiff"}}},"Republic of Latvia",cities,opts),[{name:"Cardiff",coordinates:[-3,51]}]);
 assert.equal(capitalCandidates(world,"Republic of Latvia",cities,{scenarioId:"custom"}).length,2);
 assert.deepEqual(capitalCandidates(world,"Republic of Latvia",collection(city("Rīga",[1,2],"")),opts),[]);
});
