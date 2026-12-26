import React,{useEffect,useMemo,useRef,useState} from "react";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag,resolveWritablePolityKey} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {filterStartingPolities,selectedStartingPolity} from "./startingConditionsProjection.js";
import PolityFlagPicker from "./PolityFlagPicker.jsx";

function Flag({url}){
 const [failed,setFailed]=useState(false);
 return url&&!failed?<img src={bundledFlagUrl(url)} alt="" loading="lazy" onError={()=>setFailed(true)}/>:
   <span className="oh-start-no-flag" aria-hidden="true">&#9873;</span>;
}

export default function PolitiesWorkspace({details,countryOptions=[],initial,onSelect,busy,compact=false}){
 const id=details?.scenario?.id,world=details?.data?.world;
 const supplied=!!details?.assetStatus?.flags;
 const [query,search]=useState(""),[target,choose]=useState(initial);
 const [flags,load]=useState(null),[error,fail]=useState(false),[reload,retry]=useState(0);
 const [picker,open]=useState(false),[notice,say]=useState(""),live=useRef(false);
 async function readFlags(){
   const value=await downloadScenarioJsonAsset(id,"flags");
   if(value===null&&!supplied)return {};
   if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Could not read the scenario flags.");
   return value;
 }
 useEffect(()=>{
   live.current=true;
   let current=true;
   load(null);fail(false);
   if(id)readFlags().then(value=>{if(current)load(value);}).catch(()=>{if(current)fail(true);});
   return ()=>{current=false;live.current=false;};
 },[id,reload]);
 const index=useMemo(()=>buildPolityIdentityIndex(world??{}),[world]);
 const options=useMemo(()=>countryOptions.map(row=>{
   const polity={polityKey:row.code,name:row.name,code:world?.polityOverrides?.[row.code]?.code??row.code};
   const result=resolvePolityFlag({polity,world,flags:flags??{},identityIndex:index});
   return {...row,url:result.imageUrl,custom:result.source==="custom"};
 }),[countryOptions,world,flags,index]);
 const selected=selectedStartingPolity(options,target)??options[0];
 const visible=filterStartingPolities(options,query);
 const flag=row=><Flag key={row.url} url={row.url}/>;
 const save=async url=>{
   if(!selected||!id||busy||!flags)return false;
   // Re-read the complete asset immediately before writing. Retain every other polity.
   const latest=await readFlags();
   if(!live.current)return false;
   const key=resolveWritablePolityKey({polityKey:selected.code,code:selected.code},world);
   if(!key||latest[key]!==flags[key])throw Error("This flag has changed. Reopen Polities before applying your choice.");
   const next={...latest,[key]:url};
   if(!url)delete next[key];
   const file=new File([JSON.stringify(next)],"flags.json",{type:"application/json"});
   if(!await onSelect("flags",file))return false;
   if(live.current){load(next);say(url?"Flag saved to this scenario.":"Scenario flag reset.");}
   return true;
 };
 const key=selected&&resolveWritablePolityKey({polityKey:selected.code,code:selected.code},world);
 const action=<button type="button" className="oh-ad-back" disabled={busy||!selected||!flags}
    onClick={()=>{say("");open(true);}}>Choose flag</button>;
 const feedback=<>
   {error?<p role="alert">Could not load scenario flags. <button type="button" onClick={()=>retry(n=>n+1)}>Retry</button></p>:
    !flags?<p role="status">Loading scenario flags...</p>:notice&&<p role="status">{notice}</p>}
   {picker&&selected&&<PolityFlagPicker ownerCode={selected.name} currentFlag={selected.url} canRemove={!!flags?.[key]}
     mapFlags={flags} onClose={()=>open(false)} onPick={save}/>}
 </>;
 if(compact)return <div className="oh-ad-action-row">
   <label className="oh-ad-field">Polity<select value={selected?.code??""} disabled={busy} onChange={e=>{choose(e.target.value);say("");}}>
     {options.map(row=><option key={row.code} value={row.code}>{row.name}</option>)}
   </select></label>{action}{feedback}
 </div>;
 return <div className="oh-start-workbench">
   <aside className="oh-start-roster">
     <header><strong>Polities</strong><small>{options.length}</small></header>
     <input type="search" aria-label="Search polities" placeholder="Search polities" value={query} onChange={e=>search(e.target.value)}/>
     <div className="oh-start-roster-list">
       {visible.map(row=><button type="button" key={row.code} aria-pressed={selected?.code===row.code} disabled={busy}
         onClick={()=>{choose(row.code);say("");}}>{flag(row)}<span data-no-translate="">{row.name}</span></button>)}
       {!visible.length&&<p>No matching polities.</p>}
     </div>
     <footer>{visible.length} / {options.length}</footer>
   </aside>
   <section className="oh-start-centre">
     {selected?<><header><h1 data-no-translate="">{selected.name}</h1>
       <p>Flag changes are saved immediately to this scenario. Existing campaigns are unaffected.</p></header>
       <div className="oh-ad-card fp-polity">
         {flags&&flag(selected)}
         <div>{flags&&(selected.custom?"Scenario flag":selected.url?"Default flag":"No flag assigned")}</div>
         {action}
       </div></>:<p>No polities in this scenario.</p>}
     {feedback}
   </section>
   <aside className="oh-context-inspector oh-start-inspector">
     <header><strong>Campaign preview</strong></header>
     {selected&&<div className="oh-start-preview">{flag(selected)}<strong data-no-translate="">{selected.name}</strong></div>}
     <section className="oh-world-tools"><strong>Scenario flags</strong>
       <p>The Map Editor uses these same flags. Selecting a polity here keeps your starting country unchanged.</p>
     </section>
   </aside>
 </div>;
}
