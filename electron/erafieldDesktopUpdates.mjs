import path from "node:path";
import {Worker} from "node:worker_threads";
import {installerName,formats,requireUpdate as check} from "./erafieldDesktopIndex.mjs";
import {deviceURL} from "./erafieldGithubUpdates.mjs";
import {localDirectory,vault,verifyFile} from "./erafieldUpdateCache.mjs";
import {versionOrder} from "../src/runtime/erafieldVersion.js";

// Only the approved archive supplies the public GitHub App client ID.
const mib=n=>(n/1048576).toFixed(1);
export function attachDesktopUpdates({win,app,dialog,safeStorage,shell,identity,clientId,owns}){
 const platform=process.platform+"-"+process.arch;
 if(!app.isPackaged||identity.channel!=="beta"||identity.sourceState!=="clean"||!Object.hasOwn(formats,platform))return;
 let active=null,closing=false;
 const live=()=>!closing&&!win.isDestroyed();
 const prompt=async(message,detail,buttons=["OK"])=>{
  if(!live())return false;
  const result=await dialog.showMessageBox(win,{type:"info",title:"erafield beta",message,detail,buttons,
   defaultId:0,cancelId:buttons.length-1,noLink:true});
  return live()&&result.response===0;
 };
 function stop(){
  const worker=active;
  active=null;
  if(worker)void worker.terminate();
  if(live()){win.setProgressBar(-1);win.setTitle(win.webContents.getTitle());}
 }
 async function start(manual){
  if(!live()||active||!owns())return;
  const dir=localDirectory(app.getPath("userData"),"beta-updates"),storage=vault(dir,safeStorage);
  const worker=new Worker(new URL("./erafieldUpdateWorker.mjs",import.meta.url),{execArgv:[],env:{},
   workerData:{task:"beta-updates",client:clientId,saved:storage.read(),current:identity.gameVersion,osAppData:path.dirname(app.getPath("appData")),dir,platform}});
  active=worker;
  let offered=null,approved=false,downloading=false;
  const current=()=>live()&&worker===active;
  const failed=()=>{
   if(!current())return;
   stop();
   if(manual||downloading)void prompt("Update unavailable","Check your connection, GitHub access and disk space. Press Ctrl+Shift+U to retry. Your installed game has not changed.");
  };
  worker.on("error",failed);
  worker.on("exit",failed);
  worker.on("message",async({type,value})=>{
   if(!current())return;
   try{
    if(type==="progress"){
     win.setProgressBar(value.bytes/value.size);
     win.setTitle("erafield - "+mib(value.bytes)+" / "+mib(value.size)+" MiB - "+mib(value.speed)+" MiB/s - Ctrl+Shift+U to pause");
     return;
    }
    check(owns());
    switch(type){
     case "session":storage.save(value);break;
     case "device":
      check(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(value));
      if(!await prompt("Connect GitHub for private updates","Enter "+value+" at github.com/login/device. You can play offline and try later with Ctrl+Shift+U.",["Open GitHub","Later"]))return stop();
      if(!current())return;
      await shell.openExternal(deviceURL);
      if(current()&&!await prompt("GitHub device code",value+"   •   Confirm the code in your browser.",["Continue","Cancel"]))return stop();
      break;
     case "current":
      stop();
      if(manual)await prompt("You're up to date","erafield beta "+identity.gameVersion);
      return;
     case "offer":
      offered=value.version;
      if(!await prompt("erafield beta "+offered+" is available",(value.maps?"Includes verified maps. ":"")+"Download up to "+mib(value.size)+" MiB. You can keep playing while it downloads.",["Download","Later"]))return stop();
      downloading=true;
      break;
     case "install":
      check(value===offered&&downloading);
      win.setProgressBar(-1);
      if(!await prompt("Update ready","Save your campaign before continuing. Setup will close erafield and restart it after installation.",["Restart and install","Later"]))return stop();
      approved=true;
      break;
     case "ready":{
      check(approved&&value.version===offered&&versionOrder(offered,identity.gameVersion)>0&&value.item.name===installerName(offered,platform));
      const file=path.join(dir,value.item.name);
      stop();
      app.once("will-quit",event=>{
       if(event.defaultPrevented)return;
       try{
        verifyFile(file,value.item);
        app.relaunch({execPath:file,args:process.platform==="win32"?["/ERAFIELDUPDATE"]:["--update"]});
       }catch{dialog.showErrorBox("erafield beta","Setup verification failed. Reopen the game to retry.");}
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
 win.webContents.on("before-input-event",(event,key)=>{
  if(key.type!=="keyDown"||key.isAutoRepeat||!(key.control||key.meta)||!key.shift||key.code!=="KeyU")return;
  event.preventDefault();
  clearTimeout(timer);
  if(active){stop();return;}
  if(key.alt){
   try{
    check(owns());
    vault(localDirectory(app.getPath("userData"),"beta-updates"),safeStorage).save(null);
    void prompt("GitHub disconnected","Local update credentials have been removed.");
   }catch{void prompt("Could not disconnect","Check profile permissions and try again.");}
   return;
  }
  run(true);
 });
 function close(){closing=true;clearTimeout(timer);stop();}
 win.once("closed",close);
 app.once("before-quit",close);
}
