// Separate engineering entrypoint. Uses the real desktop boot, server, renderer
// and native library. Never enable the release launcher or adopt a user profile.
const {app,session,ipcMain,dialog,Menu}=require("electron");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {createHash}=require("node:crypto");
const {runDesktop,createCommunityShutdown}=require("../../electron/erafieldDesktopRuntime.cjs");
const {showPairing}=require("./gamePanel.cjs");
const root=path.resolve(__dirname,"../..");
const origin="http://127.0.0.1:4180/";
const sha=file=>createHash("sha256").update(fs.readFileSync(file)).digest("hex");
if(app.isPackaged||!process.defaultApp||!fs.existsSync(path.join(root,".private-staging-game")))
  throw Error("A separate private desktop development assembly is required.");
const home=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"erafield-game-staging-"));
app.setPath("appData",home);
app.setPath("crashDumps",home);
for(const name of ["disable-background-networking","disable-component-update","disable-sync","no-pings"])
  app.commandLine.appendSwitch(name);
app.commandLine.appendSwitch("force-webrtc-ip-handling-policy","disable_non_proxied_udp");
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const originalFetch=globalThis.fetch;
globalThis.fetch=(url,options)=>{
  if(typeof url!=="string"||!/^https:\/\/staging\.erafield\.net\/desktop-api\/(?:connect|session|history|restore|logout|backup\/[0-9a-f-]{36})$/.test(url)||
      options?.method!=="POST"||options.redirect!=="error"||options.credentials!=="omit")
    throw Error("Outside the staging desktop transport.");
  return originalFetch(url,options);
};
let closing=false, account, pairing, saves, windowRef;
const shutdown=createCommunityShutdown({app,timeoutMs:6500,report:()=>console.warn("Staging logout could not be confirmed."),
  cleanup:()=>{closing=true;saves?.dispose();return [account?.dispose()];}});
app.on("before-quit",shutdown.beforeQuit);
const started=runDesktop({
  async verifyGeography(paths){
    if(paths.root!==path.join(home,"erafield-private-desktop")||!app.hasSingleInstanceLock())throw Error("Staging profile unavailable.");
    const mapRoot=process.env.ERAFIELD_STAGING_ASSETS;
    const manifest=path.join(root,"scripts/map-assets.json");
    const pins=path.join(root,"docs/erafield-web-acceptance.json");
    if(sha(manifest)!=="c3f4905a49eba2ae6cf17683e7e3c56064d55233477df2d22541bfaace8876c4"||
       sha(pins)!=="3f4faae111249f4cb412ecaf91dbd77efff421ea7ff96daad37b5d7a0d1345d8")
      throw Error("Staging geography inputs changed.");
    for(const [name,hash] of Object.entries(JSON.parse(fs.readFileSync(pins)).seedSha256)){
      const file=path.join(root,name);
      if(fs.realpathSync(file)!==file||sha(file)!==hash)throw Error("Staging seed mismatch.");
    }
    const {verifyDesktopAssetsAsync}=await import("../erafield-desktop-assets.mjs");
    if(!mapRoot||!path.isAbsolute(mapRoot)||fs.realpathSync(mapRoot)!==mapRoot)throw Error("Use a verified local asset directory.");
    await verifyDesktopAssetsAsync({root:mapRoot,manifest:JSON.parse(fs.readFileSync(manifest))});
    process.env.OH_ASSETS_DIR=path.join(mapRoot,"public","assets");
    process.env.OH_ERAFIELD_STOCK_REGIONS_PATH=path.join(mapRoot,"server","data","stock","regions.geojson");
    const {gameAccount,installSaves}=await import("./gameAccount.mjs");
    const {connectGameDesktop}=await import("./gameRestore.mjs");
    const {createGameLibrary}=await import("./gameLibrary.mjs");
    const local=session.defaultSession;
    local.registerPreloadScript({type:"frame",filePath:path.join(__dirname,"gamePreload.cjs")});
    app.once("browser-window-created",(_e,win)=>{
      if(win.webContents.session!==local||closing){win.destroy();return;}
      windowRef=win;
      const wc=win.webContents;
      let navigation=0;
      wc.on("did-start-loading",()=>{navigation++;});
      const alive=()=>!closing&&!wc.isDestroyed()&&wc.mainFrame.url===origin;
      account=gameAccount({paths,connect:connectGameDesktop,createLibrary:createGameLibrary,
        ownsProfile:()=>!closing&&app.hasSingleInstanceLock()&&app.getPath("userData")===paths.root,
        notify:()=>{if(alive())wc.send("ef-stage:changed");}});
      saves=installSaves({ipcMain,win,dialog,account});
      const login=async()=>{
        if(!alive()||pairing||account.connected())return {phase:"busy"};
        const frame=wc.mainFrame,epoch=navigation;
        try{
          pairing=showPairing(win,account,()=>alive()&&navigation===epoch&&wc.mainFrame===frame);
          return await pairing;
        }finally{pairing=null;}
      };
      const methods={login,logout:()=>account.logout(),verify:()=>account.verify()};
      for(const [name,fn] of Object.entries(methods)){
        ipcMain.handle("ef-stage:"+name,async(e,...args)=>{
          if(args.length||!alive()||e.sender!==wc||e.senderFrame!==wc.mainFrame)return {phase:"unavailable"};
          const epoch=navigation;
          const reply=await fn();
          return alive()&&epoch===navigation&&e.senderFrame===wc.mainFrame?reply:{phase:"unavailable"};
        });
      }
      win.on("page-title-updated",e=>e.preventDefault());
      win.setTitle("erafield — Private staging game");
      function updateMenu(){
        win.setMenu(Menu.buildFromTemplate([{label:"Private staging",submenu:[
          {label:"Fresh test profile for this run",enabled:false},
          {label:"Link account…",accelerator:"CmdOrCtrl+Shift+L",click:()=>void login()},
          {label:"Sign out",click:()=>void account.logout()},
          {type:"separator"},{label:"Close staging game",role:"close"}
        ]}]));
        win.setAutoHideMenuBar(false);
        win.setMenuBarVisibility(true);
      }
      updateMenu();
      wc.once("destroyed",()=>{
        for(const name of Object.keys(methods))ipcMain.removeHandler("ef-stage:"+name);
        shutdown.begin();
      });
    });
  }
});

started.then(result=>{
  if(result.started&&(!windowRef||windowRef.isDestroyed()||windowRef.webContents.getURL()!==origin))app.quit();
});
