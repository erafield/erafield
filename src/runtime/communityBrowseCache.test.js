import test from "node:test";
import assert from "node:assert/strict";
import {createCommunityBrowseCache} from "./communityBrowseCache.js";
import {createPublicCatalogueController} from "./erafieldPublicCatalogue.js";
import {createErafieldAccountController} from "./erafieldAccountController.js";
import {registerNativeWorkshopPresentation} from "./erafieldNativeWorkshopPresentation.js";
import {randomUUID} from "node:crypto";

const origin="http://127.0.0.1:4180";
const ok=()=>Response.json({schemaVersion:1,items:[]},{headers:{"Cache-Control":"no-store"}});
test("Featured, Browse and reopening Community use one list and one shelf until refresh or expiry",async()=>{
 let time=0;
 const browseCache=createCommunityBrowseCache({now:()=>time}),urls=[];
 const open=async(showFeatured=true,refresh=false)=>{
  const controller=createPublicCatalogueController({origin,desktop:true,editorial:true,showFeatured,browseCache,
   request:async req=>{urls.push(req.url);return ok();}});
  const r=await controller.search(undefined,{refresh});
  assert.equal(r.phase,"ready");
  assert.equal(r.featuredError,false);
  controller.dispose();
 };
 await open();
 for(let i=0;i<10;i++){await open(false);await open();}
 assert.deepEqual(urls,[origin+"/v1/workshop?q=&sort=new&limit=24&editorial=1",origin+"/v1/workshop/featured?editorial=1"]);
 await open(true,true);assert.equal(urls.length,4);
 time+=60001;await open();assert.equal(urls.length,6);
 browseCache.clear();await open();assert.equal(urls.length,8);
});
test("overlapping readers, abort, failed reads and invalidation never revive a stale listing",async()=>{
 const cache=createCommunityBrowseCache(),a=new AbortController(),b=new AbortController();
 let finish,calls=0;
 const load=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
 const one=cache.read("list",a.signal,load);
 a.abort();const two=cache.read("list",b.signal,load);
 await assert.rejects(one);assert.equal(calls,1);
 cache.clear();await cache.read("list",b.signal,async()=>2);
 finish(1);assert.equal(await two,1);assert.equal(await cache.read("list",b.signal,load),2);
 await assert.rejects(cache.read("list",b.signal,async()=>{throw Error("offline");},{refresh:true}));
 assert.equal(await cache.read("list",b.signal,async()=>3),3);
});
test("detail reads are reused only by the same account, never for writes, access checks or explicit refresh",async t=>{
 let value=0;
 const controller=createErafieldAccountController({sessionClient:{verify:async()=>({phase:"verified",account:{
  accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:true}}),invalidate(){}},subscribeSessionChange:()=>()=>{}});
 await controller.verify();
 const serve=async()=>({phase:"accepted",value:{count:++value}});
 const api=registerNativeWorkshopPresentation({controller,desktop:true,currentOrigin:origin,workshop:{action:serve,reviews:serve}});
 t.after(()=>{api.dispose();controller.dispose();});
 const target={scenarioId:randomUUID(),versionId:randomUUID()};
 const activity=()=>api.action({operation:"state",...target},true);
 const read=async()=>{await activity();await api.reviews(target,true);await api.action({operation:"ownReview",scenarioId:target.scenarioId},true);};
 await read();await read();assert.equal(value,3);
 await api.action({operation:"state",...target});assert.equal(value,4);
 await api.community({operation:"self"});await api.community({operation:"self"});assert.equal(value,6);
 await api.action({operation:"rate",...target,stars:4});await read();assert.equal(value,10);
 await controller.verify();await read();assert.equal(value,13);
});
test("a slow initial activity read yields to a Staff request without another busy result",async t=>{
 let finish;
 const controller=createErafieldAccountController({sessionClient:{verify:async()=>({phase:"verified",account:{
  accountId:randomUUID(),emailVerified:true,profileComplete:true,mfaSatisfied:true}}),invalidate(){}},subscribeSessionChange:()=>()=>{}});
 await controller.verify();
 const action=async input=>{
  if(input.operation==="state")await new Promise(resolve=>{finish=resolve;});
  return {phase:"accepted",value:{operation:input.operation}};
 };
 const api=registerNativeWorkshopPresentation({controller,desktop:true,currentOrigin:origin,workshop:{action,reviews:action}});
 t.after(()=>{api.dispose();controller.dispose();});
 const active=api.action({operation:"state"}),staff=api.community({operation:"self"});
 await new Promise(resolve=>setTimeout(resolve,5100));
 finish();await active;
 assert.equal((await staff).ok,true);
});
