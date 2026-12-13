import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLOSED_COMMUNITY, COMMUNITY_OPERATIONS, parseClosedCommunityCapability, readCommunityCapability } from "../src/runtime/erafieldCommunityContract.js";
import { closedCommunityReply, closedCommunityMiddleware } from "./erafieldCommunityGateway.js";

test("independent Community default is closed on every non-capability operation",()=>{
 assert.equal(closedCommunityReply("GET","/capabilities").body,CLOSED_COMMUNITY);
 for(const method of ["GET","POST","PUT","DELETE","HEAD"])
  for(const path of ["/","/workshop","/workshop/install","/cloud/saves","/cloud/restore","/unknown"])
   assert.equal(closedCommunityReply(method,path).status,503);
 assert.equal(closedCommunityReply("POST","/capabilities").status,405);
 assert.equal(closedCommunityReply("GET","/capabilities","?enable=1").status,503);
 assert.ok(COMMUNITY_OPERATIONS.every(k=>CLOSED_COMMUNITY.operations[k]===false));
 assert.ok(Object.isFrozen(CLOSED_COMMUNITY.operations));
});
test("closed middleware returns JSON and never calls a service or falls through",()=>{
 const headers={},res={setHeader(k,v){headers[k]=v;},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
 closedCommunityMiddleware({method:"GET",path:"/capabilities",url:"/capabilities"},res);
 assert.equal(res.code,200);assert.equal(res.body,CLOSED_COMMUNITY);assert.equal(headers["Cache-Control"],"no-store");
 closedCommunityMiddleware({method:"POST",path:"/cloud/restore",url:"/cloud/restore"},res);assert.equal(res.code,503);
});
test("renderer refuses forged capabilities, redirects, invalid responses and foreign origins",async()=>{
 const base={desktop:true,origin:"http://127.0.0.1:4180"};
 let calls=0;
 const request=async(url,options)=>{calls++;assert.equal(url,"/api/erafield/community/capabilities");assert.equal(options.redirect,"error");return Response.json(CLOSED_COMMUNITY);};
 assert.equal(await readCommunityCapability({...base,request}),CLOSED_COMMUNITY);assert.equal(calls,1);
 for(const opts of [{...base,desktop:false},{...base,origin:"https://example.invalid"},{...base,origin:"http://localhost:4180"}])assert.equal(await readCommunityCapability({...opts,request}),CLOSED_COMMUNITY);
 assert.equal(calls,1);
 const forged=structuredClone(CLOSED_COMMUNITY);forged.operations.cloudUpload=true;
 assert.equal(parseClosedCommunityCapability(forged),null);
 assert.equal(parseClosedCommunityCapability({...CLOSED_COMMUNITY,mode:"isolated-qa"}),null);
 assert.equal(parseClosedCommunityCapability({...CLOSED_COMMUNITY,extra:"x"}),null);
 for(const fn of [()=>Response.json(forged),()=>new Response("x".repeat(9000),{headers:{"Content-Type":"application/json"}}),()=>Response.redirect("https://example.invalid"),()=>{throw Error("offline");}])
  assert.equal(await readCommunityCapability({...base,request:fn}),CLOSED_COMMUNITY);
});
test("native entrypoint mounts only the closed middleware behind the private network policy",()=>{
 const source=readFileSync(new URL("./server.js",import.meta.url),"utf8");
 assert.ok(source.indexOf("app.use(erafieldNetworkPolicy.middleware)")<source.indexOf('app.use(COMMUNITY_ROOT, closedCommunityMiddleware)'));
 assert.match(source,/if \(PRIVATE_ERAFIELD\) app\.use\(COMMUNITY_ROOT, closedCommunityMiddleware\)/);
 const menu=readFileSync(new URL("../src/Game/GameUI/libraryBar.jsx",import.meta.url),"utf8");
 assert.match(menu,/activeTab === "community" \? \(PRIVATE_BUILD \? \(\s*<ErafieldCommunityPanel/);
 const panel=readFileSync(new URL("../src/Game/GameUI/ErafieldCommunityPanel.jsx",import.meta.url),"utf8");
 assert.doesNotMatch(panel,/communityHub|github|localStorage|Authorization/);
 assert.match(panel,/onClick=\{onOpenScenarios\}/);assert.match(panel,/onClick=\{onOpenGames\}/);
});

test("closed contract is packaged with native server and private web returns the same contract",()=>{
 const native=readFileSync(new URL("./erafieldCommunityGateway.js",import.meta.url),"utf8");
 assert.match(native,/from "\.\/erafieldCommunityContract\.js"/);
 assert.doesNotMatch(native,/\.\.\/src\//);
 const pkg=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
 assert.ok(pkg.build.files.includes("server/**"));
 const web=readFileSync(new URL("../src/runtime/web/router.js",import.meta.url),"utf8");
 assert.match(web,/const reply = closedCommunityReply\(method,url\.pathname\.slice\(COMMUNITY_ROOT\.length\),url\.search\)/);
 const panel=readFileSync(new URL("../src/Game/GameUI/ErafieldCommunityPanel.jsx",import.meta.url),"utf8");
 assert.match(panel,/desktop:\[true,"1"\]\.includes\(import\.meta\.env\?\.VITE_ERAFIELD_PRIVATE_DESKTOP\)/);
});

test("Cabinet cloud navigation receives only an explicit QA controller and keeps normal native entry closed",()=>{
 const menu=readFileSync(new URL("../src/Game/GameUI/libraryBar.jsx",import.meta.url),"utf8");
 const dossier=readFileSync(new URL("../src/Game/GameUI/AtlasLibrary.jsx",import.meta.url),"utf8");
 assert.match(menu,/qaCommunityController=null/);assert.match(menu,/cloudController=PRIVATE_BUILD&&!accountController\?qaCommunityController:null/);
 assert.match(menu,/controller=\{cloudController\} cabinetOnly initialUploadGameId=\{cabinetCloud\.gameId\}/);
 assert.match(menu,/qaController=\{cloudController\}/);assert.match(dossier,/game && onCloud && <button/);
 assert.doesNotMatch(menu,/createQaCommunityPortal|createCommunityWorkbench/);
});
