import {useId,useRef} from "react";

const categories=[["historical","Historical"],["alternate-history","Alternate history"],["fictional","Fictional"],["modern-day","Modern day"]];

export function WorkshopListingFields({title,description,chosen,tags,onTitle,onDescription,onCategories,onTags,tagError,disabled}){
 const tagHelp=useId();
 return <div className="ef-listing-fields">
  <label>Title<input className="ef-community-input" value={title} onChange={e=>onTitle(e.target.value)} maxLength={512} required disabled={disabled}/></label>
  <label>Description<textarea className="ef-community-input" value={description} onChange={e=>onDescription(e.target.value)} rows={6} maxLength={4000} disabled={disabled} placeholder="What kind of world awaits the player?"/></label>
  <fieldset className="ef-listing-categories" disabled={disabled}>
   <legend>Categories <span className="ef-caption">(optional)</span></legend>
   <div className="ef-listing-category-options">{categories.map(([id,label])=><button type="button" className="ef-button ef-listing-category" key={id} aria-pressed={chosen.includes(id)} onClick={()=>onCategories(chosen.includes(id)?chosen.filter(x=>x!==id):[...chosen,id])}>{label}</button>)}</div>
  </fieldset>
  <label><span>Tags <span className="ef-caption">(optional)</span></span><input className="ef-community-input" value={tags} onChange={e=>onTags(e.target.value)} maxLength={340} disabled={disabled} placeholder="e.g. cold war, europe" aria-invalid={!!tagError} aria-describedby={tagHelp}/><span id={tagHelp} className="ef-caption">{tagError??"Separate tags with commas."}</span></label>
 </div>;
}

export function WorkshopCoverControls({disabled,busy,custom,hasCover,mode,onChoose,onRestore,onRemove,restoreLabel,defaultStatus,rights,onRights}){
 const input=useRef(null),help=useId();
 return <fieldset className="ef-listing-artwork" disabled={disabled}>
  <legend>Cover artwork</legend>
  <p className="ef-caption" id={help}>Shown in the Community listing. This does not change your world artwork.</p>
  <div className="ef-listing-artwork-actions">
   <button type="button" className="ef-button" aria-describedby={help} onClick={()=>input.current?.click()}>{hasCover?"Change cover":"Upload cover"}</button>
   <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void onChoose(file);}}/>
   <button type="button" className="ef-button" disabled={!custom&&mode!=="remove"} onClick={onRestore}>{restoreLabel}</button>
   {onRemove&&<button type="button" className="ef-button" disabled={!hasCover} onClick={onRemove}>Remove cover</button>}
  </div>
  <div className="ef-listing-artwork-note"><span className="ef-caption" role="status">{busy?"Preparing cover...":custom?"Custom Workshop cover":mode==="remove"?"Cover will be removed":defaultStatus}</span><span className="ef-caption">PNG, JPEG or WebP / up to 8 MB</span></div>
  {custom&&onRights&&<label className="ef-creator-consent ef-listing-artwork-consent"><input type="checkbox" checked={rights} onChange={e=>onRights(e.target.checked)}/>I have the right to publish this artwork.</label>}
 </fieldset>;
}

export function WorkshopListingPreview({title,description,chosen,tags,cover,version}){
 return <aside className="ef-studio-preview ef-listing-preview" aria-label="Workshop preview">
  <span className="ef-caption">Workshop preview</span>
  <article className="ef-workshop-project">
   <div className="ef-workshop-project-cover">{cover?<img src={cover} alt="Selected scenario cover preview"/>:<><svg viewBox="0 0 240 110" aria-hidden="true"><g fill="none" stroke="currentColor" opacity=".23"><circle cx="120" cy="55" r="44"/><ellipse cx="120" cy="55" rx="22" ry="44"/><path d="M76 55h88M120 11v88M90 24l60 62M90 86l60-62"/></g></svg><span className="ef-caption">No cover artwork</span></>}{version!=null&&<span className="ef-workshop-version-badge">v{version}</span>}</div>
   <div className="ef-workshop-project-copy"><span className="ef-caption">{chosen.map(x=>categories.find(c=>c[0]===x)?.[1]).filter(Boolean).join(" / ")||"Scenario"}</span><h4 className="ef-heading" data-no-translate>{title||"Untitled scenario"}</h4><p className="ef-workshop-card-excerpt" data-no-translate>{description||"Your description will appear here."}</p>{tags.length>0&&<div className="ef-workshop-tags">{tags.map(t=><span key={t} data-no-translate>{t}</span>)}</div>}</div>
  </article>
  <p className="ef-caption">Published artwork is optimized for the Workshop.</p>
 </aside>;
}
