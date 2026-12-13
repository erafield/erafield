import test from "node:test";
import assert from "node:assert/strict";
import {normalizePortfolioPreferences,portfolioPreferenceKey,readPortfolioPreferences,writePortfolioPreferences,arrangePortfolio,movePortfolioProject,togglePortfolioPin,readOrdersMode,writeOrdersMode,appendActivityLine,meaningfulOrder,formatOrderSelection,orderEmphasisRuns} from "./portfolioPresentation.js";
const rows=["a","b","c","d"].map(id=>({id,progress:0}));
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)}};
test("local preferences are campaign and actor scoped, malformed data safe",()=>{
 const s=storage(),key=portfolioPreferenceKey("save","France",0);
 const p=normalizePortfolioPreferences({pinned:["a","a",null,""],order:["d","b"],sort:"manual"});
 writePortfolioPreferences(s,key,p);
 assert.deepEqual(readPortfolioPreferences(s,key),p);
 assert.deepEqual(readPortfolioPreferences(s,portfolioPreferenceKey("save","France",1)),normalizePortfolioPreferences(null));
 assert.deepEqual(readPortfolioPreferences(s,portfolioPreferenceKey("other","France",0)),normalizePortfolioPreferences(null));
 s.setItem(key,"bad");assert.deepEqual(readPortfolioPreferences(s,key),normalizePortfolioPreferences(null));
 assert.equal(portfolioPreferenceKey("","France",0),"");
});
test("manual order moves visible slots without touching hidden, pin group or native records",()=>{
 const p={pinned:["a","d"],order:["a","hidden","b","c","d"],sort:"manual"};
 const before=structuredClone(rows);
 assert.deepEqual(arrangePortfolio(rows,p).map(r=>r.id),["a","d","b","c"]);
 assert.strictEqual(movePortfolioProject(p,rows,rows,"a","b"),p);
 assert.strictEqual(movePortfolioProject(p,rows,rows.slice(0,2),"a","d"),p);
 const next=movePortfolioProject(p,rows,rows,"a","d");
 assert.deepEqual(next.order,["d","hidden","b","c","a"]);
 assert.deepEqual(arrangePortfolio(rows,next).map(r=>r.id),["d","a","b","c"]);
 assert.deepEqual(arrangePortfolio(rows,{...next,sort:"name"}).map(r=>r.id),["a","d","b","c"]);
 assert.strictEqual(togglePortfolioPin(p,"hidden",rows),p);
 assert.deepEqual(togglePortfolioPin(p,"b",rows).pinned,["a","d","b"]);
 assert.deepEqual(rows,before);
});
test("mode preference and activity editing use only one body",()=>{
 const s=storage();assert.equal(readOrdersMode(s),"simple");
 writeOrdersMode(s,"workspace");assert.equal(readOrdersMode(s),"workspace");
 assert.equal(appendActivityLine("Order\nFirst paragraph"),"Order\nFirst paragraph\n\n- ");
 assert.equal(appendActivityLine(""),"- ");
 assert.equal(meaningfulOrder("- "),false);assert.equal(meaningfulOrder("- Issue order"),true);
});

test("formatting changes only the selected canonical words and keeps literal HTML inert",()=>{
 const text="Plan\n\n- Review budget";
 const marked=formatOrderSelection(text,0,4,"bold");
 assert.equal(marked.value,"**Plan**\n\n- Review budget");
 assert.deepEqual([marked.start,marked.end],[2,6]);
 assert.deepEqual(orderEmphasisRuns(marked.value),[{kind:"bold",text:"Plan"},{kind:"text",text:"\n\n- Review budget"}]);
 assert.deepEqual(orderEmphasisRuns("*carefully* <img src=x onerror=alert(1)>"),[{kind:"italic",text:"carefully"},{kind:"text",text:" <img src=x onerror=alert(1)>"}]);
 assert.deepEqual(orderEmphasisRuns("**literal\nunfinished"),[{kind:"text",text:"**literal\nunfinished"}]);
 assert.equal(formatOrderSelection("A",0,1,"unknown").value,"A");
 assert.equal(appendActivityLine("- First"),"- First\n- ");
});

test("drag insertion retains all unrelated slots, not just pins",()=>{
 const p={pinned:[],order:["a","hidden","b","foreign","c","d"],sort:"manual"};
 const next=movePortfolioProject(p,rows,rows,"a","d");
 assert.deepEqual(next.order,["b","hidden","c","foreign","d","a"]);
 assert.deepEqual(arrangePortfolio(rows,next).map(row=>row.id),["b","c","d","a"]);
});
