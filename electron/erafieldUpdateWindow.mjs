import fs from "node:fs";
import {randomInt} from "node:crypto";

import {cityTable,parseCities} from "./erafieldCities.mjs";

export const cities = parseCities(fs.readFileSync(new URL("../"+cityTable,import.meta.url)));
const image = (name,type) => "data:image/"+type+";base64,"+
 fs.readFileSync(new URL("../build-erafield/"+name,import.meta.url)).toString("base64");
const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

// Only bundled images and locally authored copy. No renderer script, preload,
// game window IPC, persistent session or remote document is needed.
export function updatePage(city,{title,detail="",label="Desktop update",primary,secondary,code,progress=false}){
 const [id,caption,location]=cities[city];
 const button=(action,text)=>text?'<a role="button" class="'+(action==="accept"?"primary":action)+'" href="erafield-update://'+action+'/">'+escape(text)+'</a>':"";
 return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>erafield beta</title><style>
*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:52% 48%;height:100vh;background:#0d2025;color:#f5eddb;border:1px solid #476066;font:16px/1.5 "Segoe UI",sans-serif;user-select:none;overflow:hidden}
main{padding:7vh 0 7vh 5vw;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
header{display:flex;align-items:center;font-size:24px;font-weight:600;gap:12px;-webkit-app-region:drag}
header img{width:37px;height:37px;object-fit:contain}
small{font:600 10px/1.6 "Segoe UI",sans-serif;letter-spacing:2px;color:#dfbd77;border:1px solid #7e704c;border-radius:4px;padding:1px 5px}
section,footer{max-width:90%}h1{font:normal clamp(27px,4.5vw,41px)/1.07 Georgia,serif;letter-spacing:-.7px;margin:9px 0 16px}
p{font-size:clamp(14px,1.9vw,16px);color:#bfced0;margin:0;overflow-wrap:anywhere}
label,figcaption{font-size:11px;font-weight:600;letter-spacing:1.55px;color:#e3c180;text-transform:uppercase}
figure{margin:6vh 3vw 5vh 0;display:grid;grid-template-rows:minmax(0,1fr) auto;min-height:0;gap:5px}
figure img{height:100%;width:100%;object-fit:contain}figcaption{text-align:center;font-size:10px;letter-spacing:1px;white-space:pre}
a{display:block;color:#e5c27b;text-decoration:none;text-align:center;padding:10px 16px;border-radius:5px;font-size:15px;cursor:pointer}
a:hover{background:#193338}a:focus-visible{outline:2px solid #f3ead4;outline-offset:3px}
.primary{color:#102328;background:#e0bb71;font-weight:600;text-align:left;padding:13px 20px}
.primary:hover{background:#f2d594}.primary:after{content:"→";float:right;font-size:22px;line-height:21px}
.secondary{margin-top:5px}.close{position:absolute;right:9px;top:6px;color:#bfd0d1;font-size:22px;line-height:1;padding:8px 11px}
code{display:block;font:600 24px/1.4 monospace;margin:10px 0;color:#ebc47c;user-select:all;letter-spacing:3px}
.track{margin:20px 0 8px;height:6px;background:#28474d;border-radius:3px;overflow:hidden}
#fill{width:0;height:100%;background:#dfbd77}output{color:#c0d0cf;font-size:14px;font-variant-numeric:tabular-nums}
@media(max-width:670px){body{grid-template-columns:1fr}figure{display:none}main{padding:6vh 8vw}section,footer{max-width:none}}
@media(max-height:460px){main{padding-top:4vh;padding-bottom:4vh}h1{font-size:26px;margin:4px 0 9px}header{font-size:20px}header img{width:29px;height:29px}a{padding:6px}p{font-size:14px}}
</style></head><body>
<main><header><img src="${image("icon.png","png")}" alt="">erafield <small>BETA</small></header>
<section><label>${escape(label)}</label><h1>${escape(title)}</h1>${code?"<code>"+escape(code)+"</code>":""}<p>${escape(detail)}</p>
${progress?'<div class="track"><div id="fill"></div></div><output>Preparing download…</output>':""}</section>
<footer>${button("accept",primary)}${button("secondary",secondary)}</footer></main>
<figure><img alt="" src="${image("atlas/"+id+".svg","svg+xml")}"><figcaption>${escape(caption)}   ·   ${escape(location)}</figcaption></figure>
<a role="button" aria-label="Close" class="close" href="erafield-update://close/">×</a></body></html>`;
}

// Keep one city for the whole interaction, including device authorization.
export function createUpdateWindow(parent,BrowserWindow,city=randomInt(cities.length)){
 let current=null;
 function close(){current?.finish("close");}
 function show(page){
  close();
  if(parent.isDestroyed())return Promise.resolve("close");
  const url="data:text/html;base64,"+Buffer.from(updatePage(city,page)).toString("base64");
  const rect=parent.getBounds();
  const width=Math.max(360,Math.min(860,rect.width-28)),height=Math.max(420,Math.min(540,rect.height-28));
  const win=new BrowserWindow({parent,show:false,frame:false,resizable:false,maximizable:false,minimizable:false,
   skipTaskbar:true,title:"erafield beta",backgroundColor:"#0d2025",width,height,
   x:rect.x+Math.round((rect.width-width)/2),y:rect.y+Math.round((rect.height-height)/2),
   webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,webSecurity:true,devTools:false,
    partition:"erafield-update-window",spellcheck:false}});
  const web=win.webContents;
  web.session.setPermissionRequestHandler((_wc,_permission,answer)=>answer(false));
  web.session.setPermissionCheckHandler(()=>false);
  web.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(_details,done)=>done({cancel:true}));
  web.setWindowOpenHandler(()=>({action:"deny"}));
  web.on("will-redirect",e=>e.preventDefault());
  return new Promise(resolve=>{
   function finish(action){
    if(current?.win!==win)return;
    current=null;
    if(!win.isDestroyed())win.destroy();
    resolve(action);
   }
   const state=current={win,finish,progress:page.progress,loaded:false};
   win.once("closed",()=>finish("close"));
   web.once("render-process-gone",()=>finish("close"));
   web.on("will-navigate",(event,target)=>{
    event.preventDefault();
    if(target==="erafield-update://accept/"&&page.primary)finish("accept");
    else if(target==="erafield-update://secondary/"&&page.secondary)finish("secondary");
    else if(target==="erafield-update://close/")finish("close");
   });
   web.on("before-input-event",(event,key)=>{
    if(key.type!=="keyDown")return;
    if(key.key==="Escape"){event.preventDefault();finish("close");}
   });
   win.loadURL(url).then(()=>{
    if(current!==state||parent.isDestroyed())return finish("close");
    state.loaded=true;
    win.show();
    void web.executeJavaScript("document.querySelector('footer a')?.focus()").catch(()=>{});
    if(state.last)progress(...state.last);
   }).catch(()=>finish("close"));
  });
 }
 function progress(bytes,total,speed){
  const state=current;
  if(!state?.progress||!Number.isFinite(bytes)||!Number.isFinite(total)||total<=0)return;
  state.last=[bytes,total,speed];
  if(!state.loaded||state.win.isDestroyed())return;
  const percent=Math.max(0,Math.min(100,Math.floor(100*bytes/total)));
  const mib=n=>(n/1048576).toFixed(1);
  const text=percent+"%   ·   "+mib(bytes)+" / "+mib(total)+" MiB"+(Number.isFinite(speed)&&speed>0?"   ·   "+mib(speed)+" MiB/s":"");
  void state.win.webContents.executeJavaScript("document.getElementById('fill').style.width='"+percent+"%';document.querySelector('output').textContent="+JSON.stringify(text)).catch(()=>{});
 }
 return {show,close,progress,focus(){if(current&&!current.win.isDestroyed())current.win.focus();}};
}
