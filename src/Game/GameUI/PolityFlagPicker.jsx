import FlagPacks from "./FlagPacks.jsx";
import React,{useEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {builtInFlagChoices,filterBuiltInFlags,suggestedBuiltInFlag} from "../../Editor/builtInFlags.js";
import {FLAG_ACCEPT,fileToFlagDataUrl} from "../../Editor/flagImage.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {groupFlag} from "../../runtime/groups.js";
import {listFlags,saveFlag} from "../../runtime/flagLibrary.js";
import {projectLimit} from "../../../server/flagDesign.js";
import FlagBrowser from "./FlagBrowser.jsx";
import FlagWorkspace from "./FlagWorkspace.jsx";
import {FlagExports} from "./FlagStudio.jsx";
import {templates,previewFlag,renderFlag,editable,readDesignFile} from "./flagArt.js";
import "./polityFlagPicker.css";

const sources=[["built","Built-in"],["map","In this world"],["mine","My flags"],["packs","Packs"],["browse","Community"],["templates","Templates"]];
function Preview({label,url}){
  return <div className="fp-preview"><small>{label}</small>
    {url?<img alt={label} src={bundledFlagUrl(url)}/>:<p>No flag</p>}</div>;
}

export default function PolityFlagPicker({ownerCode,currentFlag,groupMode=false,groupFlags,mapFlags={},author="",onPick,onClose,canRemove=!!currentFlag}){
  const dialog=useRef(null),file=useRef(null),working=useRef(false);
  const [tab,setTab]=useState("built"),[query,search]=useState(""),[mine,setMine]=useState([]);
  const [pending,stage]=useState(null),[error,warn]=useState(""),[busy,setBusy]=useState(false);
  const [draft,setDraft]=useState(null),[editing,edit]=useState(false);
  const built=useMemo(()=>builtInFlagChoices(),[]);
  const suggested=groupMode?null:suggestedBuiltInFlag(built,ownerCode);
  const original=currentFlag||suggested?.imageUrl;
  useEffect(()=>{
    const el=dialog.current;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    if(tab!=="mine")return;
    let live=true;
    listFlags().then(flags=>{if(live)setMine(flags);}).catch(()=>{if(live)warn("Could not load My flags.");});
    return ()=>{live=false;};
  },[tab]);
  const action=async fn=>{
    if(working.current)return;
    working.current=true;setBusy(true);warn("");
    try{await fn();}catch(e){warn(e.message||"Unable to use this flag.");}
    finally{working.current=false;setBusy(false);}
  };
  const cancel=()=>{
    if(working.current)return;
    if(editing){edit(false);warn("");}else onClose();
  };
  const apply=async url=>{
    if(await onPick(url)===false)throw Error("Could not save this flag. Your earlier flag is unchanged.");
    onClose();
  };
  const choose=(url,name)=>{stage({url,name});warn("");};
  const openDesign=async row=>{
    if(row)setDraft(await editable({name:row.name,design:row.design}));
    else if(!draft)setDraft(await editable(templates.at(-1)));
    edit(true);
  };
  const saveDesign=()=>action(async()=>{
    const dataUrl=await renderFlag(draft.design);
    await saveFlag({name:draft.name.trim(),design:draft.design,dataUrl,saveAsCopy:true});
    await apply(dataUrl);
  });
  const upload=e=>{
    const image=e.target.files?.[0];e.target.value="";
    if(!image)return;
    action(async()=>{
      if(image.name.toLowerCase().endsWith(".json")){
        if(image.size>4*(projectLimit+512))throw Error("Invalid flag file.");
        return openDesign(readDesignFile(await image.text()));
      }
      if(image.size>8*1024*1024)throw Error("Choose an image under 8 MB.");
      const dataUrl=await fileToFlagDataUrl(image),name=image.name.replace(/\.[^.]+$/,"")||ownerCode;
      await saveFlag({name,dataUrl,author,polity:groupMode?"":ownerCode});
      setMine(await listFlags());choose(dataUrl,name);
    });
  };
  const results=useMemo(()=>{
    if(tab==="built"){
      const choices=filterBuiltInFlags(built,query);
      return suggested&&choices.includes(suggested)?[suggested,...choices.filter(row=>row!==suggested)]:choices;
    }
    const rows=tab==="map"?[
      ...Object.entries(mapFlags||{}).filter(([,url])=>typeof url==="string"&&url).map(([name,dataUrl])=>({name,dataUrl})),
      ...Object.entries(groupFlags||{}).filter(([,group])=>groupFlag(group?.flag)).map(([name,group])=>({name:name+" (group)",dataUrl:group.flag}))
    ]:tab==="mine"?mine:tab==="templates"?templates:[];
    return rows.filter(row=>row.name.toLowerCase().includes(query.trim().toLowerCase()));
  },[tab,built,query,mine,mapFlags,groupFlags,suggested]);
  return createPortal(<dialog ref={dialog} className="ef-flag-studio fp-dialog" data-design={editing}
    aria-label={editing?"Design a flag":"Choose a flag"} onCancel={e=>{e.preventDefault();cancel();}}
    onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"&&editing)e.preventDefault();}}>
    {error&&<div className="fp-error" role="alert">{error}</div>}
    {editing?<FlagWorkspace draft={draft} setDraft={setDraft} busy={busy} onCancel={cancel} onSave={saveDesign}
      exports={<FlagExports {...{draft,action,busy}}/>}/>:<>
      <header className="fp-heading">
        <h2>Choose a flag for <span data-no-translate="">{ownerCode}</span></h2>
        <button type="button" disabled={busy} onClick={()=>file.current.click()}>Upload a flag</button>
        <input hidden ref={file} type="file" accept={acceptFor(FLAG_ACCEPT+",.json")} onChange={upload}/>
        <button type="button" disabled={busy} onClick={()=>action(()=>openDesign())}>Design a flag</button>
        <button type="button" aria-label="Close flag picker" disabled={busy} onClick={cancel}>&#10005;</button>
      </header>
      <nav className="fp-tabs" aria-label="Flag sources">{sources.map(([key,label])=>
        <button key={key} type="button" aria-pressed={tab===key} disabled={busy} onClick={()=>{setTab(key);search("");warn("");}}>{label}</button>)}</nav>
      <div className="fp-body">
        <section key={tab} className="fp-results">
          {tab==="packs"?<FlagPacks onPick={choose} disabled={busy}/>:tab==="browse"?<FlagBrowser onSave={async row=>{await saveFlag(row);setTab("mine");}} onPick={choose} disabled={busy}/>:<>
            <input type="search" aria-label="Search flags" placeholder="Search flags" value={query} onChange={e=>search(e.target.value)}/>
            {!results.length&&<p>{query?"No matching flags.":"No flags in this collection yet."}</p>}
            <div className="fs-gallery">{results.map((row,i)=>{
              const url=row.imageUrl||row.dataUrl;
              return <article key={row.id||row.code||i}>
                <button className="fs-flag-card" type="button" disabled={busy} aria-pressed={!!pending&&!!url&&url===pending.url}
                  onClick={()=>action(async()=>choose(url||await renderFlag(row.design),row.name))}>
                  <img loading="lazy" src={url?bundledFlagUrl(url):previewFlag(row.design)} alt=""/>
                  <span data-no-translate="">{row.name}</span>
                </button>
                {row.design&&<button type="button" disabled={busy} onClick={()=>action(()=>openDesign(row))}>Edit a copy</button>}
              </article>;
            })}</div>
          </>}
        </section>
        <aside className="fp-inspector">
          <Preview label="Current flag" url={original}/>
          {pending?<><Preview label="Replacement" url={pending.url}/><strong data-no-translate="">{pending.name}</strong></>:
            <p>Select a flag to preview it here.</p>}
          <button type="button" className="fs-primary" disabled={busy||!pending} onClick={()=>action(()=>apply(pending.url))}>Apply flag</button>
          {canRemove&&<button type="button" disabled={busy} onClick={()=>action(()=>apply(null))}>{groupMode?"Use group tint":"Reset flag"}</button>}
          <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        </aside>
      </div>
    </>}
  </dialog>,document.body);
}
