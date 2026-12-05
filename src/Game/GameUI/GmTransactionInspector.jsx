/*! erafield Worldwright approved-payload inspector. AGPL-3.0-or-later. */
import React,{useState} from "react";
import {gmTransactionSections,gmReceiptLinks} from "../AI/gmReview.js";
import {uiString} from "../../runtime/translator.js";

const FAMILY_LABELS={events:"Authored events",countryStatPatches:"Statistics",storylineUpdates:"Storylines",warUpdates:"Wars",relationUpdates:"Relations",agreementUpdates:"Agreements",puppetUpdates:"Subordinations",diplomaticOutreach:"Diplomatic outreach"};
const RECEIPT_LABELS={eventIds:"Event IDs",storylineIds:"Storyline IDs",warIds:"War IDs",relationIds:"Relation IDs",agreementIds:"Agreement IDs",chatIds:"Chat IDs",statCountries:"Statistics countries"};
const showValue=value=>value===undefined?uiString("Absent"):JSON.stringify(value,null,2);
export function GmTransactionInspector({preview,revisionDiff=[]}){
    const sections=gmTransactionSections(preview.transaction);
    const [active,setActive]=useState("metadata");
    const [row,setRow]=useState(0);
    const [diffLimit,setDiffLimit]=useState(24);
    const section=sections.find(entry=>entry.key===active);
    const array=Array.isArray(section?.value);
    const index=Math.min(row,Math.max(0,(section?.count??1)-1));
    const exact=active==="metadata"?{id:preview.transaction.id,mode:preview.transaction.mode,summary:preview.transaction.summary}:array?section.value[index]:section?.value;
    return <section className="ef-gm-exact" aria-label="Exact transaction inspector">
        <h3>Exact transaction inspector</h3>
        <p>Inspect the complete native payload by family and record. These are approved inputs, not a forecast of every derived world effect.</p>
        <div className="ef-gm-family-tabs">
            <button type="button" aria-pressed={active==="metadata"} onClick={()=>{setActive("metadata");setRow(0);}}>Transaction identity</button>
            {sections.map(entry=><button type="button" key={entry.key} aria-pressed={active===entry.key} onClick={()=>{setActive(entry.key);setRow(0);}}>{FAMILY_LABELS[entry.key]??entry.key}{entry.count!==null?" ("+entry.count+")":""}</button>)}
        </div>
        {array&&section.count>0&&<div className="ef-gm-record-nav">
            <button type="button" disabled={index===0} onClick={()=>setRow(index-1)}>Previous</button>
            <label>{uiString("Record")} <input type="number" min={1} max={section.count} value={index+1} aria-label="Transaction record number" onChange={event=>{const n=Number(event.target.value);if(Number.isInteger(n)&&n>=1&&n<=section.count)setRow(n-1);}}/> / {section.count}</label>
            <button type="button" disabled={index>=section.count-1} onClick={()=>setRow(index+1)}>Next</button>
        </div>}
        {array&&!section.count?<p>No records in this family.</p>:<pre data-no-translate="">{showValue(exact)}</pre>}
        {revisionDiff.length>0&&<details className="ef-gm-revision-diff">
            <summary>{uiString("Fields changed by the latest revision")} ({revisionDiff.length})</summary>
            <p>Comparison with the previous approved payload. Paths use JSON Pointer indexes; absent and null are distinct.</p>
            {revisionDiff.slice(0,diffLimit).map(entry=><div key={entry.path} className="ef-gm-diff-row">
                <code data-no-translate="">{entry.path}</code>
                <div className="ef-gm-diff-values">
                    <div><small>Before</small><pre data-no-translate="">{showValue(entry.before)}</pre></div>
                    <div><small>After</small><pre data-no-translate="">{showValue(entry.after)}</pre></div>
                </div>
            </div>)}
            {diffLimit<revisionDiff.length&&<button type="button" onClick={()=>setDiffLimit(value=>value+24)}>Show more changed fields</button>}
        </details>}
    </section>;
}
export function GmApplyReceipt({receipt}){
    if(!receipt?.applied)return null;
    return <section className="ef-gm-receipt" aria-label="Native application receipt">
        <h3>Native application receipt</h3>
        <dl><div><dt>Transaction ID</dt><dd data-no-translate="">{receipt.transactionId}</dd></div><div><dt>Audit ID</dt><dd data-no-translate="">{receipt.auditId||uiString("Not recorded")}</dd></div><div><dt>Campaign date</dt><dd data-no-translate="">{receipt.date}</dd></div><div><dt>Round</dt><dd>{receipt.round}</dd></div></dl>
        {gmReceiptLinks(receipt).map(entry=><details key={entry.key}><summary>{uiString(RECEIPT_LABELS[entry.key])} ({entry.values.length})</summary><ul>{entry.values.map((value,index)=><li key={String(value)+":"+index} data-no-translate="">{String(value)}</li>)}</ul></details>)}
        <p>No time advance was requested by this transaction.</p>
    </section>;
}
