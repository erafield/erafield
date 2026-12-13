import test from "node:test";
import assert from "node:assert/strict";
import {validateStyleMin} from "@maplibre/maplibre-gl-style-spec";
import {buildPhysicalAtlasStyle, PHYSICAL_ATLAS_STYLES, normalizePhysicalAtlas, normalizeMapRenderQuality, mapRenderPixelRatio, physicalAppearanceKey, usesMidnightPresentation, MIDNIGHT_PRESENTATION} from "./physicalAtlas.js";
import { normalizePoliticalRgb, createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
const url="http://127.0.0.1:4180/assets/physical-relief.pmtiles";
test("three distinct physical styles share one validated local DEM source",()=>{
  const styles=PHYSICAL_ATLAS_STYLES.map(t=>buildPhysicalAtlasStyle(t.id,url));
  for(const s of styles){assert.deepEqual(validateStyleMin(s),[]);assert.deepEqual(Object.keys(s.sources),["physical-relief"]);assert.equal(s.sources["physical-relief"].url,"pmtiles://"+url);assert.equal(s.sources["physical-relief"].encoding,"terrarium");assert.equal(s.sources["physical-relief"].maxzoom,6);assert.deepEqual(s.layers.map(l=>l.type),["background","color-relief","hillshade"])}
  assert.equal(new Set(styles.map(s=>JSON.stringify(s.layers[1].paint))).size,3);
  assert.deepEqual(styles[0].sources,styles[1].sources);
});
test("Midnight R2 applies only to actual desktop Earth and preserves canonical colours",()=>{
  for(const [desktop,earth,atlas,expected] of [[true,true,"midnight-earth",true],[false,true,"midnight-earth",false],[true,false,"midnight-earth",false],[true,true,"obsidian-atlas",false]]) assert.equal(usesMidnightPresentation({desktop,earth,atlas}),expected);
  const palette={France:[180,210,245],Spain:[245,180,120],Germany:[150,150,150]};
  const frozen=JSON.stringify(palette), resolve=createOwnerRgbResolver(palette,{});
  for(const name of Object.keys(palette)){
    const rgb=resolve(name), normal=normalizePoliticalRgb(rgb), dark=normalizePoliticalRgb(rgb,true);
    assert.ok(dark.every((v,i)=>v<=normal[i]));assert.ok(dark.some((v,i)=>v<normal[i]));
    assert.deepEqual(normalizePoliticalRgb(rgb,false),normal);
    assert.equal(ownerDisplayCss(resolve,name,"none",true),"rgb("+dark.join(", ")+")");
  }
  assert.equal(new Set(Object.keys(palette).map(n=>ownerDisplayCss(resolve,n,"none",true))).size,3);
  assert.equal(JSON.stringify(palette),frozen);assert.equal(ownerDisplayCss(resolve,"","none",true),"none");
  const midnight=PHYSICAL_ATLAS_STYLES.find(t=>t.id==="midnight-earth");
  assert.deepEqual(midnight.water.map(s=>s[1]),["#040811","#060c18","#0c192c","#172b43","#243c56","#354e66"]);
  assert.ok(MIDNIGHT_PRESENTATION.seasonTint.every(v=>v>0&&v<0.1));
  assert.ok(MIDNIGHT_PRESENTATION.weatherPattern.every(v=>v>0&&v<0.3));
});
test("invalid saved appearance preferences recover to defaults; quality choices are fixed",()=>{
  assert.equal(normalizePhysicalAtlas("injected"),"obsidian-atlas");assert.equal(normalizeMapRenderQuality("99"),"sharp");assert.equal(mapRenderPixelRatio("balanced"),1);assert.equal(mapRenderPixelRatio("sharp"),1.5);assert.equal(mapRenderPixelRatio("ultra"),2);
});
test("physical style affects only built-in Earth in private desktop; quality affects all private maps",()=>{
  const key=(desktop,earth,atlas,quality)=>physicalAppearanceKey({desktop,earth,atlas,quality});
  assert.equal(key(false,true,"midnight-earth","ultra"),"");assert.equal(key(true,false,"midnight-earth","sharp"),key(true,false,"imperial-atlas","sharp"));
  assert.notEqual(key(true,true,"midnight-earth","sharp"),key(true,true,"imperial-atlas","sharp"));assert.notEqual(key(true,false,"midnight-earth","ultra"),key(true,false,"midnight-earth","balanced"));
});
