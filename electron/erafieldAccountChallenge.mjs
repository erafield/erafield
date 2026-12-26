// Separate challenge-only Chromium partition. No credentials, account SDK,
// game preload, raw renderer capability or general external navigation.
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
export const CHALLENGE_ORIGIN="https://api.erafield.net";
export const CHALLENGE_URL=CHALLENGE_ORIGIN+"/v1/native/account-challenge";
export const CHALLENGE_CSP="default-src 'none'; script-src 'sha256-nncM1YnXnGGs9RG5y4nE1cRICQfoNAsxrZr2Kvb+i4Y=' https://challenges.cloudflare.com; style-src 'unsafe-inline'; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; img-src data: https://challenges.cloudflare.com; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const vendor="https://challenges.cloudflare.com",channel="erafield:challenge:result";
const preload=fileURLToPath(new URL("./erafieldAccountChallengePreload.cjs",import.meta.url));
const phase=p=>Object.freeze({phase:p});
const tokenShape=v=>typeof v==="string"&&v.length>0&&Buffer.byteLength(v,"utf8")<=8192&&!/[\x00-\x20\x7f]/.test(v);
export function allowsChallengeRequest(d){
 try{
  if(typeof d?.url!=="string"||d.url.length>8192)return false;
  const u=new URL(d.url);
  if(u.protocol!=="https:"||u.username||u.password||u.hash)return false;
  if(d.resourceType==="mainFrame")return d.method==="GET"&&u.href===CHALLENGE_URL;
  if(u.origin!==vendor||!["GET","POST"].includes(d.method)||!["subFrame","script","xhr","image","stylesheet","font","other"].includes(d.resourceType))return false;
  if(!u.pathname.startsWith("/turnstile/")&&!u.pathname.startsWith("/cdn-cgi/challenge-platform/"))return false;
  return d.method==="GET"||d.resourceType==="xhr"&&u.pathname.startsWith("/cdn-cgi/challenge-platform/");
 }catch{return false;}
}
export function acceptsChallengeDocument(details){
 if(details?.url!==CHALLENGE_URL||details.resourceType!=="mainFrame"||details.statusCode!==200)return false;
 const h=new Map();
 for(const [k,v] of Object.entries(details.responseHeaders??{})){const n=k.toLowerCase();if(h.has(n)||!Array.isArray(v))return false;h.set(n,v);}
 const one=k=>h.get(k)?.length===1?h.get(k)[0]:null;
 return one("content-type")?.toLowerCase()==="text/html; charset=utf-8"&&one("cache-control")==="no-store"&&one("content-security-policy")===CHALLENGE_CSP&&!h.has("set-cookie")&&!h.has("location");
}
export function createNativeAccountChallenge({BrowserWindow,session,assertCustody=null,assertCustodyAsync=null}={}){
 if(typeof BrowserWindow!=="function"||typeof session?.fromPartition!=="function"||(typeof assertCustody==="function")===(typeof assertCustodyAsync==="function"))throw Error("Invalid account challenge composition.");
 let active=null;
 const owns=()=>{try{return assertCustodyAsync?Promise.resolve(assertCustodyAsync()).then(v=>v===true,()=>false):assertCustody()===true;}catch{return false;}};
 const authorized=fn=>{const v=owns();if(v&&typeof v.then==="function")void v.then(fn,()=>fn(false));else fn(v===true);};
 async function acquire({parent,signal}={}){
  if(active)return phase("busy");
  if(!parent||parent.isDestroyed()||!(signal instanceof AbortSignal)||signal.aborted||await owns()!==true||parent.isDestroyed()||signal.aborted||active)return phase("unavailable");
  const marker={};active=marker;
  return new Promise(resolve=>{
   let win,isolated,timer,settled=false,opened=false;
   const cancel=()=>finish(phase("cancelled"));
   const finish=r=>{
    if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener("abort",cancel);parent.removeListener?.("closed",cancel);
    try{if(win&&!win.isDestroyed())win.destroy();}catch{}
    // No challenge cookies/cache survive this one-use in-memory partition.
    void Promise.resolve().then(()=>isolated?.clearStorageData?.()).catch(()=>{});
    if(active===marker)active=null;resolve(r);
   };
   marker.cancel=cancel;
   signal.addEventListener("abort",cancel,{once:true});parent.once("closed",cancel);
   timer=setTimeout(()=>finish(phase("expired")),120000);
   void (async()=>{
    try{
     isolated=session.fromPartition("erafield-account-challenge-"+randomUUID(),{cache:false});
     isolated.webRequest.onBeforeRequest((d,reply)=>{if(settled||!allowsChallengeRequest(d))return reply({cancel:true});if(d.resourceType!=="mainFrame")return reply({cancel:false});authorized(ok=>reply({cancel:!ok||settled||signal.aborted||parent.isDestroyed()}));});
     isolated.webRequest.onHeadersReceived((d,reply)=>{if(settled)return reply({cancel:true});if(d.resourceType!=="mainFrame")return reply({cancel:false});if(!acceptsChallengeDocument(d))return reply({cancel:true});authorized(ok=>reply({cancel:!ok||settled||signal.aborted||parent.isDestroyed()}));});
     isolated.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
     isolated.setPermissionCheckHandler(()=>false);
     isolated.on("will-download",event=>event.preventDefault());
     // Only this isolated partition is direct; the game and credential
     // windows retain their original proxy/network restrictions.
     await isolated.setProxy({mode:"direct"});
     if(await isolated.resolveProxy(CHALLENGE_URL)!=="DIRECT"||await isolated.resolveProxy(vendor)!=="DIRECT"||settled||signal.aborted||await owns()!==true||settled||signal.aborted)return finish(phase("unavailable"));
     win=new BrowserWindow({parent,modal:true,title:"erafield | Account verification",width:450,height:300,minWidth:360,minHeight:250,resizable:true,show:false,autoHideMenuBar:true,backgroundColor:"#101D20",
      webPreferences:{session:isolated,preload,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false,devTools:false}});
     win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
     win.webContents.on("will-navigate",e=>e.preventDefault());
     win.webContents.on("will-redirect",e=>e.preventDefault());
     win.webContents.on("will-attach-webview",e=>e.preventDefault());
     win.webContents.once("render-process-gone",()=>finish(phase("unavailable")));
     win.once("closed",cancel);
     win.webContents.on("ipc-message",(event,name,...args)=>{
      if(settled||!opened||name!==channel||event?.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||event.senderFrame?.url!==CHALLENGE_URL||args.length!==1)return;
      const v=args[0];authorized(ok=>{if(!ok||settled||signal.aborted||win.isDestroyed()||event.senderFrame!==win.webContents.mainFrame||event.senderFrame?.url!==CHALLENGE_URL)return;
      if(v&&Object.keys(v).length===2&&v.phase==="solved"&&tokenShape(v.token))return finish(Object.freeze({phase:"solved",token:v.token}));
      if(v&&Object.keys(v).length===1&&["expired","unavailable"].includes(v.phase))return finish(phase(v.phase));});
     });
     opened=true;await win.loadURL(CHALLENGE_URL);
     if(!settled&&!win.isDestroyed())win.show();
    }catch{finish(phase("unavailable"));}
   })();
  });
 }
 return Object.freeze({acquire,dispose(){active?.cancel?.();}});
}