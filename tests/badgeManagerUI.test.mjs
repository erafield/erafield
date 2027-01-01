import {test} from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {spawnSync} from "node:child_process";
import {mkdtempSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {inspectFlagPng} from "../community-services/validation/flagPng.mjs";
import {actionInput, actionProjection} from "../community-services/api/workshopLifecycleContract.mjs";
import {badgeCrop, openBadgeImage} from "../src/Game/GameUI/erafieldBadgeArtwork.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const chrome = process.env.ERAFIELD_COMMUNITY_CHROME;

test("artwork crops pan to each edge and reject oversized or vector files before decoding", async () => {
  const size = {width:400, height:200};
  assert.deepEqual(badgeCrop(size, {x:.5, y:.5, zoom:1}), {sx:100, sy:0, size:200, dx:200, dy:0});
  assert.deepEqual(badgeCrop(size, {x:1, y:1, zoom:2}), {sx:300, sy:100, size:100, dx:300, dy:100});
  await assert.rejects(openBadgeImage({size:6_000_000}), /size/);
  await assert.rejects(openBadgeImage(new Blob(["<svg></svg>"], {type:"image/png"})), /type/);
});

const entry = String.raw`
import {createRoot} from "react-dom/client";
import {useEffect, useState} from "react";
import "./src/erafieldFoundations.css";
import "./src/Game/GameUI/erafieldCommunity.css";
import "./src/Game/GameUI/erafieldCommunityAdministration.css";
import {ErafieldBadgeManager} from "./src/Game/GameUI/ErafieldBadgeManager.jsx";
import {renderBadgeImage} from "./src/Game/GameUI/erafieldBadgeArtwork.js";

const id=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const self={accountId:id(1),username:"Admin",role:"administrator",badges:[],status:"active",until:null};
const badge={name:"Patron",key:"custom_"+"a".repeat(32),color:"#d5b66c",priority:50,
  description:"An example badge",artId:id(15),holders:2,revision:"2",retired:false};
const holder={...self,role:"player",accountId:id(2),username:"Keeper",badges:[badge.key]};
const players=[3,4].map(n=>({...self,role:"player",accountId:id(n),username:"Player"+n}));
const calls=[],results=[];
let updates=0, failed=false;
function call(payload) {
  calls.push(payload);
  const value=reply(payload);
  results.push(structuredClone(value));
  return value;
}
function reply(payload) {
  switch(payload.operation) {
    case "badgeCatalog": return {items:[badge],revision:"5"};
    case "badgeHolders": return {items:[{username:"Keeper",accountId:id(2),status:"active"},
      {username:"Unavailable",accountId:id(6),status:"banned"}],next:null};
    case "directory": {
      if(payload.query==="bulk") {
        const many=Array.from({length:26},(_,i)=>({...players[0],accountId:id(i+100),username:"bulk"+(100+i)}));
        return payload.after ? {items:many.slice(25),next:null} : {items:many.slice(0,25),next:"bulk124"};
      }
      const users=[self,holder,...players];
      return {items:users.filter(row=>row.username.toLowerCase().includes(payload.query)||row.accountId===payload.query),next:null};
    }
    case "badgeHistory": return {items:[{eventId:id(7),actorUsername:"Admin",actorId:id(1),username:"Keeper",
      accountId:id(2),action:"award",reason:"Original contribution",createdAt:"2026-12-24T13:00:00Z"}],next:null};
    case "badgeManage": badge.retired=payload.action==="retire"; return {eventId:id(9)};
    case "badgeBatch": return {eventId:id(10)};
    default: throw Error("unexpected operation");
  }
}
function useRead(read, payload) {
  const [version, setVersion]=useState(0);
  const [state,setState]=useState(null);
  const key=JSON.stringify([version,payload]);
  useEffect(()=>{
    if (payload.operation==="badgeHolders"&&!failed) {failed=true;setState({key,error:true});}
    else setState({key,value:read(payload)});
  },[key]);
  return {...(state?.key===key?state:{busy:true}),reload:()=>setVersion(x=>x+1)};
}
function ReadState({read}) {return read.error ? <button onClick={read.reload}>Retry</button> : null;}
const useWrite=done=>({send:p=>done(call({...p,requestId:id(calls.length+100)}))});
const root=createRoot(document.querySelector("main"));
function render(role) {
  root.render(<ErafieldBadgeManager self={{...self,role}} call={call} useRead={useRead} useWrite={useWrite}
    ReadState={ReadState} onChanged={()=>updates++}/>);
}
const expect=(ok,code)=>{if(!ok) throw Error(code);};
const pause=()=>new Promise(resolve=>setTimeout(resolve,30));
const get=s=>document.querySelector(s);
const button=text=>[...document.querySelectorAll("button")].find(b=>!b.closest("[hidden]")&&b.textContent===text);
async function click(text) {
  const b=button(text);
  expect(b&&!b.disabled,"blocked "+text);
  b.click(); await pause();
}
async function fill(input,value) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,value);
  input.dispatchEvent(new Event("input",{bubbles:true})); await pause();
}
function fits() {
  const el=get(".ef-bm");
  expect(el.scrollWidth<=el.clientWidth+1,"overflow "+el.scrollWidth+" vs "+el.clientWidth);
}
async function confirm() {
  expect(button("Confirm").disabled,"reason required");
  await fill(get(".ef-bm-review textarea"),"QA decision");
  await click("Confirm");
}
async function run(){
  render("moderator"); await pause();
  expect(!get(".ef-bm")&&!calls.length,"admin only");
  render("administrator"); await pause();
  fits(); await click("Manage"); await click("Retry");
  fits(); await click("History");
  expect(get(".ef-bm").textContent.includes("Original contribution"),"history");
  await click("Award badge");
  const boxes=document.querySelectorAll(".ef-bm-who input");
  expect(boxes[0].disabled&&boxes[1].disabled,"no self or existing awards");
  await fill(get("input[type=search]"),id(3)); await click("Find players");
  expect(document.querySelectorAll(".ef-bm-who").length===1,"account ID search");
  await fill(get("input[type=search]"),"bulk"); await click("Find players");
  get(".ef-bm-select input").click(); await pause();
  await click("Next");
  expect(get(".ef-bm-who input").disabled,"25 account batch limit");
  await click("Previous"); await click("Clear selection");
  const count=calls.length;
  await fill(get("input[type=search]"),"PLAYER");
  expect(calls.length===count,"no lookup per keystroke");
  await click("Find players");
  expect(calls.at(-1)?.query==="player","explicit search");
  get(".ef-bm-select input").click(); await pause(); fits();
  await click("Review awards"); await click("Back"); await click("Review awards");
  await confirm();
  const award=calls.find(p=>p.action==="award");
  expect(award?.accountIds.join() === [id(3),id(4)].join(),"award batch");
  expect(document.querySelectorAll(".ef-bm-who input")[1].disabled,"no banned revocations");
  get(".ef-bm-who input").click(); await pause();
  await click("Review revocations"); await confirm();
  await click("Edit badge");
  await fill(get(".ef-bm-editor input"),"Moderator");
  expect(button("Review changes").disabled,"reserved name");
  await fill(get(".ef-bm-editor input"),"Beacons"); await click("Review changes"); await confirm();
  expect(calls.find(p=>p.action==="edit").image===null,"keep previous art");
  await click("Retire badge"); await confirm();
  expect(!button("Award badge"),"hide retired award");
  await click("Restore badge"); await confirm();
  await click("Retire badge"); await confirm();
  await click("Delete badge"); await confirm();
  await click("Create badge");
  await fill(get(".ef-bm-editor input"),"New badge");
  expect(button("Review changes").disabled,"art required");

  const canvas=document.createElement("canvas");
  canvas.width=96; canvas.height=64;
  const ctx=canvas.getContext("2d");
  const pixels=ctx.createImageData(96,64);
  let seed=82346;
  for(let i=0;i<pixels.data.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels.data[i]=seed>>>24;}
  ctx.putImageData(pixels,0,0);
  const noise=renderBadgeImage(canvas,{x:.5,y:.5,zoom:1});
  document.body.dataset.noise=noise;
  const data=new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(noise),c=>c.charCodeAt(0))],"example.png",{type:"image/png"}));
  const file=get("input[type=file]");
  file.files=data.files;file.dispatchEvent(new Event("change",{bubbles:true}));
  for(let i=0;i<80&&button("Review changes").disabled;i++)await pause();
  fits(); await fill(get("input[type=range]"),"2"); await click("Review changes"); await confirm();
  expect(updates===8,"refresh management and public catalogue "+updates);
  document.body.dataset.calls=btoa(JSON.stringify({calls,results}));
  document.body.dataset.result="pass";
}
run().catch(e=>{document.body.dataset.result="failure "+e.message;});
`;

async function fixture() {
  const bundle = await build({stdin:{contents:entry,resolveDir:root,loader:"jsx"},jsx:"automatic",
    loader:{".woff2":"dataurl"},bundle:true,write:false,outdir:"test",define:{"process.env.NODE_ENV":'"production"'}});
  const get = ext => bundle.outputFiles.find(f => f.path.endsWith(ext)).text;
  return '<!doctype html><meta charset="utf-8"><style>'+get(".css")+'</style><body data-result="pending">'+
    '<main class="ef-community ef-com-desk" style="max-width:385px"></main><script>'+get(".js")+'</script></body>';
}

test("administrator badge controls bundle against a synthetic Staff desk", async () => {
  const html = await fixture();
  assert.match(html, /Review revocations/);
  assert.match(html, /Badge catalogue/);
});

test("admin catalogue, holder lookup, bulk changes, artwork and destructive actions in Chromium",
  {skip:!chrome}, async () => {
    const dir = mkdtempSync(join(tmpdir(),"badge-ui-"));
    try {
      const file = join(dir,"test.html");
      writeFileSync(file, await fixture());
      const run = spawnSync(chrome,["--headless=new","--no-first-run","--disable-background-networking",
        "--disable-sync","--disable-extensions","--disable-gpu","--user-data-dir="+join(dir,"profile"),
        "--window-size=540,1000","--virtual-time-budget=12000","--dump-dom",pathToFileURL(file).href],
        {windowsHide:true,encoding:"utf8",timeout:35000,maxBuffer:16000000});
      assert.equal(run.status, 0, run.error?.message || run.stderr?.slice(-500));
      assert.equal(run.stdout.match(/<body data-result="([^"]*)"/)?.[1], "pass");
      const {calls,results} = JSON.parse(Buffer.from(run.stdout.match(/data-calls="([^"]*)"/)[1],"base64"));
      for (const [index,payload] of calls.entries()) {
        const operation = {operation:"community",payload};
        assert.doesNotThrow(() => actionInput(operation), payload.operation+" request");
        assert.doesNotThrow(() => actionProjection(results[index],operation), payload.operation+" response");
      }
      for (const image of [run.stdout.match(/data-noise="([^"]*)"/)[1], calls.find(p => p.action==="create").image]) {
        assert.ok(image.length <= 12288);
        const info = inspectFlagPng(Buffer.from(image, "base64"));
        assert.equal(info.widthPx, 64);
        assert.equal(info.heightPx, 64);
      }
    } finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
  });
