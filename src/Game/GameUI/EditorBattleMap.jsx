/*! erafield | Scenario War Room. All editing stays in the parent's draft. */
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import "ol/ol.css";
import {boundingExtent} from "ol/extent";
import {toLonLat} from "ol/proj";
import DoubleClickZoom from "ol/interaction/DoubleClickZoom";
import {uiString} from "../../runtime/translator.js";
import CountryPickerMap from "./CountryPickerMap.jsx";
import {loadDeploymentMap} from "./DeploymentPointPicker.jsx";
import {battleArea,mapBoundaries,mapOrder,sharedBorder} from "./editorBattleGeometry.js";
import {mapCities,paintBattle,prepareMarkers,project} from "./EditorBattleMapPaint.js";
import "./EditorBattleMap.css";

const empty=[], none=()=>{};
const control = evt => evt.originalEvent.target.closest?.(".ol-control");
const fit = (map,scene,selected=false) => {
  if(!map || !scene) return;
  const {markers,armies,boundaries,geometry,preview}=scene;
  let points=selected?markers.filter(m=>m.selected).map(m=>m.xy):[];
  if(!points.length) points=armies.flatMap(side=>(side??empty).flatMap(army=>[...army.line??[],...army.attack??[]].map(project)));
  if(!points.length) points=boundaries.flatMap(line=>line.map(project));
  if(!points.length && preview)points=markers.map(m=>m.xy);
  if(!points.length)points=geometry.outlines.flatMap(line=>line.map(project));
  if(!points.length)points=markers.map(m=>m.xy);
  if(points.length){
    const [w,h]=map.getSize()??[0,0];
    const pad=Math.min(65,w*.17,h*.21);
    map.getView().fit(boundingExtent(points),{maxZoom:9,padding:[pad,pad,pad,pad]});
  }
};

function gestures(map,read,buffer,groups,tooltip) {
  function info(evt) {
    const [x,y]=evt.pixel;
    return groups.current.find(g=>Math.abs(g.p[0]-x)<=23&&Math.abs(g.p[1]-y)<=12);
  }
  let drawing=null;
  function down(evt) {
    const {mode,preview}=read();
    if (control(evt) || preview || evt.originalEvent.button!==0 || !["front","attack"].includes(mode))return;
    if (evt.activePointers?.length>1) {cancel();return;}
    tooltip(null);
    const point=toLonLat(evt.coordinate);
    drawing={mode,stroke:[point],last:evt.pixel,pointer:evt.originalEvent.pointerId};
    buffer.current=drawing.stroke;
    map.render();return false;
  }
  function drag(evt) {
    if (!drawing) return;
    if (evt.originalEvent.pointerId!==drawing.pointer || drawing.mode!==read().mode) {cancel();return;}
    const [x,y]=evt.pixel;
    if (Math.hypot(drawing.last[0]-x,drawing.last[1]-y)>3) {
      drawing.stroke.push(toLonLat(evt.coordinate));drawing.last=evt.pixel;map.render();
    }
    return false;
  }
  function commit(raw) {
    const {mode,area,boundaries,onError,onLine}=read();
    const result=mapOrder(mode,raw,area,boundaries);
    if(result.error)onError(result.error);
    else onLine(result.points,result.kind);
  }
  function up(evt) {
    if(!drawing)return;
    const {mode,stroke,pointer}=drawing;
    cancel();evt.preventDefault();
    if (pointer!==evt.originalEvent.pointerId || evt.originalEvent.type==="pointercancel" || mode!==read().mode)return false;
    const [w,h]=map.getSize(),[x,y]=evt.pixel;
    if(x>=0&&y>=0&&x<w&&y<h)commit(stroke);
    return false;
  }
  function cancel(){
    drawing=null;buffer.current=null;map.render();
  }
  function click(evt) {
    const {preview,mode,onPoint,onSelect,selection}=read();
    if(control(evt)||preview)return;
    const point = toLonLat(evt.coordinate);
    if (mode==="place")onPoint(point);
    else if(mode==="border")commit([point]);
    else if (mode==="inspect"){
      const g=info(evt);
      if (!g) return;
      const i=g.items.findIndex(m=>selection.has(m.unit.id));
      onSelect(g.items[(i+1)%g.items.length].unit.id,evt.originalEvent.shiftKey||evt.originalEvent.ctrlKey||evt.originalEvent.metaKey);
    }
  }
  function move(evt) {
    if(evt.dragging || drawing || control(evt)){tooltip(null);return;}
    const {preview,mode}=read();
    const group=(preview||mode==="inspect")&&info(evt);
    map.getTargetElement().style.cursor=preview?"grab":mode!=="inspect"?"crosshair":group?"pointer":"grab";
    if(!group){tooltip(null);return;}
    const [w,h]=map.getSize(),[x,y]=group.p;
    tooltip({left:Math.max(3,Math.min(x-98,w-207)),top:y>104?y-16:Math.min(y+16,h-100),above:y>104,items:group.items});
  }
  const exit=()=>tooltip(null);
  const escape=e=>{if(e.key==="Escape")cancel();};
  const events={pointerdown:down,pointerdrag:drag,pointerup:up,click,pointermove:move,movestart:exit};
  for(const [name,handler] of Object.entries(events)) map.on(name,handler);
  const viewport=map.getViewport();
  viewport.addEventListener("pointerleave",exit);
  window.addEventListener("keydown",escape);
  window.addEventListener("blur",cancel);
  return ()=>{
    for(const [name,handler] of Object.entries(events))map.un(name,handler);
    viewport.removeEventListener("pointerleave",exit);
    window.removeEventListener("keydown",escape);
    window.removeEventListener("blur",cancel);
    cancel();exit();
  };
}

export default function EditorBattleMap({
  details,countries=empty,units=empty,sides=empty,armies=empty,selectedIds=empty,
  activeSide=0,mode="inspect",onLine=none,onPoint=none,onSelect=none,onError=none,
  onLoaded,activeOwner,activeArmyId,types=empty,preview=false,cities,record,
}) {
  const world=details.data.world,id=details.scenario.id;
  const [loaded,setLoaded]=useState(null), [failed,setFailed]=useState(false);
  const [map,setMap]=useState(null),[tip,tooltip]=useState(null);
  const canvas=useRef(null),scene=useRef(null),groups=useRef([]),buffer=useRef(null),fitted=useRef("");
  const onReady=useRef(onLoaded);
  useLayoutEffect(()=>{onReady.current=onLoaded;},[onLoaded]);
  useEffect(()=>{
    let live=true;
    loadDeploymentMap(id,world).then(result=>{
      if(!live)return;
      setFailed(false);setLoaded(result);onReady.current?.(result);
    }).catch(()=>{if(live)setFailed(true);});
    return ()=>{live=false;};
  },[id,world]);
  const owner=activeOwner||sides[activeSide]?.[0];
  const area=useMemo(()=>battleArea(record,owner??activeSide),[record,owner,activeSide]);
  const teamKey=JSON.stringify(sides);
  const geometry=useMemo(()=>mapBoundaries(loaded?.regions,world.regionOwnershipOverrides,JSON.parse(teamKey),activeSide,owner),
    [teamKey,owner,loaded,world.regionOwnershipOverrides,activeSide]);
  const boundaries=useMemo(()=>sharedBorder(area,geometry),[area,geometry]);
  const labels=useMemo(()=>mapCities(cities),[cities]);
  const countryNames=new Map(countries.map(c=>[c.code,c.name]));
  const frame={
    ...prepareMarkers(units,sides,selectedIds,types,owner,activeSide,world),
    armies,activeArmyId,mode,preview,onLine,onPoint,onSelect,onError,selection:new Set(selectedIds),
    area,geometry,boundaries,cities:labels,
  };
  useLayoutEffect(()=>{scene.current=frame;});
  useEffect(()=>{
    if(!map)return;
    map.getView().setMaxZoom(12);
    for(const i of map.getInteractions().getArray())if(i instanceof DoubleClickZoom)i.setActive(false);
    const paint=()=>{if(canvas.current) groups.current=paintBattle(canvas.current,map,scene.current,buffer.current);};
    map.on("postrender",paint);
    return ()=>{map.un("postrender",paint);};
  },[map]);
  useEffect(()=>{
    if(map)return gestures(map,()=>scene.current,buffer,groups,tooltip);
  },[map,mode,preview,teamKey,activeSide]);
  useEffect(()=>{
    if(!map || !loaded)return;
    const token=[id,teamKey,preview,Boolean(area),sides.some(s=>s.length)?"":owner].join("|");
    if (fitted.current!==token) {
      fitted.current=token;fit(map,scene.current);
    }
    map.render();
  });
  const selected=frame.markers.some(m=>m.selected);
  return <div className="ef-deployment-map" data-mode={preview?"preview":mode}>
    {failed?<p role="alert">This scenario's map could not be loaded.</p>:loaded?
      <CountryPickerMap key={id} countryOptions={empty} onPickCountry={none} regionsGeojson={loaded.regions}
        ownerOverrides={world.regionOwnershipOverrides??null} colors={loaded.colors} customBackground={loaded.background}
        selectionMode="point" regionHint={null} regionBorders regionMapHeight="auto" onMapReady={setMap}/>:<p role="status">Loading the map.</p>}
    <canvas ref={canvas} aria-hidden="true"/>
    {map&&<div className="ef-deployment-fit">
      {selected && !preview && <button type="button" onClick={()=>fit(map,scene.current,true)}>Find selection</button>}
      <button type="button" onClick={()=>fit(map,scene.current)}>Fit front</button>
    </div>}
    {tip&&<div className="ef-deployment-tooltip" style={{left:tip.left,top:tip.top,transform:tip.above?"translateY(-100%)":"none"}}>
      {tip.items.slice(0,3).map(({unit},i)=><div key={i} data-no-translate><strong>{unit.name||unit.type}</strong><span>{countryNames.get(unit.ownerCode??unit.owner)??unit.ownerCode??unit.owner} · {Math.round(unit.strength??100)}%</span></div>)}
      {tip.items.length>1&&<small>{uiString("{{n}} units",{n:tip.items.length})}{preview?"":" · "+uiString("Click to cycle")}</small>}
    </div>}
  </div>;
}
