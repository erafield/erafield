/*! erafield | Opening the floor to a member delegation. AGPL-3.0-or-later. */
import React, { useEffect, useRef, useState } from "react";
import { requestCouncilOpening } from "../AI/institutionCouncilOpening.js";

export default function CouncilOpening({target, source, onSaved}) {
  const [attempt,setAttempt] = useState(0);
  const [delivered,setDelivered] = useState(false);
  const [error,setError] = useState("");
  const saved = useRef(onSaved);
  useEffect(()=>{saved.current=onSaved;},[onSaved]);
  const {gameId,institutionId,channelId,issueRef,player,date} = target;
  useEffect(()=>{
    let current = true;
    requestCouncilOpening({gameId,institutionId,channelId,issueRef,player,date},attempt>0).then(result=>{
      if (current) { setDelivered(true); saved.current?.(result); }
    },problem=>{
      if (current) setError(problem.message);
    });
    return ()=>{current=false;};
  },[gameId,institutionId,channelId,issueRef,player,date,attempt]);

  if (delivered) return null;
  return <section className="ef-ia-opening">
    {source?.summary && <details>
      <summary>Agenda brief</summary>
      <p data-no-translate>{source.summary}</p>
    </details>}
    {error ? <div role="alert">{error}
      <button className="ef-ia-btn" type="button" onClick={()=>{setError("");setAttempt(n=>n+1);}}>Retry</button>
    </div> : <div role="status">A delegation is preparing its opening statement…</div>}
  </section>;
}
