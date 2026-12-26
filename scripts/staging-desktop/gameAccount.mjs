// Staging-only main-process account. A fresh game profile can bind to one owner.
import { randomBytes } from "node:crypto";
import { installOrdinaryWorkshopBridge, ordinaryChannels } from "../../electron/erafieldOrdinaryWorkshopBridge.mjs";
const signedOut = Object.freeze({phase:"signed_out",assurance:null});
const denied = () => ({phase:"unavailable"});
const closed = Object.freeze({phase:"signed_out",account:null});

export function gameAccount({paths, connect, createLibrary, ownsProfile, notify}) {
  let binding, active, linking=false, disposed=false, generation=0, timer;
  const events=new Set(),pending=new Set();
  function track(task){
    pending.add(task);
    const done=()=>pending.delete(task);
    task.then(done,done);
    return task;
  }
  const live=s=>!!s && !disposed && active===s && ownsProfile() && s.remote.current();
  const changed=()=>{ for(const fn of events) {try{fn();}catch{/* Detached frame. */}} try{notify();}catch{/* Window closed. */} };
  const runtime={
    subscribeSessionChange(fn){events.add(fn);return ()=>events.delete(fn);},
    sessionClient:{getState:()=>live(active)?active.state:closed}
  };
  function logout(){return track(end());}
  async function end(){
    generation++;
    const old=active;
    active=null;
    clearTimeout(timer);
    if(old){
      changed();
      const revoke=old.remote.logout().then(()=>true,()=>false);
      old.library.close();
      if(!await revoke)return {phase:"revocation_unconfirmed"};
    }
    return {phase:"signed_out"};
  }
  function link(code,stillHere){return track(pair(code,stillHere));}
  async function pair(code,stillHere){
    if(disposed||linking||active||!ownsProfile()||!stillHere())return "busy";
    if(typeof code!=="string"||!/^[a-zA-Z0-9_-]{32}$/.test(code))return "bad_code";
    linking=true;
    const mine=++generation;
    let s;
    try{
      const remote=await connect(code);
      s={remote};
      const current=()=>!disposed&&generation===mine&&ownsProfile()&&remote.current();
      if(!current()||!stillHere())return "cancelled";
      if(binding&&remote.ownerId!==binding)return "different_owner";
      s.library=await createLibrary({paths,ownerId:remote.ownerId,send:remote.send,current,confirm:async()=>false});
      if(!current()||!stillHere())return "cancelled";
      s.state=Object.freeze({phase:"verified",account:Object.freeze({accountId:remote.ownerId,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
      s.view=Object.freeze({phase:"verified",presentationEpoch:randomBytes(16).toString("hex"),
        assurance:Object.freeze({username:remote.name,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
      binding=remote.ownerId;
      active=s;
      timer=setTimeout(()=>{if(active===s)void logout();},Math.max(0,remote.expires-Date.now()));
      timer.unref?.();
      changed();
      return "linked";
    }catch(error){return error?.code==="bad_code"?"bad_code":"unavailable";}
    finally{
      linking=false;
      if(s&&s!==active){s.library?.close();await s.remote.logout().catch(()=>{});}
    }
  }
  async function verify(){
    const s=active;
    if(!s)return signedOut;
    try{if(live(s)&&await s.remote.checkSession()&&live(s))return s.view;}catch{}
    if(active===s)await logout();
    return signedOut;
  }
  async function backup(owner,operation,id,fence,consent){
    const s=active;
    if(!live(s)||owner!==s.remote.ownerId||!fence())return {phase:"session_changed"};
    try{
      const result=await s.library.perform(operation,id,()=>live(s)&&fence(),consent);
      if(!live(s)||!fence())return {phase:"session_changed"};
      return result;
    } catch(e) {
      if(!live(s))return {phase:"session_changed"};
      if(["invalid_save","invalid_response","session_changed","selection_changed","too_large","NATIVE_COMMUNITY_PENDING_TURN"].includes(e?.code))throw e;
      return {phase:["upload","automatic","tick"].includes(operation)?"outcome_unknown":"unavailable"};
    } finally {if(active===s&&!live(s))await logout();}
  }
  return {runtime,link,verify,logout,backup,connected:()=>live(active),async dispose(){
    disposed=true;
    await logout();
    await Promise.allSettled([...pending]);
  }};
}

// Reuse the game's native backup consent, selection fences and timer. Only its
// dedicated backup channel can register. No Workshop operation is advertised.
export function installSaves({ipcMain,win,dialog,account}){
  const scoped={
    handle(key,handler){if(key===ordinaryChannels.backup)ipcMain.handle(key,handler);},
    removeHandler(key){if(key===ordinaryChannels.backup)ipcMain.removeHandler(key);}
  };
  return installOrdinaryWorkshopBridge({ipcMain:scoped,webContents:win.webContents,parent:win,dialog,
    accountRuntime:account.runtime,readFile:denied,decodeFile:denied,normalizeMetadata:denied,
    workshop:{install:denied,capture:denied,publish:denied,list:denied,retry:denied,check:denied,backup:account.backup}});
}
