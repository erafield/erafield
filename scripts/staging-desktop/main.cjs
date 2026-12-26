// Staging-only desktop account client. Launched separately from packaged erafield.
const {app, BrowserWindow, ipcMain, dialog, shell, session} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const {homedir} = require("node:os");
const {pathToFileURL} = require("node:url");
const {createHash} = require("node:crypto");

function privateDir(parent, name) {
  const dir=path.join(parent,name);
  if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
  if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==dir)throw Error("Invalid staging directory");
  return dir;
}
const home = privateDir(fs.realpathSync(homedir()),".erafield-account-staging");
app.setPath("userData",privateDir(home,"ui"));
app.setPath("sessionData",privateDir(home,"session"));
app.setPath("crashDumps",privateDir(home,"crashes"));
for (const name of ["disable-background-networking","disable-component-update","disable-sync","no-pings"])
  app.commandLine.appendSwitch(name);
const page=pathToFileURL(path.join(__dirname,"panel.html")).href;
const allowFiles=new Set(["panel.html","panel.css","panel.js"].map(p=>pathToFileURL(path.join(__dirname,p)).href));
let win, account, library, busy=false, closed=false, leaving=false;
const valid = () => !closed && !!account?.current();
const inactive = () => ({ok:true,connected:false,closed});
async function end() {
  closed=true;
  const session=account;
  account=null;
  try { library?.close(); } finally { library=null; await session?.logout().catch(()=>{}); }
}
async function confirm(label) {
  const restore=Object.hasOwn(label,"revisionId")||!Object.hasOwn(label,"identity");
  const reply=await dialog.showMessageBox(win,{type:"question",title:"erafield private staging",
    message:restore?"Restore a new local copy?":"Back up this staging campaign?",
    detail:String(label.name||"Campaign").slice(0,100)+"\n"+(restore?
      "Your other campaigns will be preserved.":"The map, private messages and restore points will be sent to your staging account."),
    buttons:["Cancel",restore?"Restore":"Back up"],defaultId:0,cancelId:0,noLink:true});
  return reply.response===1 && valid();
}
const errors={
  bad_code:"That code is invalid or expired. Request a new code in your browser.",
  busy:"A transfer is in progress or the service is busy. Please wait a moment.",
  invalid_save:"The campaign or its map could not be verified.",
  too_large:"The campaign is too large for staging.",
  quota:"The staging storage allowance has been reached.",
  session_changed:"This session has ended. Restart the staging app to reconnect.",
  isolated_root_required:"The private staging folder could not be verified.",
  outcome_unknown:"The upload could not be confirmed. Refresh the list before trying again."
};
async function dispatch(action,value) {
  if(closed)return inactive();
  if(action==="open"&&!account) {
    await shell.openExternal("https://staging.erafield.net/desktop");
    return inactive();
  }
  if(action==="logout") {await end();return inactive();}
  if(action==="connect"&&!account) {
    const {connectDesktop}=await import("./transport.mjs");
    account=await connectDesktop(value);
    try {
      const {createStagingLibrary}=await import("./portable.mjs");
      const root=privateDir(home,createHash("sha256").update("staging/"+account.ownerId).digest("hex"));
      library=await createStagingLibrary({root,ownerId:account.ownerId,send:account.send,current:valid,confirm});
    }catch(error){await end();throw error;}
  }
  if(!account)return inactive();
  if(!valid())throw Object.assign(Error(),{code:"session_changed"});
  let message;
  if(action==="seed"){
    await library.seed();
    message="Sample campaign created in your staging library.";
  }
  if(action==="save"||action==="restore"){
    const rows=action==="save"?await library.local():(await library.perform("list")).value.revisions;
    if(typeof value!=="string"||!rows.some(r=>(action==="save"?r.id:r.revisionId)===value))throw Error();
    const result=await library.perform(action==="save"?"upload":"restore",value);
    message=({advanced:"Backed up to your staging account.",unchanged:"Already up to date.",restored:"Restored a separate local copy.",
      conflict:"A different save arrived first. Both versions were kept.",cancelled:"Transfer cancelled."})[result.phase];
    if(!message)throw Object.assign(Error(),{code:result.phase});
  }
  const {value:history}=await library.perform("list");
  const local=await library.local();
  if(!valid())throw Object.assign(Error(),{code:"session_changed"});
  const cloud=history.revisions.map(({revisionId,name,scenario,date,bytes,current})=>({revisionId,name,scenario,date,bytes,current}));
  return {ok:true,connected:true,name:account.name,local,cloud,used:history.used,message};
}
async function start(){
  const local=session.fromPartition("ef-staging-panel");
  local.setPermissionCheckHandler(()=>false);
  local.setPermissionRequestHandler((_,__,cb)=>cb(false));
  local.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!allowFiles.has(d.url)}));
  win=new BrowserWindow({title:"erafield staging",width:950,height:730,minWidth:580,minHeight:540,
    backgroundColor:"#111719",autoHideMenuBar:true,show:false,
    webPreferences:{session:local,sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false,
      preload:path.join(__dirname,"preload.cjs")}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.on("will-navigate",e=>e.preventDefault());
  for(const action of ["status","open","connect","list","seed","save","restore","logout"]) {
    ipcMain.handle("ef-stage:"+action,async (e,value)=>{
      if(e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||e.senderFrame.url!==page)throw Error("Denied");
      if(busy)return {ok:false,connected:valid(),error:errors.busy};
      busy=true;
      try{return await dispatch(action,value);}
      catch(error){
        if(account&&!valid())await end();
        return {ok:false,connected:valid(),closed,error:errors[error.code]||"The staging request failed. Check the connection and try again."};
      }finally{busy=false;}
    });
  }
  win.on("close",e=>{
    if(leaving)return;
    e.preventDefault();
    leaving=true;
    win.hide();
    end().finally(()=>app.exit(0));
  });
  await win.loadURL(page);
  win.show();
}
if(!app.requestSingleInstanceLock())app.exit(0);
else {
  app.on("second-instance",()=>{if(win){win.show();win.focus();}});
  app.whenReady().then(start).catch(()=>app.exit(1));
}
