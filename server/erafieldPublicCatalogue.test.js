import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {CATALOGUE_SERVICE_ORIGIN,parsePublicCatalogueTarget,projectPublicCatalogue,readPublicCatalogueResponse} from "./erafieldPublicCatalogueContract.js";
import {createPublicCatalogueGateway,loadPublicCatalogueReview,PUBLIC_CATALOGUE_RECORD} from "./erafieldPublicCatalogueGateway.js";
import {createPublicCatalogueController,publicCatalogueOriginAllowed,readCatalogueWithRetry} from "../src/runtime/erafieldPublicCatalogue.js";
const origin="http://127.0.0.1:4180",web="https://staging.erafield.net",id=randomUUID(),versionId=randomUUID(),creatorId=randomUUID();
const row={scenarioId:id,versionId,creatorId,creatorUsername:"Fixture_Creator",ordinal:1,title:"Fixture world",packageBytes:1000,firstPublishedAt:"2026-12-11T00:00:00.000Z",updatedAt:"2026-12-11T00:00:01.000Z",ratingCount:2,averageRating:4.5,weightedRating:3.7,verifiedDownloadAccounts:3,trendingDownloadAccounts:1,categories:["historical"],tags:["fixture"]};
const featured={...row,featuredSlot:1,featuredStartsAt:"2026-12-11T00:00:00.000Z",featuredEndsAt:"2026-12-13T00:00:00.000Z"};
const profile={schemaVersion:1,scenarioId:id,versionId,creatorUsername:row.creatorUsername,scenarioCount:1,ratingCount:2,scenarioDownloadSignals:3,items:[row]};
const list=items=>({schemaVersion:1,items});
const json=(v,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store"}});
const mock=req=>{const u=new URL(req.url);return json(u.pathname.endsWith("/featured")?list([featured]):u.pathname.endsWith("/creator")?profile:list([row]));};
const review={schema:"erafield-public-catalogue-review/1",origin:CATALOGUE_SERVICE_ORIGIN,reviewedBy:"QA fixture",evidence:"Synthetic approval; not deployment authorization."};
function response(){
 const res=new EventEmitter();res.headers={};res.setHeader=(k,v)=>res.headers[k]=v;
 res.status=n=>{res.code=n;return res;};res.json=body=>{res.body=body;res.writableEnded=true;return res;};return res;
}
const call=async(g,url,method="GET",headers={})=>{const res=response();await g({method,originalUrl:url,headers},res);return res;};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test("actual public route vocabulary, canonical query and exact bounded catalogue schema",()=>{
 const target=parsePublicCatalogueTarget("/v1/workshop?sort=new&q=hello+world&limit=24");
 assert.equal(target.query.q,"hello world");assert.deepEqual(projectPublicCatalogue(list([row]),target),list([row]));
 for(const p of ["//evil.invalid/v1/workshop","/v1/workshop/","/V1/workshop","/v1/workshop/../workshop","/v1/workshop?q=%FF","/v1/workshop?q=1&q=2","/v1/workshop?accountId=x","/v1/workshop?limit=51","/v1/workshop?category=","/v1/workshop/featured?","/v1/workshop/creator?scenarioId="+id,"/v1/me/session","/v1/workshop/rating","/v1/workshop?q=%00","/v1/workshop?q=x#y"])
  assert.throws(()=>parsePublicCatalogueTarget(p),undefined,p);
 for(const data of [list([{...row,private:true}]),list([{...row,creatorId:"bad"}]),list([{...row,packageBytes:50000001}]),list([{...row,averageRating:null}]),list([{...row,tags:["fixture","fixture"]}]),list([row,row]),{...list([row]),simulation:true},list([{...row,title:"\u202eabc"}])])
  assert.throws(()=>projectPublicCatalogue(data,target));
 const ft=parsePublicCatalogueTarget("/v1/workshop/featured");
 assert.throws(()=>projectPublicCatalogue(list([{...featured,featuredSlot:6}]),ft));
 assert.throws(()=>projectPublicCatalogue(list([featured,{...featured,scenarioId:randomUUID()}]),ft));
 const ct=parsePublicCatalogueTarget("/v1/workshop/creator?scenarioId="+id+"&versionId="+versionId);
 assert.deepEqual(projectPublicCatalogue(profile,ct),profile);
 assert.throws(()=>projectPublicCatalogue({...profile,ratingCount:3},ct));
 assert.throws(()=>projectPublicCatalogue({...profile,scenarioId:randomUUID()},ct));
});
test("response is exact no-store JSON, bounded and never treats HTTP errors as catalogue rows",async()=>{
 const p="/v1/workshop",target=parsePublicCatalogueTarget(p),url=web+p;
 for(const r of [Response.json(list([row])),Response.redirect(web+"/else"),json(list([row]),503),new Response("x".repeat(2000001),{headers:{"Content-Type":"application/json","Cache-Control":"no-store"}})])
  await assert.rejects(readPublicCatalogueResponse(r,url,target));
 const out=await readPublicCatalogueResponse(json(list([row])),url,target);assert.ok(Object.isFrozen(out.items[0].tags));
});
test("native gateway defaults closed and only reviewed public catalogue can reach the exact fixed upstream",async()=>{
 const requests=[],request=r=>{requests.push(r);return Promise.resolve(mock(r));};
 const closed=createPublicCatalogueGateway({request});
 assert.equal((await call(closed,"/v1/workshop")).code,503);assert.equal(requests.length,0);
 for(const record of [{...review,origin:"https://other.invalid"},{...review,evidence:""},{...review,extra:true}])assert.throws(()=>createPublicCatalogueGateway({record,request}));
 const g=createPublicCatalogueGateway({record:review,request});
 for(const [p,method,headers,status] of [["/v1/workshop","POST",{},405],["/v1/me/session","GET",{},400],["/v1/workshop?limit=51","GET",{},400],["/v1/workshop","GET",{"content-length":"1"},400],["/v1/workshop","GET",{"transfer-encoding":"chunked"},400]]){
  assert.equal((await call(g,p,method,headers)).code,status);
 }
 assert.equal(requests.length,0);
 const res=await call(g,"/v1/workshop?sort=new","GET",{authorization:"not-forwarded",cookie:"not-forwarded",origin:"http://127.0.0.1:4180"});
 assert.equal(res.code,200);assert.deepEqual(res.body,list([row]));assert.equal(res.headers["Cache-Control"],"no-store");
 const req=requests[0];assert.equal(req.url,CATALOGUE_SERVICE_ORIGIN+"/v1/workshop?sort=new");assert.equal(req.method,"GET");assert.equal(req.credentials,"omit");assert.equal(req.redirect,"error");assert.equal(req.headers.get("authorization"),null);assert.equal(req.headers.get("cookie"),null);assert.equal(req.headers.get("origin"),null);
 const bad=createPublicCatalogueGateway({record:review,request:async()=>json(list([{...row,private:true}]))});
 assert.equal((await call(bad,"/v1/workshop")).code,503);
 const gone=createPublicCatalogueGateway({record:review,request:async()=>json({error:{code:"SCENARIO_VERSION_NOT_PUBLIC"}},404)});
 assert.equal((await call(gone,"/v1/workshop/creator?scenarioId="+id+"&versionId="+versionId)).code,404);
});
test("review file is optional, exact nonsecret metadata; malformed/foreign review fails closed",()=>{
 const dir=mkdtempSync(join(tmpdir(),"erafield-catalogue-review-test-"));
 try{
  assert.equal(loadPublicCatalogueReview(dir),null);
  const f=join(dir,PUBLIC_CATALOGUE_RECORD);writeFileSync(f,JSON.stringify(review));assert.deepEqual(loadPublicCatalogueReview(dir),review);
  for(const x of [null,{...review,origin:"http://localhost:9000"},{...review,token:"fixture"}]){writeFileSync(f,JSON.stringify(x));assert.throws(()=>loadPublicCatalogueReview(dir));}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test("desktop and web controllers share actual contract; public creator bound to selected owner",async()=>{
 for(const config of [{origin,desktop:true},{origin:web,web:true},{origin:"https://erafield.net",web:true}]){
  const calls=[],controller=createPublicCatalogueController({...config,request:async r=>{calls.push(r);return mock(r);}});
  assert.equal(controller.getSnapshot().phase,"idle");assert.equal(calls.length,0);
  assert.equal((await controller.search()).phase,"ready");
  assert.deepEqual(controller.getSnapshot().workshop,[row]);assert.deepEqual(controller.getSnapshot().featured,[featured]);
  assert.equal((await controller.loadCreator(id,versionId)).creatorProfile.creatorUsername,row.creatorUsername);
  assert.equal(calls.length,3);assert.ok(calls.every(r=>new URL(r.url).origin===config.origin&&r.headers.get("authorization")===null&&r.credentials==="omit"));
  await controller.search({q:"fixture",category:"historical",sort:"top_rated"});assert.equal(calls.length,4);assert.deepEqual(controller.getSnapshot().featured,[]);
  await controller.loadCreator(randomUUID(),versionId);assert.equal(calls.length,4);assert.equal(controller.getSnapshot().creatorProfile,null);
  controller.dispose();await controller.search();assert.equal(calls.length,4);
 }
 for(const config of [{origin,web:true},{origin:"http://localhost:4179",web:true},{origin:"https://unknown.invalid",web:true},{origin,desktop:true,web:true},{origin:"https://erafield.net",desktop:true}])assert.equal(publicCatalogueOriginAllowed(config),false);
});
test("failed search and featured failures are distinguished; stale result or creator owner change cannot restore state",async()=>{
 const p=deferred(),started=deferred();let calls=0;
 const c=createPublicCatalogueController({origin,desktop:true,request:async r=>{
  calls++;if(r.url.includes("q=old")){started.resolve(r);return p.promise;}if(r.url.endsWith("/featured"))return json({error:{code:"COMMUNITY_UNAVAILABLE"}},503);
  if(r.url.includes("/creator?"))return json({...profile,items:[{...row,creatorId:randomUUID()}]});
  return mock(r);
 }});
 const first=c.search({q:"old"}),request=await started.promise;
 await c.search({q:"new"});assert.equal(request.signal.aborted,true);p.resolve(json(list([{...row,title:"Stale"}])));await first;
 assert.equal(c.getSnapshot().workshop[0].title,row.title);assert.equal(c.getSnapshot().workshopQuery.q,"new");
 await c.search();assert.equal(c.getSnapshot().phase,"ready");assert.equal(c.getSnapshot().featuredError,true);
 await c.loadCreator(id,versionId);assert.equal(c.getSnapshot().creatorProfile,null);assert.equal(c.getSnapshot().socialError,"COMMUNITY_UNAVAILABLE");
 const n=calls;await c.search({q:"x".repeat(129)});assert.equal(calls,n);assert.equal(c.getSnapshot().workshop,null);
 const off=createPublicCatalogueController({origin,desktop:true,request:async()=>json({error:{code:"COMMUNITY_UNAVAILABLE"}},503)});
 await off.search();assert.equal(off.getSnapshot().phase,"unavailable");assert.equal(off.getSnapshot().workshop,null);
});
test("public catalogue reads are serial, retry only exact transient 503 once, and abort stale retry",async()=>{
 const transient=()=>json({error:{code:"COMMUNITY_UNAVAILABLE"}},503);
 let active=0,peak=0;const calls=[];let featuredAttempts=0;
 const c=createPublicCatalogueController({origin,desktop:true,request:async r=>{
  active++;peak=Math.max(peak,active);const p=new URL(r.url).pathname;calls.push(p);
  try{await new Promise(resolve=>setTimeout(resolve,10));return p.endsWith("/featured")&&++featuredAttempts===1?transient():mock(r);}finally{active--;}
 }});
 await c.search();assert.equal(peak,1);assert.deepEqual(calls,["/v1/workshop","/v1/workshop/featured","/v1/workshop/featured"]);assert.equal(c.getSnapshot().phase,"ready");assert.equal(c.getSnapshot().featuredError,false);assert.deepEqual(c.getSnapshot().featured,[featured]);c.dispose();
 const raw="/v1/workshop",read=(request,signal=new AbortController().signal)=>readCatalogueWithRetry({origin,request,raw,signal});
 for(const response of [()=>json({error:{code:"OTHER"}},503),()=>json({error:{code:"RATE_LIMITED"}},429),()=>json({schemaVersion:1,items:[{...row,title:""}]})]){let n=0;await assert.rejects(read(async()=>{n++;return response();}));assert.equal(n,1);}
 let n=0;await assert.rejects(read(async()=>{n++;return transient();}));assert.equal(n,2);
 const abort=new AbortController();n=0;const pending=read(async()=>{n++;setTimeout(()=>abort.abort(),10);return transient();},abort.signal);await assert.rejects(pending);assert.equal(n,1);
});
test("normal native and web application entry use the same public view without enabling QA/private operations",async()=>{
 const source=f=>readFileSync(new URL("../"+f,import.meta.url),"utf8");
 const server=source("server/server.js"),panel=source("src/Game/GameUI/ErafieldCommunityPanel.jsx"),view=source("src/Game/GameUI/ErafieldPublicCatalogue.jsx"),discovery=source("src/Game/GameUI/ErafieldCommunityDiscovery.jsx");
 assert.ok(server.indexOf("app.use(erafieldNetworkPolicy.middleware)")<server.indexOf('app.use("/v1", createPublicCatalogueGateway'));
 assert.ok(server.indexOf('app.use("/v1", createPublicCatalogueGateway')<server.indexOf("app.use(express.static(distDir))"));
 assert.match(server,/app\.use\(COMMUNITY_ROOT, closedCommunityMiddleware\)/);
 assert.match(panel,/useState\("discover"\)/);
 assert.match(panel,/\["discover","Featured"\],\["browse","Browse"\]/);
 assert.match(panel,/<ErafieldPublicCatalogue key=\{section\} showFeatured=\{section==="discover"\} accountController=\{accountController\} onOpenScenarios=\{onOpenScenarios\}\/>/);
 assert.match(view,/function ErafieldPublicCatalogue\(\{accountController=null,onOpenScenarios,showFeatured=true\}\)/);
 assert.match(view,/shellHosted catalogueOnly showFeatured=\{showFeatured\} accountController=\{accountController\}/);
 assert.match(view,/VITE_ERAFIELD_PRIVATE_DESKTOP/);assert.match(view,/VITE_ERAFIELD_PRIVATE_WEB/);
 assert.match(discovery,/catalogueOnly\?<><span[^>]*>World details/);assert.match(discovery,/!hasNativeLibraryContent\(\)&&<p className="ef-caption">World installation isn't available\.<\/p>/);
 assert.match(discovery,/catalogueOnly\?<><span[\s\S]*?<WorkshopArchiveDownload key=\{key\(row\)\+"\/"\+row\.sha256\} row=\{row\} accountController=\{accountController\} onRefresh=\{onRefresh\} onDelivered=\{\(\)=>\{delivered\.current=true;\}\} onOpenScenarios=\{onOpenScenarios\}\/>\{!hasNativeLibraryContent\(\)&&<p[^>]*>World installation isn't available/);
 const connected=source("src/Game/GameUI/ErafieldConnectedContent.jsx");
 assert.match(connected,/await saveBlobToDisk\(r\.blob,r\.filename\)/);
 assert.doesNotMatch(connected,/createObjectURL|\.download\s*=|proposeInstall|refreshCloud/);
 assert.doesNotMatch(view,/proposeInstall|refreshCloud|createQaCommunityPortal|Authorization|localStorage/);
 const router=source("src/runtime/web/router.js");assert.match(router,/!url\.pathname\.startsWith\("\/api\/"\)/);
 const require=createRequire(import.meta.url),{buildSync}=require("esbuild"),React=require("react"),{renderToStaticMarkup}=require("react-dom/server");
 // The release test renders the real components without running the lazy map
 // installer. Leave only the build-generated geography imports unresolved here.
 const external=["react","react-dom","react/jsx-runtime","./generated/fallbackColors.js",
   "./generated/defaultScenarioMeta.js","./generated/defaultScenario.js"];
 // Compile imported styles in memory alongside the JS used for server rendering.
 function buildComponent(file,define={}){
  const entry=fileURLToPath(new URL("../src/Game/GameUI/"+file,import.meta.url));
  const {outputFiles}=buildSync({entryPoints:[entry],bundle:true,write:false,outdir:".",
   platform:"node",format:"cjs",jsx:"automatic",define,external});
  return outputFiles.find(file=>file.path.endsWith(".js")).text;
 }
 const output=buildComponent("ErafieldCommunityDiscovery.jsx");
 const module={exports:{}};new Function("require","module","exports",output)(require,module,module.exports);
 const c=createPublicCatalogueController({origin,desktop:true,request:async r=>mock(r)});await c.search();
 const markup=renderToStaticMarkup(React.createElement(module.exports.default,{state:c.getSnapshot(),controller:c,shellHosted:true,catalogueOnly:true}));
 assert.match(markup,/Fixture world/);assert.match(markup,/Browse Workshop/);assert.doesNotMatch(markup,/Install world|Check your library|Refresh library|Saved scenarios|My Workshop|Staff administration|Rate this version/);
 // Render the actual capability-gated download component with synthetic window state.
 const entry="ErafieldConnectedContent.jsx";
 const priorWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
 try {
  for(const [desktop,webEnabled,location,capability,enabled] of [[true,false,origin,null,false],[true,false,origin,{downloadWorkshop(){},cloudList(){},downloadCloud(){}},true],[true,false,"https://other.invalid",{downloadWorkshop(){},cloudList(){},downloadCloud(){}},false],[false,true,web,null,true],[false,true,"https://other.invalid",null,false]]){
   const built=buildComponent(entry,{"import.meta.env":JSON.stringify({VITE_ERAFIELD_PRIVATE_DESKTOP:desktop,VITE_ERAFIELD_PRIVATE_WEB:webEnabled,VITE_OH_NATIVE:false})});
   const mod={exports:{}};new Function("require","module","exports",built)(require,mod,mod.exports);
   Object.defineProperty(globalThis,"window",{configurable:true,writable:true,value:{location:{origin:location},...(capability?{erafieldConnectedContent:capability}:{})}});
   const html=renderToStaticMarkup(React.createElement(mod.exports.WorkshopArchiveDownload,{row}));
   assert.equal(html.includes("Download world archive"),enabled);
   assert.equal(html.includes("Online downloads aren&#x27;t available yet."),!enabled);
   assert.doesNotMatch(html,/Install world|Restore campaign/);
  }
  // A connected private preview may offer installation only on its own origin.
  for(const [site,connected,allowed] of [[web,true,true],[web,false,false],["https://erafield.net",true,false],["https://other.invalid",true,false]]){
   const built=buildComponent(entry,{"import.meta.env":JSON.stringify({VITE_ERAFIELD_PRIVATE_WEB:true,VITE_ERAFIELD_CONNECTED_PREVIEW:connected}),
      "globalThis.location":JSON.stringify({origin:site})});
   const mod={exports:{}};
   new Function("require","module","exports",built)(require,mod,mod.exports);
   Object.defineProperty(globalThis,"window",{configurable:true,writable:true,value:{location:{origin:site}}});
   const html=renderToStaticMarkup(React.createElement(mod.exports.WorkshopArchiveDownload,{row:{...row,sha256:"a".repeat(64)}}));
   assert.equal(html.includes("Install world"),allowed,site);
  }
  // Ordinary native installation is a separate exact capability, not a
  // legacy archive downloader. Test both its positive and denied surfaces.
  const ordinary=Object.fromEntries(["install","chooseFile","chooseScenario","publish","pending","retry","check"].map(k=>[k,()=>{}]));
  const ordinaryRow={...row,sha256:"a".repeat(64),mediaType:"application/zip"};
  for(const [desktop,location,capability,exactRow,expected] of [[true,origin,{...ordinary,inspect(){}},true,true],[true,origin,{...ordinary,inspect:1},true,false],[true,origin,{...ordinary,inspect(){},extra(){}},true,false],[true,origin,ordinary,true,true],[true,origin,ordinary,false,false],[true,origin,{...ordinary,extra(){}},true,false],[true,"https://other.invalid",ordinary,true,false],[false,origin,ordinary,true,false]]){
   const built=buildComponent(entry,{"import.meta.env":JSON.stringify({VITE_ERAFIELD_PRIVATE_DESKTOP:desktop,VITE_ERAFIELD_PRIVATE_WEB:false,VITE_OH_NATIVE:false})});
   const mod={exports:{}};new Function("require","module","exports",built)(require,mod,mod.exports);
   Object.defineProperty(globalThis,"window",{configurable:true,writable:true,value:{location:{origin:location},erafieldOrdinaryWorkshop:capability}});
   const html=renderToStaticMarkup(React.createElement(mod.exports.WorkshopArchiveDownload,{row:exactRow?ordinaryRow:row}));
   assert.doesNotMatch(html,/Check compatibility|File compatibility|Not checked/);
   assert.equal(html.includes("Install world"),expected);assert.doesNotMatch(html,/Download world archive|Restore campaign/);
   if(desktop&&location===origin&&capability===ordinary&&!exactRow)assert.match(html,/Refresh Workshop to obtain the current world file/);
  }
 }finally{if(priorWindow)Object.defineProperty(globalThis,"window",priorWindow);else delete globalThis.window;}
});

test("approved catalogue exposes bounded flag reads only and rejects mismatched image data",async()=>{
 const {readFlagImage}=await import("./erafieldPublicCatalogueContract.js");
 const {createHash}=await import("node:crypto");
 const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
 const flag={flagId:id,creatorId,creatorUsername:"Fixture_Creator",subjectId:versionId,subjectKey:"test",subjectName:"Test",subjectKind:"country",
  title:"Test flag",classification:"fictional",flagType:"national",governmentKey:null,validFromYear:null,validToYear:null,tags:["one","two","three"],
  attribution:"Fixture",sourceReference:"Fixture",licenseReference:"Fixture",assetSha256:createHash("sha256").update(png).digest("hex"),
  imageBytes:png.length,mediaType:"image/png",widthPx:1,heightPx:1,publishedAt:"2026-12-11T00:00:00.000Z"};
 const path="/v1/flags/"+id+"/image";
 const target=parsePublicCatalogueTarget("/v1/flags?limit=12&q=Test");
 assert.deepEqual(projectPublicCatalogue(list([flag]),target),list([flag]));
 for(const bad of [{flagId:"unknown"},{widthPx:99999},{assetSha256:""},{mediaType:"text/html"},{unreviewed:true}]){
  assert.throws(()=>projectPublicCatalogue(list([{...flag,...bad}]),target));
 }
 for(const route of [path+"?v=1","/v1/flags/publish","/v1/flags?limit=75","/v1/flags?limit=12&token=x"])assert.throws(()=>parsePublicCatalogueTarget(route));
 const image=()=>new Response(png,{headers:{"cache-control":"no-store","content-type":"image/png"}});
 const gateway=createPublicCatalogueGateway({record:review,request:async req=>{
  assert.equal(req.credentials,"omit");assert.equal(req.headers.get("authorization"),null);
  return req.url.endsWith(path)?image():json(list([flag]));
 }});
 assert.deepEqual((await call(gateway,"/v1/flags?limit=12")).body,list([flag]));
 assert.equal((await call(gateway,path,"POST")).code,405);
 const res=response();
 res.type=t=>{res.contentType=t;return res;};res.send=body=>{res.body=body;res.writableEnded=true;return res;};
 await gateway({method:"GET",originalUrl:path,headers:{}},res);
 assert.equal(res.contentType,"image/png");assert.deepEqual(res.body,png);
 assert.deepEqual(Buffer.from(await readFlagImage(image(),path,flag)),png);
 await assert.rejects(readFlagImage(image(),path,{...flag,assetSha256:"a".repeat(64)}));
 await assert.rejects(readFlagImage(image(),path,{...flag,widthPx:2}));
});

test("editorial markers use exact public projections, independent of user-supplied tags",async()=>{
 const labels={isFeatured:true,isVerified:true};
 const shelf=parsePublicCatalogueTarget("/v1/workshop/featured?editorial=1");
 const approved={...featured,...labels};
 assert.equal(projectPublicCatalogue(list([approved]),shelf).items[0].isVerified,true);
 for(const malformed of [featured,{...approved,isVerified:1},{...approved,isFeatured:false},{...approved,actorId:id}]){
  assert.throws(()=>projectPublicCatalogue(list([malformed]),shelf));
 }
 for(const path of ["/v1/workshop/featured?editorial=0","/v1/workshop?editorial=1&editorial=1","/v1/workshop?verified=true"]){
  assert.throws(()=>parsePublicCatalogueTarget(path));
 }
 assert.throws(()=>projectPublicCatalogue(list([approved]),parsePublicCatalogueTarget("/v1/workshop/featured")));
 const visits=[];
 const controller=createPublicCatalogueController({origin,desktop:true,editorial:true,request:async req=>{
  const u=new URL(req.url);
  visits.push(u.pathname);
  assert.equal(u.searchParams.get("editorial"),"1");
  return json(u.pathname.endsWith("/featured")?list([approved]):u.pathname.endsWith("/creator")
   ? {...profile,items:[{...row,...labels}]}:list([{...row,...labels}]));
 }});
 await controller.search();
 assert.equal(controller.getSnapshot().featured[0].isVerified,true);
 assert.equal(controller.getSnapshot().featuredPending,false);
 await controller.loadCreator(id,versionId);
 assert.equal(controller.getSnapshot().creatorProfile.items[0].isFeatured,true);
 await controller.search({q:"new"});
 assert.equal(controller.getSnapshot().featured.length,0);
 assert.equal(visits.filter(p=>p.endsWith("/featured")).length,1);
 controller.dispose();
});
test("Browse omits the shelf request and a legacy response cannot manufacture verification",async()=>{
 const requests=[];
 const c=createPublicCatalogueController({origin,desktop:true,showFeatured:false,editorial:true,request:async req=>{
  requests.push(req.url);
  if(new URL(req.url).searchParams.has("editorial"))return json({error:{code:"INVALID_QUERY"}},400);
  return json(list([{...row,tags:["verified","featured"]}]));
 }});
 await c.search();
 assert.equal(c.getSnapshot().workshop[0].isVerified,undefined);
 assert.equal(c.getSnapshot().featured.length,0);
 assert.equal(requests.length,2);
 assert.ok(requests.every(url=>new URL(url).pathname==="/v1/workshop"));
 c.dispose();
});
