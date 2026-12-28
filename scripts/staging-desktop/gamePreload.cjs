// Installed by the development entrypoint, never by the release runtime.
const {contextBridge,ipcRenderer}=require("electron");
if(process.isMainFrame && location.href==="http://127.0.0.1:4180/"){
  const call=(method)=>ipcRenderer.invoke("ef-stage:"+method);
  contextBridge.exposeInMainWorld("erafieldAccountStatus",{
    verify:()=>call("verify"),
    subscribeSessionChange(listener){
      if(typeof listener!=="function")throw Error("Invalid subscription");
      const changed=()=>listener();
      ipcRenderer.on("ef-stage:changed",changed);
      return ()=>ipcRenderer.removeListener("ef-stage:changed",changed);
    }
  });
  contextBridge.exposeInMainWorld("erafieldAccountLifecycle",{
    openSignIn:()=>call("login"),signOut:()=>call("logout")
  });
  const action=(operation,id=null)=>ipcRenderer.invoke("erafield:ordinary-workshop:backup",{operation,id});
  contextBridge.exposeInMainWorld("erafieldBackups",{
    list:()=>action("list"),save:id=>action("upload",id),restore:id=>action("restore",id),
    automatic:id=>action("automatic",id),stop:()=>action("stop"),status:()=>action("status")
  });
}else if(process.isMainFrame && location.protocol==="file:" && location.pathname.endsWith("/gamePanel.html")){
  contextBridge.exposeInMainWorld("pair",{
    open:()=>ipcRenderer.invoke("ef-stage:open"),
    link:code=>ipcRenderer.invoke("ef-stage:link",code)
  });
}
