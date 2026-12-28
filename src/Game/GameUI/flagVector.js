import {vectorDesign,boardWidth} from "../../../server/flagDesign.js";
import {artwork} from "./flagDevices.js";

export const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
export const round=n=>Math.round(n*1000)/1000;
const radians=a=>a*Math.PI/180;
function rotate(x,y,a){
  const c=Math.cos(radians(a)),s=Math.sin(radians(a));
  return [x*c-y*s,x*s+y*c];
}
export function localPoint(l,[x,y]){
  const [u,v]=rotate(x-l.x,y-l.y,-l.angle);
  return [u*(l.flipX?-1:1),v*(l.flipY?-1:1)];
}
export function worldPoint(l,[x,y]){
  const [u,v]=rotate((x/100-.5)*l.w*(l.flipX?-1:1),(y/100-.5)*l.h*(l.flipY?-1:1),l.angle);
  return [l.x+u,l.y+v];
}
export const pointsBox=points=>{
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),left=Math.min(...xs),top=Math.min(...ys);
 const w=Math.max(.1,Math.max(...xs)-left),h=Math.max(.1,Math.max(...ys)-top);
 return {x:left+w/2,y:top+h/2,w,h};
};
export const corners=l=>[[0,0],[100,0],[100,100],[0,100]].map(p=>worldPoint(l,p));
export function pathShape(rings,closed){
 const box=pointsBox(rings.flatMap(r=>r.flatMap(p=>p.length===6?[p,p.slice(2),p.slice(4)]:[p])));
 return {...box,type:"path",closed,rings:rings.map(r=>r.map(p=>p.map((n,i)=>round(50+100*(n-(i%2?box.y:box.x))/(i%2?box.h:box.w)))))};
}
const esc=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export const paintsOf=device=>[...new Set(artwork[device].match(/#[a-f0-9]{6}\b/gi)?.map(c=>c.toLowerCase()))];
const rosette=(sides,inner=1,angle=-90)=>Array.from({length:inner===1?sides:2*sides},(_,i)=>{
 const a=radians(angle+i*360/(inner===1?sides:2*sides)),r=i%2?inner*50:50;
 return [50+r*Math.cos(a),50+r*Math.sin(a)];
});
function shapeD(type,radius){
 const k=radius;
 const circle=(r=50)=>"M50 "+(50-r)+"a"+r+" "+r+" 0 1 1 0 "+2*r+"a"+r+" "+r+" 0 1 1 0 "+(-2*r)+"Z";
 switch(type){
  case "rectangle":return "M"+k+" 0 H"+(100-k)+" Q100 0 100 "+k+" V"+(100-k)+" Q100 100 "+(100-k)+" 100 H"+k+" Q0 100 0 "+(100-k)+" V"+k+" Q0 0 "+k+" 0Z";
  case "ellipse":return circle();
  case "ring":return circle()+circle(33);
  case "wheel":return circle()+circle(40)+circle(10);
  case "triangle":return "M50 0L100 100H0Z";
  case "diamond":return "M50 0L100 50L50 100L0 50Z";
  case "heart":return "M50 100C40 84 0 62 0 30C0 0 32 -10 50 14C68 -10 100 0 100 30C100 62 60 84 50 100Z";
  case "cross":return "M36 0H64V36H100V64H64V100H36V64H0V36H36Z";
  case "chevron":return "M0 0H35L100 50L35 100H0L65 50Z";
  case "crescent":return "M85 10A50 50 0 1 0 85 90A41 41 0 1 1 85 10Z";
  case "shield":return "M0 0H100V36Q100 80 50 100Q0 80 0 36Z";
  case "bolt":return "M58 0H88L58 42H95L18 100L40 55H5Z";
  case "arrow":return "M0 35H55V0L100 50L55 100V65H0Z";
  case "maple":return "M50 0L62 22L74 16L68 45L83 31L85 42L100 40L93 59L99 63L69 81L72 88L53 85L53 100H47V85L28 88L31 81L1 63L7 59L0 40L15 42L17 31L32 45L26 16L38 22Z";
  default:{
   const [count,depth,angle]=({star:[5,.382],pentagon:[5],hexagon:[6],octagon:[8,1,22.5],flower:[8,.52],sunburst:[16,.66]})[type];
   return "M"+rosette(count,depth,angle).map(p=>p.map(round).join(" ")).join("L")+"Z";
  }
 }
}
export function paths(l){
 if(l.type!=="path")return shapeD(l.type,l.radius).split(/(?=M)/);
 return l.rings.map(r=>{
  let d="M"+r[0].slice(0,2).join(" ");
  for(let i=1;i<r.length+(l.closed?1:0);i++){
   const a=r[i-1],b=r[i%r.length];
   if(a.length===6||b.length===6)d+="C"+[...(a.length===6?a.slice(4):a),...(b.length===6?b.slice(2,4):b),...b.slice(0,2)].join(" ");
   else d+="L"+b.join(" ");
  }
  return d+(l.closed?"Z":"");
 });
}
const matrix=l=>"translate("+l.x+" "+l.y+") rotate("+l.angle+") scale("+(l.flipX?-1:1)+" "+(l.flipY?-1:1)+") translate("+(-l.w/2)+" "+(-l.h/2)+")";
const unit=l=>"scale("+l.w/100+" "+l.h/100+")";
const maskPath=l=>'<path transform="'+matrix(l)+' '+unit(l)+'" clip-rule="evenodd" d="'+paths(l).join("")+'"/>';
function layerContent(l,key,defs){
 let fill=l.fill;
 if(l.gradient){
  defs.push('<linearGradient id="g'+key+'" x2="100%" y2="100%"><stop stop-color="'+fill+'"/><stop offset="1" stop-color="'+l.gradient+'"/></linearGradient>');
  fill='url(#g'+key+')';
 }
 const style=' fill="'+(l.outlineOnly?'none':fill)+'" stroke="'+(l.sw?l.stroke:'none')+'" stroke-width="'+l.sw+'" stroke-linejoin="round"';
 if(l.type==="image"||l.type==="device"){
  const href=l.type==="image"?l.png:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(artwork[l.device].replace(/#[a-f0-9]{6}\b/gi,c=>l.paints[c.toLowerCase()]||c));
  return '<image href="'+href+'" width="'+l.w+'" height="'+l.h+'" preserveAspectRatio="none"/>';
 }
 if(l.type==="symbol")return '<g color="'+l.fill+'" transform="translate('+l.w/2+' '+l.h/2+') scale('+l.w/(l.symbol==="stripe"?960:240)+' '+l.h/(l.symbol==="stripe"?50:240)+')"><use href="#'+l.symbol+'"/></g>';
 if(l.type==="text"){
  const y=l.h*(.80+l.bend/250);
  defs.push('<path id="t'+key+'" d="M0 '+y+'Q'+l.w/2+' '+(y-l.h*l.bend/65)+' '+l.w+' '+y+'"/>');
  return '<text'+style+' font-family="'+l.font+'" font-size="'+l.h*.82+'" font-weight="700"><textPath href="#t'+key+'" textLength="'+l.w+'" lengthAdjust="spacingAndGlyphs">'+esc(l.text)+'</textPath></text>';
 }
 return '<path transform="'+unit(l)+'" d="'+paths(l).join("")+'" fill-rule="evenodd" vector-effect="non-scaling-stroke"'+style+'/>';
}
// Rendering and export share the same bounded, validated primitives. No raw imported XML.
export function vectorSvg(input,symbols,editor=false){
 const {ratio,layers}=vectorDesign(input),w=boardWidth(ratio);
 const defs=[layers.some(l=>l.type==="symbol")?symbols:""];
 const body=layers.map((l,i)=>{
  if(l.hidden)return "";
  const key=(editor?"stage":"art")+i;
  if(l.clip)defs.push('<clipPath id="m'+key+'">'+maskPath(layers.find(x=>x.id===l.clip))+'</clipPath>');
  return '<g'+(editor?' data-layer="'+l.id+'"':'')+(l.clip?' clip-path="url(#m'+key+')"':'')+' opacity="'+l.opacity/100+'"><g transform="'+matrix(l)+'">'+layerContent(l,key,defs)+'</g></g>';
 }).join("");
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="600" viewBox="0 0 '+w+' 600"><defs>'+defs.join("")+'</defs>'+body+'</svg>';
}
