import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {PRIVATE_DESKTOP_BUILD} from "../../runtime/privateBuild.js";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";
import {createWebWorkshopArchiveClient} from "../../runtime/erafieldWebWorkshopArchive.js";
import {saveBlobToDisk} from "../../runtime/saveFile.js";
import {refreshLibraryCatalog} from "../../runtime/library.js";
import {refreshNativeCommunityImport} from "../../runtime/erafieldCommunityLibrary.js";

import {ordinaryWorkshopBridge} from "../../runtime/erafieldOrdinaryWorkshop.js";
import {inspectWorkshopFile,installWorkshopFile,subscribeWorkshopChecks,workshopCheck} from "../../runtime/erafieldWorkshopCompatibility.js";
import {GAME_BUILD} from "../../runtime/erafieldVersion.js";

const buildLabel=GAME_BUILD?(GAME_BUILD.channel==="beta"?"Beta ":"")+GAME_BUILD.gameVersion:"this build";
const labels={unchecked:"Not checked",checking:"Checking...",file_readable:"Readable",file_rejected:"Check failed",check_unavailable:"Check unavailable"};
const dateFormat=new Intl.DateTimeFormat(typeof navigator==="undefined"?"en-GB":navigator.language,{day:"numeric",month:"short",year:"numeric"});
function useWorkshopCheck(row){
 return useSyncExternalStore(subscribeWorkshopChecks,()=>workshopCheck(row),()=>"unchecked");
}
export function WorkshopFileFacts({row,detail=false}){
 const status=useWorkshopCheck(row);
 const date=typeof row.updatedAt==="string"&&Number.isFinite(Date.parse(row.updatedAt))?new Date(row.updatedAt):null;
 const dated=date&&date.toISOString()===row.updatedAt;
 return <div className="ef-caption ef-workshop-file-facts">
  <div><span>Last updated</span> {dated?<time dateTime={row.updatedAt} title={date.toLocaleString()}>{dateFormat.format(date)}</time>:<span>Unknown</span>}</div>
  {detail&&dated&&<small>Includes edits to the listing.</small>}
  <div><span>File compatibility</span> <strong data-check={status}>{labels[status]}{(detail||status==="file_readable"||status==="file_rejected")&&<> · {buildLabel}</>}</strong></div>
  {detail&&<small>{status==="file_rejected"?"This build couldn't read the file. Check again before installing.":!ordinaryWorkshopBridge()?.inspect?"File checks require a supported desktop build.":null}</small>}
 </div>;
}
const bridge=()=>{
 if(!PRIVATE_DESKTOP_BUILD||typeof window==="undefined"||window.location.origin!=="http://127.0.0.1:4180")return null;
 const v=window.erafieldConnectedContent;
 return v&&typeof v.downloadWorkshop==="function"&&(Object.keys(v).length===1||Object.keys(v).length===3&&["cloudList","downloadCloud"].every(k=>typeof v[k]==="function"))?v:null;
};
export const hasConnectedContent=()=>!!bridge();
export const hasCloudContent=()=>typeof bridge()?.cloudList==="function";
const nativeLibraryBridge=()=>{
 if(!bridge())return null;
 const v=window.erafieldNativeLibraryContent;
 return v&&typeof v.installWorkshop==="function"&&(Object.keys(v).length===1&&!hasCloudContent()||Object.keys(v).length===2&&hasCloudContent()&&typeof v.restoreCloud==="function")?v:null;
};
export const hasNativeLibraryContent=()=>!!nativeLibraryBridge()||!!ordinaryWorkshopBridge();
const messages=Object.freeze({
 file_readable:"File check passed. Nothing was installed.",
 file_rejected:"File check failed. Nothing was installed.",
 check_unavailable:"Couldn't verify the file. Try again later.",
 downloaded:"Archive saved. No local scenario or campaign was changed.",
 installed:"Scenario installed. Open Worlds to play it.",
 restored:"A separate campaign was restored. Open the Cabinet to play it.",
 dependency_mismatch:"This local scenario does not match the saved version.",
 native_community_review_required:"This scenario hasn't been approved for download.",
 review_required:"This scenario hasn't been approved for download.",
 outcome_unknown:"Couldn't confirm the import. Check your library before trying again.",
 native_community_binding_required:"Install the exact Workshop scenario version first.",
 native_community_binding_changed:"The installed scenario has been edited. It no longer matches the original version.",
 native_community_binding_mismatch:"The installed scenario does not match the saved dependency.",
 native_community_pending_turn:"Finish or resolve the pending turn first.",
 native_community_selection_required:"A valid existing library selection is required for a separate, inactive import.",
 native_community_profile_lost:"Couldn't access your local game data.",
 download_requested:"Download started.",
 cancelled:"Download cancelled.",
 selection_changed:"The selection changed. Refresh and try again.",
 session_changed:"The account changed. Refresh the cloud list.",
 session_invalid:"Please sign in again.",
 sign_in_required:"Sign in and verify your account first.",
 account_incomplete:"Complete your account profile and verify your email.",
 selection_required:"Refresh the cloud list before downloading.",
 not_available:"This version is no longer available.",
 busy:"Another content operation is in progress.",
 unavailable:"Archive unavailable or destination could not be created."
});
function useOperation(){
 const active=useRef(false),mounted=useRef(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[lastPhase,setLastPhase]=useState(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function run(fn,receive,localKind=null){
  if(active.current)return;
  active.current=true;setBusy(true);setNotice("");setLastPhase(null);
  try{const r=await fn();const refresh=await refreshNativeCommunityImport(localKind,r,()=>refreshLibraryCatalog({force:true}));if(mounted.current){setLastPhase(r?.phase??null);if(r?.phase==="available"&&receive)receive(r);else setNotice(refresh==="read_failed"&&(r?.phase==="installed"||r?.phase==="restored")?"Saved locally. Refresh your library to see it.":r?.replayed&&r.phase==="installed"?"This exact scenario version is already installed.":r?.replayed&&r.phase==="restored"?"The previously restored campaign was preserved.":messages[r?.phase]??messages.unavailable);}}
  catch{if(mounted.current)setNotice(messages.unavailable);}
  finally{active.current=false;if(mounted.current)setBusy(false);}
 }
 return {busy,notice,run,lastPhase};
}
export function WorkshopArchiveDownload({row,onOpenScenarios}){
 const api=bridge(),library=nativeLibraryBridge(),ordinary=ordinaryWorkshopBridge(),web=typeof window!=="undefined"&&[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB)&&["https://erafield.net","https://staging.erafield.net"].includes(window.location.origin),{busy,notice,run,lastPhase}=useOperation();
 const activeClient=useRef(null);
 useEffect(()=>()=>{activeClient.current?.dispose();activeClient.current=null;},[]);
 async function download(){
  const target={scenarioId:row.scenarioId,versionId:row.versionId,packageBytes:row.packageBytes};
  if(api)return api.downloadWorkshop(target);
  if(!web)return {phase:"unavailable"};
  activeClient.current=createWebWorkshopArchiveClient({origin:window.location.origin,request:r=>fetch(r)});
  const client=activeClient.current;
  try{
   const r=await client.download(target);
   if(activeClient.current!==client||r.phase!=="verified_bytes")return r.phase==="verified_bytes"?{phase:"selection_changed"}:r;
   await saveBlobToDisk(r.blob,r.filename);
   return {phase:"download_requested"};
  }finally{if(activeClient.current===client)activeClient.current=null;client.dispose();}
 }
 const status=useWorkshopCheck(row),checking=status==="checking",rejected=status==="file_rejected";
 if(ordinary){
  const {scenarioId,versionId,packageBytes,sha256,mediaType}=row;
  const target={scenarioId,versionId,packageBytes,sha256,mediaType};
  const available=typeof sha256==="string"&&["application/json","application/zip"].includes(mediaType);
  return <>
   {available?<>{ordinary.inspect&&<>
    <button type="button" className="ef-button" data-variant={rejected?"primary":undefined} disabled={busy||checking} onClick={()=>void run(()=>inspectWorkshopFile(ordinary,target))}>{checking?"Checking...":"Check compatibility"}</button>
    <p className="ef-caption">Downloads {formatCommunityBytes(packageBytes)} to check the file without installing it. Gameplay isn't tested.</p>
   </>}
   <button type="button" className="ef-button" data-variant={rejected?undefined:"primary"} disabled={busy||checking||rejected} onClick={()=>void run(()=>installWorkshopFile(ordinary,target),null,"install")}>{busy&&!checking?"Working...":"Install scenario"}</button></>:<p className="ef-caption">Refresh Workshop to obtain the current scenario file.</p>}
   <p className="ef-caption">Existing scenarios and campaigns remain unchanged.</p>
   {notice&&<p role="status" className="ef-caption">{notice}</p>}
   {lastPhase==="installed"&&typeof onOpenScenarios==="function"&&<button type="button" className="ef-button" onClick={onOpenScenarios}>Open Worlds</button>}
  </>;
 }
 if(!api&&!web)return <p className="ef-caption">Online downloads aren't available yet.</p>;
 return <>
  {library&&<button type="button" className="ef-button" data-variant="primary" disabled={busy} onClick={()=>void run(()=>library.installWorkshop({scenarioId:row.scenarioId,versionId:row.versionId,packageBytes:row.packageBytes}),null,"install")}>Install scenario</button>}
  <button type="button" className="ef-button" data-variant={library?undefined:"primary"} disabled={busy} onClick={()=>void run(download)}>{busy?"Working...":"Download scenario archive"}</button>
  <p className="ef-caption">{library?"Existing scenarios and campaigns remain unchanged.":"Save a ZIP file to import later."}</p>
  {notice&&<p role="status" className="ef-caption">{notice}</p>}
  {lastPhase==="installed"&&typeof onOpenScenarios==="function"&&<button type="button" className="ef-button" onClick={onOpenScenarios}>Open Worlds</button>}
 </>;
}
const empty=Object.freeze({phase:"not_checked"});
const emptySubscribe=()=>()=>{};
const emptySnapshot=()=>empty;
export function CloudArchiveDownload({controller}){
 const api=bridge(),library=nativeLibraryBridge(),admitted=isErafieldAccountController(controller);
 const status=useSyncExternalStore(admitted?controller.subscribe:emptySubscribe,admitted?controller.getSnapshot:emptySnapshot,admitted?controller.getSnapshot:emptySnapshot);
 const [selection,setSelection]=useState(null),[page,setPage]=useState(0),{busy,notice,run}=useOperation();
 const selected=selection?.status===status?selection.snapshot:null;
 useEffect(()=>{setSelection(null);},[status]);
 if(!hasCloudContent())return <p>Private campaign revisions and cross-device restoration require a configured account service.</p>;
 if(status.phase!=="verified"||!status.assurance?.emailVerified||!status.assurance?.profileComplete)return <p className="ef-caption">Sign in and verify your account to retrieve private cloud archives.</p>;
 return <>
  <button type="button" className="ef-button" disabled={busy} onClick={()=>{setSelection(null);setPage(0);void run(()=>api.cloudList(),snapshot=>setSelection({status,snapshot}));}}>Refresh cloud archives</button>
  {selected&&<>
   <p className="ef-caption">{formatCommunityBytes(selected.chargedBytes)} of {formatCommunityBytes(selected.quotaBytes)} used.</p>
   {selected.revisions.length===0?<p className="ef-caption">No retained cloud revisions.</p>:<div className="ef-community-section">{selected.revisions.slice(page*50,(page+1)*50).map(r=><div key={r.revisionId} className="ef-panel">
    <strong>{r.head?"Current revision":"Retained revision"}</strong>
    <p className="ef-caption">Campaign {r.campaignId.slice(0,8)} · {r.revisionId.slice(0,8)} · {formatCommunityBytes(r.bytes)}</p>
    {library&&<button type="button" className="ef-button" data-variant="primary" disabled={busy} onClick={()=>void run(()=>library.restoreCloud(r.revisionId),null,"restore")}>Restore separate campaign</button>}
    <button type="button" className="ef-button" disabled={busy} onClick={()=>void run(()=>api.downloadCloud(r.revisionId))}>Save private archive</button>
   </div>)}</div>}
   {selected.revisions.length>50&&<div><button type="button" className="ef-button" disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><button type="button" className="ef-button" disabled={busy||(page+1)*50>=selected.revisions.length} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
  </>}
  <p className="ef-caption">{library?"Restoration creates a separate campaign using the exact installed scenario version. It does not replace or activate a campaign.":"This saves a separate archive. It does not replace or restore a local campaign."}</p>
  {notice&&<p role="status" className="ef-caption">{notice}</p>}
 </>;
}
