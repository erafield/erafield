import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {readFmgPin,verifyFmgTree,validateFmgEntries} from "./erafieldFmgAssets.js";
import {SYNC_TEMPLATES} from "../src/Editor/fmg/fmgDriver.js";
import {privateFmgIndex,privateFmgDefaultStyle} from "../scripts/erafield-fmg-inputs.mjs";
import {PREPARED_MARK,FMG_CONTENT_SECURITY_POLICY} from "../scripts/fmg-vendor.mjs";
const ROOT=fileURLToPath(new URL("../",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const bridge=fs.readFileSync(path.join(ROOT,"scripts/erafield-fmg-bridge.js"));
test("complete source and prepared pins preserve all vendor files except explicit transformations",()=>{
 const p=readFmgPin(ROOT);
 assert.equal(p.historical.length,147);assert.equal(p.privateEntries.length,148);
 assert.equal(p.privateEntries.find(e=>e.path==="erafield-bridge.js").sha256,sha(bridge));
 assert.equal(sha(fs.readFileSync(path.join(ROOT,"docs/third-party/PMTiles-4.4.0-LICENSE.txt"))),"0371c38f338835f7fc13ed71176f3d92144e22c8b736a31cced57adbbeb647b3");
});
test("headless FMG drops only the omitted decorative raster reference, not generation style data",()=>{
 const html='<head><!-- '+PREPARED_MARK+' --><meta http-equiv="Content-Security-Policy" content="'+FMG_CONTENT_SECURITY_POLICY+'" /></head><image id="oceanicPattern" href="./images/pattern1.png" opacity="0.2"></image>';
 const result=privateFmgIndex(Buffer.from(html)).toString();
 assert.ok(result.includes('<image id="oceanicPattern" opacity="0.2"></image>'));
 assert.ok(!result.includes("pattern1.png"));
 assert.ok(!result.includes("unsafe-eval"));
 assert.throws(()=>privateFmgIndex(Buffer.from(html.replace("pattern1.png","other.png"))),/preparation anchor/);
 const original={"#oceanLayers":{layers:"-6,-3,-1"},"#oceanicPattern":{href:"./images/pattern1.png",opacity:0.2},"#oceanBase":{fill:"#466eab"}};
 const raw=Buffer.from(JSON.stringify(original,null,2));
 assert.deepEqual(JSON.parse(privateFmgDefaultStyle(raw)),{...original,"#oceanicPattern":{href:null,opacity:0.2}});
 assert.throws(()=>privateFmgDefaultStyle(Buffer.from(JSON.stringify({...original,"#oceanicPattern":{href:"different.png",opacity:0.2}},null,2))),/preparation anchor/);
});
test("private FMG rejects missing, modified, extra and unsafe files",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ef-fmg-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const data=Buffer.from("exact"),entry={path:"a.js",bytes:data.length,sha256:sha(data)};
 assert.throws(()=>verifyFmgTree(dir,[entry]),/Missing FMG files/);
 fs.writeFileSync(path.join(dir,"a.js"),data);assert.equal(verifyFmgTree(dir,[entry]),true);
 fs.writeFileSync(path.join(dir,"a.js"),"wrong");assert.throws(()=>verifyFmgTree(dir,[entry]),/mismatch/);
 fs.writeFileSync(path.join(dir,"a.js"),data);fs.writeFileSync(path.join(dir,"extra.js"),"extra");
 assert.throws(()=>verifyFmgTree(dir,[entry]),/Unexpected FMG file/);
 assert.throws(()=>validateFmgEntries([{...entry,path:"../a.js"}]),/Invalid/);
 assert.throws(()=>validateFmgEntries([entry,{...entry,path:"A.js"}]),/duplicate/);
});
function fixture(generate,applyStyleOnLoad=async()=>{}){
 const nodes=new Map(),locks=[];
 const win={localStorage:{getItem:()=>{throw Error("host storage accessed");}}};
 const context={window:win,document:{readyState:"complete",getElementById(id){if(!nodes.has(id))nodes.set(id,{dispatchEvent(){}});return nodes.get(id);}},Event:class{},
 generate,applyStyleOnLoad,pack:{cells:{i:[0]},vertices:{p:[[0,0]]},states:[{},{}],burgs:[{}]},biomesData:{},mapCoordinates:{lonT:1,latT:1},graphWidth:1920,graphHeight:1080,d3:{},changeCellsDensity(){},lock:id=>locks.push(id),applyOption:(el,v)=>{el.value=v;}};
 vm.runInNewContext(bridge.toString(),context);
 return {win,api:win.erafieldFmgBridge,nodes,locks};
}
const params={width:1920,height:1080,states:6,cultures:4,towns:9,density:3,template:"continents"};
const tick=()=>new Promise(r=>setImmediate(r));
test("static bridge isolates preferences, validates configuration and completes a single flight",async()=>{
 let calls=0,resolve,styled=false;
 const {win,api,nodes,locks}=fixture(()=>{assert.equal(styled,true);calls++;return new Promise(r=>{resolve=r;});},async()=>{styled=true;});
 assert.deepEqual([...api.templates],SYNC_TEMPLATES);assert.equal(api.ready(),true);
 win.localStorage.setItem("key","value");assert.equal(win.localStorage.getItem("key"),"value");win.localStorage.clear();assert.equal(win.localStorage.length,0);
 assert.throws(()=>api.read(),/not complete/);
 assert.throws(()=>api.configure({...params,template:"precreated"}),/Invalid/);
 api.configure(params);assert.equal(nodes.get("statesNumber").value,6);assert.ok(locks.includes("template"));
 assert.throws(()=>api.configure(params),/not ready/);
 assert.throws(()=>api.start("a"),/Invalid/);
 api.start("174920");assert.throws(()=>api.start("174920"),/repeated/);await tick();assert.equal(calls,1);assert.equal(api.status().phase,"running");
 resolve();await tick();assert.equal(api.status().phase,"complete");assert.equal(api.read().graphWidth,1920);
});
test("generation rejection cannot be reported as completion",async()=>{
 const {api}=fixture(()=>{throw Error("fixture generator failure");});
 api.configure(params);api.start("");await tick();assert.equal(api.status().phase,"error");assert.match(api.status().error,/fixture generator failure/);assert.throws(()=>api.read(),/not complete/);
});
