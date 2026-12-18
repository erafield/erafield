import React, {useEffect, useRef, useState} from "react";
import {canRemoveLocal, removeChosen, scenarioSource} from "./librarySelection.js";

export function LibrarySelection({kind, records, updating, trash, remove, onClose, single=false}) {
  const games = kind === "games";
  const dialog = useRef(null);
  const confirm = useRef(null);
  const running = useRef(false);
  const [picked,setPicked] = useState(()=>new Set(single ? records.map(r=>r.id) : []));
  const [review,setReview] = useState(single);
  const [working,setWorking] = useState(false);
  const [failures,setFailures] = useState([]);
  const [removed,setRemoved] = useState(new Set());
  const remaining = records.filter(r=>!removed.has(r.id));
  const eligible = remaining.filter(r=>canRemoveLocal(kind,r,updating));
  const chosen = eligible.filter(r=>picked.has(r.id));
  const all = eligible.length > 0 && chosen.length === eligible.length;
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{ if(review) confirm.current?.focus(); },[review]);
  const erase = async () => {
    if(!review || running.current || !chosen.length || chosen.length!==picked.size)return;
    running.current=true;
    setWorking(true);
    try {
      const failed=await removeChosen(chosen,remove);
      if(!failed.length){onClose();return;}
      const retry=new Set(failed.map(r=>r.id));
      setRemoved(previous=>new Set([...previous,...chosen.map(r=>r.id).filter(id=>!retry.has(id))]));
      setFailures(failed);
      setPicked(new Set(failed.map(row=>row.id)));
      setReview(false);
    } finally { running.current=false;setWorking(false); }
  };
  return <dialog className="ef-library-selection" ref={dialog} aria-labelledby="ef-select-title"
      onKeyDown={e=>{
        e.stopPropagation();
        if(e.key!=="Enter" || e.nativeEvent.isComposing)return;
        if(e.repeat){e.preventDefault();return;}
        if(review && e.target===confirm.current){
          e.preventDefault();
          void erase();
        }
      }}
      onCancel={e=>{e.preventDefault();if(!running.current)onClose();}}>
    <h2 className="ef-heading" id="ef-select-title">{review ? (games ? "Delete selected games?" : "Delete selected worlds?") : games ? "Select games" : "Select worlds"}</h2>
    {!review && <label><input type="checkbox" checked={all} disabled={!eligible.length} onChange={()=>setPicked(new Set(all?[]:eligible.map(r=>r.id)))}/> Select all available</label>}
    {failures.length>0 && <div role="alert">Some items could not be deleted.<ul>{failures.map(r=><li key={r.id}>{r.name} · {r.reason}</li>)}</ul></div>}
    <div className="ef-selection-list">
      {(review ? chosen : remaining).map(record=>{
        const disabled=!canRemoveLocal(kind,record,updating);
        return <label key={record.id} data-disabled={disabled}>
          {!review && <input type="checkbox" disabled={disabled} checked={picked.has(record.id)}
            onChange={()=>setPicked(old=>{const next=new Set(old);if(!next.delete(record.id))next.add(record.id);return next;})}/>}
          <span><strong data-no-translate="">{record.name}</strong>
            <small>{games ? [record.country,record.currentDate].filter(Boolean).join(" · ") : scenarioSource(record)} · <bdi data-no-translate="">{record.id}</bdi></small>
            {disabled && <small>{record.gameCount>0 ? "Used by a saved game" : "Unavailable for deletion"}</small>}
          </span>
        </label>;
      })}
    </div>
    {review && <div role="note">Only local copies will be deleted.
      {trash ? <p>Recently deleted keeps items for up to {trash.keepDays} days.{trash.keepCount ? <> Only the last {trash.keepCount} items can be restored.</> : null}</p> : <p>Recovery may be unavailable.</p>}
    </div>}
    <footer>
      <button type="button" className="ef-button" disabled={working} onClick={onClose}>Cancel</button>
      {review && !single && <button type="button" className="ef-button" disabled={working} onClick={()=>setReview(false)}>Back</button>}
      {review ? <button type="button" className="ef-button" key="confirm" ref={confirm} data-danger="" disabled={working||!chosen.length||chosen.length!==picked.size} onClick={erase}>{working ? "Deleting…" : "Delete"} ({chosen.length})</button>
       : <button type="button" className="ef-button" key="review" disabled={!chosen.length} onClick={()=>{setFailures([]);setPicked(new Set(chosen.map(r=>r.id)));setReview(true);}}>Review deletion ({chosen.length})</button>}
    </footer>
  </dialog>;
}
