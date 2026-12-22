import path from "node:path";
import {createUpdateWindow} from "./erafieldUpdateWindow.mjs";
import {Worker} from "node:worker_threads";
import {installerName,formats,requireUpdate as check} from "./erafieldDesktopIndex.mjs";
import {deviceURL} from "./erafieldGithubUpdates.mjs";
import {localDirectory,vault,verifyFile} from "./erafieldUpdateCache.mjs";
import {versionOrder} from "../src/runtime/erafieldVersion.js";

// Only the approved archive supplies the public GitHub App client ID.
const mib=n=>(n/1048576).toFixed(1);
// Both keyboard and sidebar request the same window-owned operation.
export function bindManualCheck(contents, origin, request) {
 const channel="erafield:desktop:check-updates";
 contents.ipc.handle(channel,(event,...args)=>{
  if(args.length||event.sender!==contents||!event.senderFrame||event.senderFrame!==contents.mainFrame)return false;
  try {
   const url=new URL(event.senderFrame.url);
   if(url.protocol!=="http:"||url.origin!==origin||url.username||url.password)return false;
   request();
   return true;
  } catch {return false;}
 });
 return ()=>{if(!contents.isDestroyed())contents.ipc.removeHandler(channel);};
}
export function attachDesktopUpdates({win,origin,app,BrowserWindow,safeStorage,shell,identity,clientId,owns}){
 const platform=process.platform+"-"+process.arch;
 if(!app.isPackaged||identity.channel!=="beta"||identity.sourceState!=="clean"||!Object.hasOwn(formats,platform))return;
 let active=null,closing=false,loading=false;
 const live=()=>!closing&&!win.isDestroyed();
 const ui=createUpdateWindow(win,BrowserWindow);
 let reveal=null;
 const prompt=async(title,detail,buttons=["Close"],code)=>live()&&
  await ui.show({title,detail,primary:buttons[0],secondary:buttons[1],code})==="accept"&&live();
 function stop(){
  const worker=active;
  active=null;reveal=null;ui.close();
  if(worker)void worker.terminate();
  if(live()){win.setProgressBar(-1);win.setTitle(win.webContents.getTitle());}
 }
 async function start(manual){
  if(!live()||active||loading)return;
  if(!owns()){
   if(manual)await prompt("Check unavailable","Reopen erafield to verify your private profile and try again.");
   return;
  }
  const dir=localDirectory(app.getPath("userData"),"beta-updates"),storage=vault(dir,safeStorage);
  let saved;
  loading=true;
  try{saved=await storage.read();}finally{loading=false;}
  if(!live()||active||!owns())return;
  const worker=new Worker(new URL("./erafieldUpdateWorker.mjs",import.meta.url),{execArgv:[],env:{},
   workerData:{task:"beta-updates",client:clientId,saved,current:identity.gameVersion,osAppData:path.dirname(app.getPath("appData")),dir,platform}});
  active=worker;
  let offered=null,approved=false,downloading=false;
  const current=()=>live()&&worker===active;
  let visible=manual,last=null;
  const checking=()=>{visible=true;void ui.show({title:"Checking for updates",detail:"Looking for a newer private beta on GitHub.",label:"Installed  ·  "+identity.gameVersion,secondary:"Hide"});};
  if(manual)checking();
  reveal=checking;
  const showProgress=()=>{
   visible=true;
   void ui.show({title:"Downloading update",label:"erafield beta  ·  "+offered,detail:"You can keep playing while the update downloads.",primary:"Keep playing",secondary:"Pause download",progress:true}).then(action=>{
    if(current()&&downloading&&action==="secondary"){
     stop();
     void prompt("Download paused","Choose Check for updates to resume. Verified blocks are kept.");
    }
   });
   if(last)ui.progress(last.bytes,last.size,last.speed);
  };
  const failed=()=>{
   if(!current())return;
   stop();
   if(visible||downloading)void prompt("Update unavailable","Check your connection, GitHub access and disk space. Your installed game has not changed.",["Retry","Close"]).then(retry=>{if(retry)requestCheck();});
  };
  worker.on("error",failed);
  worker.on("exit",failed);
  worker.on("message",async({type,value})=>{
   if(!current())return;
   try{
    if(type==="progress"){
     check(downloading);
     last=value;
     ui.progress(value.bytes,value.size,value.speed);
     win.setProgressBar(value.bytes/value.size);
     win.setTitle("erafield - "+mib(value.bytes)+" / "+mib(value.size)+" MiB - "+mib(value.speed)+" MiB/s - Ctrl+Shift+U for details");
     return;
    }
    check(owns());
    switch(type){
     case "session":await storage.save(value,()=>current()&&owns());break;
     case "device":
      check(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value));
      visible=true;reveal=ui.focus;
      if(!await prompt("Connect GitHub","Enter this code at github.com/login/device to check private updates.",["Open GitHub","Later"],value))return current()&&stop();
      if(!current())return;
      await shell.openExternal(deviceURL);
      if(!current())return;
      if(!await prompt("Confirm access","Enter the code in your browser, then return here.",["Continue","Cancel"],value))return current()&&stop();
      if(!current())return;
      reveal=checking;checking();
      break;
     case "current":
      stop();
      if(visible)await prompt("You're up to date","erafield beta "+identity.gameVersion);
      return;
     case "offer":
      offered=value.version;
      visible=true;reveal=ui.focus;
      if(!await prompt("Update available","erafield beta "+offered+" is ready. Download up to "+mib(value.size)+" MiB."+
       (value.repair?" Setup will check your maps and may download replacements.":value.maps?" Includes verified maps.":" You can keep playing while it downloads."),["Download","Later"]))return current()&&stop();
      if(!current())return;
      downloading=true;reveal=showProgress;showProgress();
      break;
     case "install":
      check(value===offered&&downloading);
      downloading=false;reveal=ui.focus;win.setProgressBar(-1);
      if(!await prompt("Update ready","Save your campaign before continuing. Setup will close erafield and restart it after installation.",["Restart and install","Later"]))return current()&&stop();
      approved=true;
      break;
     case "ready":{
      check(approved&&value.version===offered&&versionOrder(offered,identity.gameVersion)>0&&value.item.name===installerName(offered,platform));
      const file=path.join(dir,value.item.name);
      verifyFile(file,value.item);
      stop();
      app.once("will-quit",event=>{
       if(event.defaultPrevented)return;
       try{
        verifyFile(file,value.item);
        app.relaunch({execPath:file,args:process.platform==="win32"?["/ERAFIELDUPDATE"]:["--update"]});
       }catch{console.error("Update cancelled. Setup verification or relaunch failed.");}
      });
      app.quit();return;
     }
     default:return failed();
    }
    if(current()&&owns())worker.postMessage(true);
   }catch{failed();}
  });
 }
 const run=manual=>void start(manual).catch(()=>{if(manual)void prompt("Update unavailable","Check your profile permissions and try again.");});
 const timer=setTimeout(()=>run(false),4000);
 const requestCheck=()=>{
  clearTimeout(timer);
  if(active)reveal?.();
  else run(true);
 };
 const unbind=bindManualCheck(win.webContents,origin,requestCheck);
 win.webContents.on("before-input-event",(event,key)=>{
  if(key.type!=="keyDown"||key.isAutoRepeat||!(key.control||key.meta)||!key.shift||key.code!=="KeyU")return;
  event.preventDefault();
  clearTimeout(timer);
  if(active){reveal?.();return;}
  if(loading)return;
  if(key.alt){
   try{
    check(owns());
    vault(localDirectory(app.getPath("userData"),"beta-updates"),safeStorage).save(null);
    void prompt("GitHub disconnected","Local update credentials have been removed.");
   }catch{void prompt("Could not disconnect","Check profile permissions and try again.");}
   return;
  }
  requestCheck();
 });
 function close(){if(closing)return;closing=true;unbind();clearTimeout(timer);stop();}
 win.once("closed",close);
 app.once("before-quit",close);
}
