/*! erafield Worldwright read-only discussion panel. AGPL-3.0-or-later. */
import React,{useEffect,useRef,useState} from "react";
import {captureGmDiscussionContext,sendGmDiscussion,GM_DISCUSSION_MAX_EXCHANGES,GM_DISCUSSION_MAX_QUESTION} from "../AI/gmDiscussion.js";
import {gmDiscussionPeriod} from "../AI/gmDiscussionPeriod.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {isSharedMultiplayerSession} from "../../multiplayer/client/sharedGameBridge.js";

function dates({from,to}) {
  const short=value=>formatGameDateReadable(value,"D MMM YYYY");
  if(!from)return <>All retained history through {short(to)}</>;
  return from===to ? short(from) : short(from)+" – "+short(to);
}

function Answer({entry,locked,onDraft}) {
  const [selectedRef,setSelectedRef]=useState("");
  const source=selectedRef?JSON.parse(entry.context.input).sources.find(item=>item.ref===selectedRef):null;
  return <article>
    <div className="ef-gm-discussion-question"><strong>You</strong><p data-no-translate="">{entry.question}</p></div>
    <div className="ef-gm-discussion-answer"><strong>Game Master</strong> · {dates(entry.context.coverage)}
      <p data-no-translate="">{entry.answer}</p>
      {entry.references.length>0&&<div className="ef-gm-discussion-refs">{entry.references.map(ref=><button type="button" className="ef-button" key={ref} aria-pressed={selectedRef===ref} onClick={()=>setSelectedRef(selectedRef===ref?"":ref)}>{ref}</button>)}</div>}
      {source&&<div className="ef-gm-discussion-source"><strong data-no-translate="">{source.ref} · {source.title}</strong><p data-no-translate="">{source.sourceId||source.kind} {source.titleDate}</p><pre data-no-translate="">{JSON.stringify(source.data,null,2)}</pre><button className="ef-button" type="button" onClick={()=>setSelectedRef("")}>Close source</button></div>}
      {entry.draftRequest&&<div className="ef-gm-discussion-draft"><strong>Proposed transaction request</strong><p data-no-translate="">{entry.draftRequest}</p><button className="ef-button" type="button" disabled={locked} onClick={()=>onDraft(entry.draftRequest)}>Use as transaction draft</button></div>}
    </div>
  </article>;
}

export default function GmDiscussion({busy,turnRunning,runBusy,onDraft,gameDate}) {
  const [preview,setPreview]=useState(null);
  const [history,setHistory]=useState([]);
  const [question,setQuestion]=useState("");
  const [requests,setRequests]=useState(0);
  const [working,setWorking]=useState(false);
  const [message,setMessage]=useState("");
  const operation=useRef(null);
  const epoch=useRef(0);
  const transcript=useRef(null);

  useEffect(()=>{
    const stop=()=>{epoch.current++;operation.current?.abort();};
    const invalidate=()=>{
      stop();
      setPreview(null);setHistory([]);setRequests(0);
      setMessage("The campaign changed. Your next question will use the updated record.");
    };
    const reset=()=>{invalidate();setQuestion("");setMessage("");};
    for(const name of ["oh:runtime-json-updated","oh:unseen-events-changed"])window.addEventListener(name,invalidate);
    for(const name of ["oh:active-game-changed","oh:rolled-back"])window.addEventListener(name,reset);
    return ()=>{
      stop();
      for(const name of ["oh:runtime-json-updated","oh:unseen-events-changed"])window.removeEventListener(name,invalidate);
      for(const name of ["oh:active-game-changed","oh:rolled-back"])window.removeEventListener(name,reset);
    };
  },[]);
  useEffect(()=>{
    if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight;
  },[history]);

  const previous=history.at(-1)?.context;
  let period,error;
  try{period=gmDiscussionPeriod(question,gameDate);}
  catch(problem){error=problem.message;}
  const scope=period||previous?.scope;
  const full=history.length>=GM_DISCUSSION_MAX_EXCHANGES;
  const locked=busy||working||turnRunning||isSharedMultiplayerSession();
  const run=async inspect=>{
    if(locked||full||operation.current||!question.trim())return;
    if(error){setMessage(error);return;}
    const controller=new AbortController(),started=epoch.current;
    const {signal}=controller;
    const valid=()=>started===epoch.current&&!signal.aborted;
    operation.current=controller;
    setWorking(true);setMessage("");
    try{
      await runBusy(async()=>{
        try{
          const same=previous&&scope.from===previous.scope.from&&scope.to===previous.scope.to;
          const context=preview||(same?previous:await captureGmDiscussionContext(scope||{auto:true},{signal}));
          if(!valid()||context.actor.gameDate!==gameDate)throw new Error("Campaign date changed. Try again.");
          if(inspect){
            setPreview(context);
            return "Record ready. No AI request made.";
          }
          const result=await sendGmDiscussion(context,question,history,{signal,onRequest:()=>{if(valid())setRequests(n=>n+1);}});
          if(!valid())throw new Error("Discussion context invalidated.");
          setHistory(old=>[...old,{...result,context}]);setQuestion("");setPreview(null);
          return "Discussion answer received. No campaign changes made.";
        }catch(problem){
          if(started===epoch.current){
            setPreview(null);
            setMessage(signal.aborted?"Discussion request cancelled.":String(problem?.message||problem));
          }
          throw problem;
        }
      });
    }finally{
      if(operation.current===controller){operation.current=null;setWorking(false);}
    }
  };
  return <section className="ef-gm-discussion" aria-label="Discuss the campaign">
    {history.length>0&&<div ref={transcript} className="ef-gm-discussion-transcript" aria-label="GM discussion transcript">
      {history.map((entry,index)=><Answer key={index} entry={entry} locked={locked} onDraft={onDraft}/>)}
    </div>}
    <label className="ef-gm-discussion-label"><span className="ef-gm-question">Ask the Game Master</span>
      <textarea className="ef-gm-discussion-input" rows={3} maxLength={GM_DISCUSSION_MAX_QUESTION} value={question} disabled={locked||full}
        onChange={event=>{setQuestion(event.target.value);setPreview(null);setMessage("");}}
        onKeyDown={event=>{if(event.key==="Enter"&&(event.ctrlKey||event.metaKey)&&!event.nativeEvent.isComposing){event.preventDefault();run(false);}}}
        placeholder="What happened recently? Why did relations change in January 1923?"/>
    </label>
    <div className="ef-gm-discussion-actions">
      <button className="ef-button" data-variant="primary" type="button" disabled={locked||full||!question.trim()} onClick={()=>run(false)}>Send</button>
      {working?<button className="ef-button" type="button" onClick={()=>operation.current?.abort()}>Cancel</button>:
        <button className="ef-button" type="button" disabled={locked||full||!question.trim()} onClick={()=>preview?setPreview(null):run(true)}>{preview?"Hide record":"Preview record"}</button>}
      {!error&&(preview||scope)&&<span>{dates(preview?.coverage||period||previous.coverage)}</span>}
      {history.length>0&&<button className="ef-button" type="button" disabled={locked} onClick={()=>{setHistory([]);setRequests(0);setPreview(null);setMessage("");}}>New discussion</button>}
      {requests>0&&<span>{history.length}/{GM_DISCUSSION_MAX_EXCHANGES} exchanges · {requests} provider requests</span>}
    </div>
    {full&&<p role="status">Start a new discussion to ask another question.</p>}
    {message&&<p role="status" className="ef-gm-hint">{message}</p>}
    {preview&&<div className="ef-gm-discussion-context">
      <strong>{preview.campaign.name||"Campaign"} · {preview.coverage.eventCount} selected events · {preview.sources.length} sources</strong>
      <pre data-no-translate="">{JSON.stringify(JSON.parse(preview.input),null,2)}</pre>
    </div>}
    <p className="ef-gm-hint">Read-only. Include a date or range in your question. "Recent" covers the last 30 campaign days.</p>
    <details className="ef-gm-hint"><summary>What gets sent to the AI?</summary>
      <p>Send shares your question, earlier discussion and selected public events with your configured AI provider and fallbacks. The current snapshot includes recorded wars, visible projects and available player metrics. Private conversations, intelligence and hidden events are excluded.</p>
      <p>Preview stays local. Leaving the tool clears this discussion. AI diagnostics may retain requests. Check the sources before relying on an answer.</p>
    </details>
  </section>;
}
