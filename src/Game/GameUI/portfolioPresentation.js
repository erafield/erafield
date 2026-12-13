// erafield: local portfolio presentation. No gameplay writes or foreign discovery.
const idList = value => Array.isArray(value) ? [...new Set(value.filter(id => typeof id === "string" && id.length > 0))].slice(0,4096) : [];
const SORTS = new Set(["manual","updated","finish","progress","cost","name","status"]);
export const portfolioPreferenceKey = (campaignId, country, epoch) =>
  campaignId && country && Number.isSafeInteger(epoch) && epoch >= 0
    ? "erafield-portfolio-v1:" + JSON.stringify([campaignId,country,epoch]) : "";
export const normalizePortfolioPreferences = value => ({
  pinned: idList(value?.pinned), order: idList(value?.order),
  sort: SORTS.has(value?.sort) ? value.sort : "updated",
});
export function readPortfolioPreferences(storage,key) {
  try { return normalizePortfolioPreferences(key ? JSON.parse(storage?.getItem(key) || "null") : null); }
  catch { return normalizePortfolioPreferences(null); }
}
export function writePortfolioPreferences(storage,key,prefs) {
  if (!key) return;
  try { storage?.setItem(key,JSON.stringify(normalizePortfolioPreferences(prefs))); }
  catch { /* local preference only; the current view remains usable */ }
}
export const localStorageOrNull = () => {
  try { return typeof window === "undefined" ? null : window.localStorage; }
  catch { return null; }
};
export const togglePortfolioPin = (prefs,id,admitted) => {
  if (!admitted.some(row=>row.id===id)) return prefs;
  return normalizePortfolioPreferences({...prefs,pinned:prefs.pinned.includes(id) ? prefs.pinned.filter(key=>key!==id) : [...prefs.pinned,id]});
};
// Stable within each pin group. Input is already native-sorted and filtered.
export function arrangePortfolio(rows,prefs) {
  const pins=new Set(prefs.pinned), positions=new Map(prefs.order.map((id,i)=>[id,i]));
  return [...rows].sort((a,b) => Number(pins.has(b.id))-Number(pins.has(a.id))
    || (prefs.sort==="manual" ? (positions.get(a.id)??Infinity)-(positions.get(b.id)??Infinity) || 0 : 0));
}
// Move within the *currently admitted* partition, preserving every unseen or
// archived preference slot; new projects enter in existing canonical order.
export function movePortfolioProject(prefs,admitted,partition,id,target) {
  if (prefs.sort!=="manual" || id===target) return prefs;
  const pins=new Set(prefs.pinned);
  if (!partition.some(row=>row.id===id) || !partition.some(row=>row.id===target) || pins.has(id)!==pins.has(target)) return prefs;
  const allowed=new Set(admitted.map(row=>row.id));
  if (!allowed.has(id)||!allowed.has(target)) return prefs;
  const order=[...new Set([...prefs.order,...admitted.map(row=>row.id)])];
  const peers=new Set(partition.filter(row=>allowed.has(row.id)&&pins.has(row.id)===pins.has(id)).map(row=>row.id));
  const peerOrder=order.filter(key=>peers.has(key));
  const from=peerOrder.indexOf(id),to=peerOrder.indexOf(target);
  peerOrder.splice(from,1);peerOrder.splice(to,0,id);
  // Refill only slots belonging to this admitted peer group; all hidden and
  // archived slots and other pin/owner groups remain exactly where they were.
  let index=0;
  return normalizePortfolioPreferences({...prefs,order:order.map(key=>peers.has(key)?peerOrder[index++]:key)});
}
const MODE_KEY="erafield-orders-mode-v1";
export const readOrdersMode=storage=>{
  try {return storage?.getItem(MODE_KEY)==="workspace" ? "workspace" : "simple";}
  catch{return "simple";}
};
export const writeOrdersMode=(storage,mode)=>{
  try{storage?.setItem(MODE_KEY,mode==="workspace"?"workspace":"simple");}catch{/* local preference */}
};
export const appendActivityLine = words => {
  const text=String(words??"");
  if (!text.trim()) return "- ";
  return text+(text.endsWith("\n") ? "" : "\n")+(text.split("\n").at(-1).trimStart().startsWith("- ") ? "" : "\n")+"- ";
};
export const meaningfulOrder = words => /[^\s*#\-•]/u.test(String(words??""));
// Formatting is canonical text, not markup stored in another field. The reader
// supports emphasis only, leaving every other character as literal text.
export function orderEmphasisRuns(words) {
  const text=String(words??""),out=[];
  let end=0;
  for(const match of text.matchAll(/\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/gu)){
    if(match.index>end)out.push({kind:"text",text:text.slice(end,match.index)});
    out.push(match[1]!==undefined ? {kind:"bold",text:match[1]} : {kind:"italic",text:match[2]});
    end=match.index+match[0].length;
  }
  if(end<text.length)out.push({kind:"text",text:text.slice(end)});
  return out;
}
export function formatOrderSelection(words,start,end,kind) {
  const text=String(words??"");
  const a=Math.max(0,Math.min(text.length,Number.isInteger(start)?start:text.length));
  const b=Math.max(a,Math.min(text.length,Number.isInteger(end)?end:a));
  if(kind==="activity"){
    const value=appendActivityLine(text);return {value,start:value.length,end:value.length};
  }
  const mark=kind==="bold"?"**":kind==="italic"?"*":"";
  if(!mark)return {value:text,start:a,end:b};
  return {value:text.slice(0,a)+mark+text.slice(a,b)+mark+text.slice(b),start:a+mark.length,end:b+mark.length};
}
