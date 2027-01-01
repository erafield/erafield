import {CommunityAccess,CommunityLinks,CommunityDesk,AccountCommunityTools,useRefreshCommunityAccount} from "./ErafieldCommunityAdministration.jsx";
import {AccountSetupButton} from "./StaffSetupPrompt.jsx";
import FlagStudio from "./FlagStudio.jsx";
import { GAME_LOADING_LOGO_URL } from "../../runtime/erafieldVersion.js";
import DisclosureChevron from "./DisclosureChevron.jsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CONNECTED_WEB } from "../../runtime/privateBuild.js";
import { CLOSED_COMMUNITY, readCommunityCapability } from "../../runtime/erafieldCommunityContract.js";
import "./erafieldCommunity.css";
import ErafieldCommunityWorkbench from "./ErafieldCommunityWorkbench.jsx";
import ErafieldPublicCatalogue from "./ErafieldPublicCatalogue.jsx";
import {OrdinaryWorkshopStudio} from "./ErafieldOrdinaryWorkshopStudio.jsx";
import {ordinaryWorkshopBridge} from "../../runtime/erafieldOrdinaryWorkshop.js";
import ErafieldNativeOutbound,{hasNativeOutboundContent} from "./ErafieldNativeOutbound.jsx";
import {CloudArchiveDownload,hasCloudContent,hasNativeLibraryContent} from "./ErafieldConnectedContent.jsx";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
import {getNativeAccountLifecycle,getNativeAccountSecurity,getNativeAccountDetails,nativeAccountDetailsDue} from "../../runtime/erafieldNativeAccountPresentation.js";
import {validPresentedRename} from "../../runtime/erafieldAccountSecurityProjection.js";
import {canPresentStaff,CreatorPublicationManager,StaffModerationPanel,WorkshopUncertainty,SavedScenarioCollection} from "./ErafieldWorkshopLifecycle.jsx";

// This is the private application entrypoint, not the inherited GitHub hub.
// No account tokens, synthetic fixtures, remote calls or fake catalogue rows.
const noAccountSnapshot=()=>null,noAccountSubscribe=()=>()=>{};
export function MenuCommunityAccess({controller,children,menuOpen=true}) {
 return controller ? <CommunityAccess controller={controller} menuOpen={menuOpen}>{children}</CommunityAccess> : children;
}
const progressLabels={linkDiscord:"Waiting for Discord...",openSignIn:"Signing in...",signOut:"Signing out...",accountStatus:"Loading account details...",renameAccount:"Updating your username...",rememberSession:"Saving preference...",restoreRememberedSession:"Signing in...",forgetRememberedSession:"Saving preference..."};
const feedbackLabels={signed_in_unverified:"Signing in...",signed_in_session_only:"Signed in for now. You'll need to sign in again next time.",signed_out:"Signed out.",sign_out_required:"Sign out before signing in again.",sign_in_denied:"Couldn't sign in. Check your details.",cancelled:"Sign-in cancelled.",revocation_unconfirmed:"Couldn't confirm sign-out. Check your account before trying again.",outcome_unknown:"Couldn't confirm the change. Check your account before trying again.",busy:"Please wait...",unavailable:"Couldn't complete this action. Try again later.",invalid_input:"Check your details.",session_invalid:"Please sign in again.",session_changed:"Your account changed. Check your account before trying again.",username_changed:"Your username has changed. Check your profile before trying again.",username_cooldown:"You can't change your username yet.",username_unavailable:"That username is unavailable.",remembered:"You'll stay signed in on this device.",forgotten:"This device won't stay signed in. This does not sign you out elsewhere.",storage_unavailable:"Couldn't save your sign-in preference.",sign_in_required:"Sign in again to continue.",restored:"Signed in.",restored_session_only:"Signed in for now. You'll need to sign in again next time.",recovery_in_progress:"Finish or cancel password recovery first.",complete:"Account details updated."};
function AccountGlyph({kind,size=18}){
 const shapes={user:<><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></>,device:<><rect x="4" y="4" width="16" height="13" rx="1.5"/><path d="M2 21h20"/></>,shield:<><path d="M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5z"/><path d="m8 12 3 3 5-6"/></>,close:<path d="m6 6 12 12M18 6 6 18"/>,refresh:<path d="M20 8a8 8 0 0 0-14-2L3 9m0 0V3m0 6h6M4 16a8 8 0 0 0 14 2l3-3m0 0v6m0-6h-6"/>,signIn:<path d="M14 4h6v16h-6M3 12h13m-4-4 4 4-4 4"/>,signOut:<path d="M10 4H4v16h6m-2-8h13m-4-4 4 4-4 4"/>};
 return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{shapes[kind]}</svg>;
}
function AccountDialog({title,onDismiss,children,account=false}){
 const ref=useRef(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open){if(account)dialog.show();else dialog.showModal();}return()=>{if(dialog?.open)dialog.close();};},[account]);
 const content=<dialog ref={ref} className={"ef-atlas-account-dialog"+(account?" ef-account-card-dialog ef-account-modeless":"")} aria-label={title} aria-modal={account?false:undefined} onKeyDown={e=>{if(account&&e.key==="Escape"){e.preventDefault();e.stopPropagation();onDismiss();}}} onCancel={e=>{e.preventDefault();onDismiss();}}><header><div><h2 className="ef-heading">{title}</h2></div><button className="ef-button ef-account-close" type="button" aria-label="Close" onClick={onDismiss}><AccountGlyph kind="close"/></button></header>{children}</dialog>;
 return account?createPortal(content,document.body):content;
}
function AccountProgress(){return <img className="oh-loading-logo" src={GAME_LOADING_LOGO_URL} alt="" width="18" height="18"/>;}
const providerLabels={email:"Email",google:"Google",discord:"Discord"};
const discordFeedback={
 complete:"Discord linked. You can now sign in with Discord.",
 not_linked:"Discord wasn't linked to this account. Check that the verified email on Discord matches your erafield email.",
 cancelled:"Discord linking cancelled.",
 expired:"The Discord request expired. Try again.",
 denied:"Discord access was declined.",
 revocation_unconfirmed:"Couldn't confirm that the temporary Discord sign-in ended. Check your account before trying again.",
 outcome_unknown:"Couldn't confirm the Discord link. Refresh your account details before trying again."
};
const statusText={not_checked:"Checking account...",checking:"Checking account...",signed_out:"Signed out",session_invalid:"Session expired",unavailable:"Couldn't connect",restoring:"Signing in...",reconnecting:"Reconnecting...",verified:"Signed in"};
export function AccountStatus({controller}) {
 const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const refreshCommunity=useRefreshCommunityAccount();
 const lifecycle=getNativeAccountLifecycle(controller),security=getNativeAccountSecurity(controller);
 const [operation,setOperation]=useState(null),[notice,setNotice]=useState(""),[expanded,setExpanded]=useState(false),[,refreshDetails]=useState(0),[draft,setDraft]=useState(null);
 const active=useRef(false),mounted=useRef(false);
 const detailAttempt=useRef(null);
 const [linkFeedback,setLinkFeedback]=useState(null);
 const [staffOpen,setStaffOpen]=useState(false),staffAllowed=canPresentStaff(controller);
 useEffect(()=>{if(!staffAllowed)setStaffOpen(false);},[staffAllowed]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[controller]);
 const verifiedPhase=snapshot.phase==="verified";
 const complete=verifiedPhase&&snapshot.assurance.emailVerified===true&&snapshot.assurance.profileComplete===true;
 const name=complete?snapshot.assurance.username:null,quietName=controller.getQuietDisplayName();
 const quiet=snapshot.phase==="checking"&&quietName!==null,displayName=name??quietName;
 const currentDetail=getNativeAccountDetails(controller);
 const detailDue=nativeAccountDetailsDue(controller);
 const epoch=controller.getPresentationEpoch();
 const linking=operation==="linkDiscord",linked=currentDetail?.linkedProviders.includes("discord");
 // Read on demand when the card opens. The presentation cache is bound to
 // this signed-in user and failures never initiate a polling loop.
 useEffect(()=>{
  if(!expanded){detailAttempt.current=null;return;}
  if(!complete||!epoch||!security?.linkDiscord||!detailDue||detailAttempt.current===epoch||active.current)return;
  detailAttempt.current=epoch;
  void run("accountStatus");
 },[expanded,epoch,complete,security,detailDue]);
 const editableName=complete&&epoch&&typeof name==="string"?name:null;
 const username=draft?.epoch===epoch&&draft?.name===editableName?draft.value:editableName??"";
 // Verified presentation is sufficient to edit; the trusted rename still checks authority.
 useEffect(()=>{setDraft(null);},[controller,epoch,editableName,expanded]);
 function submitUsername(e){
  e.preventDefault();
  const live=controller.getSnapshot(),input={expectedUsername:editableName,username:username.trim()};
  if(live.phase==="verified"&&live.assurance?.emailVerified===true&&live.assurance?.profileComplete===true&&live.assurance?.username===editableName&&epoch!==null&&controller.getPresentationEpoch()===epoch&&input.username!==editableName&&validPresentedRename(input))void run("renameAccount",[input]);
 }
 const disabled=operation!==null||snapshot.phase==="checking",progress=operation||snapshot.phase==="checking"&&!quiet;
 const progressText=operation==="openSignIn"?"Signing in...":operation?progressLabels[operation]??"Working...":"Checking account...";
 const signedIn=complete||quiet;
 useEffect(()=>{if(!notice||expanded)return;const t=setTimeout(()=>setNotice(""),6000);return()=>clearTimeout(t);},[notice,expanded]);
 async function checkAccount(){
  if(active.current||controller.getSnapshot().phase==="checking")return;
  const previous=getWorkshopAccountScope(controller);
  setNotice("");await controller.verify({quiet:true});
  if(mounted.current && previous===getWorkshopAccountScope(controller))refreshCommunity?.();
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
   setNotice(["signed_in_unverified","complete","restored"].includes(result.phase)?"":feedbackLabels[result.phase]??feedbackLabels.unavailable);
   if(method==="linkDiscord"){
    setNotice("");
    if(beforeEpoch===controller.getPresentationEpoch()){
     setLinkFeedback({epoch:beforeEpoch,message:discordFeedback[result.phase]??feedbackLabels[result.phase]??discordFeedback.outcome_unknown});
     refreshDetails(n=>n+1);
    }
   }else if(method==="accountStatus"){
    setLinkFeedback(null);
    if(result.phase==="complete"&&beforeEpoch!==null&&beforeEpoch===controller.getPresentationEpoch()&&getNativeAccountDetails(controller)){
     setNotice("");refreshDetails(n=>n+1);
    }
   }else if(["openSignIn","signOut","restoreRememberedSession","renameAccount"].includes(method)||["session_invalid","session_changed","revocation_unconfirmed"].includes(result.phase)){
    const verified=await (controller.eventDriven?controller.refreshPresentation():controller.verify({quiet:true}));
    if(!mounted.current)return;
    if(method==="openSignIn"&&["signed_in_unverified","signed_in_session_only"].includes(result.phase)&&!["verified","restoring","reconnecting"].includes(verified.phase)){
     setNotice("Couldn't confirm sign-in. Check your account.");
    }else if(method==="renameAccount"&&result.phase==="complete"&&verified.phase==="verified"&&verified.assurance.username===result.username){
     setDraft(null);setNotice("Username updated.");
    }else if(method==="renameAccount"&&result.phase==="complete"){
     setNotice("Couldn't confirm your new username. Check your profile before trying again.");
    }
   }
  }catch{if(mounted.current)setNotice(feedbackLabels.outcome_unknown);}
  finally{active.current=false;if(mounted.current)setOperation(null);}
 }
 return <section className="ef-landing-account" aria-label="Account session">
  <button type="button" className="ef-button ef-atlas-account-trigger" aria-haspopup="dialog" aria-expanded={expanded} aria-busy={!!progress} onClick={()=>setExpanded(v=>!v)}>{progress&&!displayName?<AccountProgress/>:<AccountGlyph kind="user"/>}<span title={displayName??undefined} data-no-translate={displayName?true:undefined}>{displayName??(progress?progressText:"Account")}</span><DisclosureChevron/></button>
  {expanded&&<AccountDialog title="Account" account onDismiss={()=>setExpanded(false)}><div className="ef-account-security" aria-label="Account settings">
   <div className="ef-account-identity-card">
    <div className="ef-account-avatar" aria-hidden="true">{displayName?displayName.slice(0,1).toUpperCase():<AccountGlyph kind="user" size={24}/>}</div>
    <div className="ef-account-identity-copy"><strong data-no-translate={signedIn&&displayName?true:undefined}>{signedIn?displayName??"Your account":snapshot.phase==="signed_out"?"You're signed out":snapshot.phase==="verified"?"Complete your account":statusText[snapshot.phase]??statusText.unavailable}</strong><p role="status" className={signedIn?"ef-account-signed-in":"ef-caption"}>{signedIn?<><span aria-hidden="true"/>Signed in</>:snapshot.phase==="signed_out"?"Continue with your erafield account.":snapshot.phase==="verified"?"Your profile needs attention.":snapshot.phase==="reconnecting"?"Reconnecting...":snapshot.phase==="restoring"?"Signing in...":"Check account status or sign in again."}</p></div>
    {signedIn&&lifecycle?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("signOut")}><AccountGlyph kind="signOut"/>Sign out</button>:lifecycle?<button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("openSignIn")}><AccountGlyph kind="signIn"/>{verifiedPhase?"Complete account":"Sign in"}</button>:null}
    {signedIn&&<AccountCommunityTools/>}
   </div>
   {snapshot.phase!=="signed_out"&&!signedIn&&lifecycle&&<button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void run("signOut")}>Sign out</button>}
   {complete&&<section aria-label="Two-factor authentication" className="ef-account-authenticator">
    <h3 className="ef-account-kicker">Two-factor authentication</h3>
    <div className="ef-account-device-card">
     <div className="ef-account-device-main">
      <span className="ef-account-device-icon"><AccountGlyph kind="shield" size={22}/></span>
      <div className="ef-account-identity-copy">
       <strong>Authenticator app</strong>
       {snapshot.assurance.mfaSatisfied
        ?<p className="ef-account-signed-in"><span aria-hidden="true"/>Verified for this sign-in</p>
        :<p className="ef-caption">Use a six-digit code from your phone when you sign in.</p>}
      </div>
      {snapshot.assurance.mfaSatisfied===false&&lifecycle&&epoch&&controller.eventDriven&&
       <AccountSetupButton key={epoch} controller={controller} disabled={disabled}/>}
     </div>
    </div>
   </section>}
   {security?.rememberSession&&<section aria-label="Remembered sessions"><h3 className="ef-account-kicker">This device</h3><div className="ef-account-device-card"><div className="ef-account-device-main"><span className="ef-account-device-icon"><AccountGlyph kind="device" size={22}/></span><div className="ef-account-identity-copy"><strong>Stay signed in</strong><p className="ef-caption">Stay signed in across restarts on this PC.</p></div>{signedIn?<button type="button" className="ef-button" disabled={disabled||snapshot.persistence==="remembered"} onClick={()=>void run("rememberSession")}>{snapshot.persistence==="remembered"?"On":"Turn on"}</button>:snapshot.phase==="signed_out"?<button type="button" className="ef-button" data-variant="primary" disabled={disabled} onClick={()=>void run("restoreRememberedSession")}>Resume session</button>:null}</div><button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void run("forgetRememberedSession")}>Forget this device</button></div></section>}
   {complete&&security?.linkDiscord&&<section className="ef-account-connections" aria-label="Connected accounts">
    <h3 className="ef-account-kicker">Connected accounts</h3>
    <div className="ef-account-device-card">
     <div className="ef-account-connection">
      <div className="ef-account-identity-copy"><strong>Discord</strong>
       <p className={linked?"ef-account-signed-in":"ef-caption"}>{linking?"Waiting for Discord...":linked?<><span aria-hidden="true"/>Linked</>:operation==="accountStatus"?"Checking...":currentDetail?"Not linked":"Status unavailable"}</p>
      </div>
      {linking?<button type="button" className="ef-button" onClick={()=>void security.cancelDiscordLink()}>Cancel</button>:
       !linked&&currentDetail?<button type="button" className="ef-button" disabled={disabled}
        onClick={()=>{setLinkFeedback(null);void run("linkDiscord");}}>Link Discord</button>:
       <button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("accountStatus")}>Refresh</button>}
     </div>
     {!linked&&currentDetail&&<p className="ef-caption">{linking?"Approve the request in your browser, then return to erafield.":"Use the Discord account with the same verified email as your erafield account. Your browser will open."}</p>}
     {!linking&&linkFeedback&&linkFeedback.epoch===epoch&&<p role="status" className="ef-caption">{linkFeedback.message}</p>}
    </div>
   </section>}
   {complete&&security?.accountStatus&&<section className="ef-account-profile" aria-label="Profile">
    <h3 className="ef-account-kicker">Profile</h3>
    {editableName&&security.renameAccount&&<form onSubmit={submitUsername}><label>Username<input className="ef-community-input" value={username} maxLength={24} onChange={e=>setDraft({epoch,name:editableName,value:e.target.value})} disabled={disabled} autoComplete="off"/></label><p className="ef-caption">3-24 letters, numbers or underscores. Start and end with a letter or number.</p>{currentDetail&&currentDetail.nextRenameEpoch!==null&&Number.isFinite(new Date(currentDetail.nextRenameEpoch*1000).getTime())&&<p className="ef-caption">{"Next username change: "+new Date(currentDetail.nextRenameEpoch*1000).toLocaleString()}</p>}<button type="submit" className="ef-button" data-variant="primary" disabled={disabled||username.trim()===editableName||!validPresentedRename({expectedUsername:editableName,username:username.trim()})}>Save changes</button></form>}
    <details className="ef-account-security-details"><summary>Security details</summary><button type="button" className="ef-button" disabled={disabled} onClick={()=>void run("accountStatus")}>{currentDetail?"Refresh details":"Account details"}</button>{currentDetail&&detailDue&&<p className="ef-caption">Last verified details. Refresh to check for changes.</p>}
    {currentDetail&&<p className="ef-caption">Linked sign-in methods: {currentDetail.linkedProviders.map(p=>providerLabels[p]).join(", ")||"None reported"}.</p>}
    </details>
   </section>}

   {staffAllowed&&<button type="button" className="ef-button" onClick={()=>{setExpanded(false);setStaffOpen(true);}}>Staff administration</button>}
   <footer className="ef-account-footer"><button type="button" className="ef-button ef-account-text-action" disabled={disabled} onClick={()=>void checkAccount()}><AccountGlyph kind="refresh"/>Check account</button>{progress&&<span className="ef-caption">{progressText}</span>}</footer>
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
  const ordinary=!!ordinaryWorkshopBridge(),publishing=ordinary||hasNativeOutboundContent();
  const verified=account?.phase==="verified"&&account.assurance?.emailVerified===true&&account.assurance?.profileComplete===true;
  return <section className="ef-community ef-community-destination" data-shell-hosted="" data-atlas-landing="" aria-label="erafield Community">
    {!headingProvided&&<header className="ef-hub-mobile-heading"><h2 className="ef-heading">Community</h2><p>Discover and share worlds with other players.</p></header>}
    <nav className="ef-hub-nav ef-atlas-hub-nav" aria-label="Community sections">
      {[["discover","Featured"],["browse","Browse"],["saved","Saved worlds"],["flags","Flags"],["create","My Workshop"]].map(([key,label])=><button type="button" aria-pressed={section===key} key={key} onClick={()=>setSection(key)}>{label}</button>)}
      <CommunityLinks section={section} select={setSection}/>
      <button type="button" className="ef-button ef-hub-creator" disabled={createDisabled} onClick={onCreateScenario??onOpenScenarios}>{onCreateScenario?"+ Create a world":"Open Worlds"}</button>
    </nav>
    <WorkshopUncertainty controller={accountController}/>
    {section==="discover"||section==="browse"?<><ErafieldPublicCatalogue key={section} showFeatured={section==="discover"} accountController={accountController} onOpenScenarios={onOpenScenarios}/>{!CONNECTED_WEB&&capability.mode==="unavailable"&&!hasNativeLibraryContent()&&<p className="ef-caption ef-atlas-availability">Online downloads aren't available yet.</p>}</>:
    section==="staff"?<CommunityDesk section={section} onBack={()=>setSection("discover")}/>:
    section==="flags"?<FlagStudio verified={verified} username={verified?account.assurance.username:null}/>:
    section==="saved"?<SavedScenarioCollection controller={accountController} onDiscover={()=>setSection("discover")}/>:
    <section className="ef-atlas-workshop" data-ordinary-workshop={ordinary?true:undefined}><header className="ef-discovery-shelf-heading"><div><h2 className="ef-heading">My Workshop</h2><p>Publish a world or manage your existing listings.</p></div><button type="button" className="ef-button" onClick={onOpenScenarios}>Open Worlds</button></header>{!publishing&&<div className="ef-atlas-empty"><h3 className="ef-heading">Publishing isn't available yet</h3><p>Your local worlds remain available.</p></div>}{ordinary?<OrdinaryWorkshopStudio controller={accountController} localScenarios={localScenarios}/>:<><CreatorPublicationManager controller={accountController}/>{publishing&&<ErafieldNativeOutbound controller={accountController} localScenarios={localScenarios} localGames={localGames}/>}</>}<button type="button" className="ef-button" onClick={onOpenGames}>Open Games</button></section>}
  </section>;
}

// The ordinary menu passes no private-operation controller. Only the explicit disposable test
// composition can exercise the interactive view; the normal server stays closed.
import { useEditorPresence } from "../../runtime/discordPresence.js";

export default function ErafieldCommunityPanel({qaController=null,accountController=null,onOpenScenarios,onOpenGames,onCreateScenario,createDisabled=false,initialTab,shellHosted=false,headingProvided=false,localScenarios=[],localGames=[]}) {
  useEditorPresence("community");
  return qaController&&!accountController ? <ErafieldCommunityWorkbench controller={qaController} {...{onOpenScenarios,onOpenGames,initialTab,shellHosted,headingProvided,localScenarios}} /> : <ClosedCommunityPanel {...{onOpenScenarios,onOpenGames,onCreateScenario,createDisabled,localScenarios,localGames,headingProvided}} accountController={qaController?null:accountController} />;
}
