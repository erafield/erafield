import React,{useMemo,useState} from "react";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {localCorrespondenceStorage} from "./correspondencePresentation.js";
import {filterIntelligenceArchive,readIntelligenceReceipts,updateIntelligenceReceipts} from "./intelligenceArchiveModel.js";
const kinds=[["all","All records"],["intercept","Intercepts"],["assessment","Assessments"],["document","Documents"],["operation","Operations"]];
const labels={intercept:"Intercept",assessment:"Assessment",document:"Document",operation:"Operation"};
const date=r=>r.date?formatGameDateReadable(r.date)||r.date:"Undated";
export default function IntelligenceArchive({rows,scope,request,onSelect,renderIntercept,renderAssessment,renderOperation}){
  const [query,setQuery]=useState(""),[kind,setKind]=useState(request?.kind||"all"),[readFilter,setReadFilter]=useState("all"),[target,setTarget]=useState(""),[selected,setSelected]=useState(request?.key||""),[page,setPage]=useState(0),[layout,setLayout]=useState("split");
  const [receipts,setReceipts]=useState(()=>readIntelligenceReceipts(localCorrespondenceStorage(),scope));
  const filtered=useMemo(()=>filterIntelligenceArchive(rows,{query,kind,readFilter,target,read:receipts}),[rows,query,kind,readFilter,target,receipts]);
  const record=rows.find(row=>row.key===selected);
  const change=(keys,value)=>{const storage=localCorrespondenceStorage();const previous=scope&&storage?readIntelligenceReceipts(storage,scope):receipts;setReceipts(updateIntelligenceReceipts(storage,scope,previous,rows,keys,value));};
  const select=row=>{setSelected(row.key);onSelect?.(row);};
  const pageSize=48,pages=Math.max(1,Math.ceil(filtered.length/pageSize)),index=Math.min(page,pages-1);
  const choose=(setter,value)=>{setter(value);setPage(0);};
  const controls=<div className="ef-intel-receipt-controls">{record&&<button type="button" className="ef-intel-btn" onClick={()=>change([record.key],!receipts.has(record.key))}>{receipts.has(record.key)?"Mark unread":"Mark read"}</button>}<button type="button" className="ef-intel-btn" onClick={()=>setSelected("")}>Close record</button></div>;
  return <section data-intelligence-section="reports" className="ef-intel-archives">
    <div className="ef-intel-archive-toolbar">
      <input type="search" aria-label="Search intelligence archive" placeholder="Search archive metadata" value={query} onChange={e=>choose(setQuery,e.target.value)}/>
      <select aria-label="Record type" value={kind} onChange={e=>choose(setKind,e.target.value)}>{kinds.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
      <select aria-label="Read status" value={readFilter} onChange={e=>choose(setReadFilter,e.target.value)}><option value="all">All statuses</option><option value="unread">Unread</option><option value="read">Read</option></select>
      <select aria-label="Archive country" value={target} onChange={e=>choose(setTarget,e.target.value)}><option value="">All countries</option>{[...new Set(rows.flatMap(r=>[r.target,r.counterpart]).filter(Boolean))].sort().map(name=><option key={name}>{name}</option>)}</select>
      <button type="button" className="ef-intel-btn" onClick={()=>setLayout(v=>v==="split"?"list":"split")}>{layout==="split"?"Full-width list":"Split view"}</button>
    </div>
    <div className="ef-intel-archive-summary"><span data-no-translate="">{filtered.length} / {rows.length}</span> <span>retained records</span><button type="button" className="ef-intel-btn" disabled={!filtered.some(r=>!receipts.has(r.key))} onClick={()=>change(filtered.map(r=>r.key),true)}>Mark filtered records read</button></div>
    <div className="ef-intel-archive-workspace" data-layout={layout} data-selected={Boolean(record)}>
      <div className="ef-intel-record-list">
        {!filtered.length&&<p className="ef-intel-muted">No matching intelligence records.</p>}
        {filtered.slice(index*pageSize,(index+1)*pageSize).map(row=><button type="button" key={row.key} className="ef-intel-record" aria-pressed={record?.key===row.key} onClick={()=>select(row)}><span className="ef-intel-record-meta"><span>{labels[row.kind]}</span><span data-no-translate="">{date(row)}</span></span><strong data-no-translate="">{row.title}</strong><small data-no-translate="">{row.subtitle}</small><span className="ef-intel-read-state" data-read={receipts.has(row.key)}>{receipts.has(row.key)?"Read":"Unread"}</span></button>)}
        {pages>1&&<div className="ef-intel-pager"><button className="ef-intel-btn" disabled={index===0} onClick={()=>setPage(index-1)}>Previous</button><span data-no-translate="">{index+1} / {pages}</span><button className="ef-intel-btn" disabled={index+1>=pages} onClick={()=>setPage(index+1)}>Next</button></div>}
      </div>
      <article className="ef-intel-record-reader">
        {!record?<p className="ef-intel-muted">Select an admitted record to read it. Search uses metadata, not sealed messages.</p>:record.exchange?renderIntercept(record,{onBack:()=>setSelected(""),receiptRead:receipts.has(record.key),onReceipt:value=>change([record.key],value)}):<>
          <div className="ef-intel-reader-head"><div className="ef-intel-kicker">{labels[record.kind]}</div><h3 data-no-translate="">{record.title}</h3><div className="ef-intel-muted" data-no-translate="">{date(record)} · {record.subtitle}</div></div>
          {record.kind==="assessment"?renderAssessment(record.assessment):record.kind==="document"?<div className="ef-intel-document"><div className="ef-intel-muted" data-no-translate="">{record.report.from}</div><p data-no-translate="">{record.report.body}</p></div>:renderOperation(record)}
          {controls}
        </>}
      </article>
    </div>
  </section>;
}
