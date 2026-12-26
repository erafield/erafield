import clip from "polygon-clipping";
import {shapes,vectorDesign} from "../../../server/flagDesign.js";
import {paths,worldPoint,pathShape,pointsBox,corners,round,clamp,localPoint} from "./flagVector.js";
import {layerId} from "./flagTemplates.js";

export const canCut=l=>shapes.includes(l.type)||l.type==="path"&&l.closed;
export const bounds=list=>pointsBox(list.flatMap(corners));
export const selection=(layers,l)=>layers.filter(x=>!x.locked&&!x.hidden&&(x.id===l.id||l.group&&l.group===x.group)).map(x=>x.id);
export const arrange=(layers,ids,dir)=>{
 const on=l=>ids.includes(l.id);
 if(dir==="Front")return [...layers.filter(l=>!on(l)),...layers.filter(on)];
 if(dir==="Back")return [...layers.filter(on),...layers.filter(l=>!on(l))];
 const result=dir==="Raise"?[...layers].reverse():[...layers];
 for(let i=1;i<result.length;i++)if(on(result[i])&&!on(result[i-1]))[result[i-1],result[i]]=[result[i],result[i-1]];
 return dir==="Raise"?result.reverse():result;
};
export function cleanLayers(layers){
 const keep=new Set(layers.map(l=>l.id));
 return layers.map(l=>l.clip&&!keep.has(l.clip)?{...l,clip:null}:l);
}
export function copies(objects,dx,dy,mirror=false){
 const ids=new Map(objects.map(l=>[l.id,layerId()])),groups=new Map(),b=bounds(objects);
 return objects.map(l=>{
  if(l.group&&!groups.has(l.group))groups.set(l.group,layerId());
  return {...l,id:ids.get(l.id),x:(mirror?2*b.x-l.x:l.x)+dx,y:l.y+dy,flipX:mirror?!l.flipX:l.flipX,
   angle:mirror?-l.angle:l.angle,clip:ids.get(l.clip)||null,group:groups.get(l.group)||null};
 });
}
export function combineLayers(selected,op){
 const operands=selected.map(l=>{
  if(!canCut(l)||l.clip)throw Error("Choose unmasked, closed shapes.");
  // Sample the same path commands as the SVG renderer, including rounded edges.
  const rings=paths(l).map(d=>{
   const node=document.createElementNS("http://www.w3.org/2000/svg","path");
   node.setAttribute("d",d);
   const length=node.getTotalLength(),count=Math.min(1200,Math.ceil(length*2));
   if(!count)throw Error("Empty path.");
   const points=Array.from({length:count},(_,i)=>{
    const p=node.getPointAtLength(i*length/count);
    return worldPoint(l,[p.x,p.y]).map(round);
   });
   return [[...points,points[0]]];
  });
  return clip.xor(...rings);
 });
 const polygons=clip[op](...operands);
 if(!polygons.length)throw Error("This operation would leave an empty shape.");
 return {...pathShape(polygons.flat().map(r=>r.slice(0,-1)),true),name:op,id:layerId(),fill:selected[0].fill};
}
export function moveLayers(layers,ids,delta){
 return layers.map(l=>ids.includes(l.id)&&!l.locked?{...l,...(typeof delta==="function"?delta(l):delta)}:l);
}
export function transformDrag(d,p,shift,snap,grid,width){
 const {start,items,ids,kind,box,primary}=d;
 const dx=p[0]-start[0],dy=p[1]-start[1],guides=[];
 let apply;
 if(kind==="move"){
  function adjust(k,amount,b,size,limit){
   const lines=[0,limit/2,limit];
   for(const l of items)if(!l.hidden&&!ids.includes(l.id)){
    const a=bounds([l]),n=k?a.y:a.x,r=(k?a.h:a.w)/2;
    lines.push(n-r,n,n+r);
   }
   let best=6,goal;
   for(const edge of [b,b-size/2,b+size/2]){
    const target=edge+amount;
    for(const v of grid?[...lines,Math.round(target/25)*25]:lines){
     if(Math.abs(v-target)<Math.abs(best)){best=v-target;goal=v;}
    }
   }
   if(snap&&goal!==undefined){guides.push([k,goal]);return amount+best;}
   return amount;
  }
  const x=adjust(0,dx,box.x,box.w,width),y=adjust(1,dy,box.y,box.h,600);
  apply=l=>({x:round(l.x+(shift&&Math.abs(dx)<Math.abs(dy)?0:x)),y:round(l.y+(shift&&Math.abs(dx)>=Math.abs(dy)?0:y))});
 }else if(kind==="turn"){
  const angle=v=>Math.atan2(v[1]-box.y,v[0]-box.x)*180/Math.PI;
  let a=angle(p)-angle(start);if(shift||snap)a=Math.round((a+primary.angle)/15)*15-primary.angle;
  const c=Math.cos(a*Math.PI/180),s=Math.sin(a*Math.PI/180);
  apply=l=>({angle:round((l.angle+a)%360),x:box.x+(l.x-box.x)*c-(l.y-box.y)*s,y:box.y+(l.x-box.x)*s+(l.y-box.y)*c});
 }else if(kind==="node"){
  const [x,y]=localPoint(primary,p);
  const target=[50+x*100/primary.w,50+y*100/primary.h].map(v=>round(clamp(v,-2000,2000)));
  const rings=structuredClone(primary.rings),node=rings[d.ring][d.index];
  if(d.control===0)for(let i=2;i<node.length;i++)node[i]+=target[i%2]-node[i%2];
  node.splice(d.control,2,...target);
  apply=()=>({rings});
 }else{
  const [sx,sy]=kind.split(",").map(Number);
  const frame=ids.length===1?{...primary,flipX:false,flipY:false}:{...box,angle:0};
  const [x,y]=localPoint(frame,p),[x0,y0]=localPoint(frame,start);
  let w=clamp(frame.w+sx*(x-x0),2,9600),h=clamp(frame.h+sy*(y-y0),2,9600);
  if(shift||ids.length>1){
   const factor=sx?w/frame.w:h/frame.h;w=frame.w*factor;h=frame.h*factor;
  }
  const [cx,cy]=worldPoint(frame,[50+sx*50*(w/frame.w-1),50+sy*50*(h/frame.h-1)]);
  apply=l=>({x:cx+(l.x-frame.x)*w/frame.w,y:cy+(l.y-frame.y)*h/frame.h,w:l.w*w/frame.w,h:l.h*h/frame.h});
 }
 return {layers:moveLayers(items,ids,apply),guides};
}

export function storedProject(name,design){
 const clean=vectorDesign(design);
 return {name:String(name).slice(0,80),design:clean};
}
