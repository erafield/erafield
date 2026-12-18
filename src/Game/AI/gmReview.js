/*! erafield GM review campaign binding and detached transaction inspection. AGPL-3.0-or-later. */
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";

export function captureGmReviewBasis(campaignId,gameUrl,game) {
    if(typeof campaignId!=="string"||!campaignId.trim()||typeof gameUrl!=="string"||!gameUrl)throw new Error("GM review requires an active campaign.");
    return {campaignId,gameUrl,actor:actorStamp(game)};
}
export function assertGmReviewBasis(basis,campaignId,gameUrl,game) {
    if(!basis||!basis.campaignId||basis.campaignId!==campaignId||basis.gameUrl!==gameUrl)throw new Error("The GM preview belongs to another campaign. Generate a fresh preview.");
    if(game)assertActorStamp(basis.actor,game);
}
// Display exact revision differences, not a speculative projection of the
// world after applying the transaction. Array paths refer to the displayed
// approved payload, with JSON Pointer escaping for keys.
const pointer=key=>String(key).replace(/~/g,"~0").replace(/\//g,"~1");
const own=(record,key)=>Object.prototype.hasOwnProperty.call(record??{},key);
const record=value=>value!==null&&typeof value==="object";
const same=(a,b)=>Object.is(a,b)||JSON.stringify(a)===JSON.stringify(b);
export function gmRevisionDiff(before,after) {
    const rows=[];
    function visit(left,right,path,leftPresent=true,rightPresent=true){
        if(leftPresent&&rightPresent&&same(left,right))return;
        if(leftPresent&&rightPresent&&record(left)&&record(right)&&Array.isArray(left)===Array.isArray(right)){
            for(const key of new Set([...Object.keys(left),...Object.keys(right)]))visit(left[key],right[key],path+"/"+pointer(key),own(left,key),own(right,key));
            return;
        }
        rows.push({path:path||"/",change:!leftPresent?"added":!rightPresent?"removed":"changed",before:leftPresent?left:undefined,after:rightPresent?right:undefined});
    }
    visit(before,after,"");
    return rows;
}
export function gmTransactionSections(transaction) {
    if(!transaction||typeof transaction!=="object")return [];
    return Object.entries(transaction).filter(([key])=>!["id","mode","summary"].includes(key)).map(([key,value])=>({key,value,count:Array.isArray(value)?value.length:null}));
}
export const assertGmCommitBasis=(before,latest,{touchesChats=false}={})=>{
    const keys=["world","events","game","colors",...(touchesChats?["chat"]:[])];
    if(!before||!latest||keys.some(key=>!own(before,key)||!own(latest,key)||!same(before[key],latest[key])))throw new Error("Canonical state changed while applying the GM preview. Generate a fresh preview.");
};
export const gmReceiptLinks=receipt=>["eventIds","storylineIds","warIds","relationIds","agreementIds","chatIds","statCountries"].map(key=>({key,values:Array.isArray(receipt?.[key])?receipt[key]:[]})).filter(row=>row.values.length);

// Keep the first difference visible. The expanded inspector retains the full values.
export function gmDiffExcerpt(value, counterpart) {
    const text = JSON.stringify(value) ?? "—";
    if (text.length <= 120) return text;
    const chars = Array.from(text);
    const other = Array.from(JSON.stringify(counterpart) ?? "—");
    let offset = 0;
    while (offset < chars.length && chars[offset] === other[offset]) offset++;
    const start = Math.max(0, Math.min(offset - 40, chars.length - 120));
    return (start ? "…" : "") + chars.slice(start, start + 120).join("")
        + (start + 120 < chars.length ? "…" : "");
}
