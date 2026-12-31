/*! erafield | Decorative scenario art. AGPL-3.0-or-later */
import React, { useRef, useState } from "react";
import { importAssemblySvg, landmarks, styles } from "../../runtime/politicalArchitecture.js";
import { uiString } from "../../runtime/translator.js";
import { AssemblyArt } from "./PoliticalArtwork.jsx";

export default function PoliticalArtworkEditor({value,onChange,editing}) {
  const [error,setError]=useState(false);
  const input=useRef(null);
  const request=useRef(0);
  const select=id=>{
    request.current++;
    setError(false);
    if(id==="custom") input.current?.click();
    else onChange(id?{id}:null);
  };
  const upload=async event=>{
    const field=event.currentTarget, file=field.files?.[0];
    field.value="";
    if(!file)return;
    const token=++request.current;
    let art=null;
    try{ if(file.size<=65536)art=importAssemblySvg(await file.text()); }catch{ /* report below */ }
    if(token!==request.current || field!==input.current || !field.isConnected)return;
    setError(!art);
    if(art)onChange(art);
  };
  const title=landmarks.find(b=>b.id===value?.id)?.label || styles[value?.id] || (value?.id==="custom"?uiString("Custom illustration"):uiString("Automatic"));
  return <div className="ef-pw-designer-art">
    <div>{editing ? <>
      <select aria-label={uiString("Political illustration")} value={value?.id||""} onChange={event=>select(event.target.value)}>
        <option value="">Automatic</option>
        <optgroup label={uiString("Landmarks")}>{landmarks.map(b=><option key={b.id} value={b.id}>{b.label} · {b.city}</option>)}</optgroup>
        <optgroup label={uiString("Architectural styles")}>{Object.entries(styles).map(([id,label])=><option key={id} value={id}>{uiString(label)}</option>)}</optgroup>
        <option value="custom">Custom SVG</option>
      </select>
      <input hidden ref={input} type="file" accept=".svg,image/svg+xml" onChange={upload}/>
      <button type="button" onClick={()=>select("custom")}>Choose SVG</button>
      {error && <p role="alert">Use a simple SVG with a viewBox, paths or shapes and solid colours, up to 64 KB.</p>}
    </>:<strong>{title}</strong>}
    {!value && <p>Match the country, era and government as the campaign changes.</p>}</div>
    {value && <AssemblyArt override={value}/>}
  </div>;
}
