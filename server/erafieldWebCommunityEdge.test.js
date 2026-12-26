import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {createPublicWebCommunityEdge} from "./erafieldWebCommunityEdge.js";
import {createWebWorkshopArchiveClient} from "../src/runtime/erafieldWebWorkshopArchive.js";
const site="https://staging.erafield.net",service="https://api.erafield.net",scenarioId=randomUUID(),versionId=randomUUID(),bytes=Buffer.from("synthetic verified archive"),sha=createHash("sha256").update(bytes).digest("hex"),route="/v1/workshop/"+scenarioId+"/versions/"+versionId+"/package";
const target={scenarioId,versionId,packageBytes:bytes.length};
const request=(p,extra={})=>new Request(site+p,extra);
const response=(body=bytes,extra={})=>new Response(body,{headers:{"Cache-Control":"no-store","Content-Type":"application/zip","Content-Length":String(bytes.length),"X-Content-SHA256":sha,...extra}});
function fixture(){
 let staticCalls=0,metadataCalls=0,packageCalls=0,mode="ok";
 const edge=createPublicWebCommunityEdge({origin:site,staticHandler:()=>{staticCalls++;return new Response("static");},request:r=>{
  metadataCalls++;assert.equal(r.url,service+"/v1/workshop");assert.equal(r.headers.has("authorization"),false);return Response.json({schemaVersion:1,items:[]},{headers:{"Cache-Control":"no-store"}});
 },packageRequest:async r=>{
  packageCalls++;assert.equal(r.url,service+route);assert.equal(r.method,"GET");assert.equal(r.credentials,"omit");assert.equal(r.redirect,"error");assert.equal(r.cache,"no-store");assert.deepEqual([...r.headers],[["accept","application/zip"]]);
  if(mode==="tampered")return response(Buffer.alloc(bytes.length));
  if(mode==="redirect")return Response.redirect(service+route);
  if(mode==="cookie")return response(bytes,{"Set-Cookie":"fixture=1"});
  if(mode==="overlong")return response(bytes,{"Content-Length":"50000001"});
  if(mode==="missing")return Response.json({error:{code:"SCENARIO_VERSION_NOT_PUBLIC"}},{status:404,headers:{"Cache-Control":"no-store"}});
  return response();
 }});
 return {edge,stats:()=>({staticCalls,metadataCalls,packageCalls}),mode:v=>mode=v};
}
test("same-origin public edge reserves v1 before static fallback and stays closed without explicit capabilities",async()=>{
 const x=fixture();
 assert.equal(await (await x.edge(request("/index.html"))).text(),"static");
 for(const p of ["/v1","/v1/me/session","/v1/me/cloud/saves","/v1/workshop/publications/reserve","/v1/workshop/unknown"])assert.equal((await x.edge(request(p))).status,404);
 assert.equal(x.stats().staticCalls,1);assert.equal(x.stats().packageCalls,0);
 const closed=createPublicWebCommunityEdge({origin:site,staticHandler:()=>assert.fail()});
 assert.equal((await closed(request("/v1/workshop"))).status,503);
 assert.equal((await closed(request(route))).status,503);
 assert.equal((await x.edge(request("/v1/workshop",{headers:{Authorization:"Bearer fixture"}}))).status,200);
 assert.equal(x.stats().metadataCalls,1);
});
test("public edge strips cookie and bearer, denies method/origin/range/query, validates bytes and response",async()=>{
 const x=fixture();
 for(const [p,init,status] of [[route,{method:"POST"},405],[route+"?",{},400],[route,{headers:{Range:"bytes=0-1"}},400],[route,{headers:{Origin:"https://other.invalid"}},403],[route,{headers:{"Sec-Fetch-Site":"cross-site"}},403]])assert.equal((await x.edge(request(p,init))).status,status);
 assert.equal(x.stats().packageCalls,0);
 const r=await x.edge(request(route,{headers:{Cookie:"fixture=1",Authorization:"Bearer fixture"}}));
 assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);assert.equal(r.headers.get("content-disposition"),'attachment; filename="scenario.zip"');
 for(const mode of ["tampered","redirect","cookie","overlong"]){x.mode(mode);assert.equal((await x.edge(request(route))).status,503);}
 x.mode("missing");assert.equal((await x.edge(request(route))).status,404);
});
test("browser client uses same-origin verified package download through edge, not backend or session",async()=>{
 const x=fixture(),client=createWebWorkshopArchiveClient({origin:site,request:async r=>{assert.equal(r.url,site+route);assert.equal(r.credentials,"omit");assert.deepEqual([...r.headers],[["accept","application/zip"]]);return x.edge(r);}});
 const r=await client.download(target);assert.equal(r.phase,"verified_bytes");assert.deepEqual(Buffer.from(await r.blob.arrayBuffer()),bytes);assert.ok(r.filename.endsWith(".zip"));
 assert.equal((await client.download({...target,packageBytes:bytes.length+1})).phase,"unavailable");
 x.mode("missing");assert.equal((await client.download(target)).phase,"not_available");
 client.dispose();assert.equal((await client.download(target)).phase,"unavailable");
 assert.throws(()=>createWebWorkshopArchiveClient({origin:service,request:()=>assert.fail()}));
});
test("browser independently denies altered digest and aborted selection",async()=>{
 let release;
 const client=createWebWorkshopArchiveClient({origin:site,request:async()=>response(Buffer.alloc(bytes.length))});
 assert.equal((await client.download(target)).phase,"unavailable");client.dispose();
 const d=createWebWorkshopArchiveClient({origin:site,request:()=>new Promise(r=>release=r)});
 const pending=d.download(target);assert.equal((await d.download(target)).phase,"busy");d.dispose();release(response());assert.equal((await pending).phase,"selection_changed");
});
