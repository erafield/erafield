import {communityBrowseCache} from "../../runtime/communityBrowseCache.js";
import {FLAG_ACCEPT,fileToFlagDataUrl} from "../../Editor/flagImage.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {publicationIssues} from "./flagPublication.js";
import FlagCountryPicker,{Options} from "./FlagCountryPicker.jsx";
import {classifications,governments,uses,ideologies,label} from "./flagCountries.js";
import { flagActions } from "../../runtime/web/browserServices.js";
import React,{useState,useRef,useId} from "react";
import {chipValues,editChips,emptyChips,validFlagAlias,validFlagTag} from "./flagChips.js";

// Preserve the PNG pixel data and CRCs. Canvas may add colour or resolution
// metadata that the catalogue's static PNG profile intentionally excludes.
export function publicationPng(url){
  if(!url.startsWith("data:image/png;base64,"))throw Error("PNG required");
  const raw=atob(url.slice(22)),view=new DataView(Uint8Array.from(raw,c=>c.charCodeAt(0)).buffer);
  let result=raw.slice(0,8);
  for(let offset=8;offset+12<=raw.length;){
    const tag=raw.slice(offset+4,offset+8),end=offset+12+view.getUint32(offset);
    if(end>raw.length)break;
    if(["IHDR","PLTE","tRNS","IDAT","IEND"].includes(tag))result+=raw.slice(offset,end);
    else if(!["sRGB","gAMA","cHRM","pHYs","iCCP"].includes(tag))throw Error("Unexpected image metadata");
    if(tag==="IEND"&&end===raw.length)return btoa(result);
    offset=end;
  }
  throw Error("Incomplete PNG");
}

const messages={
  committed:"Published. Your flag is now in Browse.",
  cancelled:"Publication cancelled.",
  rejected:"Publication declined. Check your details and publishing permissions.",
  sign_in_required:"Sign in with a verified account to publish.",
  quota:"Upload limit reached. Try again later.",
  session_changed:"Your account changed. Check who is signed in.",
  invalid_input:"Check the title, credit and tags.",
  busy:"Another transfer is running. Try again shortly."
};

function ChipField({name,title,placeholder,state,change}){
  const id=useId(),input=useRef(null),isTag=name==="tags";
  const {items,draft}=state;
  const validItem=isTag?validFlagTag:validFlagAlias;
  const tooMany=items.length>12;
  const invalid=items.some(value=>!validItem(value));
  const finish=()=>change(current=>editChips(current,current.draft,isTag,true));
  function remove(index){
    change(current=>({...current,items:current.items.filter((_,i)=>i!==index)}));
    input.current?.focus();
  }
  return <div className="fs-chip-field">
    <label htmlFor={id}>{title}</label>
    {items.length>0&&<div className="fs-actions">{items.map((value,index)=>
      <button type="button" className="fs-chip" key={value} data-no-translate=""
        data-invalid={!validItem(value)||index>=12} aria-label={"Remove "+value}
        onClick={()=>remove(index)}>{value} ×</button>)}</div>}
    <input id={id} ref={input} name={name} placeholder={placeholder} autoComplete="off"
      value={draft} aria-invalid={invalid||tooMany} aria-describedby={id+"-hint"}
      onChange={event=>{
        const text=event.target.value;
        change(event.nativeEvent.isComposing?{items,draft:text}:editChips(state,text,isTag));
      }}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==="Enter"){event.preventDefault();finish();}
        if(event.key==="Backspace"&&!draft&&items.length){event.preventDefault();remove(items.length-1);}
      }}
      onPaste={event=>{
        const text=event.clipboardData.getData("text");
        if(!/[,，\r\n]/.test(text))return;
        event.preventDefault();
        const {selectionStart,selectionEnd}=event.currentTarget;
        change(editChips(state,draft.slice(0,selectionStart)+text+draft.slice(selectionEnd),isTag,true));
      }}
      onBlur={finish}/>
    <small id={id+"-hint"}>{tooMany?"Remove extra entries to keep up to 12.":
      invalid?(isTag?"Use 2-32 letters (a-z), digits or internal hyphens per tag.":"Use up to 80 characters per name."):
      isTag?"Add 3-12 tags. Press comma or Enter after each.":"Press comma or Enter after each name."}</small>
  </div>;
}

export default function PublishFlag({row,image,disabled,username,post=null,onPublished,onBusy}){
  const [replacement,setReplacement]=useState(null),[fileError,setFileError]=useState("");
  const [reading,setReading]=useState(false);
  const c=post?.context;
  const [description,describe]=useState(c?.description||"");
  async function replaceImage(file){
    if(!file)return;
    setReading(true);setFileError("");
    try{setReplacement(await fileToFlagDataUrl(file));}
    catch{setFileError("Choose a valid flag image or keep the current one.");}
    finally{setReading(false);}
  }
  const [status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  const [tags,setTags]=useState(post?{items:post.tags,draft:""}:emptyChips),[names,setNames]=useState(c?{items:c.aliases,draft:""}:emptyChips);
  // Follow local renames until the creator chooses a public title or submits it.
  const [publicTitle,setPublicTitle]=useState(post?.title??null);
  const [selected,select]=useState(c?.countries||[]),[politics,choose]=useState(c?.ideologies||[]);
  const [usage,setUsage]=useState(c?.usage||post?.flagType||"national");
  const pending=useRef(null),active=useRef(false);
  const words=chipValues(tags,true),aliases=chipValues(names,false);
  const reasonId=useId();
  const [credit,setCredit]=useState(""),[license,setLicense]=useState(post?.licenseReference||""),[rights,setRights]=useState(false);
  const [fromYear,setFrom]=useState(String(post?.validFromYear??"")),[toYear,setTo]=useState(String(post?.validToYear??""));
  const issues=publicationIssues({title:publicTitle??row.name,credit:username||credit,tags:words,aliases,
    from:fromYear,to:toYear,description,countries:selected,license,rights});
  const valid=issues.length===0&&!reading&&!fileError;
  async function publish(event){
    event.preventDefault();
    if(!valid||disabled||active.current||status==="committed")return;
    const form=new FormData(event.currentTarget);
    if(!form.has("rights"))return;
    active.current=true;setBusy(true);onBusy?.(true);setStatus("");
    try{
      const subject=usage==="institutional"?1:usage==="regional"?2:selected.length?0:3;
      const from=Number(form.get("from"))||null,to=Number(form.get("to"))||null;
      const known=selected.flatMap(c=>c.aliases||[]).filter(a=>!selected.some(c=>c.name===a));
      const context={countries:selected.map(({key,name})=>({key,name})),usage,
        aliases:[...new Set([...aliases,...known])].slice(0,12),ideologies:politics,
        description:description.trim()};
      const data={...(post?{replaces:post.flagId}:{}),title:form.get("title").trim(),attribution:username||form.get("credit").trim(),
        subjectId:"c6bf56b4-30f0-477c-9b29-267db73f230"+(subject+1),classification:form.get("classification"),
        flagType:usage==="civil"?"other":usage,context,tags:[...words].sort(),sourceReference:"Original work",
        licenseReference:form.get("license"),governmentKey:form.get("government")||null,validFromYear:from,validToYear:to,
        imageBase64:post&&!replacement?await image():publicationPng(replacement||await image()),rightsAcknowledged:true};
      setPublicTitle(data.title);
      const fingerprint=JSON.stringify(data);
      if(pending.current?.fingerprint!==fingerprint)pending.current={fingerprint,requestId:crypto.randomUUID()};
      const result=await flagActions().publish({...data,requestId:pending.current.requestId});
      if(result?.phase==="committed"){communityBrowseCache.clear();onPublished?.();}
      setStatus(result?.phase||"outcome_unknown");
    }catch{setStatus("outcome_unknown");}
    finally{active.current=false;setBusy(false);onBusy?.(false);}
  }
  return <details className="fs-publish">
    <summary>{post?"Edit public flag":"Publish to Community"}</summary>
    <form onSubmit={publish}>
      <fieldset disabled={disabled||busy||status==="committed"}>
        <section>
        <h4>Listing</h4>
        <div className="fs-field-pair">
        <label>Public title<input name="title" required maxLength={160} value={publicTitle??row.name} onChange={event=>setPublicTitle(event.target.value)}/></label>
        <label><span>Creator credit</span>{username?
          <input name="credit" readOnly data-no-translate="" value={username}/>:
          <input name="credit" required maxLength={120} value={credit} onChange={e=>setCredit(e.target.value)} placeholder="Public name or alias"/>}</label>
        </div>
        {post&&<>
          <label>Replace image (optional)<input type="file" accept={acceptFor(FLAG_ACCEPT)} disabled={reading}
            onChange={event=>{replaceImage(event.target.files?.[0]);event.target.value="";}}/></label>
          {fileError&&<small role="alert">{fileError}</small>}
          {(replacement||fileError)&&<div className="fs-actions">{replacement&&<img alt="Replacement flag" src={replacement}/>}
            <button type="button" disabled={reading} onClick={()=>{setReplacement(null);setFileError("");}}>Keep current image</button></div>}
          <small>Updating replaces the listing and starts a new rating history. Saved copies stay unchanged.</small>
        </>}
        <label>Description<textarea name="description" rows={3} required maxLength={600} value={description}
          onChange={e=>describe(e.target.value.replace(/[\n\r]+/g," "))}
          placeholder="A black and white variant of Latvia's flag for an alternate history scenario."/></label>
        </section>
        <section>
        <h4>Origin and use</h4>
        <FlagCountryPicker selected={selected} onChange={select} limit={6}/>
        <ChipField name="aliases" title="Other names (optional)" placeholder="Name or alias" state={names} change={setNames}/>
        <div className="fs-field-pair">
        <label>Setting<select name="classification" defaultValue={post?.classification}><Options values={classifications}/></select></label>
        <label>Use<select value={usage} onChange={e=>setUsage(e.target.value)}>
          <Options values={uses}/></select></label>
        <label>Government (optional)<select name="government" defaultValue={post?.governmentKey||""}><Options values={governments} empty="Unspecified"/></select></label>
        <div className="fs-years">
          <label>From year (optional)<input name="from" inputMode="numeric" value={fromYear} onChange={e=>setFrom(e.target.value)}/></label>
          <label>Until year (optional)<input name="to" inputMode="numeric" value={toYear} onChange={e=>setTo(e.target.value)}/></label>
        </div>
        </div>
        </section>
        <section>
        <h4>Discovery</h4>
        <div className="fs-wide">Ideologies · choose up to eight
          <div className="fs-actions">{ideologies.map(i=><button type="button" key={i}
            aria-pressed={politics.includes(i)} disabled={!politics.includes(i)&&politics.length===8}
            onClick={()=>choose(politics.includes(i)?politics.filter(x=>x!==i):[...politics,i])}>{label(i)}</button>)}</div>
        </div>
        <ChipField name="tags" title="Tags" placeholder="stripe, star, blue" state={tags} change={setTags}/>
        </section>
        <section>
        <h4>Permission to share</h4>
        <label>Public licence<select name="license" required value={license} onChange={e=>setLicense(e.target.value)}>
          <option value="" disabled>Choose a licence</option>
          <option value="CC BY 4.0">CC BY 4.0 - credit required</option>
          <option value="CC0 1.0">CC0 1.0 - no credit required</option>
        </select></label>
        <label className="fs-consent"><input name="rights" required type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>
          I created this flag and can share it publicly under the selected licence.</label>
        </section>
        <div className="fs-review">
          <button type="submit" className="fs-primary" disabled={!valid} aria-describedby={reasonId}>
            {busy?"Publishing...":status==="committed"?"Published":post?"Review update":"Review publication"}
          </button>
          <div id={reasonId} role="status" aria-atomic="true">
            {disabled?"Wait for the current action to finish.":issues.map(issue=><div key={issue}>{issue}</div>)}
          </div>
        </div>
      </fieldset>
    </form>
    {status&&<p role="status">{messages[status]||"Publication unconfirmed. Check Browse or retry without changing the details."}</p>}
  </details>;
}
