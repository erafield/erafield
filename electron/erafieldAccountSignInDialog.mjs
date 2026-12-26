// Separate credential-only sandbox. The ordinary game renderer never handles
// passwords. No external URL, network request, SDK response or token exposure.
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
const submitChannel="erafield:account-dialog:submit";
const accountDocument=channel=>new URL(channel==="beta"?"./erafieldAccountSignInBeta.html":"./erafieldAccountSignIn.html",import.meta.url).href;
const preloadPath=fileURLToPath(new URL("./erafieldAccountSignInPreload.cjs",import.meta.url));
const phase=p=>Object.freeze({phase:p});
const allowed=new Set(["signed_in_unverified","sign_in_denied","sign_out_required","invalid_input","busy","unavailable"]);
const bounded=(v,max)=>typeof v==="string"&&v.length>0&&Buffer.byteLength(v,"utf8")<=max&&!v.includes("\0");
function project(v){return v&&Object.keys(v).length===1&&allowed.has(v.phase)?phase(v.phase):phase("unavailable");}
export function createNativeAccountSignInDialog({BrowserWindow,ipcMain,session,parent,runtime,brandChannel="stable",icon}={}){
 if(brandChannel!=="stable"&&brandChannel!=="beta")throw Error("Invalid account dialog brand.");
 const documentUrl=accountDocument(brandChannel);
 if(typeof BrowserWindow!=="function"||typeof ipcMain?.handle!=="function"||typeof ipcMain?.removeHandler!=="function"||
 typeof session?.fromPartition!=="function"||typeof parent?.isDestroyed!=="function"||typeof runtime?.signIn!=="function")
 throw Error("INVALID_ACCOUNT_DIALOG");
 const isolated=session.fromPartition("erafield-account-dialog-"+randomUUID(),{cache:false});
 isolated.webRequest.onBeforeRequest((d,reply)=>reply({cancel:d.url!==documentUrl||d.method!=="GET"||d.resourceType!=="mainFrame"}));
 isolated.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false));
 isolated.setPermissionCheckHandler(()=>false);
 isolated.on("will-download",event=>event.preventDefault());
 let active=null,disposed=false;
 function open(){
  if(disposed||parent.isDestroyed())return Promise.resolve(phase("unavailable"));
  if(active)return Promise.resolve(phase("busy"));
  return new Promise(resolve=>{
   let win,registered=false,closed=false,pending=false,final=phase("cancelled");
   const state={close(){try{win?.destroy();}catch{};finish();}};
   active=state;
   const release=()=>{if(closed&&!pending&&active===state)active=null;};
   function finish(){
    if(closed)return;closed=true;
    if(registered){ipcMain.removeHandler(submitChannel);registered=false;}
    parent.removeListener?.("closed",state.close);
    resolve(pending?phase("outcome_unknown"):final);release();
   }
   function closeWith(v){final=v;try{win?.destroy();}catch{};finish();}
   function valid(event){
    try{return !disposed&&!closed&&win&&!win.isDestroyed()&&event?.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===documentUrl;}
    catch{return false;}
   }
   async function submit(event,...args){
    if(!valid(event)||args.length!==2)return phase("unavailable");
    if(pending)return phase("busy");
    let [email,password]=args;
    if(!bounded(email,320)||email!==email.trim()||/[\x00-\x20\x7f]/.test(email)||!email.includes("@")||!bounded(password,1024))return phase("invalid_input");
    pending=true;let response;
    try{response=project(await runtime.signIn(email,password));}catch{response=phase("unavailable");}
    finally{email=null;password=null;args.length=0;pending=false;}
    if(closed){release();return phase("outcome_unknown");}
    // Only a definitive denial or invalid input permits another submission.
    // Unknown provider outcome is not silently retried by the dialog.
    if(["sign_in_denied","invalid_input","busy"].includes(response.phase))return response;
    closeWith(response);return response;
   }
   try{
    win=new BrowserWindow({parent,modal:false,title:brandChannel==="beta"?"erafield Beta | Account":"erafield account",...(icon?{icon}:{}),width:450,height:420,resizable:false,show:false,autoHideMenuBar:true,backgroundColor:"#101D20",
     webPreferences:{session:isolated,preload:preloadPath,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false,devTools:false}});
    win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
    for(const name of ["will-navigate","will-redirect","will-attach-webview"])win.webContents.on(name,event=>event.preventDefault());
    win.webContents.once("render-process-gone",()=>closeWith(phase("unavailable")));
    win.once("closed",finish);parent.once("closed",state.close);
    ipcMain.handle(submitChannel,submit);registered=true;
    Promise.resolve(win.loadURL(documentUrl)).then(()=>{if(!closed&&!win.isDestroyed())win.show();},()=>closeWith(phase("unavailable")));
   }catch{closeWith(phase("unavailable"));}
  });
 }
 return Object.freeze({open,dispose(){if(disposed)return;disposed=true;active?.close();}});
}
