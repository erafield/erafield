/*! erafield | Standing army lines in map coordinates. AGPL-3.0-or-later (see LICENSE). */
import {useEffect,useState} from "react";
import {warRoomChart} from "../AI/gameplayLazy.js";
import {unwrapLng} from "../../runtime/fronts/frame.js";
import {armyPlansOf,armyPlanArea} from "../../runtime/fronts/armyPlans.js";
import {armyBadgePosition,armyPlanLayers,attackConnector} from "./armySketch.js";
import {warCounterHits} from "./warCounters.js";
import {warArmyColor} from "./warInkPalette.js";
import {useWarRoom} from "./warRoomStore.js";

const mid = points => points[Math.floor(points.length/2)];
export function usePlanInk(map,open,country,record,side) {
  const picking=useWarRoom(r=>r.tool==="muster");
  const [sites,setSites]=useState(null);
  useEffect(()=>{
    if (!map || !open || !picking || !country) return;
    let live=true;
    warRoomChart().then(chart=>{
      if(!live || !chart?.landingMap) return;
      const rows=chart.homeShapes(country).flat();
      const cities=chart.landingMap.cities.filter(c=>Number.isFinite(c.lng)&&Number.isFinite(c.lat)&&chart.holds(country,c.lng,c.lat));
      setSites({rows,cities});
      if(!record && rows.length) {
        const lng=map.getCenter().lng, box=[Infinity,Infinity,-Infinity,-Infinity];
        for(const row of rows)for(const [x,y] of row){
          const u=unwrapLng(x,lng);
          box[0]=Math.min(box[0],u);box[2]=Math.max(box[2],u);
          box[1]=Math.min(box[1],y);box[3]=Math.max(box[3],y);
        }
        if(box[2]-box[0]<180)map.fitBounds(box,{duration:520,padding:{left:60,right:Math.min(530,map.getContainer().clientWidth*.35),top:100,bottom:120},maxZoom:8});
      }
    }).catch(()=>{});
    return ()=>{live=false;setSites(null);};
  },[picking,country,map,open,record]);
  const planner = useWarRoom(r=>r.tool==="armyPlan" ? r.planTool : null);
  const draft = useWarRoom(r=>r.planPreview);
  useEffect(()=>{
    if(!map || !open || !draft?.plan) return;
    const {clientWidth:w,clientHeight:h}=map.getContainer();
    // Keep an attack review near the target even if the automatic front
    // spans the whole theatre. The assigned line is still drawn in full.
    const {way,attack}=draft.plan;
    const points=attack ? [...attackConnector(way,attack.way),...attack.way] : way;
    if(points.length<2) return;
    const lng=map.getCenter().lng;
    const xs=points.map(p=>unwrapLng(p[0],lng)),ys=points.map(p=>p[1]);
    const padding={top:100,bottom:Math.min(255,h*.27),left:64,right:Math.min(540,w*.4)};
    const bounds=[[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]];
    const camera=map.cameraForBounds(bounds,{padding,maxZoom:map.getZoom()});
    if(camera && bounds.some(p=>{const a=map.project(p);return a.x<40||a.x>w-padding.right||a.y<h*.08||a.y>h-padding.bottom;})) map.easeTo({...camera,duration:450});
  },[map,open,draft]);
  const sea = useWarRoom(r=>r.landingPreview);
  const muster = useWarRoom(r=>r.musterPoint);
  const show = useWarRoom(r=>r.showOrders && !r.aircraft && !r.supply && !r.fleets && !r.rehearsalShade);
  const focus = useWarRoom(r=>r.highlight);
  useEffect(()=>{
    if (!map || !open) return;
    const plans = record && show && side>=0 ? armyPlansOf(record,side,country) : [];
    const proposal = draft?.op.battlefield === record?.name ? draft?.plan : null;
    const layers = armyPlanLayers(plans,proposal);
    const area = planner && record && side>=0 ? armyPlanArea(record,side,planner.kind) : [];
    if (!plans.length && !proposal && !muster && !sites && !sea?.length && !planner) return;
    const el = document.createElement("canvas");
    el.dataset.efArmyInk = "";
    if (sites) el.dataset.efTrainingRows=String(sites.rows.length);
    if (planner) el.dataset.efPlanArea=String(area.length);
    Object.assign(el.style,{position:"absolute",inset:"0",pointerEvents:"none",zIndex:2});
    const host = map.getContainer();
    host.appendChild(el);
    const ctx = el.getContext("2d");
    function paint(){
      const w=host.clientWidth,h=host.clientHeight,scale=Math.min(window.devicePixelRatio || 1,2);
      if (el.width!==Math.round(w*scale) || el.height!==Math.round(h*scale)) {
        el.width=Math.round(w*scale); el.height=Math.round(h*scale);
        el.style.width=w+"px"; el.style.height=h+"px";
      }
      ctx.setTransform(scale,0,0,scale,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.lineJoin="round"; ctx.lineCap="round";
      const dark="#0b1c21",centre=map.getCenter().lng;
      const project=([x,y])=>map.project([unwrapLng(x,centre),y]);
      function line(path,color,size,dash=[]){
        ctx.setLineDash(dash);
        ctx.strokeStyle=dark;ctx.lineWidth=size+2.6;ctx.stroke(path);
        ctx.strokeStyle=color;ctx.lineWidth=size;ctx.stroke(path);
        ctx.setLineDash([]);
      }
      ctx.font="bold 11px Montserrat, sans-serif";
      function badge({x,y,half=9},color,text) {
        ctx.fillStyle=dark;ctx.beginPath();ctx.roundRect(x-half,y-9,half*2,18,9);ctx.fill();
        ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.stroke();
        ctx.fillStyle=color;ctx.textAlign="center";ctx.textBaseline="middle";
        ctx.fillText(text,x,y+.5);
      }
      function draw(points,color,width,dash,arrow=false,ticks=false){
        if(!points.length) return;
        const path = new Path2D(),teeth=new Path2D();
        path.moveTo(points[0].x,points[0].y);
        let gap=9;
        for (let i=1;i<points.length;i++){
          const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
          path.lineTo(b.x,b.y);
          if (!ticks || !len) continue;
          for (;gap<len;gap+=19){
            const x=a.x+dx*gap/len,y=a.y+dy*gap/len;
            teeth.moveTo(x-dy*3/len,y+dx*3/len);teeth.lineTo(x+dy*3/len,y-dx*3/len);
          }
          gap-=len;
        }
        if(ticks) line(teeth,color,1.35);
        line(path,color,width,dash);
        if(arrow && points.length>1){
          const end=points.at(-1),start=points.findLast(p=>Math.hypot(p.x-end.x,p.y-end.y)>6);
          if(!start) return;
          ctx.save();ctx.translate(end.x,end.y);ctx.rotate(Math.atan2(end.y-start.y,end.x-start.x));
          ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(3,0);ctx.lineTo(-11,-6);ctx.lineTo(-8,0);ctx.lineTo(-11,6);ctx.closePath();
          ctx.lineWidth=1.5;ctx.strokeStyle=dark;ctx.stroke();ctx.fill();ctx.restore();
        }
      }
      // Several attacks can leave the same point on the border. Put each
      // number on its own arrow and draw the badges above all the lines.
      const badges=[];
      const counters=warCounterHits(map,record?.name);
      function army({plan,preview,label,connector:join}){
        const points=plan.way.map(project);
        const connector=join.map(project);
        const base=connector[0] ?? mid(points);
        if (!base) return;
        const color=preview?"#ffdb7f":warArmyColor(plan.command);
        ctx.globalAlpha=preview?1:plan.suspended ? .48 : focus>=0 && focus!==plan.command ? .55 : .95;
        draw(points,color,3,plan.kind==="fallback"?[8,5]:[],false,true);
        if (plan.attack?.way?.length){
          const end=plan.attack.way.map(project);
          const narrow=plan.attack.kind==="spearhead";
          draw(connector,color,narrow?2.5:5,plan.executing?[]:[7,6],true);
          draw(end,color,narrow?2:4,[7,4]);
        }
        const half=Math.ceil(ctx.measureText(label).width/2)+5;
        const pos=armyBadgePosition(base,connector[1],half,badges,counters);
        badges.push({...pos,color,label,alpha:ctx.globalAlpha});
        ctx.globalAlpha=1;
      }
      if(area.length) {
        const border=planner.kind==="front", region=new Path2D();
        for(const row of area){
          if(!row.length) continue;
          const start=project(row[0]);region.moveTo(start.x,start.y);
          for(let i=1;i<row.length;i++){
            const p=project(row[i]);region.lineTo(p.x,p.y);
          }
          if(!border) region.closePath();
        }
        ctx.save();
        if (border) {
          ctx.globalAlpha=.9;
          line(region,"#88ebce",4);
        } else {
          ctx.fillStyle="rgba(88,209,187,.23)";
          ctx.fill(region,"evenodd");
          // Adjacent near and far polygons share artificial grid edges.
          // Stroke only the outside of the union, preserving coastlines and holes.
          const outside=new Path2D(region);
          outside.rect(0,0,w,h);
          ctx.clip(outside,"evenodd");
          ctx.globalAlpha=.8;
          line(region,"#88ebce",3.3,[7,4]);
        }
        ctx.restore();
      }
      if(sites && picking){
        const shade=new Path2D();
        for(const ring of sites.rows){
          if(!ring.length) continue;
          const start=project(ring[0]);shade.moveTo(start.x,start.y);
          for(let i=1;i<ring.length;i++){const p=project(ring[i]);shade.lineTo(p.x,p.y);}
          shade.closePath();
        }
        ctx.fillStyle="rgba(76,215,164,.42)";ctx.fill(shade,"evenodd");
        ctx.strokeStyle="#96e2bf";ctx.lineWidth=1.5;ctx.stroke(shade);
        ctx.strokeStyle="#baffdd";ctx.lineWidth=1.6;
        for(const c of sites.cities.slice(0,120)){
          const p=project([c.lng,c.lat]);ctx.beginPath();ctx.arc(p.x,p.y,5,0,Math.PI*2);ctx.stroke();
        }
      }
      for(const layer of layers) army(layer);
      for(const b of badges) {
        ctx.globalAlpha=b.alpha;
        badge(b,b.color,b.label);
      }
      ctx.globalAlpha=1;
      if(sea?.length) draw(sea.map(project),"#79d7ff",3,[6,5],true);
      if(muster) badge(project(muster),"#ffdb7f","+");
    }
    map.on("move",paint);map.on("moveend",paint);map.on("resize",paint);paint();
    return ()=>{map.off("move",paint);map.off("moveend",paint);map.off("resize",paint);el.remove();};
  },[map,open,country,record,side,draft,sea,muster,focus,show,sites,picking,planner]);
}
