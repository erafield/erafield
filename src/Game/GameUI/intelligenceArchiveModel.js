// erafield read-side intelligence index. Only records admitted by native visibility enter it.
import { compareGameDatesNewestFirst, normalizeGameDate } from "../../runtime/gameDates.js";
import { sha256HexPure } from "../../runtime/sha256.js";
import { withoutUnseenIntercepts, withoutUnseenReports } from "../../runtime/unseenEvents.js";
import { documentsReadableBy, documentExchangeId, isDocumentExchange } from "../../runtime/reportDelivery.js";
const text=v=>String(v??"").trim();
const fold=v=>text(v).toLowerCase();
const same=(a,b)=>Boolean(fold(a))&&fold(a)===fold(b);
const hash=v=>sha256HexPure(JSON.stringify(v));
export function admittedIntercepts(table,unseen){
  const shown=withoutUnseenIntercepts(table,unseen)||{};
  // A report-level assessment has no individual event ID. If only some of
  // its source exchanges are revealed, do not infer which findings are safe.
  return Object.fromEntries(Object.entries(shown).map(([target,entry])=>{
    if(entry.exchanges.length===(table[target]?.exchanges?.length??0))return [target,entry];
    const {politicalAssessment:_withheld,...rest}=entry;return [target,rest];
  }));
}
export function admittedDocuments(reports,viewer,unseen){
  return documentsReadableBy(withoutUnseenReports(reports,unseen),viewer);
}
const dateOf=(...dates)=>dates.map(normalizeGameDate).find(Boolean)||"";
const exchangeIdentity=(target,e)=>{
  // The legacy normalizer synthesizes target:index:counterpart. Never use
  // its index as durable identity; exact content disambiguates legacy copies.
  const generated=text(e.id).match(/^(.*):(\d+):(.*)$/);
  const fallback=generated&&generated[1]===target.toLowerCase().replace(/\s+/g,"-")&&generated[3]===text(e.counterpart).toLowerCase().replace(/\s+/g,"-");
  return [fallback?"":text(e.id),target,e.counterpart,e.date,e.subject,e.eventId||"",e.messages.map(m=>[m.speaker,m.text||"",m.cipher||""])];
};
export function buildIntelligenceArchive({intercepts={},assessments={},documents=[],operations=[],losses=[],viewer=""}={}){
  const rows=[];
  const add=(kind,identity,fields)=>rows.push({kind,key:hash([kind,identity]),...fields});
  for(const [target,entry] of Object.entries(intercepts)){
    for(const exchange of entry.exchanges||[]){
      if(isDocumentExchange(exchange))continue;
      add("intercept",exchangeIdentity(target,exchange),{target,counterpart:exchange.counterpart,date:dateOf(exchange.date),title:target+" ↔ "+exchange.counterpart,subtitle:text(exchange.subject),exchange});
    }
    const assessment=assessments[target];
    if(assessment&&entry.politicalAssessment){
      add("assessment",[target,entry.reportId,entry.spyId,entry.gatheredAt,entry.round,entry.politicalAssessment],{target,date:dateOf(assessment.gatheredAt,entry.gatheredAt),title:target,subtitle:"Political assessment",assessment});
    }
  }
  for(const report of documents){
    const from=text(report.from),held=report.visibleTo===null?"Published":report.visibleTo?.some(v=>same(v,viewer))?"Held by your government":"Intercepted copy";
    if(held==="Intercepted copy"){
      // A stolen document is a sealed exchange, not permission to read the
      // canonical simulation body. The delivery must itself be revealed.
      for(const [target,entry] of Object.entries(intercepts))for(const exchange of entry.exchanges||[]){
        if(exchange.id!==documentExchangeId(report.id))continue;
        add("document",[report.id,exchangeIdentity(target,exchange)],{target,counterpart:exchange.counterpart,date:dateOf(exchange.date,report.createdDate),title:text(exchange.subject)||text(report.title),subtitle:held,exchange});
      }
      continue;
    }
    add("document",[report.id,report.sourceEventId,report.createdDate,report.dateline,report.title,report.from,report.body,held],{target:from,date:dateOf(report.dateline,report.createdDate),title:text(report.title)||"Untitled document",subtitle:held,report});
  }
  for(const record of operations)add("operation",[record.spyId,record.id,record.round,record.date,record.kind,record.instructions,record.outcome,record.caught,record.identified],{target:record.target,date:dateOf(record.date),title:record.target,subtitle:record.kind,operation:record});
  for(const spy of losses)add("operation",[spy.id,spy.target,spy.status,spy.exposedAt],{target:spy.target,date:dateOf(spy.exposedAt),title:spy.target,subtitle:spy.status==="dead"?"Network lost":"Network expelled",loss:{target:spy.target,status:spy.status,exposedAt:spy.exposedAt}});
  return [...new Map(rows.map(row=>[row.key,row])).values()].sort((a,b)=>compareGameDatesNewestFirst(a.date,b.date)||a.key.localeCompare(b.key));
}
export function filterIntelligenceArchive(rows,{query="",kind="all",readFilter="all",read=new Set(),target=""}={}){
  const q=fold(query);
  return rows.filter(r=>(kind==="all"||r.kind===kind)&&(!target||same(r.target,target)||same(r.counterpart,target))&&(readFilter==="all"||(readFilter==="read")===read.has(r.key))&&(!q||[r.title,r.target,r.counterpart,r.subtitle,r.date].some(v=>fold(v).includes(q))));
}
// Local preference, not a save mutation, and never plaintext/hidden flags.
const MAX_RECEIPTS=2048;
export function intelligenceReceiptScope(campaign,viewer,revision,shared=false){
  if(shared||!text(campaign)||!text(viewer)||!Number.isSafeInteger(revision)||revision<0)return "";
  return "erafield-intelligence-read-v1:"+hash([campaign,viewer,revision]);
}
const validKey=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export function readIntelligenceReceipts(storage,scope){
  if(!scope)return new Set();
  try{const rows=JSON.parse(storage?.getItem(scope)||"[]");return new Set(Array.isArray(rows)?rows.filter(validKey).slice(-MAX_RECEIPTS):[]);}catch{return new Set();}
}
export function updateIntelligenceReceipts(storage,scope,previous,admitted,keys,read){
  const next=new Set(previous),allowed=new Set(admitted.map(row=>row.key));
  for(const key of keys)if(allowed.has(key)&&validKey(key)){next.delete(key);if(read)next.add(key);}
  const bounded=new Set([...next].slice(-MAX_RECEIPTS));
  try{if(scope)storage?.setItem(scope,JSON.stringify([...bounded]));}catch{/* local preference only */}
  return bounded;
}
