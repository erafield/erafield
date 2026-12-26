const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {BrowserWindow,ipcMain,session,shell}=require("electron");
const panel=pathToFileURL(path.join(__dirname,"gamePanel.html")).href;
const allowed=new Set(["gamePanel.html","gamePanel.css","gamePanel.js"].map(f=>pathToFileURL(path.join(__dirname,f)).href));
const target="https://staging.erafield.net/desktop";

function showPairing(parent,account,stillHere){
  const isolated=session.fromPartition("ef-stage-link");
  isolated.setPermissionCheckHandler(()=>false);
  isolated.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
  isolated.webRequest.onBeforeRequest((request,reply)=>reply({cancel:!allowed.has(request.url)}));
  const child=new BrowserWindow({parent,modal:true,width:510,height:642,useContentSize:true,
    autoHideMenuBar:true,resizable:false,show:false,backgroundColor:"#161916",
    webPreferences:{session:isolated,preload:path.join(__dirname,"gamePreload.cjs"),
      sandbox:true,nodeIntegration:false,contextIsolation:true,spellcheck:false,devTools:false}});
  const wc=child.webContents;
  child.removeMenu();
  wc.setWindowOpenHandler(()=>({action:"deny"}));
  wc.on("will-navigate",e=>e.preventDefault());
  wc.on("will-redirect",e=>e.preventDefault());
  return new Promise(resolve=>{
    let linked=false;
    const valid=e=>!child.isDestroyed()&&stillHere()&&e.sender===wc&&e.senderFrame===wc.mainFrame&&wc.mainFrame.url===panel;
    ipcMain.handle("ef-stage:open",async(e,...args)=>{
      if(!valid(e)||args.length)return false;
      try{await shell.openExternal(target);return true;}catch{return false;}
    });
    ipcMain.handle("ef-stage:link",async(e,...args)=>{
      if(!valid(e)||args.length!==1)return "cancelled";
      const result=await account.link(args[0],()=>valid(e));
      linked=result==="linked";
      return result;
    });
    const dismiss=()=>{if(!child.isDestroyed())child.destroy();};
    parent.webContents.once("did-start-loading",dismiss);
    child.once("closed",()=>{
      parent.webContents.removeListener("did-start-loading",dismiss);
      ipcMain.removeHandler("ef-stage:open");
      ipcMain.removeHandler("ef-stage:link");
      resolve({phase:linked&&stillHere()?"signed_in_session_only":"cancelled"});
    });
    wc.once("render-process-gone",()=>child.destroy());
    child.loadURL(panel).then(()=>{if(!child.isDestroyed())child.show();},()=>child.destroy());
  });
}
module.exports={showPairing};
