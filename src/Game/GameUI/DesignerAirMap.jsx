/*! Live airfield and patrol preview in the scenario's existing map picker. */
import React,{useEffect,useRef,useState} from "react";
import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import Polygon from "ol/geom/Polygon";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import {boundingExtent} from "ol/extent";
import {fromLonLat} from "ol/proj";
import {Circle,Fill,Stroke,Style,Text} from "ol/style";
import {worldMeasureOf} from "../../../server/mapDistance.js";
import CountryPickerMap from "./CountryPickerMap.jsx";
import {previewRanges,previewRing} from "./designerAirGeometry.js";

const noCountries=[];
const project=coord=>fromLonLat(coord);
const pointOf=site=>project([site.lng,site.lat]);
const gold="#f4d28a",cyan="#8cddd6",ink="#112326";
const stroke=(color,width,lineDash)=>new Stroke({color,width,lineDash});
const fill=color=>new Fill({color});
function airLayers(world,plan,wing,station){
 const measure=worldMeasureOf(world);
 const features=[];
 const circle=(site,radius,color,shade,width,dash)=>{
  const ring=previewRing(measure,site,radius);
  const feature=new Feature(new Polygon([ring.map(project)]));
  feature.setStyle(new Style({stroke:stroke(color,width,dash),fill:fill(shade)}));
  features.push(feature);
 };
 for (const {base,reach,selected} of previewRanges(plan,wing)){
  circle(base,reach,selected?gold:cyan,selected?"rgba(243,206,125,.09)":"rgba(118,216,212,.055)",selected?2:1.25);
 }
 if(wing?.patrol)circle(wing.patrol,wing.patrol.radius,gold,"rgba(243,206,125,.18)",2,[6,4]);
 for(const base of plan.bases){
  const active=base.id===station?.id;
  const color=active?gold:base.available?cyan:"#bac1c1";
  const feature=new Feature({geometry:new Point(pointOf(base)),airfieldId:base.id});
  feature.setStyle(new Style({
   zIndex:active?3:2,
   image:new Circle({radius:active?7:5,stroke:stroke(ink,2),fill:fill(color)}),
   text:active?new Text({text:base.name,font:"600 12px system-ui",offsetY:-18,fill:fill("#fffaf0"),stroke:stroke(ink,3)}):undefined,
  }));
  features.push(feature);
 }
 return features;
}

function fitMap(map,plan,fallback,measure){
 if(!map)return;
 const points=plan.bases.map(pointOf);
 for(const {base,reach} of previewRanges(plan)){
  points.push(...previewRing(measure,base,reach).map(project));
 }
 if(!points.length&&fallback)points.push(pointOf(fallback));
 if(points.length){
  const extent=boundingExtent(points);
  map.getView().fit(extent,{padding:[55,48,55,48],maxZoom:5});
 }
}

export default function DesignerAirMap({world,loaded,plan,player,wing,station,fallback,mode,onPick,onSelect}){
 const [map,setMap]=useState(null);
 const lastFit=useRef(null);
 useEffect(()=>{
  if(!map)return;
  const source=new VectorSource({features:airLayers(world,plan,wing,station),wrapX:!worldMeasureOf(world).flat});
  const layer=new VectorLayer({source,zIndex:20});
  map.addLayer(layer);
  if(lastFit.current!==player&&(plan.bases.length||fallback)){
   fitMap(map,plan,fallback,worldMeasureOf(world));
   lastFit.current=player;
  }
  return()=>{map.removeLayer(layer);layer.dispose();source.dispose();};
 },[map,player,world,plan,station,wing,fallback]);
 function pick(point){
  if(mode){onPick(point);return;}
  if(!map)return;
  const id=map.forEachFeatureAtPixel(map.getPixelFromCoordinate(project(point)),f=>f.get("airfieldId"),{hitTolerance:6});
  if(id)onSelect(id);
 }
 return <>
  <div className={"oh-air-preview"+(mode?" is-placing":"")}>
   <CountryPickerMap countryOptions={noCountries} onPickCountry={()=>{}} regionsGeojson={loaded.regions}
    ownerOverrides={world.regionOwnershipOverrides??null} colors={loaded.colors} customBackground={loaded.background}
    selectionMode="point" onPickPoint={pick} regionHint={null} regionBorders regionMapHeight="auto" onMapReady={setMap}/>
  </div>
  <div className="oh-air-legend">
   <span>Wing range</span><span>Selected wing</span><span>Patrol</span>
   <button type="button" onClick={()=>fitMap(map,plan,fallback,worldMeasureOf(world))}>Recenter</button>
  </div>
 </>;
}
