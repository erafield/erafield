import React, { useEffect, useRef } from "react";
import { GAME_BRAND, GAME_BUILD } from "../../../runtime/erafieldVersion.js";
import { getStoredLanguage } from "../../../runtime/i18n.js";
import { formatGameDateShort } from "../../../runtime/gameDates.js";
import { AtlasGlobe, globeFocus, PathArt } from "./AtlasArt.jsx";
import AtlasCover from "../AtlasCover.jsx";
import "./atlasMenu.css";

const lines = {
  arrow: "M4 12h16m-7-7 7 7-7 7",
  settings: "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  pause: "M9 5v14m6-14v14",
  play: "M7 4v16l12-8Z",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  dots: "M5 11h.5v1H5zM12 11h.5v1H12zM19 11h.5v1H19z",
  close: "M6 6l12 12M6 18 18 6",
  plus: "M5 12h14M12 5v14",
};
function Pen({name}) {
  return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={name==="dots"?2.7:1.75}><path d={lines[name]}/></svg>;
}

export function AtlasHeader({tabs, current, onTab, onHistory, onSettings, onDebug, onReplay, onTour, account, paused, onMotion, children}) {
  const panel = useRef(null);
  useEffect(() => {
    const close = e => {
      if (!panel.current?.open) return;
      if (e.key==="Escape" || !panel.current.contains(e.target)) {
        panel.current.open=false;
        if (e.key==="Escape") panel.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown",close);
    document.addEventListener("keydown",close);
    document.addEventListener("focusin",close);
    return () => {
      document.removeEventListener("pointerdown",close);
      document.removeEventListener("keydown",close);
      document.removeEventListener("focusin",close);
    };
  },[]);
  const motionLabel = paused ? "Resume motion" : "Pause motion";
  return <header className="la-header">
    <button className="la-logo" type="button" aria-label="Update history" title="Update history" onClick={onHistory}>
      <img alt="" src={GAME_BRAND.logoUrl}/><span data-no-translate="">erafield</span>
    </button>
    <nav className="la-tabs" aria-label="Main menu">
      {[{id:"home",label:"Home"}, ...tabs].map(tab=>
        <button key={tab.id} type="button" aria-current={current===tab.id?"page":undefined} onClick={()=>onTab(tab.id)}>{tab.label}</button>)}
    </nav>
    <div className="la-tools">
      {account}
      <button type="button" className="la-tool la-motion" onClick={onMotion} title={motionLabel} aria-label={motionLabel}><Pen name={paused?"play":"pause"}/></button>
      {onSettings&&<button type="button" className="la-tool" title="Settings" aria-label="Settings" onClick={onSettings}><Pen name="settings"/></button>}
      <details className="la-options" ref={panel}>
        <summary className="la-tool" aria-label="More options" title="More options"><Pen name="dots"/></summary>
        <div onClick={e=>{if(e.target.closest("button")) panel.current.open=false;}}>
          <button type="button" onClick={onReplay}>Replay setup</button>
          <button type="button" onClick={onTour}>Guided first turn</button>
          <button type="button" onClick={onMotion}>{motionLabel}</button>
          <button type="button" onClick={onHistory}>Update history</button>
          {onDebug&&<button type="button" onClick={onDebug}>AI debug console</button>}
          {children}
        </div>
      </details>
    </div>
  </header>;
}

const paths = [
  ["play","New campaign","Choose a world and a country."],
  ["create","World Designer","Create a world or edit one you own."],
  ["explore","Community","Discover worlds and flags."],
];

export function AtlasHome({game, loaded, paused, onContinue, onDetails, onPath, busy, updateCheck}) {
  const country = game?.country || game?.name;
  return <section className="la-home">
    <div className="la-stage">
      <div className="la-copy">
        {game ? <>
          <div className="la-eyebrow">Continue playing</div>
          <h1 data-no-translate="">{country || "Current game"}</h1>
          <div className="la-record">
            <div className="la-cover"><AtlasCover url={game.coverImageUrl} date={game.currentDate}/></div>
            <div><h2 data-no-translate="">{game.scenarioName || game.name}</h2>
              <p><span data-no-translate="">{formatGameDateShort(game.currentDate,getStoredLanguage()) || game.currentDate}</span><i/> <span>Round</span> {game.round || 1}</p>
            </div>
          </div>
          <div className="la-actions">
            <button type="button" className="la-gold" disabled={busy} onClick={()=>onContinue(game.id)}>{game.scenarioMissing?"Find missing world":"Resume campaign"} <Pen name="arrow"/></button>
            <button type="button" className="la-outline" onClick={()=>onDetails(game.id)}>View details</button>
          </div>
        </> : <>
          <div className="la-eyebrow">Welcome to erafield</div>
          <h1>A living world<br/><em>across time.</em></h1>
          {loaded ? <button type="button" className="la-gold" onClick={()=>onPath("practice")}><Pen name="book"/> Try the guided first turn</button> : <p role="status">Opening your library…</p>}
        </>}
      </div>
      <div className="la-sphere"><AtlasGlobe paused={paused} {...globeFocus(country)}/></div>
    </div>
    <div className="la-routes">
      {paths.map(([to,title,subtitle],i)=><button type="button" key={to} onClick={()=>onPath(to)}>
        <span className="la-woodcut"><PathArt index={i}/></span>
        <span className="la-route-copy"><strong>{title}</strong><small>{subtitle}</small></span><Pen name="arrow"/>
      </button>)}
    </div>
    <div className="la-base">
      <button type="button" onClick={()=>onPath("practice")}><Pen name="book"/> Guided first turn</button>
      <div className="la-build">
        <span data-no-translate="">{GAME_BUILD && "v"+GAME_BUILD.gameVersion}</span>
        {updateCheck}
      </div>
      <button type="button" onClick={()=>onPath("replay")}>Replay setup <Pen name="arrow"/></button>
    </div>
  </section>;
}

// Choosing the designer must not create an empty world just by visiting the page.
export function AtlasDesigner({onCreate, onImport, onDismiss, busy}) {
  return <section className="la-design">
    <PathArt index={1}/>
    <div><h2>World Designer</h2><p>Start from scratch, import a world or open a world's menu below to edit it.</p></div>
    <div className="la-actions">
      <button type="button" disabled={busy} className="la-gold" onClick={onCreate}><Pen name="plus"/> Create World</button>
      <button type="button" disabled={busy} className="la-outline" onClick={onImport}>Import World</button>
    </div>
    <button type="button" className="la-tool" aria-label="Close" onClick={onDismiss}><Pen name="close"/></button>
  </section>;
}
