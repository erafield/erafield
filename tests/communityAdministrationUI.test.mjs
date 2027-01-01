// Run with node --test tests/communityAdministrationUI.test.mjs.
// For interactive checks point ERAFIELD_COMMUNITY_CHROME to a local Chromium executable.
import {test} from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {fileURLToPath,pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {actionInput,actionProjection} from "../community-services/api/workshopLifecycleContract.mjs";
import {spawnSync} from "node:child_process";

const root = fileURLToPath(new URL("../",import.meta.url));
const chrome = process.env.ERAFIELD_COMMUNITY_CHROME;
const entry = String.raw`
import {createRoot} from "react-dom/client";
import {useState} from "react";
import "./src/erafieldFoundations.css";
import "./src/Game/GameUI/erafieldCommunity.css";
import FlagBrowser from "./src/Game/GameUI/FlagBrowser.jsx";
import PublicFlagPacks from "./src/Game/GameUI/PublicFlagPacks.jsx";
import {CommunityAccess,useRefreshCommunityAccount,AccountCommunityTools,CommunityLinks,CommunityDesk,CommunityIndicators,PublicationActions,ScenarioCuration}
  from "./src/Game/GameUI/ErafieldCommunityAdministration.jsx";

const id=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const scenarioId=id(1),versionId=id(2),revisionId=id(3),accountId=id(4),badge="closed_beta_tester";
const row={scenarioId,versionId,creatorId:id(6),staffRole:"administrator",displayed:[badge]};
const target={kind:"scenario",scenarioId,versionId,title:"North Sea crossings",version:7,preview:"A regional trading scenario set in 1890."};
const record={target,category:"rights",explanation:"Please check the map attribution.",createdAt:"2026-12-29T15:00:00Z"};
const notice={target,direct:false,createdAt:record.createdAt,rule:"Attribution",reason:"The map credit is missing.",decisionId:id(8)};
const calls=[],responses=[];
import {renderBadgeImage} from "./src/Game/GameUI/erafieldBadgeArtwork.js";
const custom="custom_"+"a".repeat(32);
const canvas=document.createElement("canvas");
canvas.width=canvas.height=64;
const ctx=canvas.getContext("2d");
ctx.fillStyle="#8fc8df";
ctx.fillRect(6,6,52,52);
const art=renderBadgeImage(canvas,{x:.5,y:.5,zoom:1});
const catalogue = manage => ({revision:"1",items:[
  ["developer","Developer","#8fefd1"],["verified_designer","Verified Designer","#dfc4ff"],
  ["closed_beta_tester","Closed Beta Tester","#ffb6a4"],[custom,"Cartographer","#8fc8df"]
].map(([key,name,color],i)=>({key,name,color,priority:300-i*100,description:"",retired:key===custom,
  artId:key===custom?id(42):null,revision:"1",...(manage?{holders:3}:{})}))});
let restricted=false;
let selfFailures=0,auditFailures=0,role=null,displayed=[],retry=true,revoked=false,stallNext=false,releaseStale;
const controller={
  phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false},
  async community(p) {
    calls.push(p);
    if(p.operation==="govern")restricted=true;
    if(p.operation==="audit" && auditFailures>0){auditFailures--;return {ok:false,code:"busy"};}
    if(p.operation==="self" && selfFailures>0){selfFailures--;return {ok:false,code:"busy"};}
    if(p.operation==="report" && retry){retry=false;throw Error("lost reply");}
    if(p.operation==="selectBadges") displayed=p.badges;
    if(p.operation==="queue" && revoked) return {ok:false,code:"COMMUNITY_FORBIDDEN"};
    const values={
      badgeCatalog:catalogue(p.manage),badgeArt:{image:art},
      self:{catalogRevision:"1",accountId,role,badges:[badge,"developer","verified_designer",custom],displayed,badgeRevision:"5",notices:[],sanctions:role ? [] : [
        {eventId:id(16),revision:"8",action:"restrict_publishing",current:true,reason:"Attribution",until:"2027-01-02T00:00:00Z",appealId:null,outcome:null,reviewReason:null}]},
      indicators:{items:p.scenarioIds?[{scenarioId,displayed,staffRole:displayed.length?"moderator":null}]:p.revisionIds?[{revisionId,displayed:[badge],staffRole:null}]:[]},
      editorial:{featuredId:null,featuredUntil:null,verifiedId:null},
      queue:{nextId:null,items:[{reportId:id(7),...record}]},
      notices:{nextId:null,items:[notice]},appeals:{nextId:null,items:[{...notice,appealId:id(9),explanation:"Map credits are in the appendix."}]},
      directory:{items:[{accountId:id(10),role:"player",username:"RiverPilot",status:"active",until:null,badges:["verified_designer"]}],next:null},
      account:{accountId:id(10),role:"player",username:"RiverPilot",status:"active",until:restricted?"2099-01-02T00:00:00Z":null,revision:"9",badges:["verified_designer"],badgeRevision:"2"},
      audit:{items:role==="administrator"?[
        {operation:"decide",actorUsername:"Atlas",actorId:accountId,subjectName:"Harbour Map",detailAction:"dismiss",
          targetId:id(7),requestId:id(56),reason:"Original artwork",createdAt:record.createdAt},
        {operation:"badgeManage",actorUsername:null,actorId:id(6),subjectName:"Cartographer",detailAction:"create",
          targetId:null,requestId:id(57),reason:"Community maps",createdAt:record.createdAt}
      ]:[]},sanctionQueue:{items:[{appealId:id(13),accountId:id(10),action:"restrict_publishing",
        reason:"Attribution",explanation:"Please review",until:"2027-01-02T00:00:00Z"}]},
      report:{reportId:id(7)},appeal:{appealId:id(9)},decide:{decisionId:id(8)},direct:{decisionId:id(8)},
      reviewAppeal:{appealId:p.appealId,outcome:p.outcome}
    };
    const value=values[p.operation]||{eventId:id(15)};
    if(p.operation==="self"&&stallNext){stallNext=false;await new Promise(resolve=>{releaseStale=resolve;});}
    responses.push({p,value});
    return {ok:true,value};
  }
};
let refreshAccess;
function RefreshHandle(){
  refreshAccess=useRefreshCommunityAccount();
  return null;
}
function App(){
  const [section,select]=useState("discover");
  return <CommunityAccess controller={controller}>
    <RefreshHandle/><AccountCommunityTools/>
    <nav className="ef-hub-nav ef-atlas-hub-nav"><button onClick={()=>select("discover")}>Discover</button>
      <CommunityLinks section={section} select={select}/></nav>
    {section==="discover"?<>
      <CommunityIndicators row={row}/>
      <div id="own"><ScenarioCuration row={{...row,creatorId:accountId,ordinal:1}}/></div>
      <div id="other"><ScenarioCuration row={{...row,ordinal:1}}/></div>
      <PublicationActions row={row}/>
      <PublicationActions row={{flagId:id(11)}}/>
      <PublicationActions row={{packId:id(12)}}/>
      <PublicationActions row={row} revisionId={revisionId}/>
    </>:<CommunityDesk section={section} onBack={()=>select("discover")}/>}
  </CommunityAccess>;
}
const view=createRoot(document.querySelector("main"));
const button=name=>[...document.querySelectorAll("button")].find(b=>b.textContent===name);
const wait=async test=>{
  for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,15));}
  throw Error("Timeout at "+test+" on "+document.body.innerText.slice(0,200));
};
const click=async name=>{
  await wait(()=>button(name)&&!button(name).disabled);
  const panel=document.querySelector("main");
  if(panel.scrollWidth>panel.clientWidth)throw Error("horizontal overflow at "+name);
  button(name).click();await new Promise(r=>setTimeout(r,10));
};
const check=(condition,title)=>{if(!condition)throw Error(title);};
async function fill(selector,value){
  await wait(()=>document.querySelector(selector));
  const field=document.querySelector(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,value);
  field.dispatchEvent(new Event(field.tagName==="SELECT"?"change":"input",{bubbles:true}));
}
const last=op=>calls.filter(p=>p.operation===op).at(-1);
async function recheckDraft(){
  const field=document.querySelector("textarea"),text=field?.value;
  const before=calls.filter(p=>p.operation==="self").length;
  refreshAccess();
  await wait(()=>calls.filter(p=>p.operation==="self").length>before);
  await new Promise(resolve=>setTimeout(resolve,30));
  check(field&&text&&field===document.querySelector("textarea")&&field.value===text,"draft lost across explicit recheck");
}
// Hold an account check open across a click. Waiting for the check before
// clicking would miss interactions during an explicit refresh.
async function holdAccountCheck(){
  releaseStale=undefined;
  stallNext=true;
  refreshAccess();
  await wait(()=>releaseStale);
  await new Promise(resolve=>setTimeout(resolve,15));
  return releaseStale;
}
async function exercise(){
  view.render(<App/>);
  await wait(()=>button("Report this version"));
  check(!button("Staff")&&!button("Remove from Community")&&!document.querySelector(".ef-com-marker"),"spoof or privileged controls");
  check(!button("Manage scenario tags"),"no player curation");
  await click("Report this version");
  await fill("textarea","Missing attribution");
  await recheckDraft();
  await click("Submit report");
  await wait(()=>document.querySelector("[role=alert]"));
  await click("Submit report");
  await wait(()=>document.body.innerText.includes("Report submitted."));
  const reports=calls.filter(p=>p.operation==="report");
  check(reports.length===2&&reports[0].requestId&&reports[0].requestId===reports[1].requestId&&
    reports[1].target.versionId===versionId,"retry identity");
  for (const kind of ["flag","pack","review"]){
    await click("Report "+kind);
    await fill("textarea","Check publication");
    await click("Submit report");
    await wait(()=>last("report").target.kind===kind);
  }
  check(last("report").target.revisionId===revisionId,"review revision");
  check(!document.querySelector("nav").textContent.includes("Notices"),"notices moved to Account");
  check(document.querySelector(".ef-account-uuid code")?.textContent===accountId,"account ID on Account");
  check(!last("notices"),"publication decisions loaded before opening Account");
  await click("Notices & badges");
  await wait(()=>button("Appeal decision"));
  const inbox=document.querySelector(".ef-notices-dialog");
  check(inbox.open && inbox.scrollWidth<=inbox.clientWidth,"notices dialog should fit");
  if(location.hash==="#profile")return;
  await click("Appeal decision");
  await fill("textarea","See the attribution");
  await recheckDraft();
  await click("Submit appeal");
  await wait(()=>last("sanctionAppeal")?.eventId===id(16));
  await wait(()=>[...document.querySelectorAll("button")].filter(b=>b.textContent==="Appeal decision").length===2);
  [...document.querySelectorAll("button")].filter(b=>b.textContent==="Appeal decision").at(-1).click();
  await fill("textarea","See the credits");
  await click("Submit appeal");
  await wait(()=>last("appeal")?.decisionId===id(8));
  check(document.querySelectorAll(".ef-badge-choice input").length===4,"badge options");
  for (const kind of ["closed_beta_tester","verified_designer","developer"]){
    document.querySelector('.ef-badge-choice[data-badge="'+kind+'"] input').click();
    await wait(()=>document.querySelector('.ef-com-marker[data-badge="'+kind+'"] svg'));
  }
  document.querySelector(".ef-badge-choice[data-badge="+custom+"] input").click();
  await wait(()=>document.querySelector(".ef-com-marker[data-badge="+custom+"] img")?.naturalWidth===64);
  await click("Save display choice");
  await wait(()=>last("selectBadges")?.badges.join()==="developer,verified_designer,closed_beta_tester,"+custom);
  role="moderator";
  await click("Refresh account");
  await wait(()=>!document.querySelector(".ef-notices-dialog"));
  check(!button("Staff"),"role without assurance");
  await click("Discover");
  check(!button("Manage scenario tags"),"no curation without MFA");
  await click("Notices & badges");
  controller.assurance.mfaSatisfied=true;
  await click("Refresh account");
  await click("Staff");
  await click("Review report");
  await fill("select","remove");
  await wait(()=>button("Review action"));
  check(button("Review action").disabled,"missing rule");
  await fill("input","Attribution");
  await fill("textarea","The map credit is missing.");
  await click("Review action");
  await wait(()=>button("Confirm"));
  check(!last("decide"),"no decision before confirmation");
  await recheckDraft();
  if(location.hash==="#review")return;
  await click("Confirm");
  await wait(()=>last("decide")?.outcome==="remove");
  await click("Content appeals");
  await click("Review appeal");
  await fill("select","restore");
  await fill("textarea","Credits verified.");
  await click("Review action");
  await click("Confirm");
  await wait(()=>last("reviewAppeal")?.appealId===id(9));
  await click("Account appeals");
  await click("Review appeal");
  await fill("select","reverse");
  await fill("textarea","Independent review.");
  await click("Review action");
  await click("Confirm");
  await wait(()=>last("sanctionReview")?.outcome==="reverse");
  await click("Accounts");
  await fill("input","Riv");
  await click("Search");
  await wait(()=>last("directory")?.query==="riv"&&button("Manage"));
  const reads=calls.filter(p=>p.operation==="directory").length;
  const rowBefore=document.querySelector(".ef-user-row");
  await click("Manage");
  await click("Restrict publishing");
  check(!button("Manage badges")&&!button("Appoint moderator")&&!button("Permanently ban account"),"moderator privileges");
  await fill("textarea","Missing attribution.");
  await click("Review action");
  await click("Confirm");
  await wait(()=>last("govern")?.days===7);
  await wait(()=>document.querySelector(".ef-user-state")?.textContent==="Publishing restricted");
  check(document.querySelector(".ef-user-row")===rowBefore && document.querySelector("input").value==="Riv"
    && calls.filter(p=>p.operation==="directory").length===reads,"targeted refresh preserves list and query");
  const finishAudit=await holdAccountCheck();
  check(!button("Badges"),"moderator cannot open badge management");
  await click("Activity log");
  check(!last("audit")&&!document.body.innerText.includes("Workshop is busy"),"audit waits for account check");
  finishAudit();
  await wait(()=>last("audit")&&document.body.innerText.includes("No entries on this page."));
  check(calls.filter(p=>p.operation==="audit").length===1,"audit loads once without Retry");
  auditFailures=1;
  await click("Refresh list");
  await wait(()=>calls.filter(p=>p.operation==="audit").length===3&&document.body.innerText.includes("No entries on this page."));
  check(!document.body.innerText.includes("Workshop is busy"),"transient busy recovers with a single read retry");
  await click("Discover");
  await wait(()=>document.querySelectorAll(".ef-com-marker").length===5);
  await wait(()=>document.querySelector(".ef-com-marker[data-badge="+custom+"] img")?.naturalWidth===64);
  check(calls.filter(p=>p.operation==="badgeArt").length===1,"artwork reuses the same immutable image");
  check(document.querySelectorAll(".ef-com-marker[data-staff]").length===1,"staff and cosmetics kept separate");
  check(!document.querySelector("#own .ef-editorial-actions")&&document.querySelector("#other .ef-editorial-actions"),"moderator cannot curate own scenario");
  check(document.querySelector("[data-staff]").textContent==="Moderator","server indicator");
  await click("Remove from Community");
  await fill("input","Attribution");
  await fill("textarea","The map credit is missing.");
  await click("Review action");
  await click("Confirm");
  await wait(()=>last("direct")?.target.versionId===versionId);
  role="administrator";
  await click("Notices & badges");
  await click("Refresh account");
  await click("Discover");
  await wait(()=>document.querySelector("#own .ef-editorial-actions"));
  check(document.querySelector("#other .ef-editorial-actions"),"administrator can also curate other scenarios");
  const beforeChecks=calls.filter(p=>p.operation==="self").length;
  const beforeMarkers=calls.filter(p=>p.operation==="indicators").length;
  for(let i=0;i<20;i++){
    window.dispatchEvent(new Event("blur"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  }
  await new Promise(resolve=>setTimeout(resolve,60));
  check(calls.filter(p=>p.operation==="self").length===beforeChecks,"short focus changes issued a lookup");
  selfFailures=1;
  refreshAccess();
  await wait(()=>calls.filter(p=>p.operation==="self").length>=beforeChecks+2);
  check(button("Staff")&&calls.filter(p=>p.operation==="self").length===beforeChecks+2,"one requested check plus one transient retry");
  check(calls.filter(p=>p.operation==="indicators").length===beforeMarkers,"same-account focus must not reload every marker");
  selfFailures=2;
  refreshAccess();
  await wait(()=>button("Retry Community access"));
  check(!button("Staff")&&!button("Manage scenario tags"),"no privileged controls after failed lookup");
  await click("Retry Community access");
  await wait(()=>button("Staff")&&button("Manage scenario tags"));
  const finishTags=await holdAccountCheck();
  const priorTags=calls.filter(p=>p.operation==="editorial").length;
  await click("Manage scenario tags");
  check(!document.body.innerText.includes("Workshop is busy")&&!button("Feature for 30 days"),"tags must wait for account access");
  check(calls.filter(p=>p.operation==="editorial").length===priorTags,"no dispatch during a check");
  finishTags();
  await wait(()=>button("Feature for 30 days"));
  check(calls.filter(p=>p.operation==="editorial").length===priorTags+1,"open tags once without Retry");
  check(button("Verify this version")&&document.querySelector("#own .ef-editorial-actions").contains(button("Verify this version")),"administrator controls on own scenario");
  for(const [label,op] of [["Feature for 30 days","feature"],["Verify this version","verify"]]){
    await click(label);
    await fill("textarea","Scenario checked.");
    const finishReview=await holdAccountCheck();
    check(!button("Review action").disabled,"review is local");
    await click("Review action");
    check(button("Confirm")?.disabled&&!last(op),"no submission during a check");
    finishReview();
    await wait(()=>button("Confirm")&&!button("Confirm").disabled);
    await recheckDraft();
    check(!last(op),"no change before confirmation");
    await click("Confirm");
    await wait(()=>last(op)?.target.versionId===versionId);
    check(calls.filter(p=>p.operation===op).length===1,"one explicit write per confirmation");
  }
  await click("Staff");
  await click("Activity log");
  await wait(()=>document.querySelectorAll(".ef-audit-entry").length===2);
  const auditCount=calls.filter(p=>p.operation==="audit").length;
  const entry=document.querySelector(".ef-audit-entry");
  check(entry.innerText.includes("Atlas")&&entry.innerText.includes("Harbour Map")&&entry.innerText.includes("Report dismissed"),"descriptive activity");
  check(!entry.innerText.includes(id(56)),"technical IDs collapsed");
  entry.querySelector("summary").click();
  check(entry.innerText.includes(id(56))&&entry.innerText.includes("Report ID"),"labeled request and report");
  await fill(".ef-audit input","atlas artwork");
  await wait(()=>document.querySelectorAll(".ef-audit-entry").length===1);
  check(calls.filter(p=>p.operation==="audit").length===auditCount,"activity search is local");
  await click("Clear filters");
  await click("Badges");
  await wait(()=>document.querySelector(".ef-bm")&&last("badgeCatalog").manage);
  await click("Accounts");
  await fill("input","RiVeR");
  await click("Search");
  await wait(()=>last("directory")?.query==="river");
  await click("Manage");
  await click("Manage badges");
  await wait(()=>document.querySelectorAll("button.ef-badge-choice").length===3);
  check(!document.querySelector(".ef-badge-choice[data-badge=administrator],.ef-badge-choice[data-badge=moderator]"),"no staff awards");
  document.querySelector("button.ef-badge-choice[data-badge=verified_designer]").click();
  await wait(()=>document.querySelector("button[data-badge=verified_designer][aria-pressed=true]"));
  await fill("textarea","Test revocation.");
  await click("Review action");
  check(document.body.innerText.includes("Revoke Verified Designer"),"correct badge at confirmation");
  await click("Edit");
  document.querySelector("button.ef-badge-choice[data-badge=developer]").click();
  await wait(()=>document.querySelector("textarea").value==="");
  await fill("textarea","Developer credit.");
  await click("Review action");
  await click("Confirm");
  await wait(()=>last("badge")?.revision==="2");
  check(last("badge").badge==="developer"&&last("badge").action==="award","correct award");
  check(calls.filter(p=>p.operation==="badge").length===1,"no accidental revocation");
  await click("Reports");
  await wait(()=>button("Review report"));
  await click("Review report");
  await fill("textarea","Dispose on revocation");
  stallNext=true;
  refreshAccess();
  await wait(()=>releaseStale);
  await new Promise(resolve=>setTimeout(resolve,15));
  role=null;revoked=true;
  refreshAccess();
  await wait(()=>!button("Staff")&&!button("Review report")&&!document.querySelector("textarea"));
  releaseStale();
  await new Promise(resolve=>setTimeout(resolve,30));
  check(!button("Staff")&&!document.querySelector("textarea"),"stale role restored");
  await click("Discover");
  await wait(()=>document.querySelector(".ef-com-marker"));
  check(!button("Manage scenario tags"),"no curation after revocation");
  displayed=[];
  refreshAccess();
  await wait(()=>!document.querySelector(".ef-com-marker")&&button("Notices & badges"));
  controller.phase="signed_out";
  view.render(<App/>);
  await wait(()=>!button("Notices & badges")&&!button("Report this version")&&!document.querySelector(".ef-com-marker"));
  await checkCachedCopies();
}
async function checkCachedCopies(){
  let saved=0,picked=0;
  const item={flagId:id(11),creatorId:id(6),creatorUsername:"RiverPilot",title:"Pennant",
    assetSha256:"a".repeat(64),classification:"fictional",flagType:"national",tags:[]};
  const pack={packId:id(12),title:"Collection",creatorId:id(6),creatorUsername:"RiverPilot",cover:item,size:1};
  const state=window.flags={hidden:true,changed:false,writes:0,checks:0,
    peek:()=>"test-image",read:async()=>"test-image",originalBase64:async()=>{
      state.checks++;
      if(state.hidden)throw Error("withdrawn");
      return "verified";
    }};
  let listingReads=0;
  window.fetch=async url=>{listingReads++;return {status:200,items:url.includes("packs=1")?[pack]:state.changed?[]:[item]};};
  view.render(<FlagBrowser key="one" onSave={()=>saved++} onPick={()=>picked++}/>);
  await wait(()=>button("Save a copy"));
  view.render(<FlagBrowser key="two" onSave={()=>saved++} onPick={()=>picked++}/>);
  await new Promise(resolve=>setTimeout(resolve,30));
  await wait(()=>button("Save a copy"));
  check(listingReads===1,"opening Flags again must reuse the list");
  await click("Save a copy");
  await click("Preview flag");
  check(state.checks===2&&!saved&&!picked,"stale flag");
  state.hidden=false;
  await click("Save a copy");
  await click("Preview flag");
  check(saved===1&&picked===1,"current flag");
  view.render(<PublicFlagPacks onPick={()=>picked++} onStored={()=>saved++}/>);
  await click("Collection");
  await click("Save pack");
  await wait(()=>document.querySelector("[role=alert]"));
  check(!state.writes&&saved===1,"pack changed during download");
  await click("Pennant");
  check(picked===1,"member withdrawn after preview");
  state.changed=false;state.keep=true;
  await click("Save pack");
  await wait(()=>state.writes===1&&saved===2);
}
exercise().then(()=>{
  if(document.documentElement.scrollWidth>innerWidth) throw Error("horizontal overflow");
  document.body.dataset.result="pass";
  document.body.dataset.receipts=btoa(JSON.stringify(responses));
}).catch(e=>{document.body.dataset.result=e.message+" "+calls.map(p=>p.operation).join(",");});
`;

async function fixture() {
  const bundle = await build({stdin:{contents:entry,resolveDir:root,loader:"jsx"},jsx:"automatic",
    bundle:true,outfile:"fixture.js",write:false,minify:true,loader:{".woff2":"dataurl"},
    define:{"process.env.NODE_ENV":'"production"'},
    plugins:[{name:"synthetic-account",setup(b){
      const modules={
        "communityFlagImages.js":"export const communityFlagImages=()=>window.flags;",
        "browserServices.js":"export const flagActions=()=>null;",
        "erafieldPublicCatalogueContract.js":"export const parsePublicCatalogueTarget=x=>x,readPublicCatalogueResponse=async response=>response;",
        "flagPacks.js":"export const packLimit=128,packMember=x=>x,makePack=async()=>{if(!window.flags.keep)window.flags.changed=true;return {};},writePack=async()=>window.flags.writes++;",
        "countryFlags.js":"export const bundledFlagUrl=()=>null;"
      };
      b.onResolve({filter:/\.js$/},args=>{
        const path=args.path.split("/").at(-1);
        if(modules[path])return {path,namespace:"flags"};
      });
      b.onLoad({filter:/.*/,namespace:"flags"},({path})=>({contents:modules[path]}));
      b.onResolve({filter:/erafieldNativeWorkshopPresentation\.js$/},()=>({path:"account",namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:
        "export const getWorkshopAccountScope=c=>c,getNativeWorkshopPresentation=c=>c;"}));
    }}]});
  const get=ext=>bundle.outputFiles.find(f=>f.path.endsWith(ext)).text;
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27;script-src \x27unsafe-inline\x27;style-src \x27unsafe-inline\x27;font-src data:;img-src data:">'+
    '<style>'+get(".css")+'body{background:var(--ef-bg);color:var(--ef-text);font-family:var(--ef-font-ui);padding:2vw}</style>'+
    '<main class="ef-community" data-shell-hosted data-atlas-landing></main><script>'+get(".js")+'</script>';
}
test("Community controls bundle against a synthetic workshop presentation",async () => {
  const html=await fixture();
  assert.match(html,/Review report/);
  assert.match(html,/Closed Beta Tester/);
});

for(const width of [1100,390])test("players, staff, retry, appeal and cosmetic controls in Chromium at "+width+" CSS pixels",{skip:!chrome},async()=>{
  const dir=mkdtempSync(join(tmpdir(),"community-ui-"));
  try {
    const file=join(dir,"test.html");
    const html=(await fixture()).replace("</style>","body{margin:0;padding:0}main{max-width:"+width+"px!important}</style>");
    writeFileSync(file,html);
    const run=spawnSync(chrome,["--headless=new","--no-first-run","--disable-background-networking",
      "--disable-sync","--disable-extensions","--disable-gpu","--user-data-dir="+join(dir,"profile"),
      "--window-size="+(width+80)+",1100","--virtual-time-budget=12000","--dump-dom",pathToFileURL(file).href],
      {windowsHide:true,encoding:"utf8",timeout:35000,maxBuffer:16000000});
    assert.equal(run.status,0,run.error?.message||run.stderr?.slice(-500));
    assert.equal(run.stdout.match(/<body data-result="([^"]*)"/)?.[1],"pass");
    const records=JSON.parse(Buffer.from(run.stdout.match(/data-receipts="([^"]*)"/)[1],"base64"));
    for (const {p,value} of records) {
      const action={operation:"community",payload:p};
      assert.doesNotThrow(()=>actionInput(action),p.operation+" request");
      assert.doesNotThrow(()=>actionProjection(value,action),p.operation+" reply");
    }
    const operations=new Set(records.map(({p})=>p.operation));
    for (const op of ["editorial","feature","verify"]) assert.ok(operations.has(op),op);
    assert.ok(operations.has("directory"));
    assert.ok(operations.has("badgeCatalog"));
    assert.ok(operations.has("badgeArt"));
    assert.equal(operations.size,24);
  } finally {rmSync(dir,{recursive:true,force:true,maxRetries:3});}
});
