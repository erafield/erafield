import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React,{useEffect,useRef,useState} from "react";
import {vectorDesign,boardWidth,ratios,emblems,shapes,fonts} from "../../../server/flagDesign.js";
import {templates,starters,layerId,makeLayer} from "./flagTemplates.js";
import {previewFlag} from "./flagArt.js";
import {bounds,cleanLayers,selection,arrange,copies,moveLayers,combineLayers,canCut,storedProject} from "./flagOperations.js";
import {round,clamp,pathShape,paintsOf} from "./flagVector.js";
import {FLAG_ACCEPT,fileToFlagDataUrl} from "../../Editor/flagImage.js";
import FlagCanvas from "./FlagCanvas.jsx";
import "./flagWorkspace.css";

const presets=["#ffffff","#13191d","#ba1f36","#ff542b","#f4bf35","#ffe08a","#13894f","#074536","#008c98","#81cced","#1062ac","#162b5a","#8a53b5","#793243","#767c7b","#d8d5be"];
const readLocal=(k,otherwise)=>{try{return JSON.parse(localStorage.getItem("flag-studio-"+k))??otherwise;}catch{return otherwise;}};
const saveLocal=(k,v)=>{try{localStorage.setItem("flag-studio-"+k,JSON.stringify(v));return true;}catch{return false;}};
export function resumeDesign(){
 try{const row=readLocal("draft",null);return storedProject(row.name,row.design);}catch{return null;}
}
const title=t=>t[0].toUpperCase()+t.slice(1);
function NumberBox({name,value,onChange,min=-12000,max=12000}){
 return <label>{name}<input key={name+value} type="number" step="any" min={min} max={max} defaultValue={round(value)}
  onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}
  onBlur={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n))onChange(clamp(n,min,max));else e.target.value=round(value);}}/></label>;
}
const menu=(choices,fn,disabled=false)=>choices.map(name=><button type="button" key={name} onClick={()=>fn(name)} disabled={disabled}>{name}</button>);
const colourLabel=(name,value,apply)=><label>{name}<ColorPicker aria-label={name} value={value} onChange={apply}/></label>;

export default function FlagWorkspace({draft,setDraft,onSave,onUse,onCancel,busy,exports}){
 const {design,name}=draft,{ratio,layers}=design,width=boardWidth(ratio);
 const [ids,setIds]=useState([]),[tool,setTool]=useState("Select"),[tab,setTab]=useState("Start"),[pen,setPen]=useState([]);
 const [error,warn]=useState(""),[status,info]=useState(""),[palette,setPalette]=useState(()=>readLocal("palette",[]));
 const [view,setView]=useState({scale:1,x:0,y:0,snap:true,rulers:false,grid:false});
 const [repeat,count]=useState(5),[custom,setCustom]=useState(ratio),[ink,tint]=useState("#d5aa55");
 const undo=useRef([]),redo=useRef([]),clipboard=useRef([]),space=useRef(false),image=useRef(),container=useRef(),last=useRef();
 const active=layers.filter(l=>ids.includes(l.id)&&!l.locked&&!l.hidden),selected=active.map(l=>l.id),l=active.at(-1),one=active.length===1;
 const select=a=>{setIds(a);warn("");};
 function choose(t){setTool(t);setPen([]);warn("");}
 function record(old,tag){
  const time=Date.now();
  if(!tag||last.current?.tag!==tag||time-last.current.time>550){
   undo.current.push(old);if(undo.current.length>60)undo.current.shift();
  }
  last.current={tag,time};redo.current=[];
 }
 function commit(input,next=selected,newRatio=ratio,tag){
  try{
   const clean=vectorDesign({ratio:newRatio,layers:cleanLayers(input)});
   record(design,tag);setDraft({...draft,design:clean});select(next);
  }catch{warn("Could not apply this edit. Check the dimensions, mask or project size (160 layers maximum).");}
 }
 function step(from,to){
  if(!from.current.length)return;
  to.current.push(design);last.current=null;
  const previous=from.current.pop();
  setDraft({...draft,design:previous});setCustom(previous.ratio);select([]);choose("Select");
 }
 function update(delta,tag){if(l)commit(moveLayers(layers,selected,delta),selected,ratio,tag&&tag+selected.join(","));}
 function toggle(id,key){commit(layers.map(a=>a.id===id?{...a,[key]:!a[key]}:a),selected.filter(k=>k!==id));}
 function add(items){
  const batch=items.map(o=>({...o,id:o.id||layerId()}));choose("Select");
  commit([...layers,...batch],batch.map(o=>o.id));
 }
 function remove(){if(l)commit(layers.filter(o=>!selected.includes(o.id)),[]);}
 function paste(items=active,mirror=false){if(items.length)add(copies(items,mirror?bounds(items).w:20,mirror?0:20,mirror));}
 function create(type,props={}){
  const w=type==="text"?400:200,h=type==="text"?86:200;
  add([makeLayer(type,width/2,300,w,h,ink,{name:title(props.symbol||props.device||type),...props})]);
 }
 function pattern(template){
  const items=template.design.layers.map(l=>({...l,id:layerId(),x:l.x*width/900,w:l.w*width/900}));
  commit(items,[]);choose("Select");
 }
 function resize(r){
  if(!/^[1-9]\d{0,2}:[1-9]\d{0,2}$/.test(r)||boardWidth(r)<150||boardWidth(r)>2400){warn("Enter a width to height ratio from 1:4 to 4:1.");return;}
  const factor=boardWidth(r)/width;
  commit(layers.map(a=>({...a,x:a.x*factor,w:a.w*factor})),selected,r);setCustom(r);
 }
 function draw(points,closed){
  if(points.length<2)return;
  add([{...pathShape([points],closed),name:closed?"Polygon":"Stroke",stroke:ink,fill:ink,outlineOnly:!closed,sw:closed?0:6}]);
 }
 function combine(op){
  try{
   const merged=combineLayers(active,op.toLowerCase());
   commit([...layers.filter(a=>!selected.includes(a.id)),merged],[merged.id]);choose("Select");
  }catch(e){warn(e.message.length<90?e.message:"Unable to combine these shapes.");}
 }
 function align(key){
  const b=one?{x:width/2,y:300,w:width,h:600}:bounds(active);
  update(a=>{
   const box=bounds([a]);
   return ({Left:{x:b.x-(b.w-box.w)/2},Centre:{x:b.x},Right:{x:b.x+(b.w-box.w)/2},
    Top:{y:b.y-(b.h-box.h)/2},Middle:{y:b.y},Bottom:{y:b.y+(b.h-box.h)/2}})[key];
  });
 }
 function repeatShape(mode){
  const box=bounds(active),batch=[];
  for(let i=1;i<repeat;i++){
   const a=360*i/repeat,t=a*Math.PI/180;
   for(const obj of copies(active,0,0)){
    if(mode==="Radial"){
     const u=obj.x-width/2,v=obj.y-300;
     Object.assign(obj,{x:width/2+u*Math.cos(t)-v*Math.sin(t),y:300+u*Math.sin(t)+v*Math.cos(t),angle:(obj.angle+a)%360});
    }else if(mode==="Row")obj.x+=i*(box.w+8);
    else obj.y+=i*(box.h+8);
    batch.push(obj);
   }
  }
  add(batch);
 }
 function colour(c){tint(c);update({fill:c,outlineOnly:false},"fill");}
 async function sample(){
  try{const result=await new window.EyeDropper().open();colour(result.sRGBHex);}catch{}
 }
 async function importLayer(file){
  if(!file)return;
  try{
   if(file.size>8*1024*1024)throw Error();
   const png=await fileToFlagDataUrl(file),img=new Image();img.src=png;await img.decode();
   const w=Math.min(width*.6,350,400*img.width/img.height);
   create("image",{png,w,h:w*img.height/img.width,name:file.name.slice(0,80)});
  }catch{warn("Choose a readable image under 8 MB.");}
 }
 const zoom=scale=>setView(v=>({...v,scale:clamp(scale,.25,6)}));
 useEffect(()=>{
  const clear=()=>{space.current=false;};
  window.addEventListener("blur",clear);window.addEventListener("keyup",clear);
  return()=>{window.removeEventListener("blur",clear);window.removeEventListener("keyup",clear);};
 },[]);
 useEffect(()=>{
  // The modal keeps its own session. Never overwrite the Community draft.
  if(onCancel)return;
  const t=setTimeout(()=>info(saveLocal("draft",draft)?"Draft saved on this device":"Draft not saved. Export a project copy."),450);
  return()=>clearTimeout(t);
 },[draft]);
 function keys(e){
  if(e.target.closest("input,textarea,select,[contenteditable=true]"))return;
  const k=e.key.toLowerCase(),ctrl=e.metaKey||e.ctrlKey;
  if(ctrl&&k==="z")e.shiftKey?step(redo,undo):step(undo,redo);
  else if(ctrl&&k==="y")step(redo,undo);
  else if(ctrl&&k==="d")paste();
  else if(ctrl&&k==="c")clipboard.current=active;
  else if(ctrl&&k==="v")paste(clipboard.current);
  else if(ctrl&&k==="x"){clipboard.current=active;remove();}
  else if(ctrl&&k==="g")update({group:e.shiftKey?null:layerId()});
  else if(ctrl&&k==="a")select(layers.filter(a=>!a.hidden&&!a.locked).map(a=>a.id));
  else if(ctrl&&k==="s"){if(!busy&&name.trim())onSave();}
  else if(k==="delete"||k==="backspace"){if(pen.length)setPen(pen.slice(0,-1));else remove();}
  else if(k==="escape"){choose("Select");select([]);}
  else if(k==="enter"&&pen.length>1)draw(pen,false);
  else if(k===" "&&e.target.tagName!=="BUTTON")space.current=true;
  else if(k==="+"||k==="="||k==="-")zoom(view.scale*(k==="-"?.8:1.25));
  else if(!ctrl&&["v","p","b","h","n"].includes(k))choose(({v:"Select",p:"Pen",b:"Pencil",h:"Pan",n:"Nodes"})[k]);
  else if(k.startsWith("arrow")){
   const n=e.shiftKey?10:1;
   update(a=>({x:a.x+(k==="arrowleft"?-n:k==="arrowright"?n:0),y:a.y+(k==="arrowup"?-n:k==="arrowdown"?n:0)}),"nudge");
  }else return;
  e.preventDefault();e.stopPropagation();
 }
 const icon=(type,props)=>bundledFlagUrl(previewFlag(vectorDesign({ratio:"1:1",layers:[makeLayer(type,300,300,460,460,"#e8c67d",{id:"icon",...props})]})));
 const tools=["Select","Nodes","Pen","Pencil","Pan"];
 return <div className="fv-workspace" ref={container} tabIndex={0} onKeyDown={keys}>
  <header className="fv-bar">
   <input aria-label="Flag name" maxLength={80} value={name} onChange={e=>setDraft({...draft,name:e.target.value})}/>
   <select aria-label="Flag ratio" value={ratio} onChange={e=>resize(e.target.value)}>{[...new Set([ratio,...ratios,"8:5","7:4","10:7","11:8","18:11","3:4"])].map(r=><option key={r}>{r}</option>)}</select>
   <input className="fv-ratio" value={custom} aria-label="Custom ratio" onChange={e=>setCustom(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")resize(custom);}}/>
   <button onClick={()=>resize(custom)}>Resize</button>
   <button disabled={!undo.current.length} onClick={()=>step(undo,redo)}>Undo</button>
   <button disabled={!redo.current.length} onClick={()=>step(redo,undo)}>Redo</button>
   <span className="fv-status">{status}</span>
   {onCancel&&<button type="button" disabled={busy} onClick={onCancel}>Cancel</button>}
   {onUse&&<button disabled={busy} onClick={onUse}>Use flag</button>}
   <button className="fs-primary" disabled={busy||!name.trim()} onClick={onSave}>{onCancel?"Save and use flag":"Save a copy"}</button>
  </header>
  {error&&<p role="alert">{error}</p>}
  <div className="fv-grid">
   <aside>
    <div className="fv-tabs">{["Start","Shapes","Symbols","Text","Import"].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
    {tab==="Start"&&<><h4>Field layouts</h4><small>Replaces all layers. Undo to restore.</small>
     <div className="fv-patterns">{starters.map(t=><button key={t.name} onClick={()=>pattern(t)}><img alt="" src={bundledFlagUrl(previewFlag(t.design))}/>{t.name}</button>)}</div></>}
    {tab==="Shapes"&&<div className="fv-icons">{shapes.map(type=><button key={type} onClick={()=>create(type)}><img alt="" src={icon(type)}/>{title(type)}</button>)}</div>}
    {tab==="Symbols"&&<>
     <h4>Emblems</h4><div className="fv-icons">{emblems.map(symbol=><button key={symbol} onClick={()=>create("symbol",{symbol})}><img alt="" src={icon("symbol",{symbol})}/>{title(symbol)}</button>)}</div>
     <h4>National artwork</h4><div className="fv-patterns">{templates.flatMap(t=>t.design.layers.filter(o=>o.device).map(o=>
       <button key={o.device} onClick={()=>add([{...o,id:layerId(),w:o.w*.55,h:o.h*.55,x:width/2,y:300}])}><img src={bundledFlagUrl(previewFlag({...t.design,layers:[o]}))} alt=""/>{o.name}</button>))}</div></>}
    {tab==="Text"&&<><h4>Lettering</h4><button onClick={()=>create("text",{text:"Your motto",font:fonts[0],bend:0})}>Add text</button><p>Edit the words, typeface and curve in the layer panel.</p></>}
    {tab==="Import"&&<><h4>Image layer</h4><button onClick={()=>image.current.click()}>Import image</button>
      <input hidden ref={image} type="file" accept={FLAG_ACCEPT} onChange={e=>{importLayer(e.target.files?.[0]);e.target.value="";}}/>
      <p>SVG and bitmap files become a single PNG layer. Open a .flag.json project to edit its layers.</p></>}
    <h4>Drawing colour</h4>{colourLabel("New objects",ink,tint)}
    <details><summary>Keyboard shortcuts</summary><p>V select · N nodes · P pen · B pencil · H pan · Space drag · Shift click to select several · Alt drag for free movement · Arrows nudge · Shift for larger steps · Delete removes a layer</p><p>Ctrl with Z undo, Y redo, G group, Shift G ungroup, D duplicate, A select all, C copy, X cut, V paste or S save a copy.</p></details>
   </aside>
   <section className="fv-main">
    <div className="fv-bar">{tools.map(t=><button key={t} aria-pressed={tool===t} onClick={()=>choose(t)}>{t}</button>)}
     {tool==="Pen"&&<>{menu(["Close path","End line"],s=>draw(pen,s==="Close path"),pen.length<2)}</>}
    </div>
    <FlagCanvas {...{design,ids,select,tool,choose,view,zoom,draw,pen,setPen,space}}
      pan={(x,y)=>setView(v=>({...v,x,y}))}
      change={items=>{try{setDraft({...draft,design:vectorDesign({ratio,layers:items})});}catch{warn("Move within the canvas limits.");}}}
      finish={(previous,cancel)=>{
        if(cancel)setDraft({...draft,design:previous});
        else if(design!==previous){record(previous);setIds([...ids]);}
      }}/>
    <div className="fv-bar">
     <button aria-label="Zoom out" onClick={()=>zoom(view.scale*.8)}>-</button>
     <button title="Fit flag" onClick={()=>setView({...view,scale:1,x:0,y:0})}>{Math.round(view.scale*100)}%</button>
     <button aria-label="Zoom in" onClick={()=>zoom(view.scale*1.25)}>+</button>
     {["grid","snap","rulers"].map(k=><button key={k} aria-pressed={view[k]} onClick={()=>setView({...view,[k]:!view[k]})}>{title(k)}</button>)}
    </div>
    <small>{tool==="Pen"?"Click to add points. Drag for curves. Click the first point to close.":tool==="Nodes"?"Select a drawn path, then drag its points and curve handles.":tool==="Select"?"Drag to move or box select. Shift adds to selection or constrains resizing.":tool==="Pencil"?"Draw a freehand line.":"Drag the canvas. Click the zoom percentage to reset."}</small>
   </section>
   <aside>
    <h4>Layers · {layers.length}</h4>
    <div className="fv-layers">{[...layers].reverse().map(o=><div key={o.id} className={selected.includes(o.id)?"fv-on":""}>
     <button aria-label={(o.hidden?"Show ":"Hide ")+o.name} title="Visibility" onClick={()=>toggle(o.id,"hidden")}>{o.hidden?"○":"●"}</button>
     <button aria-pressed={o.locked} title="Lock layer" onClick={()=>toggle(o.id,"locked")}>{o.locked?"Unlock":"Lock"}</button>
     <button className="fv-layer" disabled={o.locked||o.hidden} onClick={e=>{
       const a=e.altKey?[o.id]:selection(layers,o);
       select(e.shiftKey||e.ctrlKey||e.metaKey?selected.includes(o.id)?selected.filter(id=>!a.includes(id)):[...new Set([...selected,...a])]:a);
      }}><i style={{background:o.fill}}/>{o.group?"⇉ ":""}{o.clip?"↳ ":""}{o.name}</button>
     <button aria-label="Select several" disabled={o.hidden||o.locked} onClick={()=>select(selected.includes(o.id)?selected.filter(id=>id!==o.id):[...selected,o.id])}>{selected.includes(o.id)?"✓":"+"}</button>
    </div>)}</div>
    {!l?<p>Select a layer on the canvas or use + to select several.</p>:<>
     <h4>{one?"Properties":selected.length+" layers selected"}</h4>
     {one&&<input aria-label="Layer name" value={l.name} maxLength={80} onChange={e=>update({name:e.target.value},"name")}/>}
     <div className="fv-bar">{menu(["Lower","Raise","Back","Front"],k=>commit(arrange(layers,selected,k)))}
      <button onClick={()=>paste()}>Duplicate</button><button onClick={remove}>Remove</button>
      {active.length>1&&<button onClick={()=>update({group:layerId()})}>Group</button>}
      {active.some(a=>a.group)&&<button onClick={()=>update({group:null})}>Ungroup</button>}
     </div>
     {one&&l.type==="text"&&<>
      <label>Text<input maxLength={240} value={l.text} onChange={e=>update({text:e.target.value},"text")}/></label>
      <label>Typeface<select value={l.font} onChange={e=>update({font:e.target.value})}>{fonts.map(f=><option key={f}>{f}</option>)}</select></label>
      <label>Curve<input type="range" min="-100" max="100" value={l.bend} onChange={e=>update({bend:+e.target.value},"bend")}/></label>
     </>}
     {one&&l.type==="device"?<>
      <h4>Artwork colours</h4>
      <div className="fv-paints">{paintsOf(l.device).map(k=><ColorPicker key={k} aria-label={k} style={{minWidth:0,padding:2}} value={l.paints[k]||k} onChange={hex=>update({paints:{...l.paints,[k]:hex}},"paints")}/>)}</div>
     </>:l.type!=="image"&&<>
      <h4>Fill</h4>
      <div className="fv-swatches">{[...presets,...palette].map((c,i)=><button key={i} style={{background:c}} title={c} aria-label={c} onClick={()=>colour(c)}/>)}</div>
      <div className="fv-bar">
       {colourLabel("Colour",l.fill,colour)}
       {window.EyeDropper&&<button onClick={sample}>Eyedropper</button>}
       <button onClick={()=>{const v=[...new Set([l.fill,...palette])].slice(0,16);setPalette(v);saveLocal("palette",v);}}>Save colour</button>
      </div>
      {l.type!=="symbol"&&<>
       <div className="fv-bar"><button aria-pressed={!!l.gradient} onClick={()=>update({gradient:l.gradient?null:"#ffffff"})}>Gradient</button>
        {l.gradient&&colourLabel("End",l.gradient,gradient=>update({gradient},"gradient"))}
        <button aria-pressed={l.outlineOnly} onClick={()=>update({outlineOnly:!l.outlineOnly,sw:l.sw||3})}>No fill</button>
       </div>
       <div className="fv-bar">
        {colourLabel("Outline",l.stroke,stroke=>update({stroke,sw:l.sw||3},"stroke"))}
        <NumberBox name="Thickness" value={l.sw} min={0} max={100} onChange={sw=>update({sw})}/>
        {l.type==="rectangle"&&<NumberBox name="Corners %" value={l.radius} min={0} max={50} onChange={radius=>update({radius})}/>}
       </div>
      </>}
     </>}
     <label>Opacity · {l.opacity}%<input type="range" min="0" max="100" value={l.opacity} onChange={e=>update({opacity:+e.target.value},"alpha")}/></label>
     {one&&<><h4>Position and size</h4><div className="fv-nums">{[["x","X"],["y","Y"],["w","Width"],["h","Height"],["angle","Angle"]].map(([key,label])=>
       <NumberBox key={key} name={label} value={l[key]} min={key==="angle"?-360:["w","h"].includes(key)?1:-12000} max={key==="angle"?360:12000} onChange={v=>{if(v!==round(l[key]))update({[key]:v});}}/>)}</div></>}
     <h4>Align {one?"to flag":"selection"}</h4><div className="fv-bar">{menu(["Left","Centre","Right","Top","Middle","Bottom"],align)}</div>
     <h4>Transform</h4>
     <div className="fv-bar"><button onClick={()=>update(a=>({flipX:!a.flipX}))}>Flip X</button><button onClick={()=>update(a=>({flipY:!a.flipY}))}>Flip Y</button>
      <button onClick={()=>paste(active,true)}>Mirror copy</button></div>
     <details><summary>Repeat and symmetry</summary><div className="fv-bar"><NumberBox name="Count" min={2} max={32} value={repeat} onChange={n=>count(Math.round(n))}/>{menu(["Row","Column","Radial"],repeatShape)}</div></details>
     {active.length>1&&<><h4>Combine shapes</h4><div className="fv-bar">{menu(["Union","Difference","Intersection","Xor"],combine,!active.every(canCut))}</div></>}
     {one&&<label>Clip to shape<select value={l.clip||""} onChange={e=>update({clip:e.target.value||null})}>
      <option value="">None</option>{layers.filter(a=>a!==l&&!a.clip&&canCut(a)).map((a,i)=><option key={a.id} value={a.id}>{i+1}. {a.name}</option>)}
     </select></label>}
    </>}
   </aside>
  </div>
  <div className="fv-bar fv-export">{exports}</div>
 </div>;
}
