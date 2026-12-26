import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {PRIVATE_DESKTOP_BUILD} from "../../runtime/privateBuild.js";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";
import {hasNativeLibraryContent,hasCloudContent} from "./ErafieldConnectedContent.jsx";
function bridge(){
 if(!PRIVATE_DESKTOP_BUILD||typeof window==="undefined"||window.location.origin!=="http://127.0.0.1:4180"||!hasNativeLibraryContent())return null;
 const v=window.erafieldNativeOutboundContent;
 return v&&Object.keys(v).length===3&&["list","prepare","act"].every(k=>typeof v[k]==="function")?v:null;
}
export const hasNativeOutboundContent=()=>!!bridge();
const empty=Object.freeze({phase:"not_checked"}),emptySubscribe=()=>()=>{},emptySnapshot=()=>empty;
const message=Object.freeze({
 staged:"Scenario prepared. Nothing has been uploaded.",
 reserved:"Ready to upload. Review your scenario before submitting.",
 committed:"Submission received. Check its publication status.",
 cancelled:"Cancelled.",
 review_required:"This content needs approval before it can be shared.",
 existing_operation:"Finish the previous upload for this item first.",
 legacy_recovery_required:"Check your previous upload before starting another.",
 reconciliation_required:"Check its status before trying again.",
 outcome_unknown:"Couldn't confirm the upload. Check its status before trying again.",
 not_found:"The upload wasn't found. Continue the same request if offered.",
 rejected:"The upload was rejected. Check its status.",
 journal_unavailable:"Couldn't check your uploads. Don't start another until their status is known.",
 selection_changed:"The selection or session changed. Refresh the upload queue.",
 selection_required:"Refresh the upload queue before continuing.",
 session_changed:"The account changed. Refresh the upload queue.",
 sign_in_required:"Sign in and verify your account first.",
 account_incomplete:"Complete your account profile and verify your email.",
 session_invalid:"Please sign in again.",
 invalid_input:"Check the selected item, title, category and tags.",
 busy:"Please wait...",
 native_community_pending_turn:"Finish or resolve the pending turn before capturing this campaign.",
 native_community_binding_required:"An exact installed Workshop version is required for this campaign.",
 native_community_binding_changed:"The scenario has changed and no longer matches the original version.",
 native_community_review_required:"This content needs approval before it can be shared.",
 native_community_profile_lost:"Couldn't access your local game data.",
 unavailable:"Couldn't complete this action."
});
const categories=[["historical","Historical"],["alternate-history","Alternate history"],["fictional","Fictional"],["modern-day","Modern day"]];
const localId=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!/[^a-z0-9-]/.test(v);
function targets(v,workshop){
 return Array.isArray(v)?v.filter(x=>localId(x?.id)&&(!workshop||!["default","modern-day-classic"].includes(x.id)&&!x.id.startsWith("workshop-"))).map(x=>({id:x.id,name:typeof x.name==="string"&&x.name.trim()?x.name:x.id})):[];
}
export default function ErafieldNativeOutbound({controller,localScenarios=[],localGames=[]}){
 const api=bridge(),cloudEnabled=hasCloudContent(),admitted=isErafieldAccountController(controller);
 const status=useSyncExternalStore(admitted?controller.subscribe:emptySubscribe,admitted?controller.getSnapshot:emptySnapshot,admitted?controller.getSnapshot:emptySnapshot);
 const ready=!!api&&status.phase==="verified"&&status.assurance?.emailVerified===true&&status.assurance?.profileComplete===true;
 const [kind,setKind]=useState("workshop"),[id,setId]=useState(""),[title,setTitle]=useState(""),[category,setCategory]=useState("historical"),[tags,setTags]=useState("");
 const [queue,setQueue]=useState(null),[notice,setNotice]=useState(null),[busy,setBusy]=useState(false);
 const mounted=useRef(false),active=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{setQueue(null);setNotice(null);},[status]);
 const scenarios=targets(localScenarios,true),games=targets(localGames,false),rows=kind==="workshop"?scenarios:games,chosen=rows.find(x=>x.id===id);
 const operations=queue?.status===status?queue.operations:null;
 const feedback=notice?.status===status?notice.text:null;
 async function run(fn,refresh=true){
  if(!ready||active.current)return;
  active.current=true;setBusy(true);setNotice(null);
  const selected=status,current=()=>mounted.current&&controller.getSnapshot()===selected;
  try{
   const r=await fn();if(!current())return;
   if(r?.phase==="available"){setQueue({status:selected,operations:r.operations});return;}
   setNotice({status:selected,text:message[r?.phase]??message.unavailable});
   if(refresh){setQueue(null);const l=await api.list();if(current()&&l?.phase==="available")setQueue({status:selected,operations:l.operations});}
  }catch{if(current()){setQueue(null);setNotice({status:selected,text:message.unavailable});}}
  finally{active.current=false;if(mounted.current)setBusy(false);}
 }
 if(!api)return null;
 if(!ready)return <section className="ef-panel ef-community-section" aria-label="Community upload queue"><h3 className="ef-heading">{cloudEnabled?"Publish and sync":"Publish scenarios"}</h3><p className="ef-caption">{cloudEnabled?"Sign in and verify your account to prepare publications and private saves.":"Sign in and verify your account to prepare scenario publications."}</p></section>;
 function prepare(e){
  e.preventDefault();if(!chosen||kind==="cloud"&&!cloudEnabled)return;
  const input=kind==="cloud"?{kind,localId:chosen.id}:{kind,localId:chosen.id,title:title.trim(),categories:[category],tags:tags.split(",").map(x=>x.trim()).filter(Boolean)};
  void run(()=>api.prepare(input));
 }
 return <section className="ef-panel ef-community-section" aria-label="Community upload queue">
  <h3 className="ef-heading">{cloudEnabled?"Publish and sync":"Publish scenarios"}</h3>
  <p className="ef-caption">Prepare a copy of your scenario before sharing it. Your original stays unchanged.</p>
  <form className="ef-community-section" onSubmit={prepare}>
   {cloudEnabled&&<label>Operation <select disabled={busy} value={kind} onChange={e=>{setKind(e.target.value);setId("");setTitle("");}}><option value="workshop">Workshop publication</option><option value="cloud">Private cloud save</option></select></label>}
   <label>{kind==="workshop"?"Local scenario":"Local campaign"} <select disabled={busy} required value={id} onChange={e=>{setId(e.target.value);setTitle(rows.find(x=>x.id===e.target.value)?.name??"");}}><option value="">Select an item</option>{rows.map(x=><option key={x.id} value={x.id} data-no-translate>{x.name}</option>)}</select></label>
   {kind==="workshop"&&<>
    <label>Title <input disabled={busy} required maxLength={512} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>Category <select disabled={busy} value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
    <label>Tags (optional, comma-separated) <input disabled={busy} maxLength={330} value={tags} onChange={e=>setTags(e.target.value)} placeholder="historical, diplomacy"/></label>
    <p className="ef-caption">Only share content you have permission to distribute. Publication requires approval.</p>
   </>}
   {kind==="cloud"&&<p className="ef-caption">Only settled campaigns with a verified scenario-version binding can be prepared. The reviewed cloud lineage determines the revision base.</p>}
   <button className="ef-button" data-variant="primary" type="submit" disabled={busy||!chosen}>{busy?"Working...":"Prepare"}</button>
  </form>
  <div className="ef-community-heading"><h4 className="ef-heading">Upload queue</h4><button type="button" className="ef-button" disabled={busy} onClick={()=>{setQueue(null);void run(()=>api.list(),false);}}>Refresh queue</button></div>
  {operations&&operations.length===0&&<p className="ef-caption">No pending uploads or past submissions.</p>}
  {operations?.map(o=><div className="ef-panel" key={o.requestId}>
   <strong data-no-translate>{o.kind==="workshop"?o.title:games.find(x=>x.id===o.localId)?.name??o.localId}</strong>
   <p className="ef-caption">{o.kind==="workshop"?"Workshop archive":"Private campaign archive"} · {formatCommunityBytes(o.bytes)}</p>
   <details><summary>Upload details</summary><p className="ef-caption" data-no-translate>{o.requestId}</p><p className="ef-caption" data-no-translate>SHA-256: {o.sha256}</p></details>
   <p role="status">{o.conflict?"Conflicting revision preserved remotely; local progress was not replaced.":o.terminal?(o.phase==="committed"?"Submission received. Check its publication status.":"This upload is closed. Check its publication status."):o.nextAction==="upload"?"Reserved — ready to send the frozen archive.":o.nextAction==="reserve"?"Prepared — reserve this exact request.":"Check upload status."}</p>
   {o.nextAction&&<button type="button" className="ef-button" disabled={busy} onClick={()=>void run(()=>api.act({requestId:o.requestId,action:o.nextAction,fingerprint:o.fingerprint}))}>{o.nextAction==="reserve"?"Prepare upload":o.nextAction==="reconcile"?"Check status":o.kind==="workshop"?"Submit for publication":"Upload save"}</button>}
  </div>)}
  {feedback&&<p role="status" className="ef-caption">{feedback}</p>}
 </section>;
}
