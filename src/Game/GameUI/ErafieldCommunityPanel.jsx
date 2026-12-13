import { GAME_BRAND } from "../../runtime/erafieldVersion.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CLOSED_COMMUNITY, readCommunityCapability } from "../../runtime/erafieldCommunityContract.js";
import "./erafieldCommunity.css";
import ErafieldCommunityWorkbench from "./ErafieldCommunityWorkbench.jsx";
import ErafieldPublicCatalogue from "./ErafieldPublicCatalogue.jsx";
import ErafieldNativeOutbound,{hasNativeOutboundContent} from "./ErafieldNativeOutbound.jsx";
import {CloudArchiveDownload,hasConnectedContent,hasNativeLibraryContent} from "./ErafieldConnectedContent.jsx";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {getNativeAccountLifecycle,getNativeAccountSecurity} from "../../runtime/erafieldNativeAccountPresentation.js";
import {validPresentedRename} from "../../runtime/erafieldAccountSecurityProjection.js";
import {canPresentStaff,CreatorPublicationManager,StaffModerationPanel,WorkshopUncertainty,SavedScenarioCollection} from "./ErafieldWorkshopLifecycle.jsx";

// This is the private application entrypoint, not the inherited GitHub hub.
// No account tokens, synthetic fixtures, remote calls or fake catalogue rows.
const noAccountSnapshot=()=>null,noAccountSubscribe=()=>()=>{};
const progressLabels={openSignIn:"Waiting for the account window...",signOut:"Signing out...",accountStatus:"Checking account settings...",renameAccount:"Updating your username...",rememberSession:"Securing this device...",restoreRememberedSession:"Restoring your account session...",forgetRememberedSession:"Removing the remembered session..."};
const feedbackLabels={signed_in_unverified:"Sign-in acknowledged.",signed_out:"Signed out.",sign_out_required:"Sign out before signing in again.",sign_in_denied:"Sign-in denied.",cancelled:"Sign-in cancelled.",revocation_unconfirmed:"Remote session revocation could not be confirmed. Account access is fenced.",outcome_unknown:"The result could not be confirmed. Check account status before retrying.",busy:"An account operation is already in progress.",unavailable:"Account operation unavailable.",invalid_input:"Check the submitted details.",session_invalid:"Your session is no longer verified.",session_changed:"Your session changed. Check account access again.",username_changed:"Your username has changed. Check the current account before trying again.",username_cooldown:"Your next username change is not yet available.",username_unavailable:"That username is unavailable.",remembered:"This device is now remembered.",forgotten:"The remembered session was removed from this device. This is not a remote sign-out.",storage_unavailable:"Encrypted session storage is unavailable.",sign_in_required:"Sign in again to continue.",restored:"Your remembered session was restored.",restored_session_only:"Signed in for this session only. Secure storage was unavailable.",recovery_in_progress:"Finish or cancel the current recovery operation.",complete:"Account details verified."};
function AccountDialog({title,onDismiss,children}){
 const ref=useRef(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close();};},[]);
 return <dialog ref={ref} className="ef-atlas-account-dialog" aria-label={title} onCancel={e=>{e.preventDefault();onDismiss();}}><header><h2 className="ef-heading">{title}</h2><button className="ef-button" type="button" onClick={onDismiss}>Close</button></header>{children}</dialog>;
}
function AccountProgress({text}){return <span className="ef-account-progress" role="status"><img className="oh-loading-logo" src={GAME_BRAND.logoUrl} alt="" width="24" height="24"/>{text}</span>;}
export function AccountStatus({controller}) {
  const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  const lifecycle=getNativeAccountLifecycle(controller),security=getNativeAccountSecurity(controller);
  const [operation,setOperation]=useState(null),[notice,setNotice]=useState(""),[expanded,setExpanded]=useState(false),[detail,setDetail]=useState(null),[username,setUsername]=useState("");
  const active=useRef(false),mounted=useRef(false);
  const [staffOpen,setStaffOpen]=useState(false);
  const staffAllowed=canPresentStaff(controller);
  useEffect(()=>{if(!staffAllowed)setStaffOpen(false);},[staffAllowed]);
  useEffect(()=>{mounted.current=true;void controller.verify();return()=>{mounted.current=false;};},[controller]);
  // A verified label is not an indefinite session assertion. Recheck on
  // return to the window and at a bounded interval while the shell is visible.
  useEffect(()=>{
    if(snapshot.phase!=="verified")return;
    const check=()=>{if(!active.current&&document.visibilityState==="visible")void controller.verify();};
    const timer=setInterval(check,120000);
    document.addEventListener("visibilitychange",check);
    return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[controller,snapshot]);
  const complete=snapshot.phase==="verified"&&snapshot.assurance.emailVerified===true&&snapshot.assurance.profileComplete===true;
  const name=complete?snapshot.assurance.username:null;
  const currentDetail=complete&&detail?.snapshot===snapshot?detail.value:null;
  const disabled=operation!==null||snapshot.phase==="checking";
  async function run(method,args=[]){
    const owner=typeof lifecycle?.[method]==="function"?lifecycle:security;
    if(!owner||typeof owner[method]!=="function"||active.current||controller.getSnapshot().phase==="checking")return;
    active.current=true;setOperation(method);setNotice("");
    if(method!=="accountStatus")setDetail(null);
    const before=controller.getSnapshot();
    try{
      const result=await owner[method](...args);
      if(!mounted.current)return;
      setNotice(feedbackLabels[result.phase]??feedbackLabels.unavailable);
      if(method==="accountStatus"){
        if(result.phase==="complete"&&controller.getSnapshot()===before){setDetail({snapshot:before,value:result});setUsername(result.username);}
      }else{
        const verified=await controller.verify();
        if(!mounted.current)return;
        if(method==="renameAccount"&&result.phase==="complete"&&verified.phase==="verified"&&verified.assurance.username===result.username){setDetail({snapshot:verified,value:result});setUsername(result.username);setNotice("Username updated.");}else if(method==="renameAccount"&&result.phase==="complete"){setNotice("Change acknowledged. Check account details to verify the current username.");}
      }
    }catch{if(mounted.current)setNotice(feedbackLabels.outcome_unknown);}
    finally{active.current=false;if(mounted.current)setOperation(null);}
  }
  const statusText={not_checked:"Account needs checking",checking:"Checking account...",signed_out:"Signed out",session_invalid:"Session expired",unavailable:"Account unavailable",verified:complete?"Account verified":"Account incomplete"};
  return <section className="ef-landing-account" aria-label="Account session">
    {operation?<AccountProgress text={progressLabels[operation]??"Processing account request..."}/>:snapshot.phase==="checking"?<AccountProgress text="Checking account..."/>:null}
    <button type="button" className="ef-button ef-atlas-account-trigger" aria-haspopup="dialog" aria-expanded={expanded} disabled={disabled} onClick={()=>setExpanded(true)}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg><span>{name??"Account"}</span><span aria-hidden="true">⌄</span></button>
    {expanded&&<AccountDialog title="Your account" onDismiss={()=>setExpanded(false)}><div className="ef-account-security" aria-label="Account settings">
      <p role="status" className="ef-caption">{statusText[snapshot.phase]??statusText.unavailable}{name?" · "+name:""}</p>
      {!complete&&lifecycle&&<button type="button" className="ef-button" data-variant="primary" disabled={disabled} onClick={()=>void run("openSignIn")}>{snapshot.phase==="verified"?"Complete account":"Sign in"}</button>}
      {snapshot.phase==="verified"&&<p className="ef-caption">{snapshot.assurance.emailVerified?"Email verified.":"Email verification required."} {snapshot.assurance.profileComplete?"Profile complete.":"Profile incomplete."}</p>}
      <div className="ef-community-actions"><button type="button" className="ef-button" disabled={disabled} onClick={()=>{setDetail(null);void controller.verify();}}>Check account</button>{snapshot.phase!=="signed_out"&&lifecycle&&<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("signOut")}>Sign out</button>}</div>
      {complete&&security?.accountStatus&&<section aria-label="Username and linked accounts">
       <h3 className="ef-section-title">Profile and security</h3>
       <button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("accountStatus")}>Load account details</button>
       {currentDetail&&<><p className="ef-caption">Linked sign-in methods: {currentDetail.linkedProviders.map(p=>p==="email"?"Email": "Google").join(", ")||"None reported"}.</p><p className="ef-caption">Multi-factor assurance for this session: {currentDetail.mfaSatisfied?"Verified":"Not verified"}.</p>
        <p className="ef-caption">{currentDetail.nextRenameEpoch===null||!Number.isFinite(new Date(currentDetail.nextRenameEpoch*1000).getTime())?"Username change availability is determined by the service.":("Next username change: "+new Date(currentDetail.nextRenameEpoch*1000).toLocaleString())}</p>
        <form onSubmit={e=>{e.preventDefault();const input={expectedUsername:currentDetail.username,username:username.trim()};if(validPresentedRename(input))void run("renameAccount",[input]);}}>
         <label>Username<input className="ef-community-input" value={username} maxLength={24} onChange={e=>setUsername(e.target.value)} disabled={disabled} autoComplete="off"/></label>
         <p className="ef-caption">3–24 letters, numbers or underscores. Start and end with a letter or number.</p>
         <button type="submit" className="ef-button" data-variant="primary" disabled={disabled||username.trim()===currentDetail.username||!validPresentedRename({expectedUsername:currentDetail.username,username:username.trim()})}>Change username</button>
        </form></>}
      </section>}
      {security?.rememberSession&&<section aria-label="Remembered sessions"><h3 className="ef-section-title">This device</h3><p className="ef-caption">Optional. erafield uses Windows encrypted storage for a remembered session. Your password and email codes are never stored. Sign-out removes the remembered session.</p><div className="ef-community-actions">{complete?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("rememberSession")}>Remember this device</button>:snapshot.phase==="signed_out"?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("restoreRememberedSession")}>Resume remembered session</button>:null}<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("forgetRememberedSession")}>Forget this device</button></div></section>}
      {!security&&<p className="ef-caption">Additional account-management and remembered-session options are not configured in this build.</p>}
      {staffAllowed&&<button type="button" className="ef-button" onClick={()=>{setExpanded(false);setStaffOpen(true);}}>Staff administration</button>}
      {notice&&<p role="status" className="ef-caption ef-account-notice">{notice}</p>}
    </div></AccountDialog>}
    {staffOpen&&staffAllowed&&<AccountDialog title="Staff administration" onDismiss={()=>setStaffOpen(false)}><WorkshopUncertainty controller={controller}/><StaffModerationPanel controller={controller}/></AccountDialog>}
    {!expanded&&notice&&<p role="status" className="ef-caption ef-account-notice">{notice}</p>}
  </section>;
}
export function NativeCloudCampaigns({controller}){
 if(!hasConnectedContent())return null;
 return <section className="ef-panel ef-community-section ef-native-cloud-campaigns" aria-label="Cloud campaigns"><h2 className="ef-heading">Cloud campaigns</h2><p>Manage private campaign archives when your account is verified.</p><CloudArchiveDownload controller={controller}/><p className="ef-caption">Automatic cloud synchronization is not active.</p></section>;
}
function ClosedCommunityPanel({onOpenScenarios,onOpenGames,onCreateScenario,createDisabled,accountController,localScenarios,localGames,headingProvided}) {
  const [capability,setCapability] = useState(CLOSED_COMMUNITY);
  const [section,setSection]=useState("discover");
  useEffect(() => {
    const abort = new AbortController();
    readCommunityCapability({request:(url,options)=>fetch(url,options),origin:window.location.origin,
      desktop:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP),signal:abort.signal})
      .then(value=>{if(!abort.signal.aborted)setCapability(value);});
    return ()=>abort.abort();
  },[]);
  const account=useSyncExternalStore(accountController?.subscribe??noAccountSubscribe,accountController?.getSnapshot??noAccountSnapshot,accountController?.getSnapshot??noAccountSnapshot);
  const publishing=hasNativeOutboundContent();
  const verified=account?.phase==="verified"&&account.assurance?.emailVerified===true&&account.assurance?.profileComplete===true;
  return <section className="ef-community ef-community-destination" data-shell-hosted="" data-atlas-landing="" aria-label="erafield Community">
    {!headingProvided&&<header className="ef-hub-mobile-heading"><h2 className="ef-heading">Community Hub</h2><p>Discover and share scenarios with other players.</p></header>}
    <nav className="ef-hub-nav ef-atlas-hub-nav" aria-label="Community sections">
      {[["discover","Discover"],["saved","Saved scenarios"],["create","My Workshop"]].map(([key,label])=><button type="button" aria-pressed={section===key} key={key} onClick={()=>setSection(key)}>{label}</button>)}
      <button type="button" className="ef-button ef-hub-creator" disabled={createDisabled} onClick={onCreateScenario??onOpenScenarios}>{onCreateScenario?"+ Create a scenario":"Open Scenario Atlas"}</button>
    </nav>
    <WorkshopUncertainty controller={accountController}/>
    {section==="discover"?<><ErafieldPublicCatalogue accountController={accountController}/>{capability.mode==="unavailable"&&!hasNativeLibraryContent()&&<p className="ef-caption ef-atlas-availability">Online installation is not configured in this build. Local scenarios remain available.</p>}</>:
    section==="saved"?<SavedScenarioCollection controller={accountController} onDiscover={()=>setSection("discover")}/>:
    <section className="ef-atlas-workshop"><header className="ef-discovery-shelf-heading"><div><span className="ef-landing-kicker">Creator studio</span><h2 className="ef-heading">My Workshop</h2><p>Create alternate histories, manage publications and review their versions.</p></div><button type="button" className="ef-button" onClick={onOpenScenarios}>Open Scenario Atlas</button></header>{!publishing&&<div className="ef-atlas-empty"><h3 className="ef-heading">Publishing is not enabled yet</h3><p>Workshop publishing is not available in this build. You can still create and edit local scenarios in Scenarios.</p></div>}<CreatorPublicationManager controller={accountController}/>{publishing&&<ErafieldNativeOutbound controller={accountController} localScenarios={localScenarios} localGames={localGames}/>}<p className="ef-caption">Private campaign restoration belongs in Worlds.</p><button type="button" className="ef-button" onClick={onOpenGames}>Open Worlds</button></section>}
  </section>;
}

// The ordinary menu passes no private-operation controller. Only the explicit disposable test
// composition can exercise the interactive view; the normal server stays closed.
export default function ErafieldCommunityPanel({qaController=null,accountController=null,onOpenScenarios,onOpenGames,onCreateScenario,createDisabled=false,initialTab,shellHosted=false,headingProvided=false,localScenarios=[],localGames=[]}) {
  return qaController&&!accountController ? <ErafieldCommunityWorkbench controller={qaController} {...{onOpenScenarios,onOpenGames,initialTab,shellHosted,headingProvided,localScenarios}} /> : <ClosedCommunityPanel {...{onOpenScenarios,onOpenGames,onCreateScenario,createDisabled,localScenarios,localGames,headingProvided}} accountController={qaController?null:accountController} />;
}
