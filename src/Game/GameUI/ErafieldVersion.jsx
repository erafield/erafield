import React, {useState} from "react";
import {GAME_BUILD,gameBuildDiagnostic} from "../../runtime/erafieldVersion.js";

function VersionStage({stage}) {
  if(stage==="development") return <>Development build</>;
  if(stage==="alpha") return <>Alpha</>;
  if(stage==="beta") return <>Beta</>;
  if(stage==="rc") return <>Release candidate</>;
  if(stage==="stable") return <>Stable</>;
  return <>Version unavailable</>;
}

export function ErafieldVersionStamp({placement="rail",identity=GAME_BUILD}) {
  return <div className="ef-version-stamp" data-placement={placement}>
    {identity?<><span className="ef-version-number" data-no-translate="">v{identity.gameVersion}</span><span><VersionStage stage={identity.stage}/></span></>:<span>Version unavailable</span>}
  </div>;
}

export function ErafieldVersionDetails({identity=GAME_BUILD}) {
  const [copyState,setCopyState]=useState("");
  const copy=async()=>{
    try {
      const text=gameBuildDiagnostic(identity);
      if(!text || typeof navigator?.clipboard?.writeText!=="function") throw Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {setCopyState("failed");}
  };
  if(!identity) return <p className="ef-caption">Version unavailable</p>;
  return <div className="ef-version-details">
    <dl>
      <dt>Game version</dt><dd data-no-translate="">{identity.gameVersion}</dd>
      <dt>Release channel</dt><dd>{identity.channel==="stable"? "Stable":"Beta"}</dd>
      <dt>Release stage</dt><dd><VersionStage stage={identity.stage}/></dd>
      <dt>Platform</dt><dd>{identity.platform==="desktop"?"Desktop":"Web"}</dd>
      <dt>Build</dt><dd data-no-translate="">{identity.build}</dd>
      <dt>Source revision</dt><dd>{identity.sourceState==="clean"?<code data-no-translate="">{identity.sourceCommit}</code>:identity.sourceState==="modified"?"Uncommitted changes":"Unavailable"}</dd>
      {identity.sourceState==="modified"&&<><dt>Base revision</dt><dd><code data-no-translate="">{identity.baseCommit}</code></dd></>}
    </dl>
    <button type="button" className="ef-button" onClick={copy}>Copy build information</button>
    <span role="status" className="ef-caption">{copyState==="copied"?"Copied":copyState==="failed"?"Copy unavailable. Select the build information instead.":""}</span>
  </div>;
}
