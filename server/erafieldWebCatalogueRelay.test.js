import test from "node:test";
import assert from "node:assert/strict";
import {createPublicWebCatalogueRelay} from "./erafieldWebCatalogueRelay.js";
const origin="https://staging.erafield.net",calls=[];
const json=(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
test("web same-origin relay forwards public metadata only to exact authority, never cookies/bearers",async()=>{
 const relay=createPublicWebCatalogueRelay({origin,request:async r=>{calls.push(r);return json({schemaVersion:1,items:[]});}});
 assert.equal((await relay(new Request(origin+"/v1/workshop?sort=new",{headers:{Cookie:"fixture",Authorization:"fixture",Origin:origin}}))).status,200);
 const r=calls.at(-1);assert.equal(r.url,"https://api.erafield.net/v1/workshop?sort=new");assert.equal(r.method,"GET");assert.equal(r.credentials,"omit");assert.equal(r.redirect,"error");assert.equal(r.headers.get("authorization"),null);assert.equal(r.headers.get("cookie"),null);assert.equal(r.headers.get("origin"),null);
 for(const [req,status] of [[new Request("https://other.invalid/v1/workshop"),403],[new Request(origin+"/v1/workshop",{headers:{Origin:"https://other.invalid"}}),403],[new Request(origin+"/v1/workshop",{headers:{"Sec-Fetch-Site":"cross-site"}}),403],[new Request(origin+"/v1/workshop",{method:"POST"}),405],[new Request(origin+"/v1/me/session"),400],[new Request(origin+"/v1/workshop?q=1&q=2"),400]]){
  assert.equal((await relay(req)).status,status);
 }
 assert.equal(calls.length,1);assert.throws(()=>createPublicWebCatalogueRelay({origin:"https://other.invalid",request(){}}));
});
test("web relay refuses unvalidated response and never reuses a simulated result",async()=>{
 for(const r of [json({schemaVersion:1,items:[],simulation:true}),Response.redirect("https://other.invalid"),Response.json({schemaVersion:1,items:[]})]){
  const relay=createPublicWebCatalogueRelay({origin,request:async()=>r});
  const response=await relay(new Request(origin+"/v1/workshop"));assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:{code:"COMMUNITY_UNAVAILABLE"}});
  assert.equal(response.headers.get("access-control-allow-origin"),null);
 }
});
