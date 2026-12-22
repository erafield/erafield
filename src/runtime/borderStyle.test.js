import test from "node:test";
import assert from "node:assert/strict";
import {borderPaint,borderStyle,borderPresets,styles} from "./borderStyle.js";
const widths=[[1,.8],[5,1.8]];
test("authored borders and overrides have one bounded round-trip",()=>{
  for(const preset of Object.values(borderPresets))assert.deepEqual(borderStyle(JSON.stringify(preset)),preset);
  for(const bad of [{style:"url"},{colour:"red"},{width:Infinity},{opacity:-1},{width:8}]){
    assert.equal(borderStyle({...borderPresets.Modern,...bad}),null);
  }
  for(const raw of ["","null",{},undefined,"{bad"])assert.equal(borderStyle(raw),null);
});
test("hidden boundaries and an inactive political layer suppress the shadow too",()=>{
  for(const style of styles){
    const value={...borderPresets.Modern,style};
    const {line,shadow}=borderPaint(value,true,widths,[["A","#ff0000"]]);
    if(style==="hidden")assert.equal(line["line-opacity"]+shadow["line-opacity"],0);
    if(style==="national")assert.equal(line["line-color"][0],"match");
    if(style==="dotted")assert.deepEqual(line["line-dasharray"],[.1,2.4]);
    const hidden=borderPaint(value,false,widths);
    assert.equal(hidden.line["line-opacity"]+hidden.shadow["line-opacity"],0);
  }
});

test("every political line and halo is accepted by the MapLibre renderer",async()=>{
 const {validateStyleMin}=await import("@maplibre/maplibre-gl-style-spec");
 const {POLITY_BOUNDARY_WIDTH_STOPS}=await import("../Game/Map/vnext/presentationPolicy.js");
 for(const style of styles){
   const paint=borderPaint({...borderPresets.Modern,style},true,POLITY_BOUNDARY_WIDTH_STOPS,[["France","#123456"],["Italy","#abcdef"]]);
   const errors=validateStyleMin({version:8,sources:{boundaries:{type:"geojson",data:{type:"FeatureCollection",features:[]}}},
    layers:Object.entries(paint).map(([id,line])=>({id,type:"line",source:"boundaries",paint:line,layout:{"line-cap":"round","line-join":"round"}}))});
   assert.deepEqual(errors.map(x=>x.message),[]);
 }
});
