import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CLOSED_COMMUNITY, readCommunityCapability } from "../../runtime/erafieldCommunityContract.js";
import "./erafieldCommunity.css";
import ErafieldCommunityWorkbench from "./ErafieldCommunityWorkbench.jsx";
import ErafieldPublicCatalogue from "./ErafieldPublicCatalogue.jsx";
import ErafieldNativeOutbound,{hasNativeOutboundContent} from "./ErafieldNativeOutbound.jsx";
import {CloudArchiveDownload,hasConnectedContent,hasNativeLibraryContent} from "./ErafieldConnectedContent.jsx";
import {isErafieldAccountController} from "../../runtime/erafieldAccountController.js";
import {getNativeAccountLifecycle} from "../../runtime/erafieldNativeAccountPresentation.js";

// This is the private application entrypoint, not the inherited GitHub hub.
// No account tokens, synthetic fixtures, remote calls or fake catalogue rows.
function AccountStatus({controller}) {
  const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  const lifecycle=getNativeAccountLifecycle(controller);
  const [operation,setOperation]=useState(null),[notice,setNotice]=useState("");
  const active=useRef(false),mounted=useRef(false);
  useEffect(()=>{mounted.current=true;void controller.verify();return()=>{mounted.current=false;};},[controller]);
  const run=async method=>{
    if(!lifecycle||active.current)return;
    active.current=true;setOperation(method);setNotice("");
    try{
      const result=await lifecycle[method]();
      const labels={
        signed_in_unverified:"Sign-in acknowledged. Checking the account...",
        signed_out:"Signed out.",
        sign_out_required:"Sign out of the existing session before signing in again.",
        sign_in_denied:"Sign-in denied.",
        cancelled:"Sign-in cancelled.",
        revocation_unconfirmed:"Remote sign-out could not be confirmed. Account access is unavailable in this session.",
        outcome_unknown:"The operation could not be confirmed. Check account status before retrying.",
        busy:"An account operation is already in progress.",
        unavailable:"Account operation unavailable.",
        invalid_input:"Invalid sign-in input."
      };
      if(mounted.current)setNotice(labels[result.phase]??labels.unavailable);
      if(["signed_in_unverified","signed_out"].includes(result.phase)){
        const verified=await controller.verify();
        if(mounted.current)setNotice(verified.phase==="verified"?"Account session verified.":verified.phase==="signed_out"?"Signed out.":"Account verification is not confirmed.");
      }
    }finally{active.current=false;if(mounted.current)setOperation(null);}
  };
  const messages={
    not_checked:"Account session not checked.",
    checking:"Checking account session...",
    signed_out:"No account session.",
    session_invalid:"Account session expired or no longer valid.",
    unavailable:"Account verification is unavailable.",
    verified:"Last account session check succeeded."
  };
  return <section className="ef-panel ef-community-section" aria-label="Account session">
    <h3 className="ef-heading">Account</h3>
    <p role="status">{messages[snapshot.phase]??messages.unavailable}</p>
    {snapshot.phase==="verified"&&<p className="ef-caption">{snapshot.assurance.emailVerified?"Email verified.":"Email verification required."} {snapshot.assurance.profileComplete?"Profile complete.":"Profile incomplete."}</p>}
    <p className="ef-caption">This is a session check, not permission to use Workshop or cloud operations.</p>
    <button type="button" className="ef-button" disabled={operation!==null||snapshot.phase==="checking"} onClick={()=>void controller.verify()}>Check account</button>
    {lifecycle&&<>
      {(snapshot.phase!=="verified"||snapshot.assurance.profileComplete!==true)&&<button type="button" className="ef-button" data-variant="primary" disabled={operation!==null||snapshot.phase==="checking"} onClick={()=>void run("openSignIn")}>{snapshot.phase==="verified"?"Complete account":"Sign in"}</button>}
      {snapshot.phase!=="signed_out"&&<button type="button" className="ef-button" disabled={operation!==null||snapshot.phase==="checking"} onClick={()=>void run("signOut")}>Sign out</button>}
      {notice&&<p className="ef-caption" role="status">{notice}</p>}
    </>}
  </section>;
}
function ClosedCommunityPanel({onOpenScenarios,onOpenGames,accountController,localScenarios,localGames}) {
  const [capability,setCapability] = useState(CLOSED_COMMUNITY);
  useEffect(() => {
    const abort = new AbortController();
    readCommunityCapability({request:(url,options)=>fetch(url,options),origin:window.location.origin,
      desktop:[true,"1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP),signal:abort.signal})
      .then(value=>{if(!abort.signal.aborted)setCapability(value);});
    return ()=>abort.abort();
  },[]);
  return (
    <section className="ef-community" aria-label="erafield Community">
      <header className="ef-community-intro">
        <h2 className="ef-heading">Community archive</h2>
        <p className="ef-caption" role="status">{capability.mode==="unavailable" ? (isErafieldAccountController(accountController) ? (hasConnectedContent()?(hasNativeLibraryContent()?(hasNativeOutboundContent()?"Manual publication and cloud-save preparation, verified installation and separate campaign restoration are available.":"Verified installation and separate campaign restoration are available; automatic sync and publishing are not connected."):"Verified archive downloads are available; automatic sync and publishing are not connected."):"Publishing and cloud services are not configured. Account status is shown separately.") : "Account, publishing and cloud services are not configured in this build.") : "Online services are unavailable."}</p>
      </header>
      <div className="ef-community-grid">
        {isErafieldAccountController(accountController)&&<AccountStatus controller={accountController} />}
        <section className="ef-panel ef-community-section" aria-labelledby="ef-workshop-title">
          <div className="ef-community-heading"><h3 id="ef-workshop-title" className="ef-heading">Workshop</h3><span className="ef-caption">Public catalogue</span></div>
          <ErafieldPublicCatalogue />{!hasNativeOutboundContent()&&<p className="ef-caption">{hasNativeLibraryContent()?"Publishing requires additional configured services.":"Installing and publishing scenarios require additional configured services."}</p>}
          <p className="ef-caption">You can still create, edit and import local scenarios in the Scenario Atlas.</p>
          <button type="button" className="ef-button" data-variant="primary" onClick={onOpenScenarios}>Open Scenario Atlas</button>
        </section>
        <section className="ef-panel ef-community-section" aria-labelledby="ef-cloud-title">
          <div className="ef-community-heading"><h3 id="ef-cloud-title" className="ef-heading">Cloud saves</h3><span className="ef-caption">{hasNativeLibraryContent()?"Campaign recovery":hasConnectedContent()?"Archive recovery":"Unavailable"}</span></div>
          <CloudArchiveDownload controller={accountController}/>
          <p className="ef-caption">Your existing local campaigns remain in the Cabinet. Automatic cloud synchronization is not active.</p>
          <button type="button" className="ef-button" onClick={onOpenGames}>Open the Cabinet</button>
        </section>
        <ErafieldNativeOutbound controller={accountController} localScenarios={localScenarios} localGames={localGames}/>
      </div>
    </section>
  );
}

// The ordinary menu passes no private-operation controller. Only the explicit disposable test
// composition can exercise the interactive view; the normal server stays closed.
export default function ErafieldCommunityPanel({qaController=null,accountController=null,onOpenScenarios,onOpenGames,initialTab,shellHosted=false,headingProvided=false,localScenarios=[],localGames=[]}) {
  return qaController&&!accountController ? <ErafieldCommunityWorkbench controller={qaController} {...{onOpenScenarios,onOpenGames,initialTab,shellHosted,headingProvided,localScenarios}} /> : <ClosedCommunityPanel {...{onOpenScenarios,onOpenGames,localScenarios,localGames}} accountController={qaController?null:accountController} />;
}
