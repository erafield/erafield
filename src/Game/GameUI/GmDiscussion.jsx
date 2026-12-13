/*! erafield Worldwright read-only discussion panel. AGPL-3.0-or-later. */
import React,{useEffect,useRef,useState} from "react";
import {captureGmDiscussionContext,sendGmDiscussion,GM_DISCUSSION_MAX_BYTES,GM_DISCUSSION_MAX_EXCHANGES,GM_DISCUSSION_MAX_QUESTION} from "../AI/gmDiscussion.js";
import {isSharedMultiplayerSession} from "../../multiplayer/client/sharedGameBridge.js";

export default function GmDiscussion({busy,turnRunning,runBusy,onDraft}) {
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [context,setContext]=useState(null);
  const [stale,setStale]=useState(false);
  const [history,setHistory]=useState([]);
  const [question,setQuestion]=useState("");
  const [requests,setRequests]=useState(0);
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState("");
  const [selectedRef,setSelectedRef]=useState("");
  const operation=useRef(null);
  const epoch=useRef(0);

  useEffect(()=>{
    const stop=()=>{epoch.current++;operation.current?.abort();};
    const invalidate=()=>{stop();setStale(true);};
    const reset=()=>{
      invalidate();
      setContext(null);
      setHistory([]);
      setQuestion("");
      setRequests(0);
      setSelectedRef("");
      setMessage("");
      setFrom("");
      setTo("");
    };
    for(const name of ["oh:runtime-json-updated","oh:unseen-events-changed"])window.addEventListener(name,invalidate);
    for(const name of ["oh:active-game-changed","oh:rolled-back"])window.addEventListener(name,reset);
    return ()=>{
      stop();
      for(const name of ["oh:runtime-json-updated","oh:unseen-events-changed"])window.removeEventListener(name,invalidate);
      for(const name of ["oh:active-game-changed","oh:rolled-back"])window.removeEventListener(name,reset);
    };
  },[]);

  const locked=busy||working||turnRunning||isSharedMultiplayerSession();
  const run=async work=>{
    if(locked||operation.current)return;
    const controller=new AbortController(),started=epoch.current;
    operation.current=controller;
    setWorking(true);
    setMessage("");
    try{
      await runBusy(async()=>{
        try{
          const result=await work(controller.signal,()=>started===epoch.current&&!controller.signal.aborted);
          if(started!==epoch.current||controller.signal.aborted)throw new Error("Discussion context invalidated or cancelled.");
          return result;
        }catch(error){
          if(started===epoch.current)setMessage(controller.signal.aborted?"Discussion request cancelled.":String(error?.message||error));
          throw error;
        }
      });
    }finally{
      if(operation.current===controller){operation.current=null;setWorking(false);}
    }
  };
  const capture=()=>{
    if(history.length&&!window.confirm("Capture a new context and clear the current discussion?"))return;
    run(async(signal,valid)=>{
      const next=await captureGmDiscussionContext({from,to},{signal});
      if(!valid())throw new Error("Discussion context invalidated.");
      setContext(next);setStale(false);setHistory([]);setSelectedRef("");setRequests(0);
      return "Discussion context captured. No AI request made.";
    });
  };
  const send=()=>{
    if(!context||stale||!question.trim()||history.length>=GM_DISCUSSION_MAX_EXCHANGES)return;
    run(async(signal,valid)=>{
      const result=await sendGmDiscussion(context,question,history,{signal,onRequest:()=>{if(valid())setRequests(n=>n+1);}});
      if(!valid())throw new Error("Discussion context invalidated.");
      setHistory(old=>[...old,result]);setQuestion("");
      return "Read-only discussion answer received. No canonical change made.";
    });
  };
  const updateDate=(setter,value)=>{setter(value);setStale(true);};
  const source=context&&selectedRef?JSON.parse(context.input).sources.find(item=>item.ref===selectedRef):null;
  return <details className="ef-gm-discussion">
    <summary>GM discussion and record inspection</summary>
    <p className="ef-gm-hint">Read-only, out-of-character discussion. Inspect the captured record, then ask a question or discuss a possible change. No discussion answer applies a transaction.</p>
    <p className="ef-gm-hint">Scope: public timeline, recorded wars, visible retained projects and available player metrics. Intelligence, scoped events, private conversations, hidden seat archives and raw impacts are excluded.</p>
    <div className="ef-gm-discussion-dates">
      <label>From date (optional)<input className="ef-gm-discussion-input" value={from} disabled={locked} placeholder="YYYY-MM-DD" onChange={event=>updateDate(setFrom,event.target.value)}/></label>
      <label>Through date (optional)<input className="ef-gm-discussion-input" value={to} disabled={locked} placeholder="YYYY-MM-DD" onChange={event=>updateDate(setTo,event.target.value)}/></label>
      <button className="ef-button" type="button" disabled={locked} onClick={capture}>{context?"Capture fresh context":"Capture discussion context"}</button>
    </div>
    {context&&<>
      <div className="ef-gm-discussion-context">
        <strong>{context.campaign.name||"Campaign"} · {context.actor.gameDate} · Round {context.actor.round}</strong>
        <span>{context.coverage.eventCount} selected events · {context.sources.length} sources · {context.bytes} bytes</span>
        {stale&&<span role="alert">Context changed. Capture a fresh context before sending or using a draft.</span>}
        <details><summary>Inspect exact selected record</summary><pre data-no-translate="">{JSON.stringify(JSON.parse(context.input),null,2)}</pre></details>
        <p className="ef-gm-hint">The selected record, your question and previous discussion are sent only when you choose Send. Configured AI providers and fallbacks may receive the same input. Existing AI diagnostics may retain requests. Review the record before sending.</p>
      </div>
      {history.length>0&&<div className="ef-gm-discussion-transcript" aria-label="GM discussion transcript">
        {history.map((entry,index)=><article key={index}>
          <div className="ef-gm-discussion-question"><strong>Administrator</strong><p data-no-translate="">{entry.question}</p></div>
          <div className="ef-gm-discussion-answer"><strong>GM discussion · AI</strong><p data-no-translate="">{entry.answer}</p>
            {entry.references.length>0&&<div className="ef-gm-discussion-refs">{entry.references.map(ref=><button type="button" className="ef-button" key={ref} aria-pressed={selectedRef===ref} onClick={()=>setSelectedRef(ref)}>{ref}</button>)}</div>}
            {entry.draftRequest&&<div className="ef-gm-discussion-draft"><strong>Proposed transaction request</strong><p data-no-translate="">{entry.draftRequest}</p><button className="ef-button" type="button" disabled={locked||stale} onClick={()=>onDraft(entry.draftRequest)}>Use as transaction draft</button></div>}
          </div>
        </article>)}
        {source&&<div className="ef-gm-discussion-source"><strong data-no-translate="">{source.ref} · {source.title}</strong><p data-no-translate="">{source.sourceId||source.kind} {source.titleDate}</p><pre data-no-translate="">{JSON.stringify(source.data,null,2)}</pre><button className="ef-button" type="button" onClick={()=>setSelectedRef("")}>Close source</button></div>}
        <p className="ef-gm-hint">Source references are checked against the captured record, not proof that the AI's conclusions are correct.</p>
      </div>}
      <label className="ef-gm-discussion-label">Your question<textarea className="ef-gm-discussion-input" rows={3} maxLength={GM_DISCUSSION_MAX_QUESTION} value={question} disabled={locked||stale||history.length>=GM_DISCUSSION_MAX_EXCHANGES} onChange={event=>setQuestion(event.target.value)} placeholder="Ask about the recorded world, or discuss a hypothetical change."/></label>
      <div className="ef-gm-discussion-actions">
        <button className="ef-button" data-variant="primary" type="button" disabled={locked||stale||!question.trim()||history.length>=GM_DISCUSSION_MAX_EXCHANGES} onClick={send}>Send discussion question</button>
        {working&&<button className="ef-button" type="button" onClick={()=>operation.current?.abort()}>Cancel discussion request</button>}
        <span>{history.length}/{GM_DISCUSSION_MAX_EXCHANGES} exchanges · {requests} provider requests</span>
      </div>
      <p className="ef-gm-hint">Session-only conversation; leaving this tool clears it. Maximum input: {GM_DISCUSSION_MAX_BYTES} bytes including the question and previous discussion.</p>
    </>}
    {working&&!context&&<button className="ef-button" type="button" onClick={()=>operation.current?.abort()}>Cancel discussion request</button>}
    {message&&<p role="status" className="ef-gm-hint">{message}</p>}
  </details>;
}
