import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createNativePublicCatalogueTransport,isCommunityPublicIPv4} from "./erafieldNativePublicCatalogueTransport.js";
import {createPublicCatalogueGateway} from "./erafieldPublicCatalogueGateway.js";
const origin="https://api.erafield.net",body=JSON.stringify({schemaVersion:1,items:[]});
const req=(url=origin+"/v1/workshop",extra={})=>new Request(url,{method:"GET",credentials:"omit",redirect:"error",cache:"no-store",headers:{Accept:"application/json"},...extra});
const fake=(config={})=>{
 let calls=0,destroyed=0,last;
 const lookup=(host,options,cb)=>{assert.equal(host,"api.erafield.net");assert.equal(options.family,4);assert.equal(options.all,true);cb(null,config.addresses??[{address:"8.8.8.8",family:4}]);};
 const request=(u,options,callback)=>{
  calls++;last={u,options};
  const r=new EventEmitter();
  let destroyedOnce=false;
  r.destroy=()=>{if(!destroyedOnce){destroyedOnce=true;destroyed++;}};
  r.end=()=>options.lookup(u.hostname,{all:false},(err,address,family)=>{
   if(err){r.emit("error",err);return;}
   assert.equal(address,"8.8.8.8");assert.equal(family,4);
   if(config.stall)return;
   setImmediate(()=>{
    if(destroyedOnce)return;
    const incoming=new PassThrough();
    incoming.rawHeaders=config.headers??["Content-Type","application/json","Cache-Control","no-store","Content-Length",String(Buffer.byteLength(config.body??body))];
    incoming.statusCode=config.status??200;incoming.complete=false;
    callback(incoming);
    if(!incoming.destroyed){incoming.complete=config.complete??true;incoming.end(config.body??body);}
   });
  });
  return r;
 };
 const transport=createNativePublicCatalogueTransport({request,lookup,deadlineMs:config.deadlineMs??1000});
 return {transport,stats:()=>({calls,destroyed,last})};
};
test("dedicated request fixes TLS, hostname, DNS, method and outbound headers; exact JSON survives",async()=>{
 const x=fake();try{
  const out=await x.transport.request(req(origin+"/v1/workshop?sort=new&q=hello+world"));
  assert.equal(out.status,200);assert.deepEqual(await out.json(),{schemaVersion:1,items:[]});
  const {u,options}=x.stats().last;
  assert.equal(u.href,origin+"/v1/workshop?sort=new&q=hello+world");
  assert.equal(options.rejectUnauthorized,true);assert.equal(options.minVersion,"TLSv1.2");assert.equal(options.servername,"api.erafield.net");assert.equal(options.agent,false);
  assert.deepEqual(options.headers,{Accept:"application/json","Accept-Encoding":"identity","Cache-Control":"no-store"});
 }finally{x.transport.dispose();}
});
test("private/special and mixed DNS answers refuse before request body or response",async()=>{
 for(const a of ["0.0.0.0","10.0.0.1","127.0.0.1","100.64.1.1","169.254.169.254","172.16.0.1","192.168.1.1","192.0.0.1","192.0.2.1","192.88.99.1","198.18.0.1","198.51.100.1","203.0.113.1","224.0.0.1","240.0.0.1","::ffff:8.8.8.8","::1"])assert.equal(isCommunityPublicIPv4(a),false,a);
 assert.equal(isCommunityPublicIPv4("8.8.8.8"),true);
 for(const addresses of [[],[{address:"127.0.0.1",family:4}],[{address:"8.8.8.8",family:4},{address:"10.1.1.1",family:4}]]){const x=fake({addresses});await assert.rejects(x.transport.request(req()),/COMMUNITY_TRANSPORT_UNAVAILABLE/);assert.equal(x.stats().destroyed,1);x.transport.dispose();}
});
test("wrong origin, private path, invalid query, credentials, cookies and method never call transport",async()=>{
 const x=fake();try{
  for(const r of [req("https://other.invalid/v1/workshop"),req(origin+"/v1/me/session"),req(origin+"/v1/workshop?limit=51"),req(origin+"/v1/workshop/"),req(origin+"/v1/workshop",{headers:{Accept:"application/json",Authorization:"Bearer synthetic"}}),req(origin+"/v1/workshop",{headers:{Accept:"application/json",Cookie:"x=y"}}),req(origin+"/v1/workshop",{method:"POST"}),req(origin+"/v1/workshop",{redirect:"follow"})])await assert.rejects(x.transport.request(r));
  assert.equal(x.stats().calls,0);
 }finally{x.transport.dispose();}
});
test("redirects, encodings, duplicate headers, malformed length and oversized or incomplete bodies denied",async()=>{
 const h=["Content-Type","application/json","Cache-Control","no-store"];
 for(const config of [{status:302,headers:[...h,"Location",origin+"/v1/workshop"]},{headers:[...h,"Set-Cookie","x=y"]},{headers:[...h,"Content-Encoding","gzip"]},{headers:[...h,"Cache-Control","no-store"]},{headers:[...h,"Content-Length","3"]},{headers:[...h,"Content-Length","2000001"]},{headers:[...h,"Content-Length","0","Transfer-Encoding","chunked"]},{headers:h,body:"x".repeat(2000001)},{headers:h,status:503,body:"x".repeat(4097)},{complete:false}]){
  const x=fake(config);await assert.rejects(x.transport.request(req()));x.transport.dispose();
 }
 const x=fake({status:404,body:JSON.stringify({error:{code:"SCENARIO_VERSION_NOT_PUBLIC"}})});assert.equal((await x.transport.request(req())).status,404);x.transport.dispose();
});
test("capacity, cancellation, deadline and disposal are fail closed",async()=>{
 const x=fake({stall:true,deadlineMs:30}),a=new AbortController();
 const one=x.transport.request(req(undefined,{signal:a.signal})),two=x.transport.request(req());
 const p=assert.rejects(one),q=assert.rejects(two);
 await assert.rejects(x.transport.request(req()));a.abort();await p;
 // Keep event loop alive for the unref'ed AbortSignal timeout in the fake.
 const keep=setTimeout(()=>{},100);try{await q;}finally{clearTimeout(keep);}
 assert.equal(x.stats().destroyed,2);
 x.transport.dispose();await assert.rejects(x.transport.request(req()));
});
function response(){const r=new EventEmitter();r.setHeader=()=>{};r.status=n=>{r.code=n;return r};r.json=v=>{r.value=v;r.writableEnded=true;return r};return r;}
const review={schema:"erafield-public-catalogue-review/1",origin,reviewedBy:"Synthetic fixture",evidence:"No network approval"};
async function call(g){const r=response();await g({method:"GET",originalUrl:"/v1/workshop",headers:{authorization:"not forwarded",cookie:"not forwarded"}},r);return r;}
test("review without injected transport stays closed even if global fetch exists; both conditions required",async()=>{
 const x=fake();
 assert.equal((await call(createPublicCatalogueGateway({record:review}))).code,503);
 assert.equal((await call(createPublicCatalogueGateway({request:x.transport.request}))).code,503);
 assert.equal(x.stats().calls,0);
 const r=await call(createPublicCatalogueGateway({record:review,request:x.transport.request}));assert.equal(r.code,200);assert.deepEqual(r.value,{schemaVersion:1,items:[]});
 x.transport.dispose();
});
test("startup registration is one-shot and no default transport is created",async()=>{
 const a=await import("./erafieldNativePublicCatalogueTransport.js?absent");
 assert.equal(a.takeNativePublicCatalogueRequest(),null);
 const x=fake();assert.throws(()=>a.registerNativePublicCatalogueTransport(x.transport));
 const b=await import("./erafieldNativePublicCatalogueTransport.js?admitted");
 b.registerNativePublicCatalogueTransport(x.transport);assert.throws(()=>b.registerNativePublicCatalogueTransport(x.transport));assert.equal(b.takeNativePublicCatalogueRequest(),x.transport.request);assert.throws(()=>b.takeNativePublicCatalogueRequest());x.transport.dispose();
});
