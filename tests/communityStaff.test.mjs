// Optional renderer integration. Set ERAFIELD_COMMUNITY_CHROME to a local Chromium executable.
// The isolated Chromium profile uses a fixture-only HTTP proxy. Preserve the
// two real renderer origins without binding or contacting an installed game.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";
import {actionInput,actionProjection} from "../community-services/api/workshopLifecycleContract.mjs";

const chrome=process.env.ERAFIELD_COMMUNITY_CHROME;
const root=fileURLToPath(new URL("../",import.meta.url));
const entry=String.raw`
import {createRoot} from "react-dom/client";
import "./src/erafieldFoundations.css";
import Panel,{AccountStatus,MenuCommunityAccess} from "./src/Game/GameUI/ErafieldCommunityPanel.jsx";
import BrowserAccount from "./src/Game/GameUI/BrowserAccount.jsx";
import {PRIVATE_DESKTOP_BUILD,CONNECTED_WEB} from "./src/runtime/privateBuild.js";
import {createErafieldAssuranceController,createErafieldEventAssuranceController} from "./src/runtime/erafieldAccountController.js";
import {registerBrowserWorkshopPresentation,registerNativeWorkshopPresentation} from "./src/runtime/erafieldNativeWorkshopPresentation.js";

// Session and Workshop responses are synthetic. Do not fetch game assets or services.
window.fetch=async()=>new Response(null,{status:503});
const id=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const catalogue = manage => ({revision:"1",items:[["developer","Developer"],["verified_designer","Verified Designer"],["closed_beta_tester","Closed Beta Tester"]].map(([key,name],i)=>({key,name,color:"#ffffcc",priority:300-i,description:"",retired:false,artId:null,revision:"1",...(manage?{holders:3}:{})}))});
let me=id(1);
const target=id(2),otherAdmin=id(3);
const receipts=[],writes=[],visited=[];
let actor="administrator",role="player",revision=1,stale=true,assured=true,sequence=0;
let holdSelf=false,resumeSelf,holdQuiet=false,resumeQuiet,epoch="a".repeat(32);
const check=(ok,what)=>{if(!ok)throw Error(what);};
function record(action,value){
  receipts.push({action,value});
  return {phase:"accepted",value};
}
const workshop={
  reviews:async()=>({phase:"unavailable"}),
  async action(action){
    if(action.operation!=="community")return {phase:"unavailable"};
    const p=action.payload;
    if(p.operation==="self" && holdSelf)await new Promise(resolve=>{resumeSelf=resolve;});
    if(p.operation==="badgeCatalog")return record(action,catalogue(p.manage));
    if(p.operation==="self")return record(action,{catalogRevision:"1",accountId:me,role:assured?actor:null,...(p.staffSetup?{staffSetup:!!actor&&!assured}:{}),badges:["closed_beta_tester"],
      displayed:["closed_beta_tester"],badgeRevision:"1",notices:[],sanctions:[]});
    if(p.operation==="notices")return record(action,{items:[],nextId:null});
    if(!actor||!assured)return {phase:"rejected",code:"COMMUNITY_FORBIDDEN"};
    if(p.operation==="queue")return record(action,{items:[],nextId:null});
    if(p.operation==="directory"){
      const player={accountId:target,username:"HarbourPilot",role,status:"active",until:null,badges:["verified_designer"]};
      const items=Array.from({length:25},(_,i)=>({...player,username:"Atlas"+(100+i),accountId:id(100+i),badges:[]}));
      return record(action,p.after||p.query ? {items:p.query&&!player.username.toLowerCase().includes(p.query)?[]:[player],next:null}
        : {items,next:"atlas124"});
    }
    if(p.operation==="account"){
      const player=p.accountId===target;
      return record(action,{accountId:p.accountId,username:player?"HarbourPilot":"AtlasChief",role:player?role:"administrator",
        status:"active",until:null,revision:String(revision),badges:[],badgeRevision:"0"});
    }
    if(p.operation==="govern"){
      writes.push(p);
      if(stale){stale=false;revision++;return {phase:"rejected",code:"COMMUNITY_STALE"};}
      if(p.revision!==String(revision)||p.accountId!==target||actor!=="administrator")
        return {phase:"rejected",code:"COMMUNITY_FORBIDDEN"};
      role=p.action==="appoint_moderator"?"moderator":"player";revision++;
      return record(action,{eventId:id(10+revision)});
    }
    return {phase:"unavailable"};
  }
};
const session=()=>({phase:"verified",presentationEpoch:epoch,
  assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:assured,username:"AtlasChief"}});
const read=async()=>({sequence:++sequence,view:{...session(),securityEpoch:String(sequence).padStart(32,"0"),
  displayName:"AtlasChief",activity:"idle",persistence:"session_only"}});
const subscribeSessionChange=()=>()=>{};
const button=name=>[...document.querySelectorAll("button")].find(b=>b.textContent===name);
const delay=()=>new Promise(r=>setTimeout(r,15));
async function wait(condition,what){
  for(let n=0;n<100;n++){if(condition())return;await delay();}
  throw Error("Missing "+what+" at "+visited.at(-1)+" "+document.body.innerText.slice(0,240));
}
async function click(name){
  await wait(()=>button(name)&&!button(name).disabled,name);
  button(name).click();await delay();
}
async function fill(selector,value){
  await wait(()=>document.querySelector(selector),selector);
  const el=document.querySelector(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
  el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));await delay();
}
function mark(name){
  check(document.documentElement.scrollWidth<=innerWidth,name+" overflows "+innerWidth);
  check(!document.querySelector('[data-action*="admin"],option[value*="admin"]'),"administrator role control");
  visited.push(name);
}
async function lookup(key){
  await fill('input[maxlength="36"]',key);
  await click("Search");
  await wait(()=>document.querySelector(".ef-com-case")?.textContent.includes(key),"account by ID");
}
async function manage(action){
  await click(action==="appoint_moderator"?"Appoint moderator":"Revoke moderator access");
  check(button("Review action").disabled,"blank reason");
  await fill("textarea","Independent local role check");
  const count=writes.length;
  await click("Review action");
  await wait(()=>button("Confirm"),"confirmation");
  check(writes.length===count,"early mutation");
  mark(action);
}
async function restoredController(){
  const controller=PRIVATE_DESKTOP_BUILD
    ?createErafieldEventAssuranceController({read,verify:read,subscribeSessionChange})
    :createErafieldAssuranceController({sessionClient:{verify:async()=>{if(holdQuiet)await new Promise(resolve=>{resumeQuiet=resolve;});return session();},invalidate(){}},subscribeSessionChange});
  await controller.verify();
  const api=PRIVATE_DESKTOP_BUILD
    ?registerNativeWorkshopPresentation({controller,desktop:true,currentOrigin:location.origin,workshop})
    :registerBrowserWorkshopPresentation(controller,{workshop});
  check(api?.community,"registration");
  return controller;
}
async function exercise(){
  check(PRIVATE_DESKTOP_BUILD!==CONNECTED_WEB,"invalid build registration");
  // These appointments predate the upgrade. There is no role change event,
  // no visit to Community and no exposed staff role in the self response.
  for(const [index,office] of ["administrator","moderator","administrator"].entries()){
    me=id(50+index);actor=office;assured=false;
    const restored=await restoredController();
    const home=createRoot(document.querySelector("main"));
    const before=receipts.length;
    home.render(<MenuCommunityAccess controller={restored}><div>Home</div></MenuCommunityAccess>);
    await wait(()=>document.querySelector(".ef-staff-setup[open]"),"prompt for existing "+office);
    check(receipts.length===before+1,"launch reads "+(receipts.length-before)+" for "+index);
    check(receipts.at(-1).action.payload.staffSetup===true &&
      receipts.at(-1).value.role===null && !button("Staff"),"unprivileged launch");
    await click("Later");
    check(!document.querySelector(".ef-staff-setup[open]") && restored.getSnapshot().phase==="verified","later keeps account");
    home.unmount();restored.dispose?.();
  }
  mark("three-existing-staff");
  me=id(1);actor="administrator";assured=true;
  const controller=await restoredController();
  const root=createRoot(document.querySelector("main"));
  const menu=community=><MenuCommunityAccess controller={controller}>
    {PRIVATE_DESKTOP_BUILD ? <AccountStatus controller={controller}/> : <BrowserAccount controller={controller}/>}
    {community && <Panel accountController={controller}/>}
  </MenuCommunityAccess>;
  root.render(menu(false));
  const openAccount=async()=>{
    if(PRIVATE_DESKTOP_BUILD)await click("AtlasChief");
    else {
      await wait(()=>document.querySelector(".ef-browser-account summary"),"browser menu mounted");
      document.querySelector(".ef-browser-account summary").click();
    }
    await wait(()=>button("Notices & badges")&&document.querySelector(".ef-account-uuid code")?.textContent===me,"Account ID by username");
  };
  const closeAccount=()=>{
    if(PRIVATE_DESKTOP_BUILD)document.querySelector(".ef-account-close").click();
    else document.querySelector(".ef-browser-account summary").click();
  };
  await openAccount();
  await click("Notices & badges");
  await wait(()=>button("Save display choice"),"account badge settings");
  check(!document.querySelector(".ef-hub-nav")&&document.querySelector(".ef-notices-dialog").open,"Account independent of Community");
  mark("account-menu");
  await click("Close");closeAccount();
  const menuReads=receipts.filter(item=>item.action.payload.operation==="self").length;
  root.render(<MenuCommunityAccess controller={controller} menuOpen={false}/>);
  await wait(()=>!document.querySelector(".ef-account-uuid"),"menu closed");
  await new Promise(resolve=>setTimeout(resolve,40));
  root.render(menu(true));
  await click("Staff");await click("Accounts");
  await wait(()=>document.querySelectorAll(".ef-user-row").length===25,"directory first page");
  check(receipts.filter(item=>item.action.payload.operation==="self").length===menuReads,"reopened menu refetched access");
  check(!document.querySelector(".ef-hub-nav")?.textContent.includes("Notices & badges"),"removed community tab");
  await click("Next");
  await wait(()=>button("Manage")&&document.body.innerText.includes("HarbourPilot"),"second page");
  await click("Previous");
  await wait(()=>button("Next")&&document.querySelectorAll(".ef-user-row").length===25,"previous page");
  const listReads=()=>receipts.filter(item=>item.action.payload.operation==="directory").length;
  const beforeSearch=listReads();
  await fill('input[type="search"]',"PiLoT");
  check(beforeSearch===listReads(),"typing should not request");
  await click("Search");
  await wait(()=>button("Manage")&&document.body.innerText.includes("HarbourPilot"),"partial username");
  await click("Manage");
  await wait(()=>button("Appoint moderator"),"row actions");
  mark("directory");
  await click("Clear");
  await wait(()=>button("Next"),"search reset");
  await lookup(otherAdmin);
  check(!button("Appoint moderator"),"administrator target can be changed");
  mark("admin-protected");
  await lookup(me);
  check(!button("Appoint moderator")&&!button("Manage badges"),"self management");
  mark("self-protected");
  await lookup(target);
  await manage("appoint_moderator");
  const draft=document.querySelector("textarea"),confirm=button("Confirm");
  const intact=()=>document.querySelector("textarea")===draft&&draft.value==="Independent local role check"
    &&button("Confirm")===confirm&&button("Accounts")?.getAttribute("aria-pressed")==="true";
  const count=op=>receipts.filter(item=>item.action.payload.operation===op).length;
  const previousSelf=count("self"),previousLookup=count("account");
  const returnAfter=ms=>{
    const now=Date.now;
    try{Date.now=()=>now()-ms;window.dispatchEvent(new Event("blur"));}
    finally{Date.now=now;}
    window.dispatchEvent(new Event("focus"));
  };
  holdSelf=true;
  for(let i=0;i<20;i++)returnAfter(3000);
  await new Promise(resolve=>setTimeout(resolve,70));
  check(intact()&&!confirm.disabled&&count("self")===previousSelf,"brief focus changes stalled staff");
  returnAfter(5*60*1000);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(()=>resumeSelf,"focus lookup");
  check(intact()&&confirm.disabled,"draft or lock lost during lookup");
  draft.form.requestSubmit();
  check(writes.length===0,"wrote while access was unknown");
  holdSelf=false;resumeSelf();
  await wait(()=>intact()&&!confirm.disabled,"restored staff access");
  check(count("self")===previousSelf+1&&count("account")===previousLookup,"unnecessary focus reads");
  mark("focus-preserved");
  holdQuiet=true;
  const checking=controller.verify({quiet:true});
  if(!PRIVATE_DESKTOP_BUILD){
    await wait(()=>resumeQuiet&&document.querySelector(".ef-com-desk")?.hidden,"concealed quiet account check");
    check(intact()&&confirm.disabled&&!button("Staff"),"unverified staff authority");
    holdQuiet=false;resumeQuiet();
  }
  await checking;
  await wait(()=>count("self")===previousSelf+2&&intact()&&!confirm.disabled,"revalidated same actor");
  check(count("account")===previousLookup&&writes.length===0,"repeated private operation");
  mark("recheck-preserved");
  await click("Confirm");
  await wait(()=>document.querySelector("[role=alert]")?.textContent.includes("changed"),"stale response");
  check(role==="player"&&writes.length===1,"stale applied");
  mark("stale");
  const lookups=()=>receipts.filter(item=>item.action.payload.operation==="account").length;
  const before=lookups();
  await click("Search");
  await wait(()=>lookups()===before+1&&button("Appoint moderator"),"fresh lookup for unchanged ID");
  check(!button("Confirm")&&!document.querySelector("[role=alert]"),"retained stale action");
  mark("same-ID-reloaded");
  await manage("appoint_moderator");await click("Confirm");
  await wait(()=>document.querySelector(".ef-com-case")?.textContent.includes("Moderator"),"moderator promotion");
  check(role==="moderator","appointment");
  await manage("revoke_moderator");await click("Confirm");
  await wait(()=>document.querySelector(".ef-com-case")?.textContent.includes("Player"),"moderator revocation");
  check(role==="player","revocation");
  mark("role-reloaded");
  await click("Manage badges");
  await fill("textarea","Do not transfer to another account");
  actor="moderator";
  returnAfter(6*60*1000);
  await wait(()=>button("Reports")?.getAttribute("aria-pressed")==="true"&&!document.querySelector("textarea"),"lost admin draft");
  mark("downgrade-cleared");
  await click("Accounts");await lookup(target);
  check(!button("Manage badges")&&!button("Permanently ban account")&&!button("Appoint moderator")&&button("Restrict publishing"),"moderator privilege escalation");
  mark("moderator-limited");
  actor=null;
  await click("Reports");
  await wait(()=>!button("Staff")&&!button("Accounts"),"revoked session");
  await openAccount();
  mark("revoked");
  await click("Notices & badges");
  await wait(()=>button("Save display choice"),"ordinary player");
  check(!button("Staff")&&!document.body.innerText.includes("Set up authenticator"),"cosmetic escalation");
  mark("player");
  await click("Close");closeAccount();
  actor="moderator";assured=false;
  await controller.verify();
  await wait(()=>document.querySelector(".ef-staff-setup")?.open,"staff pairing instructions");
  await click("Later");
  check(!button("Staff")&&!button("Appoint moderator"),"missing assurance");
  mark("no-MFA");
  actor="administrator";assured=true;await controller.verify();
  await click("Staff");await click("Accounts");await lookup(target);
  await manage("appoint_moderator");
  epoch="b".repeat(32);
  await controller.verify();
  await wait(()=>button("Reports")?.getAttribute("aria-pressed")==="true"&&!document.querySelector("textarea"),"new session");
  check(writes.length===3,"stale submit after reauthentication");
  mark("session-cleared");
  await click("Accounts");await lookup(target);await manage("appoint_moderator");
  assured=false;
  await controller.verify({quiet:true});
  await wait(()=>!button("Staff")&&!document.querySelector("textarea"),"lost assurance clears pending decision");
  await wait(()=>document.querySelector(".ef-staff-setup")?.open,"administrator setup hint");
  check(writes.length===3,"stale submit after lost MFA");
  mark("assurance-cleared");
  const out=window.parent.document.body.dataset;
  out.evidence=btoa(JSON.stringify({visited,receipts,writes,width:innerWidth,desktop:PRIVATE_DESKTOP_BUILD}));
  out.result="pass";
}
exercise().catch(error=>{window.parent.document.body.dataset.result=error.message;});
`;

async function bundle(desktop){
  const flags=desktop?{VITE_ERAFIELD_PRIVATE_DESKTOP:true}:
    {VITE_ERAFIELD_PRIVATE_WEB:true,VITE_ERAFIELD_CONNECTED_PREVIEW:true};
  // BrowserAccount imports the web library transitively. Account tests run
  // from a fresh checkout without generating any maps or starting a game.
  const noWorld={name:"unused-web-seeds",setup(builder){
    builder.onResolve({filter:/^\.\/generated\/(fallbackColors|defaultScenarioMeta|defaultScenario)\.js$/},args=>
      /[\\/]runtime[\\/]web[\\/]libraryStore\.js$/.test(args.importer)
        ? {path:args.path,namespace:"empty-world"} : undefined);
    builder.onLoad({filter:/.*/,namespace:"empty-world"},()=>({contents:
      "export default {};export const builtInMap={},builtInRevision=0,earlierMaps=[],earlierTransport={},regionsUrl='',regionsTransport={};"}));
  }};
  const buildResult=await build({stdin:{contents:entry,resolveDir:root,loader:"jsx"},jsx:"automatic",plugins:[noWorld],
    bundle:true,format:"esm",outfile:"staff.js",write:false,minify:true,
    loader:{".woff2":"dataurl",".svg":"dataurl",".png":"dataurl",".jpg":"dataurl"},
    define:{"process.env.NODE_ENV":'"production"',"import.meta.env":JSON.stringify(flags)}});
  return extension=>buildResult.outputFiles.find(file=>file.path.endsWith(extension)).contents;
}

test("Workshop requests cannot appoint or revoke administrators",()=>{
  const govern={operation:"govern",requestId:randomUUID(),accountId:randomUUID(),revision:"1",reason:"Synthetic role test"};
  const submit=payload=>actionInput({operation:"community",payload});
  assert.doesNotThrow(()=>submit({...govern,action:"appoint_moderator"}));
  for (const action of ["appoint_administrator","revoke_administrator","appoint_admin","revoke_admin","set_role"])
    assert.throws(()=>submit({...govern,action}),/INVALID_BODY/);
  assert.throws(()=>submit({...govern,action:"appoint_moderator",role:"administrator"}),/INVALID_BODY/);
});

for(const desktop of [true,false]){
  const mode=desktop?"desktop":"web";
  test(mode+" Community role management, visibility and revocation",{skip:!chrome},async t=>{
    const assets=await bundle(desktop);
    const port=desktop?4180:4179, prefix="/"+randomUUID()+"/";
    const server=createServer((req,res)=>{
      res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; font-src data:; img-src data:");
      res.setHeader("Cache-Control","no-store");
      const send=(type,body)=>{res.setHeader("Content-Type",type);res.end(body);};
      const start="http://127.0.0.1:"+port+prefix;
      if(req.method!=="GET"||req.headers.host!=="127.0.0.1:"+port||!req.url.startsWith(start)){res.writeHead(404).end();return;}
      const path=req.url.slice(start.length);
      if(path==="panel")return send("text/html",'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css">'+
        '<style>body{margin:0;padding:12px;background:var(--ef-bg);color:var(--ef-text);font-family:var(--ef-font-ui)}</style>'+
        '<main></main><script type="module" src="app.js"></script>');
      if(path==="app.js")return send("application/javascript",assets(".js"));
      if(path==="app.css")return send("text/css",assets(".css"));
      if(["390","1100"].includes(path))return send("text/html",'<!doctype html><style>body{margin:0;overflow:hidden}iframe{border:0}</style>'+
        '<iframe src="panel" width="'+path+'" height="1200"></iframe>');
      res.writeHead(404).end();
    });
    server.on("connect",(_req,socket)=>socket.destroy());
    await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
    try{
      for(const width of [1100,390])await t.test(width+" CSS pixels",async()=>{
        const profile=mkdtempSync(join(tmpdir(),"community-staff-"));
        const screenshot=process.env.ERAFIELD_COMMUNITY_SCREENSHOTS;
        try{
          const {stdout}=await promisify(execFile)(chrome,["--headless=new","--no-first-run","--disable-background-networking",
            "--disable-sync","--disable-extensions","--disable-gpu","--user-data-dir="+profile,
            "--proxy-server=http://127.0.0.1:"+server.address().port,"--proxy-bypass-list=<-loopback>",
            "--window-size="+width+",1200","--virtual-time-budget=12000","--dump-dom",
            ...(screenshot?["--screenshot="+join(screenshot,"staff-"+mode+"-"+width+".png")]:[]),
            "http://127.0.0.1:"+port+prefix+width],{windowsHide:true,encoding:"utf8",timeout:35000});
          assert.equal(stdout.match(/data-result="([^"]*)"/)?.[1],"pass");
          const data=JSON.parse(Buffer.from(stdout.match(/data-evidence="([^"]*)"/)[1],"base64"));
          assert.equal(data.desktop,desktop);assert.equal(data.width,width);
          for(const {action,value} of data.receipts){actionInput(action);actionProjection(value,action);}
          for(const payload of data.writes)actionInput({operation:"community",payload});
          assert.deepEqual(data.writes.map(p=>[p.action,p.revision]),[
            ["appoint_moderator","1"],["appoint_moderator","2"],["revoke_moderator","3"]]);
          assert.equal(new Set(data.writes.map(p=>p.requestId)).size,3);
          t.diagnostic(mode+" "+width+" "+data.visited.join(" / "));
        }finally{rmSync(profile,{recursive:true,force:true,maxRetries:3});}
      });
    }finally{server.closeAllConnections();server.close();}
  });
}
