import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { refreshLibraryCatalog } from "../../runtime/library.js";
import { browserFor } from "../../runtime/web/browserServices.js";
import "./portableSaves.css";

const feedback = {
  advanced: "Backed up. This is now the current cloud revision.",
  unchanged: "Already backed up. No changes were sent.",
  restored: "A new local campaign and scenario are ready in your library.",
  conflict: "Another device saved first. Both versions were kept. The current cloud version was left in place.",
  pending_turn: "Wait for the current turn to finish before backing up.",
  selection_changed: "The save changed during preparation. Review the latest save and try again.",
  session_changed: "The signed-in account changed. Refresh cloud saves.",
  quota: "This backup would exceed your 50 MB allowance. Local saves are unaffected.",
  too_large: "The game or map is too large for cloud backup. Keep a local export.",
  invalid_save: "Could not verify this campaign and its map. Keep a local export.",
  not_found: "That revision is unavailable. Refresh cloud saves.",
  disabled: "Cloud saves are not enabled on this service yet.",
  outcome_unknown: "Upload could not be confirmed. Refresh history before trying again.",
  busy: "Another transfer is in progress. Try again shortly.",
  cancelled: "Cancelled.",
  enabled: "Automatic backup is on for this session.",
  stopped: "Automatic backup stopped.",
  sign_in_required: "Sign in with a verified account to manage your backups.",
  wait_expired: "The account is still busy. Try again shortly.",
  unavailable: "Cloud saves are unavailable. Your local campaigns are still on this device.",
};
const size = n => (n / 1000000).toFixed(2) + " MB";

export default function PortableSaves({controller,games,initialGameId,onBack}) {
  const account=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  const api=browserFor(controller)?.backups ?? window.erafieldBackups;
  const [selected,choose]=useState(initialGameId??"");
  const [data,setData]=useState(null);
  const [automatic,setAutomatic]=useState(null);
  const [notice,setNotice]=useState(null);
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const ready=account.phase==="verified"&&account.assurance?.emailVerified&&account.assurance?.profileComplete;
  const id=games.some(g=>g.id===selected)?selected:games[0]?.id;
  const history=data?.account===account?data.value:null;
  const mode=automatic?.account===account?automatic.value:null;
  useEffect(()=>{
    let live=true;
    setData(null);setNotice(null);setAutomatic(null);
    const status=async()=>{
      if(!ready||pending.current)return;
      const value=await api.status().catch(()=>null);
      if(live&&value?.phase==="status")setAutomatic({account,value});
    };
    void status();
    const timer=setInterval(status,30000);
    return ()=>{live=false;clearInterval(timer);};
  },[account,api,ready]);
  async function run(method,key){
    if(!ready||pending.current)return;
    pending.current=true;
    setBusy(true);setNotice(null);
    try{
      const result=await api[method](key);
      if(controller.getSnapshot()!==account)return;
      if(result.phase==="restored")await refreshLibraryCatalog({force:true});
      if(method!=="list")setNotice({account,text:feedback[result.phase]??feedback.unavailable});
      const status=await api.status();
      if(status?.phase==="status")setAutomatic({account,value:status});
      const list=method==="list"?result:await api.list();
      if(list.phase==="history")setData({account,value:list.value});
      else {
        setData(null);
        if(method==="list")setNotice({account,text:feedback[list.phase]??feedback.unavailable});
      }
    }catch{setNotice({account,text:feedback.unavailable});}
    finally{pending.current=false;setBusy(false);}
  }
  const button=(label,method,key,disable=false)=><button type="button" className="ef-button" disabled={busy||disable}
    onClick={()=>void run(method,key)}>{label}</button>;

  return <section className="ef-panel ef-backups" aria-label="Private cloud saves">
    <div className="ef-backup-line">
      <button type="button" className="ef-button" onClick={onBack} disabled={busy}>Back to games</button>
      <h2 className="ef-heading">Cloud saves</h2>
      {ready&&button(history?"Refresh history":"Load cloud saves","list")}
    </div>
    {!ready?<p>{feedback.sign_in_required}</p>:<>
      <p className="ef-caption">Private backups include the map, messages and restore points. Restoring creates a separate local game and map.</p>
      {mode?.id&&<div className="ef-backup-line"><strong>Automatic backup · {games.find(g=>g.id===mode.id)?.name}</strong>
        {button("Stop automatic backup","stop")}</div>}
      {mode?.lastBackup&&<p role="status">{!mode.id&&"Automatic backup paused. "}{feedback[mode.lastBackup]}</p>}
      {history&&<>
        <div className="ef-backup-line">
          <span>{size(history.used)} / 50 MB</span>
          <meter aria-label="Storage used" min={0} max={50000000} value={history.used}/>
        </div>
        {!!games.length&&<>
          <div className="ef-backup-line">
            <select aria-label="Local campaign" value={id} onChange={e=>choose(e.target.value)} disabled={busy}>
              {games.map(g=><option key={g.id} value={g.id}>{[g.name,g.scenarioName,g.gameDate].filter(Boolean).join(" / ")}</option>)}
            </select>
            {button("Back up now","save",id)}
            {button("Enable automatic backup","automatic",id,mode?.id===id)}
          </div>
          <p className="ef-caption">Automatic backup checks one campaign every five minutes this session. Each changed save uses storage. Other devices can restore it manually.</p>
        </>}
      </>}
      {busy&&<p role="status">Checking cloud saves...</p>}
      {notice?.account===account&&<p role="status">{notice.text}</p>}
      {history&&<div className="ef-backup-history">
        {!history.revisions.length&&<p>No backups yet.</p>}
        {history.revisions.map(row=><div key={row.revisionId} className="ef-backup-line">
          <div><strong>{row.name||"Campaign"}</strong> · {row.current?"Current":"Retained"}<br/>
            <span className="ef-caption">{[row.scenario,row.date,new Date(row.createdAt).toLocaleString(),size(row.bytes)].filter(Boolean).join(" · ")}</span></div>
          {button("Restore a copy","restore",row.revisionId)}
        </div>)}
      </div>}
    </>}
  </section>;
}
