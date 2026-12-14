import { GAME_LOADING_LOGO_URL } from "../../runtime/erafieldVersion.js";
import DisclosureChevron from "./DisclosureChevron.jsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CLOSED_COMMUNITY, readCommunityCapability } from "../../runtime/erafieldCommunityContract.js";
import "./erafieldCommunity.css";
import ErafieldCommunityWorkbench from "./ErafieldCommunityWorkbench.jsx";
import ErafieldPublicCatalogue from "./ErafieldPublicCatalogue.jsx";
import ErafieldNativeOutbound,{hasNativeOutboundContent} from "./ErafieldNativeOutbound.jsx";
import {CloudArchiveDownload,hasCloudContent,hasNativeLibraryContent} from "./ErafieldConnectedContent.jsx";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {getNativeAccountLifecycle,getNativeAccountSecurity,getNativeAccountDetails,nativeAccountDetailsDue} from "../../runtime/erafieldNativeAccountPresentation.js";
import {validPresentedRename} from "../../runtime/erafieldAccountSecurityProjection.js";
import {canPresentStaff,CreatorPublicationManager,StaffModerationPanel,WorkshopUncertainty,SavedScenarioCollection} from "./ErafieldWorkshopLifecycle.jsx";

// This is the private application entrypoint, not the inherited GitHub hub.
// No account tokens, synthetic fixtures, remote calls or fake catalogue rows.
const noAccountSnapshot=()=>null,noAccountSubscribe=()=>()=>{};
const progressLabels={openSignIn:"Waiting for the account window...",signOut:"Signing out...",accountStatus:"Checking account settings...",renameAccount:"Updating your username...",rememberSession:"Securing this device...",restoreRememberedSession:"Restoring your account session...",forgetRememberedSession:"Removing the remembered session..."};
const feedbackLabels={signed_in_unverified:"Sign-in acknowledged.",signed_in_session_only:"Signed in for this session. Secure remembered storage was unavailable.",signed_out:"Signed out.",sign_out_required:"Sign out before signing in again.",sign_in_denied:"Sign-in denied.",cancelled:"Sign-in cancelled.",revocation_unconfirmed:"Remote session revocation could not be confirmed. Account access is fenced.",outcome_unknown:"The result could not be confirmed. Check account status before retrying.",busy:"An account operation is already in progress.",unavailable:"Account operation unavailable.",invalid_input:"Check the submitted details.",session_invalid:"Your session is no longer verified.",session_changed:"Your session changed. Check account access again.",username_changed:"Your username has changed. Check the current account before trying again.",username_cooldown:"Your next username change is not yet available.",username_unavailable:"That username is unavailable.",remembered:"This device is now remembered.",forgotten:"The remembered session was removed from this device. This is not a remote sign-out.",storage_unavailable:"Encrypted session storage is unavailable.",sign_in_required:"Sign in again to continue.",restored:"Your remembered session was restored.",restored_session_only:"Signed in for this session only. Secure storage was unavailable.",recovery_in_progress:"Finish or cancel the current recovery operation.",complete:"Account details verified."};
function AccountGlyph({kind,size=18}){
 const shapes={user:<><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></>,device:<><rect x="4" y="4" width="16" height="13" rx="1.5"/><path d="M2 21h20"/></>,shield:<><path d="M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5z"/><path d="m8 12 3 3 5-6"/></>,close:<path d="m6 6 12 12M18 6 6 18"/>,refresh:<path d="M20 8a8 8 0 0 0-14-2L3 9m0 0V3m0 6h6M4 16a8 8 0 0 0 14 2l3-3m0 0v6m0-6h-6"/>,signIn:<path d="M14 4h6v16h-6M3 12h13m-4-4 4 4-4 4"/>,signOut:<path d="M10 4H4v16h6m-2-8h13m-4-4 4 4-4 4"/>};
 return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{shapes[kind]}</svg>;
}
function AccountDialog({title,onDismiss,children,account=false}){
 const ref=useRef(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open){if(account)dialog.show();else dialog.showModal();}return()=>{if(dialog?.open)dialog.close();};},[account]);
 const content=<dialog ref={ref} className={"ef-atlas-account-dialog"+(account?" ef-account-card-dialog ef-account-modeless":"")} aria-label={title} aria-modal={account?false:undefined} onKeyDown={e=>{if(account&&e.key==="Escape"){e.preventDefault();e.stopPropagation();onDismiss();}}} onCancel={e=>{e.preventDefault();onDismiss();}}><header><div><h2 className="ef-heading">{title}</h2>{account&&<p>Your community account and this device.</p>}</div><button className="ef-button ef-account-close" type="button" aria-label="Close" onClick={onDismiss}><AccountGlyph kind="close"/></button></header>{children}</dialog>;
 return account?createPortal(content,document.body):content;
}
function AccountProgress(){return <img className="oh-loading-logo" src={GAME_LOADING_LOGO_URL} alt="" width="18" height="18"/>;}
const providerLabels={email:"Email",google:"Google",discord:"Discord"};
const statusText={not_checked:"Checking account...",checking:"Checking account...",signed_out:"Signed out",session_invalid:"Session expired",unavailable:"Account connection unavailable",restoring:"Restoring account...",reconnecting:"Reconnecting account...",verified:"Account verified"};
export function AccountStatus({controller}) {
 const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const lifecycle=getNativeAccountLifecycle(controller),security=getNativeAccountSecurity(controller);
 const [operation,setOperation]=useState(null),[notice,setNotice]=useState(""),[expanded,setExpanded]=useState(false),[,refreshDetails]=useState(0),[username,setUsername]=useState("");
 const active=useRef(false),mounted=useRef(false);
 const [staffOpen,setStaffOpen]=useState(false),staffAllowed=canPresentStaff(controller);
 useEffect(()=>{if(!staffAllowed)setStaffOpen(false);},[staffAllowed]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[controller]);
 const verifiedPhase=snapshot.phase==="verified";
 const complete=verifiedPhase&&snapshot.assurance.emailVerified===true&&snapshot.assurance.profileComplete===true;
 const name=complete?snapshot.assurance.username:null,quietName=controller.getQuietDisplayName();
 const quiet=snapshot.phase==="checking"&&quietName!==null,displayName=name??quietName;
 const currentDetail=getNativeAccountDetails(controller);
 const detailDue=nativeAccountDetailsDue(controller);
 useEffect(()=>{if(expanded&&currentDetail)setUsername(currentDetail.username);},[expanded,currentDetail]);
 const disabled=operation!==null||snapshot.phase==="checking",progress=operation||snapshot.phase==="checking"&&!quiet;
 const progressText=operation==="openSignIn"?"Signing in...":operation?progressLabels[operation]??"Working...":"Checking account...";
 const signedIn=complete||quiet;
 useEffect(()=>{if(!notice||expanded)return;const t=setTimeout(()=>setNotice(""),6000);return()=>clearTimeout(t);},[notice,expanded]);
 async function checkAccount(){
  if(active.current||controller.getSnapshot().phase==="checking")return;
  setNotice("");await controller.verify({quiet:true});
 }
 async function run(method,args=[]){
  const owner=typeof lifecycle?.[method]==="function"?lifecycle:security;
  if(!owner||typeof owner[method]!=="function"||active.current||controller.getSnapshot().phase==="checking")return;
  active.current=true;setOperation(method);setNotice("");
  if(method==="openSignIn")setExpanded(false);
  const beforeEpoch=controller.getPresentationEpoch();
  try{
   const result=await owner[method](...args);
   if(!mounted.current)return;
   setNotice(result.phase==="signed_in_unverified"?"":feedbackLabels[result.phase]??feedbackLabels.unavailable);
   if(method==="accountStatus"){
    if(result.phase==="complete"&&beforeEpoch!==null&&beforeEpoch===controller.getPresentationEpoch()&&getNativeAccountDetails(controller)){
     setUsername(result.username);setNotice("");refreshDetails(n=>n+1);
    }
   }else if(["openSignIn","signOut","restoreRememberedSession","renameAccount"].includes(method)||["session_invalid","session_changed","revocation_unconfirmed"].includes(result.phase)){
    const verified=await (controller.eventDriven?controller.refreshPresentation():controller.verify({quiet:true}));
    if(!mounted.current)return;
    if(method==="openSignIn"&&["signed_in_unverified","signed_in_session_only"].includes(result.phase)&&!["verified","restoring","reconnecting"].includes(verified.phase)){
     setNotice("Sign-in could not be verified. Check account status.");
    }else if(method==="renameAccount"&&result.phase==="complete"&&verified.phase==="verified"&&verified.assurance.username===result.username){
     setUsername(result.username);setNotice("Username updated.");
    }else if(method==="renameAccount"&&result.phase==="complete"){
     setNotice("Change acknowledged. Check account details to verify the current username.");
    }
   }
  }catch{if(mounted.current)setNotice(feedbackLabels.outcome_unknown);}
  finally{active.current=false;if(mounted.current)setOperation(null);}
 }
 return <section className="ef-landing-account" aria-label="Account session">
  <button type="button" className="ef-button ef-atlas-account-trigger" aria-haspopup="dialog" aria-expanded={expanded} aria-busy={!!progress} onClick={()=>setExpanded(v=>!v)}>{progress&&!displayName?<AccountProgress/>:<AccountGlyph kind="user"/>}<span title={displayName??undefined}>{displayName??(progress?progressText:"Account")}</span><DisclosureChevron/></button>
  {expanded&&<AccountDialog title="Account" account onDismiss={()=>setExpanded(false)}><div className="ef-account-security" aria-label="Account settings">
   <div className="ef-account-identity-card">
    <div className="ef-account-avatar" aria-hidden="true">{displayName?displayName.slice(0,1).toUpperCase():<AccountGlyph kind="user" size={24}/>}</div>
    <div className="ef-account-identity-copy"><strong>{signedIn?displayName??"Your account":snapshot.phase==="signed_out"?"You're signed out":snapshot.phase==="verified"?"Complete your account":statusText[snapshot.phase]??statusText.unavailable}</strong><p role="status" className={signedIn?"ef-account-signed-in":"ef-caption"}>{signedIn?<><span aria-hidden="true"/>Signed in</>:snapshot.phase==="signed_out"?"Continue with your erafield account.":snapshot.phase==="verified"?"Your profile needs attention.":snapshot.phase==="reconnecting"?"Last-known account. Reconnecting; online actions require verification.":snapshot.phase==="restoring"?"Restoring your account without blocking local gameplay.":"Check account status or sign in again."}</p></div>
    {signedIn&&lifecycle?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("signOut")}><AccountGlyph kind="signOut"/>Sign out</button>:lifecycle?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("openSignIn")}><AccountGlyph kind="signIn"/>{verifiedPhase?"Complete account":"Sign in"}</button>:null}
   </div>
   {snapshot.phase!=="signed_out"&&!signedIn&&lifecycle&&<button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void run("signOut")}>Sign out</button>}
   {security?.rememberSession&&<section aria-label="Remembered sessions"><h3 className="ef-account-kicker">This device</h3><div className="ef-account-device-card"><div className="ef-account-device-main"><span className="ef-account-device-icon"><AccountGlyph kind="device" size={22}/></span><div className="ef-account-identity-copy"><strong>{snapshot.persistence==="remembered"?"Device remembered":"Remembered session"}</strong><p className="ef-caption">Stay signed in across restarts on this PC.</p></div>{signedIn?<button type="button" className="ef-button" disabled={disabled||snapshot.persistence==="remembered"} onClick={()=>void run("rememberSession")}>{snapshot.persistence==="remembered"?"Remembered":"Keep signed in"}</button>:snapshot.phase==="signed_out"?<button type="button" className="ef-button" data-variant="primary" disabled={disabled} onClick={()=>void run("restoreRememberedSession")}>Resume session</button>:null}</div><button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void run("forgetRememberedSession")}>Forget this device</button></div><p className="ef-account-device-note"><AccountGlyph kind="shield"/><span>Encrypted Windows storage. Passwords and email codes are never saved. Signing out clears the remembered session.</span></p></section>}
   {signedIn&&security?.accountStatus&&<section className="ef-account-profile" aria-label="Username and linked accounts">
    <div className="ef-account-section-header"><h3 className="ef-account-kicker">Profile and security</h3><button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("accountStatus")}>{currentDetail?"Refresh details":"Account details"}</button></div>{currentDetail&&detailDue&&<p className="ef-caption">Last verified details. Refresh to check for changes.</p>}
    {currentDetail&&<><p className="ef-caption">Linked sign-in methods: {currentDetail.linkedProviders.map(p=>providerLabels[p]).join(", ")||"None reported"}.</p><p className="ef-caption">Multi-factor assurance{verifiedPhase?" for this session":" (last verified)"}: {(verifiedPhase?snapshot.assurance.mfaSatisfied:currentDetail.mfaSatisfied)?"Verified":"Not verified"}.</p><p className="ef-caption">{currentDetail.nextRenameEpoch===null||!Number.isFinite(new Date(currentDetail.nextRenameEpoch*1000).getTime())?"Username change availability is determined by the service.":("Next username change: "+new Date(currentDetail.nextRenameEpoch*1000).toLocaleString())}</p>
     <form onSubmit={e=>{e.preventDefault();const input={expectedUsername:currentDetail.username,username:username.trim()};if(validPresentedRename(input))void run("renameAccount",[input]);}}><label>Username<input className="ef-community-input" value={username} maxLength={24} onChange={e=>setUsername(e.target.value)} disabled={disabled} autoComplete="off"/></label><p className="ef-caption">3-24 letters, numbers or underscores. Start and end with a letter or number.</p><button type="submit" className="ef-button" data-variant="primary" disabled={disabled||username.trim()===currentDetail.username||!validPresentedRename({expectedUsername:currentDetail.username,username:username.trim()})}>Change username</button></form></>}
   </section>}
   {!security&&<p className="ef-caption">Additional account-management options are not configured in this build.</p>}
   {staffAllowed&&<button type="button" className="ef-button" onClick={()=>{setExpanded(false);setStaffOpen(true);}}>Staff administration</button>}
   <footer className="ef-account-footer"><button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void checkAccount()}><AccountGlyph kind="refresh"/>Check account</button><span className="ef-caption">{progress?progressText:"Session maintenance is automatic"}</span></footer>
   {notice&&<p role="status" className="ef-account-feedback">{notice}</p>}
  </div></AccountDialog>}
  {staffOpen&&staffAllowed&&<AccountDialog title="Staff administration" onDismiss={()=>setStaffOpen(false)}><WorkshopUncertainty controller={controller}/><StaffModerationPanel controller={controller}/></AccountDialog>}
  {!expanded&&notice&&<p role="status" className="ef-account-toast">{notice}</p>}
 </section>;
}
export function NativeCloudCampaigns({controller}){
 if(!hasCloudContent())return null;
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
    {!headingProvided&&<header className="ef-hub-mobile-heading"><h2 className="ef-heading">Community</h2><p>Discover and share scenarios with other players.</p></header>}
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
