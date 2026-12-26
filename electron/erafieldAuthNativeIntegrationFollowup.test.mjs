import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const worker=fs.readFileSync(new URL("./erafieldConnectedAuthWorker.mjs",import.meta.url),"utf8");
const host=fs.readFileSync(new URL("./erafieldConnectedAuthWorkerHost.mjs",import.meta.url),"utf8");
const barrier=()=>{let entered,release;const waiting=new Promise(r=>entered=r),hold=new Promise(r=>release=r);return {waiting,release,pause:async()=>{entered();await hold;}};};
function workerFixture({phase="signed_in_unverified",writeOk=true,readOk=true}={}){
 let remember=true,signins=0,writes=0,clearCalls=0,cancelled=false;
 const g=barrier(),pref={write:v=>{writes++;if(!writeOk)return false;remember=v;return true;},read:()=>readOk?{phase:"known",remember}:{phase:"unavailable"}};
 const calls=[];const chosen=async(...args)=>{calls.push(args);signins++;await g.pause();return {phase:cancelled?"cancelled":phase};};
 const runtime={accountRuntime:{getLifecycleSnapshot:()=>({phase:"signed_out"}),forgetRememberedSession:async()=>{clearCalls++;return {phase:"forgotten"};},signInChosen:chosen,signInSocialChosen:chosen,finishChosenSignIn:async()=>({phase:"signed_in_unverified"}),cancelSocial:async()=>{cancelled=true;return {phase:"revocation_unconfirmed"};}}};
 const a=worker.indexOf("const chosenAccepted="),b=worker.indexOf("let workshopContract;",a);assert.ok(a>0&&b>a);
 const run=new Function("runtime","pref", 'let started=true,starting=null,activeSocial=null,closing=false;const ordinaryWorkshopPort=null,ordinaryControl=null;const owns=()=>true,laneUnavailable=()=>({phase:"unavailable"}),socialCancelled=s=>s.cancelled,denyBrowser=()=>{};'+worker.slice(a,b)+';return run;')(runtime,pref);
 return {run,g,calls,get remember(){return remember;},get writes(){return writes;},get signins(){return signins;},get clears(){return clearCalls;}};
}
test("native chosen preference reserved before competing operations, exact bool to trusted owner, no legacy clear",async()=>{
 const x=workerFixture(),first=x.run(1,"signInChosen",["fixture@example.invalid","test","captcha",false]);await x.g.waiting;
 try{assert.deepEqual(await x.run(2,"signInChosen",["fixture@example.invalid","test","captcha",true]),{phase:"busy"});assert.deepEqual(await x.run(3,"signInSocialChosen",["google",true]),{phase:"busy"});assert.deepEqual(await x.run(4,"rememberSession",[]),{phase:"busy"});assert.deepEqual(await x.run(5,"finishChosenSignIn",[]),{phase:"busy"});assert.equal(x.writes,0);assert.equal(x.clears,0);assert.deepEqual(x.calls,[["fixture@example.invalid","test","captcha",false]]);assert.equal(await x.run(6,"assertCustody",[]),true);}
 finally{x.g.release();await first;}assert.equal(x.signins,1);assert.equal(x.remember,false);assert.equal(x.writes,1);
});
test("social cancellation reaches trusted operation immediately and original settlement is preserved",async()=>{
 const x=workerFixture(),first=x.run(1,"signInSocialChosen",["google",false]);await x.g.waiting;try{assert.deepEqual(await x.run(2,"cancelSocial",[]),{phase:"revocation_unconfirmed"});}finally{x.g.release();}
 assert.deepEqual(await first,{phase:"cancelled"});assert.equal(x.writes,0);assert.equal(x.clears,0);
});
test("rejected busy/invalid and unknown preference never change disk; commit failure reports uncertainty",async()=>{
 for(const phase of ["busy","invalid_input","sign_in_denied","revocation_unconfirmed"]){const x=workerFixture({phase});const p=x.run(1,"signInChosen",["fixture@example.invalid","test","captcha",false]);await x.g.waiting;x.g.release();assert.deepEqual(await p,{phase});assert.equal(x.writes,0);}
 const denied=workerFixture({readOk:false});assert.deepEqual(await denied.run(1,"signInSocialChosen",["google",true]),{phase:"unavailable"});assert.equal(denied.signins,0);
 const failed=workerFixture({writeOk:false});const p=failed.run(1,"signInSocialChosen",["discord",true]);await failed.g.waiting;failed.g.release();assert.deepEqual(await p,{phase:"outcome_unknown"});assert.equal(failed.signins,1);assert.equal(failed.clears,0);
});
function hostFixture(){
 const a=host.indexOf(" function clearStartupRetry()"),b=host.indexOf(" function startLocalReady(report)",a);assert.ok(a>0&&b>a);
 const calls=[],timers=new Map(),g=barrier();let n=0;
 const api=new Function("calls","timers","g","next", 'let started=false,starting=null,startupTimer=null,startupRetry=0,localReady=true,ready=true,alive=true,online=false,view;const current=()=>alive,isOnline=()=>online,unavailableView=()=>({}),notify=()=>{},viewListeners=new Set(),laneUnavailable=()=>({phase:"unavailable"});const setTimeout=(f,delay)=>{const k=next();timers.set(k,{f,delay});return k;},clearTimeout=k=>timers.delete(k);const send=async(method,args)=>{calls.push(method);if(method==="startPersistence"){await g.pause();return true;}return null;};'+host.slice(a,b)+';return {resume,reconcilePresentation,withPersistence,online:()=>{online=true;},close:()=>{alive=false;clearStartupRetry();},get started(){return started;}};')(calls,timers,g,()=>++n);
 return {...api,calls,timers,g};
}
test("offline startup only checks connectivity, explicit check and interactive open join one initialization",async()=>{
 const x=hostFixture();x.resume();x.resume();assert.equal(x.timers.size,1);assert.deepEqual(x.calls,[]);await x.reconcilePresentation("user_check");assert.deepEqual(x.calls,[]);
 x.online();const check=x.reconcilePresentation("user_check"),open=x.withPersistence("profileStatus",[]);x.resume();await x.g.waiting;assert.deepEqual(x.calls,["startPersistence"]);assert.equal(x.timers.size,0);x.g.release();await Promise.all([check,open]);assert.deepEqual(x.calls,["startPersistence","profileStatus"]);await x.reconcilePresentation("user_check");assert.equal(x.calls.at(-1),"reconcilePresentation");x.close();
});
test("bounded retry follows offline recovery without focus and is removed on close",async()=>{
 const x=hostFixture();x.resume();const [id,t]=[...x.timers][0];assert.equal(t.delay,5000);x.timers.delete(id);t.f();const [id2,t2]=[...x.timers][0];assert.equal(t2.delay,15000);assert.deepEqual(x.calls,[]);x.online();x.timers.delete(id2);t2.f();await x.g.waiting;x.g.release();await new Promise(r=>setImmediate(r));assert.deepEqual(x.calls,["startPersistence"]);assert.equal(x.timers.size,0);x.close();
 const y=hostFixture();y.resume();y.close();assert.equal(y.timers.size,0);
});

test("a mutation cannot queue behind startup after its initiating dialog closes",async()=>{const x=hostFixture();x.online();const p=x.withPersistence("profileStatus",[]);await x.g.waiting;assert.deepEqual(await x.withPersistence("signInSocialChosen",["google",true]),{phase:"unavailable"});assert.deepEqual(x.calls,["startPersistence"]);x.close();x.g.release();await p;assert.deepEqual(x.calls,["startPersistence"]);});

test("unchecked chosen admission with failed vault clear still records explicit opt-out",async()=>{const x=workerFixture({phase:"storage_unavailable"});const p=x.run(1,"signInChosen",["fixture@example.invalid","test","captcha",false]);await x.g.waiting;x.g.release();assert.deepEqual(await p,{phase:"storage_unavailable"});assert.equal(x.remember,false);assert.equal(x.writes,1);});

test("cancelled host replies preserve confirmed terminal phases and mask ambiguous committed replies",()=>{const start=host.indexOf("  if(p.cancelled&&socialMethods.has(p.method)){"),end=host.indexOf("  p.resolve(p.cancelled||",start);assert.ok(start>0&&end>start);const settle=new Function("p","m","socialMethods",host.slice(start,end));for(const value of ["cancelled","denied","expired","revocation_unconfirmed","signed_in_unverified","unavailable"]){let out;settle({cancelled:true,method:"signInSocialChosen",resolve:r=>out=r},{type:"result",value:{phase:value}},new Set(["signInSocialChosen"]));assert.deepEqual(out,{phase:["cancelled","denied","expired","revocation_unconfirmed"].includes(value)?value:"outcome_unknown"});}});

test("atomic cancel blocks all protected route kinds except exact previously admitted local revoke, public catalogue remains independent",()=>{const start=worker.indexOf("assertDispatch:(url,options,kind)=>"),end=worker.indexOf("});",start);assert.ok(start>0&&end>start);const fn=new Function("activeSocial","socialCancelled","return "+worker.slice(start+"assertDispatch:".length,end))({id:1},()=>true);const options={method:"POST",signal:new AbortController().signal};for(const kind of ["community-session","community-account","community-profile","community-workshop-lifecycle","community-auth"]){assert.equal(fn(new URL("https://api.erafield.net/v1/me/session"),options,kind),false);}assert.equal(fn(new URL("https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/logout?scope=local"),options,"community-auth"),true);assert.equal(fn(new URL("https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/logout?scope=global"),options,"community-auth"),false);assert.equal(fn(new URL("https://api.erafield.net/v1/catalogue"),options,"community-catalogue"),true);});
