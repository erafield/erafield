import {useBackdropDismiss} from "../../runtime/useBackdropDismiss.js";
import React,{useEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {JSON_URLS,readJson} from "../../runtime/assets.js";
import {getLibraryState} from "../../runtime/library.js";
import {readGameData,readWorldStateView} from "../../runtime/gameState.js";
import {resolvePolityFlag,resolveWritablePolityKey,canonicalizeFlagMap,setPolityFlag} from "../../runtime/polityFlags.js";
import {resolvePolityIdentity} from "../../runtime/polityIdentity.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {controlSessionIsCurrent} from "../../runtime/playerControlSession.js";
import {inSharedGame} from "../../multiplayer/client/sharedGameBridge.js";
import {actorStamp} from "../../../server/runtimeActorTransition.js";
import {isSimulationBusy} from "../AI/simulationStatus.js";
import {useTurnRunning} from "./useTurnRunning.js";
import {APP_HEIGHT,SAFE_TOP,SAFE_BOTTOM,SAFE_LEFT,SAFE_RIGHT} from "../../runtime/mobileUi.js";
import {flagRegistryPage,assertFlagRegistryTarget} from "./flagRegistryModel.js";
import "./atlasInspectors.css";

const ACCEPT="image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
const FlagImage=({url})=><div className="ef-flag-image">{url?<img src={bundledFlagUrl(url)} alt="" />:<span>No flag available</span>}</div>;
const knownKey=(polity,world)=>{
  const raw=resolveWritablePolityKey(polity,world);
  const known=resolvePolityIdentity(raw,world,{allowUnknown:false,requireActive:false,allowStockBase:true});
  if(!raw||known.resolved!==raw)throw new Error("Cannot change a flag without a resolvable polity identity.");
  return raw;
};
export default function PrivateFlagRegistry({polity,world,onClose,onApplied,scaleFile}){
  const targetKey=resolveWritablePolityKey(polity,world);
  const gameId=getLibraryState()?.activeGameId;
  const flagsUrl=JSON_URLS.flags;
  const dialog=useRef(null),fileInput=useRef(null),mounted=useRef(false),work=useRef(false),capture=useRef(null);
  const [flags,setFlags]=useState(null),[stage,setStage]=useState(null),[error,setError]=useState(""),[status,setStatus]=useState("");
  const [query,setQuery]=useState(""),[sort,setSort]=useState("name"),[page,setPage]=useState(0),[tab,setTab]=useState("campaign"),[busy,setBusy]=useState(false);
  const turnRunning=useTurnRunning();
  const current=useMemo(()=>resolvePolityFlag({polity,world,flags:flags||{}}),[polity,world,flags]);
  const standard=useMemo(()=>{
    const next=canonicalizeFlagMap(flags,world);delete next[targetKey];
    return resolvePolityFlag({polity,world,flags:next});
  },[flags,world,targetKey,polity]);
  const result=useMemo(()=>flagRegistryPage(flags,query,sort,page),[flags,query,sort,page]);
  useEffect(()=>{
    mounted.current=true;
    const element=dialog.current;element?.showModal();
    return()=>{mounted.current=false;if(element?.open)element.close();};
  },[]);
  useEffect(()=>{
    let cancelled=false;
    capture.current=null;setFlags(null);setStage(null);setError("");setStatus("");
    Promise.all([readGameData({force:true}),readJson(flagsUrl,{force:true})]).then(([game,stored])=>{
      if(cancelled)return;
      if(!stored||typeof stored!=="object"||Array.isArray(stored))throw new Error("The game's flags could not be read, so nothing was changed. Try again.");
      const actor=actorStamp(game);
      if(!gameId||!targetKey||!controlSessionIsCurrent(gameId,actor.revision)||getLibraryState()?.activeGameId!==gameId||JSON_URLS.flags!==flagsUrl)
        throw new Error("Flag selection is no longer current. Reopen the Flag Registry.");
      capture.current={gameId,flagsUrl,targetKey,actor};
      setFlags(stored);
    }).catch(e=>{if(!cancelled)setError(e.message||"The game's flags could not be read, so nothing was changed. Try again.");});
    return()=>{cancelled=true;};
  },[gameId,flagsUrl,targetKey]);
  const validate=async captured=>{
    const game=await readGameData({force:true});
    const liveWorld=await readWorldStateView({force:true});
    if(inSharedGame())throw new Error("Flag selection is no longer current. Reopen the Flag Registry.");
    assertFlagRegistryTarget({captured,gameId:getLibraryState()?.activeGameId,flagsUrl:JSON_URLS.flags,targetKey:knownKey(polity,liveWorld),game,sessionCurrent:controlSessionIsCurrent(captured.gameId,captured.actor.revision),busy:isSimulationBusy(),visible:mounted.current&&capture.current===captured});
    return liveWorld;
  };
  const upload=async event=>{
    const file=event.target.files?.[0];event.target.value="";
    if(!file||work.current||!capture.current)return;
    const captured=capture.current;work.current=true;setBusy(true);setError("");setStatus("");
    try{
      if(!ACCEPT.split(",").includes(file.type)||file.size>16*1024*1024)throw new Error("Choose a supported image up to 16 MiB.");
      const dataUrl=await scaleFile(file,true);
      if(!mounted.current||capture.current!==captured)return;
      setStage({kind:"image",imageUrl:dataUrl,label:file.name});
    }catch(e){if(mounted.current)setError(e.message||"Could not use that flag image.");}
    finally{work.current=false;if(mounted.current)setBusy(false);}
  };
  const apply=async()=>{
    if(work.current||!stage||!capture.current||turnRunning)return;
    const captured=capture.current,candidate=stage;
    work.current=true;setBusy(true);setError("");setStatus("");
    try{
      const liveWorld=await validate(captured);
      const next=await setPolityFlag({polity,world:liveWorld,dataUrl:candidate.kind==="restore"?null:candidate.imageUrl,validateTarget:()=>validate(captured)});
      if(!mounted.current||capture.current!==captured)return;
      if(!next)throw new Error("Could not change the flag.");
      setFlags(next);setStage(null);setStatus("Flag applied to this campaign.");onApplied?.(next);
    }catch(e){if(mounted.current)setError(e.message||"Could not change the flag.");}
    finally{work.current=false;if(mounted.current)setBusy(false);}
  };
  const disabled=busy||turnRunning||!flags;
  const requestClose=()=>{if(!work.current)onClose();};
  const backdropDismiss=useBackdropDismiss(requestClose,{nativeDialog:true});
  return createPortal(<dialog ref={dialog} {...backdropDismiss} data-ef-flag-registry="" aria-label="Flag Registry" onCancel={event=>{event.preventDefault();requestClose();}} style={{maxHeight:`calc(${APP_HEIGHT} - 2rem - ${SAFE_TOP} - ${SAFE_BOTTOM})`,maxWidth:`calc(100vw - 2rem - ${SAFE_LEFT} - ${SAFE_RIGHT})`}}>
    <header className="ef-flag-header"><div><div className="ef-inspector-kicker">National identity</div><h2>Flag Registry</h2><strong data-no-translate="">{polity?.name||targetKey}</strong></div><button type="button" className="ef-inspector-button" disabled={busy} onClick={requestClose}>Close</button></header>
    <div className="ef-flag-tabs" aria-label="Flag sources">{[["campaign","Campaign flags"],["community","Community flags"],["packs","Scenario flag packs"]].map(([key,label])=><button type="button" className="ef-inspector-button" key={key} aria-pressed={tab===key} disabled={busy} onClick={()=>{setTab(key);setQuery("");setPage(0);}}>{label}</button>)}</div>
    <div className="ef-flag-workspace">
      <section className="ef-flag-results">
        {tab==="campaign"?<>
          <div className="ef-flag-toolbar"><input type="search" aria-label="Search flags" placeholder="Search flags…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Sort flags" value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="name">Name A–Z</option><option value="stored">Stored order</option></select></div>
          <div className="ef-inspector-muted"><span data-no-translate="">{result.count} / {result.stored}</span> <span>matching campaign flags</span></div>
          {flags===null?<p>{error?"Campaign flags unavailable.":"Loading..."}</p>:!result.count?<p>No matching flags.</p>:<div className="ef-flag-grid">{result.choices.map(choice=><button type="button" key={choice.imageUrl} className="ef-flag-choice" disabled={busy} aria-pressed={stage?.kind==="image"&&stage.imageUrl===choice.imageUrl} onClick={()=>{setStage({kind:"image",imageUrl:choice.imageUrl,label:choice.label});setError("");setStatus("");}}><FlagImage url={choice.imageUrl}/><strong data-no-translate="">{choice.label}</strong>{choice.names.length>1&&<small data-no-translate="" title={choice.names.join(", ")}>{choice.names.join(" · ")}</small>}</button>)}</div>}
          {result.pages>1&&<div className="ef-flag-pagination"><button type="button" className="ef-inspector-button" disabled={result.index===0} onClick={()=>setPage(result.index-1)}>Previous</button><span data-no-translate="">{result.index+1} / {result.pages}</span><button type="button" className="ef-inspector-button" disabled={result.index+1>=result.pages} onClick={()=>setPage(result.index+1)}>Next</button></div>}
        </>:<div className="ef-flag-offline"><strong>{tab==="community"?"Community flags":"Scenario flag packs"}</strong><p>Online flag sources are unavailable in private erafield. Reuse a campaign flag or upload an image locally.</p></div>}
      </section>
      <aside className="ef-flag-preview">
        <span className="ef-inspector-kicker">Current flag</span><FlagImage url={current.imageUrl}/>
        <span className="ef-inspector-kicker">Selected flag</span><FlagImage url={stage?.kind==="restore"?standard.imageUrl:stage?.imageUrl}/>
        {stage&&<strong data-no-translate="">{stage.label}</strong>}
        <p className="ef-inspector-muted">Flag changes affect appearance, not sovereignty. Nothing is written until you apply.</p>
        <button type="button" className="ef-inspector-button" disabled={disabled} onClick={()=>fileInput.current?.click()}>Upload locally</button>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={upload}/>
        <button type="button" className="ef-inspector-button" disabled={disabled} onClick={()=>{setStage({kind:"restore",label:"Standard flag"});setStatus("");setError("");}}>Restore standard flag</button>
        <button type="button" className="ef-inspector-button" disabled={busy||!stage} onClick={()=>setStage(null)}>Clear selection</button>
        <button type="button" className="ef-inspector-primary" disabled={disabled||!stage} onClick={apply}>{busy?"Working…":"Apply flag"}</button>
        {turnRunning&&<div role="status">A turn is running. This can be changed once it ends.</div>}
        {error&&<div role="alert" className="ef-inspector-error">{error}</div>}{status&&<div role="status">{status}</div>}
      </aside>
    </div>
  </dialog>,document.body);
}
