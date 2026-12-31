import FlagPacks from "./FlagPacks.jsx";
import PublishFlag from "./PublishFlag.jsx";
import FlagBrowser from "./FlagBrowser.jsx";
import { flagActions } from "../../runtime/web/browserServices.js";
import React,{useEffect,useRef,useState} from "react";
import {projectLimit} from "../../../server/flagDesign.js";
import FlagWorkspace,{resumeDesign} from "./FlagWorkspace.jsx";
import {FLAG_ACCEPT,fileToFlagDataUrl} from "../../Editor/flagImage.js";
import {deleteFlag,listFlags,renameFlag,saveFlag} from "../../runtime/flagLibrary.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {saveBlobToDisk,saveTextToDisk} from "../../runtime/saveFile.js";
import {templates,editable,exportLargePng,renderFlag,previewFlag,flagSvg,designFile,readDesignFile} from "./flagArt.js";
import "./flagStudio.css";

function localBlob(dataUrl) {
  const match=/^data:(image\/(?:png|jpeg|jpg|gif|webp|svg\+xml));base64,([a-z0-9+/]+=*)$/i.exec(dataUrl);
  if(!match)throw Error("Invalid flag image.");
  return new Blob([Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0))],{type:match[1]});
}
const exportDesign=row=>saveTextToDisk(designFile(row),fileName(row.name)+".flag.json");
const exportPng=row=>row.design?renderFlag(row.design):fileToFlagDataUrl(localBlob(row.dataUrl));
async function exportImage(row){
  const png=await exportPng(row);
  return saveBlobToDisk(localBlob(png),fileName(row.name)+".png");
}
const fileName=name=>name.replace(/[^\p{L}\p{N} _-]/gu,"").trim().slice(0,64)||"flag";

import { useEditorPresence } from "../../runtime/discordPresence.js";

export default function FlagStudio({onPick,verified=false,username=null,disabled=false,initial="templates"}) {
  const [page,setPage]=useState(initial),[mine,setMine]=useState([]),[query,setQuery]=useState("");
  useEditorPresence(page==="design" ? "flag-editor" : null);
  const [draft,setDraft]=useState(()=>resumeDesign()||templates.at(-1)),[session,restart]=useState(0);
  const [renaming,setRenaming]=useState(null);
  const [busy,setBusy]=useState(false),[notice,say]=useState(""),[error,warn]=useState("");
  const file=useRef(null),working=useRef(false),mounted=useRef(false);
  const {name,design}=draft;
  useEffect(()=>{
    mounted.current=true;
    return()=>{mounted.current=false;};
  },[]);
  useEffect(()=>{
    if(page!=="mine")return;
    let live=true;
    listFlags().then(flags=>{if(live&&!working.current)setMine(flags);});
    return()=>{live=false;};
  },[page]);
  const switchPage=key=>{setRenaming(null);setPage(key);setQuery("");warn("");say("");};
  const action=async fn=>{
    if(working.current)return;
    working.current=true;setBusy(true);warn("");say("");
    try{await fn();}catch(e){warn(e.message||"Unable to complete that action.");}
    finally{working.current=false;setBusy(false);}
  };
  const edit=async row=>{
    const project=await editable({name:row.name,design:row.design});
    setDraft(project);restart(i=>i+1);switchPage("design");
  };
  const save=async body=>{
    const saved=await saveFlag(body);
    if(page==="mine")setMine(await listFlags());
    switchPage("mine");say("Saved on this device. "+saved.name);
  };
  const rename=(event,row)=>{
    event.preventDefault();
    const next=renaming.name.trim();
    if(!next||busy||disabled)return;
    action(async()=>{
      const updated=await renameFlag(row.id,next);
      setMine(items=>items.map(item=>item.id===updated.id?updated:item));
      setRenaming(null);
      setQuery("");
      say("Renamed on this device. "+updated.name);
    });
  };
  const upload=e=>{
    const image=e.target.files?.[0];e.target.value="";
    if(image)action(async()=>{
      if(image.name.toLowerCase().endsWith(".json")){
        if(image.size>4*(projectLimit+512))throw Error("Invalid flag file.");
        await edit(readDesignFile(await image.text()));
        say("Design opened. Save a copy to keep it on this device.");
        return;
      }
      if(image.size>8*1024*1024)throw Error("Choose an image under 8 MB.");
      await save({name:image.name.replace(/\.[^.]+$/,""),dataUrl:await fileToFlagDataUrl(image)});
    });
  };
  const pick=async row=>{
    const dataUrl=row.dataUrl?await fileToFlagDataUrl(localBlob(row.dataUrl)):await renderFlag(row.design);
    if(mounted.current)onPick?.(dataUrl,row.name);
  };
  const list=page==="mine"?mine:templates;
  const results=list.filter(row=>row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="ef-flag-studio" aria-label="Flag studio">
    <div className="fs-nav">
      {[["browse","Browse"],["mine","My flags"],["packs","Packs"],["templates","Templates"],["design","Design a flag"]].map(([key,title])=>
        <button type="button" key={key} aria-pressed={page===key} onClick={()=>switchPage(key)}>{title}</button>)}
      <button type="button" disabled={busy} onClick={()=>file.current.click()}>Upload a flag</button>
      <input type="file" ref={file} hidden accept={acceptFor(FLAG_ACCEPT+",.json")} onChange={upload}/>
    </div>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {page==="packs"?<FlagPacks username={verified?username:null} manage={!onPick} onPick={onPick} disabled={disabled||busy}/>:page==="design"?<FlagWorkspace key={session} draft={draft} setDraft={setDraft} busy={busy||disabled}
      onSave={()=>action(async()=>save({name:name.trim(),design,saveAsCopy:true,dataUrl:await renderFlag(design)}))}
      onUse={onPick?()=>action(()=>pick(draft)):null}
      exports={<FlagExports {...{busy,action,draft}}/>}/>:page==="browse"?<FlagBrowser username={username} verified={verified} onSave={save} onPick={onPick} disabled={disabled||busy}/>:<>
      {page==="mine"&&<p>Saved flags stay on this device until you publish a copy. Export an editable design to share its layers separately.</p>}
      {page==="mine"&&!onPick&&(!verified?<p>Sign in with a verified account to publish your flags.</p>:
        !flagActions()?.publish?<p>Publish flags from the connected desktop app.</p>:null)}
      <input type="search" aria-label="Search flags" value={query} placeholder="Search flags" onChange={e=>setQuery(e.target.value)}/>
      {!results.length&&<p>{query?"No matching flags.":"Upload an image or save a design to start your collection."}</p>}
      <div className="fs-gallery fs-local">{results.map(row=><article key={row.id||row.name}>
        <img loading="lazy" alt="" src={row.dataUrl||previewFlag(row.design)}/><h3 data-no-translate="">{row.name}</h3>
        {row.id&&renaming?.id===row.id?<form onSubmit={event=>rename(event,row)}
          onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setRenaming(null);}}}>
          <label>New flag name<input autoFocus required maxLength={80} value={renaming.name}
            disabled={busy||disabled} onFocus={event=>event.target.select()}
            onChange={event=>setRenaming({id:row.id,name:event.target.value})}/></label>
          <div className="fs-options">
            <button type="submit" className="fs-primary" disabled={busy||disabled||!renaming.name.trim()}>Save name</button>
            <button type="button" disabled={busy} onClick={()=>setRenaming(null)}>Cancel</button>
          </div>
          <small>Only the name in My flags will change.</small>
        </form>:<div className="fs-actions">
          {row.id&&<button type="button" disabled={busy||disabled} onClick={()=>{
            warn("");say("");setRenaming({id:row.id,name:row.name});
          }}>Rename</button>}
          {row.design&&<button type="button" onClick={()=>action(()=>edit(row))}>{row.id?"Edit a copy":"Use template"}</button>}
          {onPick&&<button type="button" disabled={busy||disabled} onClick={()=>action(()=>pick(row))}>Use flag</button>}
          {row.id&&<>
            <button type="button" disabled={busy} onClick={()=>action(()=>exportImage(row))}>Export PNG</button>
            {row.design&&<button type="button" disabled={busy} onClick={()=>action(()=>exportDesign(row))}>Export editable design</button>}
            <button type="button" disabled={busy} onClick={()=>action(async()=>{
              if(!window.confirm("Remove this flag from My flags? Existing maps keep their copies."))return;
              await deleteFlag(row.id);setMine(await listFlags());
            })}>Delete</button>
          </>}
        </div>}
        {verified&&!onPick&&row.id&&!row.source?.community&&flagActions()?.publish&&
          <PublishFlag key={username} username={username} row={row} disabled={disabled||busy} image={()=>exportPng(row)}/>}
      </article>)}</div>
    </>}
  </section>;
}

export function FlagExports({busy,action,draft}){
  const [resolution,setResolution]=useState(2048);
  const {name,design}=draft;
  return <>
        <button type="button" disabled={busy} onClick={()=>action(()=>saveBlobToDisk(new Blob([flagSvg(design)],{type:"image/svg+xml"}),fileName(name)+".svg"))}>Export SVG</button>
        <select aria-label="PNG width" value={resolution} onChange={e=>setResolution(+e.target.value)}>
          {[512,1024,2048,4096].map(n=><option key={n} value={n}>{n} px</option>)}
        </select>
        <button type="button" disabled={busy} onClick={()=>action(async()=>saveBlobToDisk(await exportLargePng(design,resolution),fileName(name)+".png"))}>Export PNG</button>
        <button type="button" disabled={busy||!name.trim()} onClick={()=>action(()=>exportDesign(draft))}>Export editable design</button>
  </>;
}
