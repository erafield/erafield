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
 staged:"Archive prepared locally. No upload has started.",
 reserved:"Upload reserved. Review the frozen archive and submit it.",
 committed:"The service acknowledged this request.",
 cancelled:"Operation cancelled.",
 review_required:"The source, archive or request has not passed the required review.",
 existing_operation:"An unfinished request already exists for this local item. Recover it from the queue.",
 legacy_recovery_required:"An older unlinked request needs recovery before preparing new content.",
 reconciliation_required:"Check the original request before trying again.",
 outcome_unknown:"The remote result is uncertain. Check the original request before retrying.",
 not_found:"The service did not find this request. Reserve the same request again if offered.",
 rejected:"The service rejected this operation. Review its original request.",
 journal_unavailable:"The local upload queue could not be verified. No new upload should be attempted.",
 selection_changed:"The selection or session changed. Refresh the upload queue.",
 selection_required:"Refresh the upload queue before continuing.",
 session_changed:"The account changed. Refresh the upload queue.",
 sign_in_required:"Sign in and verify your account first.",
 account_incomplete:"Complete your account profile and verify your email.",
 session_invalid:"Account verification is required again.",
 invalid_input:"Check the selected item, title, category and tags.",
 busy:"Another Community operation is in progress.",
 native_community_pending_turn:"Finish or resolve the pending turn before capturing this campaign.",
 native_community_binding_required:"An exact installed Workshop version is required for this campaign.",
 native_community_binding_changed:"The scenario has changed and no longer matches the original version.",
 native_community_review_required:"The local content has not passed the required review.",
 native_community_profile_lost:"The native profile is no longer available.",
 unavailable:"This operation is unavailable."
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
  <p className="ef-caption">Prepare a frozen archive from your local library. Review it before sending. Your local progress is preserved.</p>
  <form className="ef-community-section" onSubmit={prepare}>
   <label>Operation <select disabled={busy} value={kind} onChange={e=>{setKind(e.target.value);setId("");setTitle("");}}><option value="workshop">Workshop publication</option>{cloudEnabled&&<option value="cloud">Private cloud save</option>}</select></label>
   <label>{kind==="workshop"?"Local scenario":"Local campaign"} <select disabled={busy} required value={id} onChange={e=>{setId(e.target.value);setTitle(rows.find(x=>x.id===e.target.value)?.name??"");}}><option value="">Select local content</option>{rows.map(x=><option key={x.id} value={x.id}>{x.name} ({x.id})</option>)}</select></label>
   {kind==="workshop"&&<>
    <label>Publication title <input disabled={busy} required maxLength={512} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>Category <select disabled={busy} value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
    <label>Tags (optional, comma-separated) <input disabled={busy} maxLength={330} value={tags} onChange={e=>setTags(e.target.value)} placeholder="historical, diplomacy"/></label>
    <p className="ef-caption">Publication or update identity and licensing must be resolved from the reviewed local source. Selecting a source does not establish distribution rights.</p>
   </>}
   {kind==="cloud"&&<p className="ef-caption">Only settled campaigns with a verified scenario-version binding can be prepared. The reviewed cloud lineage determines the revision base.</p>}
   <button className="ef-button" data-variant="primary" type="submit" disabled={busy||!chosen}>{busy?"Working...":"Prepare archive"}</button>
  </form>
  <div className="ef-community-heading"><h4 className="ef-heading">Upload queue</h4><button type="button" className="ef-button" disabled={busy} onClick={()=>{setQueue(null);void run(()=>api.list(),false);}}>Refresh queue</button></div>
  {operations&&operations.length===0&&<p className="ef-caption">No prepared requests for this account and profile.</p>}
  {operations?.map(o=><div className="ef-panel" key={o.requestId}>
   <strong>{o.kind==="workshop"?o.title:games.find(x=>x.id===o.localId)?.name??o.localId}</strong>
   <p className="ef-caption">{o.kind==="workshop"?"Workshop archive":"Private campaign archive"} · {formatCommunityBytes(o.bytes)}</p>
   <p className="ef-caption">Request {o.requestId.slice(0,8)} · SHA-256 {o.sha256.slice(0,16)}…</p>
   <p role="status">{o.conflict?"Conflicting revision preserved remotely; local progress was not replaced.":o.terminal?(o.phase==="committed"?"Remote acknowledgement recorded.":"This request is closed; check remote availability separately."):o.nextAction==="upload"?"Reserved — ready to send the frozen archive.":o.nextAction==="reserve"?"Prepared — reserve this exact request.":"Remote outcome needs checking."}</p>
   {o.nextAction&&<button type="button" className="ef-button" disabled={busy} onClick={()=>void run(()=>api.act({requestId:o.requestId,action:o.nextAction,fingerprint:o.fingerprint}))}>{o.nextAction==="reserve"?"Reserve upload":o.nextAction==="reconcile"?"Check remote outcome":o.kind==="workshop"?"Publish frozen archive":"Upload frozen save"}</button>}
  </div>)}
  {feedback&&<p role="status" className="ef-caption">{feedback}</p>}
 </section>;
}
