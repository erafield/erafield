import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {validNewAccountPassword} from "../community-services/client/newAccountPasswordPolicy.mjs";
const html=readFileSync(new URL("./erafieldAccountLifecycle.html",import.meta.url),"utf8");
const preload=readFileSync(new URL("./erafieldAccountLifecyclePreload.cjs",import.meta.url),"utf8");
async function fixture(initial="sign_up"){
 const element=()=>({hidden:false,disabled:false,required:false,value:"",textContent:"",dataset:{},attrs:{},events:{},addEventListener(n,f){this.events[n]=f;},setAttribute(n,v){this.attrs[n]=String(v);},removeAttribute(n){delete this.attrs[n];},focus(){}});
 const ids=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],element()]));
 const $=n=>{assert.ok(ids.has(n),n);return ids.get(n);};
 const segments=Array.from({length:6},element),rules=["length","upper","lower","digit","symbol","encoding"].map(rule=>{const state=element();return Object.assign(element(),{dataset:{rule},querySelector:()=>state});}),nav=["sign_up","sign_in","verify_signup","recover_request"].map(screen=>Object.assign(element(),{dataset:{screen}})),calls=[];
 let screen=initial,resolve;
 const document={getElementById:$,querySelectorAll:s=>s==="[data-password-segment]"?segments:s==="[data-password-rule]"?rules:s==="[data-screen]"?nav:[],addEventListener(n,f){assert.equal(n,"DOMContentLoaded");f();}};
 const window=element();
 runInNewContext(preload,{document,window,process:{isMainFrame:true},TextEncoder,require:n=>{assert.equal(n,"electron");return {ipcRenderer:{invoke:async(channel,action,args)=>{calls.push(action);if(action==="init")return {screen,phase:"ready",providers:[],recoveryEnabled:true};if(action==="navigate"){screen=args.screen;return {screen,phase:"ready"};}return new Promise(r=>{resolve=r;});}}};}});
 await new Promise(setImmediate);
 return {$,segments,rules,calls,nav,window,input(v){$("password").value=v;$("password").events.input();},async navigate(s){nav.find(n=>n.dataset.screen===s).events.click();await new Promise(setImmediate);},finish(next){resolve({screen:next,phase:"check_email"});}};
}
test("six segments and live requirements mirror trusted policy, including Unicode and byte limits",async()=>{
 const x=await fixture();assert.equal(x.$("password-help").hidden,false);
 const cases=["","a","A","1","!","Abcdefg","Abcdefg1","Abcdef1!","Abcdef1 ","Abcdef1€","Ab1!😀😀😀😀","Ab1!"+ "é".repeat(34),"Ab1!"+ "é".repeat(35),"Abcdef1!\0","Abcdef1!\uD800"];
 for(let i=32;i<127;i++)cases.push("Abcdef1"+String.fromCharCode(i));
 for(const v of cases){x.input(v);const n=Number(x.$("password-meter").attrs["aria-valuenow"]);assert.equal(n===6,validNewAccountPassword(v),JSON.stringify(v));assert.equal(x.segments.filter(e=>e.dataset.filled==="true").length,n);assert.equal(x.rules.filter(e=>e.dataset.met==="true").length,n);assert.equal(x.$("password-meter").dataset.tone,n===6?"complete":n>=3?"partial":n>0?"low":"empty");}
 assert.deepEqual(x.calls,["init"],"typing must not invoke IPC");
});
test("meter updates on deletion, navigation and submit clearing; existing login unchanged",async()=>{
 const x=await fixture();x.input("Abcdef1!");assert.equal(x.$("password-meter").attrs["aria-valuenow"],"6");
 x.input("");assert.equal(x.$("password-meter").attrs["aria-valuenow"],"0");
 x.input("Abcdef1!");await x.navigate("sign_in");assert.equal(x.$("password-help").hidden,true);assert.equal(x.$("password").attrs["aria-describedby"],undefined);assert.equal(x.$("submit").disabled,false);
 x.input("old");assert.equal(x.$("submit").disabled,false);
 await x.navigate("sign_up");assert.equal(x.$("password-help").hidden,false);assert.equal(x.$("password-meter").attrs["aria-valuenow"],"0");
 x.input("Abcdef1!");x.$("account-form").events.submit({preventDefault(){}});assert.equal(x.$("password").value,"");assert.equal(x.$("password-meter").attrs["aria-valuenow"],"0");assert.equal(x.$("submit").disabled,true);x.finish("verify_signup");await new Promise(setImmediate);assert.equal(x.$("password-help").hidden,true);
 const r=await fixture("recover_password");assert.equal(r.$("password-help").hidden,false);r.input("Abcdef1!");assert.equal(r.$("password-meter").attrs["aria-valuenow"],"6");
});
test("credential document remains scriptless and isolated; accessible non-colour status",()=>{
 assert.match(html,/default-src 'none'; script-src 'none'; connect-src 'none'/);
 assert.doesNotMatch(html,/<script\b|https?:\/\//i);
 assert.equal([...html.matchAll(/data-password-segment(?=[ >])/g)].length,6);
 assert.equal([...html.matchAll(/data-password-rule="/g)].length,6);
 assert.match(html,/aria-describedby="password-help"/);assert.match(html,/role="progressbar"/);assert.match(html,/aria-valuemax="6"/);
 assert.doesNotMatch(preload.replace(/^\s*\/\/.*$/gm,""),/contextBridge|localStorage|sessionStorage|fetch\(|console\./);
});
