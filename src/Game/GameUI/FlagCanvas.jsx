import React,{useLayoutEffect,useRef,useState} from "react";
import {editorDrawing} from "./flagArt.js";
import {bounds,selection,transformDrag} from "./flagOperations.js";
import {worldPoint,clamp,round} from "./flagVector.js";
import {boardWidth} from "../../../server/flagDesign.js";
export default function FlagCanvas({design,ids,select,tool,choose,view,zoom,pan,change,finish,draw,pen,setPen,space}){
 const {layers,ratio}=design,w=boardWidth(ratio),{scale,x,y,snap,grid,rulers}=view;
 const stage=useRef(),drag=useRef(),[lines,guide]=useState([]),[marquee,frame]=useState(null);
 const drawing=useRef();
 useLayoutEffect(()=>{drawing.current.replaceChildren(editorDrawing(design));},[design]);
 const chosen=layers.filter(l=>ids.includes(l.id)&&!l.locked&&!l.hidden),primary=chosen.at(-1);
 const box=chosen.length===1?primary:chosen.length?{...bounds(chosen),angle:0}:null;
 const unit=Math.max(w/900,1)/scale;
 const point=e=>{
  const r=stage.current.getBoundingClientRect();
  return [(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*600/r.height].map(v=>round(clamp(v,-6000,6000)));
 };
 function begin(e){
  if(e.button===2||drag.current)return;
  e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);
  const p=point(e),t=e.target.dataset;
  const start=(kind,extra={})=>{drag.current={kind,start:p,design,items:layers,ids,primary,box,pointer:e.pointerId,...extra};};
  if(space.current||e.button===1||tool==="Pan")return start("pan",{x:e.clientX-x,y:e.clientY-y});
  if(tool==="Pen"){
   if(pen.length>2&&Math.hypot(pen[0][0]-p[0],pen[0][1]-p[1])<10*unit)return draw(pen,true);
   const points=[...pen,p];setPen(points);return start("pen",{points});
  }
  if(tool==="Pencil")return start("free",{points:[p]});
  if(t.node)return start("node",{ring:+t.ring,index:+t.node,control:+t.control});
  if(t.drag)return start(t.drag);
  const target=document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest("[data-layer]"))
    .find(el=>el&&stage.current.contains(el)&&layers.some(l=>l.id===el.dataset.layer&&!l.locked));
  const l=target&&layers.find(a=>a.id===target.dataset.layer);
  if(!l){if(!e.shiftKey)select([]);return start("marquee",{ids:e.shiftKey?ids:[]});}
  const batch=e.altKey?[l.id]:selection(layers,l);
  const next=e.shiftKey?(ids.includes(l.id)?ids.filter(k=>!batch.includes(k)):[...new Set([...ids,...batch])]):
    ids.includes(l.id)&&!e.altKey?ids:batch;
  select(next);
  if(next.length&&next.includes(l.id))start("move",{ids:next,box:bounds(layers.filter(a=>next.includes(a.id)))});
 }
 function move(e){
  const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
  const p=point(e);
  if(d.kind==="pan")return pan(e.clientX-d.x,e.clientY-d.y);
  if(d.kind==="marquee")return frame([Math.min(p[0],d.start[0]),Math.min(p[1],d.start[1]),Math.abs(p[0]-d.start[0]),Math.abs(p[1]-d.start[1])]);
  if(d.kind==="pen"){
   const [a,b]=d.start;
   const node=[a,b,2*a-p[0],2*b-p[1],...p];
   setPen([...d.points.slice(0,-1),node]);return;
  }
  if(d.kind==="free"){
   const last=d.points.at(-1);
   if(d.points.length<2000&&Math.hypot(p[0]-last[0],p[1]-last[1])>=2*unit){d.points.push(p);setPen([...d.points]);}return;
  }
  const v=transformDrag(d,p,e.shiftKey,snap&&!e.altKey,grid,w);
  guide(v.guides);change(v.layers);
 }
 function end(e,cancel=false){
  const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
  drag.current=null;guide([]);frame(null);
  if(d.kind==="free"){if(!cancel&&d.points.length>1)draw(d.points,false);else setPen([]);}
  else if(d.kind==="marquee"&&marquee&&!cancel){
   const [a,b,c,h]=marquee;
   select([...new Set([...d.ids,...layers.filter(l=>!l.hidden&&!l.locked&&l.x>=a&&l.x<=a+c&&l.y>=b&&l.y<=b+h).map(l=>l.id)])]);
  }else if(!["pan","pen","marquee"].includes(d.kind))finish(d.design,cancel);
 }
 const ticks=size=>Array.from({length:Math.floor(size/100)+1},(_,i)=>i*100);
 return <div className="fv-canvas" tabIndex={0} aria-label="Flag canvas" data-tool={tool}
  onPointerDown={begin} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)}
  onLostPointerCapture={e=>end(e,true)} onWheel={e=>{if(e.ctrlKey||e.altKey)zoom(scale*(e.deltaY>0?.85:1.15));}}>
  <div className="fv-sheet" ref={stage} style={{width:"min(86cqw, "+(74*w/600)+"cqh)",aspectRatio:w/600,transform:"translate("+x+"px,"+y+"px) scale("+scale+")"}}>
   <div className="fv-drawing" ref={drawing}/>
   <svg className="fv-overlay" viewBox={"0 0 "+w+" 600"} strokeWidth={unit*1.6} stroke="#85def2" fill="none">
    {grid&&<><defs><pattern id="fv-grid" width="25" height="25" patternUnits="userSpaceOnUse"><path d="M25 0H0V25" stroke="#99aab6" strokeWidth={unit}/></pattern></defs><rect width={w} height="600" fill="url(#fv-grid)"/></>}
    {rulers&&<g fontSize={13*unit} stroke="none" fill="#b5cac9">{ticks(w).map(n=><text key={n} x={n} y={-13*unit}>{n}</text>)}{ticks(600).map(n=><text key={n} x={-10*unit} y={n} textAnchor="end">{n}</text>)}</g>}
    {lines.map(([k,a])=><path key={k} d={k?"M0 "+a+"H"+w:"M"+a+" 0V600"} stroke="#ffce72"/>)}
    {marquee&&<rect x={marquee[0]} y={marquee[1]} width={marquee[2]} height={marquee[3]} fill="#83ddee33"/>}
    {pen.length>0&&<><polyline points={pen.map(p=>p.slice(0,2).join(",")).join(" ")}/>{pen.map(([a,b],i)=><circle key={i} cx={a} cy={b} r={unit*3} fill="#fff"/>)}</>}
    {box&&tool==="Select"&&<g transform={"translate("+box.x+" "+box.y+") rotate("+box.angle+")"}>
     <rect x={-box.w/2} y={-box.h/2} width={box.w} height={box.h}/>
     <path d={"M0 "+(-box.h/2)+"v"+(-34*unit)}/>
     <circle data-drag="turn" cy={-box.h/2-34*unit} r={7*unit} fill="white"/>
     {[[1,1],[-1,-1],[-1,1],[1,-1],[0,1],[0,-1],[1,0],[-1,0]].map(([a,b])=>
       <rect key={a+","+b} data-drag={a+","+b} x={a*box.w/2-5*unit} y={b*box.h/2-5*unit} width={10*unit} height={10*unit} fill="#fff"/>)}
    </g>}
    {tool==="Nodes"&&chosen.length===1&&primary.type==="path"&&primary.rings.map((ring,j)=>ring.map((p,i)=>{
     const [a,b]=worldPoint(primary,p);
     return <g key={j+"-"+i}>{(p.length===6?[2,4,0]:[0]).map(k=>{
      const [u,v]=worldPoint(primary,p.slice(k));
      return <g key={k}>{k>0&&<path d={"M"+a+" "+b+"L"+u+" "+v}/>}<circle data-node={i} data-ring={j} data-control={k} cx={u} cy={v} r={unit*(k?4:6)} fill={k?"#f9ce70":"#fff"}/></g>;
     })}</g>;
    }))}
   </svg>
  </div>
 </div>;
}
