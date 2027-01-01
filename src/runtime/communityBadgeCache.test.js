import assert from "node:assert/strict";
import test from "node:test";
import {makeBadgeCache} from "./communityBadgeCache.js";
import {getCommunitySelf} from "./staffSetupPrompt.js";

test("badge capable self read gracefully negotiates older services without replaying failures",async () => {
  const calls = [];
  const legacy = async payload => {
    calls.push(payload);
    return payload.badgeCatalog ? {ok:false,code:"INVALID_BODY"} : {ok:true,value:{staffSetup:true}};
  };
  assert.deepEqual((await getCommunitySelf(legacy,true)).value,{staffSetup:true});
  assert.deepEqual(calls,[
    {operation:"self",staffSetup:true,badgeCatalog:true},
    {operation:"self",staffSetup:true}
  ]);
  let attempts = 0;
  const refused = await getCommunitySelf(async () => {attempts++;return {ok:false,code:"SESSION_INVALID"};},true);
  assert.equal(attempts,1);
  assert.equal(refused.code,"SESSION_INVALID");
});

test("revision changes refresh the public catalogue and concurrent cards share one read",async () => {
  let count = 0;
  const cache = makeBadgeCache();
  const call = async payload => {
    assert.deepEqual(payload,{operation:"badgeCatalog",manage:false});
    return {ok:true,value:{revision:String(++count),items:[{name:"Name "+count}]}};
  };
  const views = await Promise.all(Array.from({length:100},() => cache.catalog(call,"1")));
  assert.equal(views.length,100);
  assert.equal((await cache.catalog(call,"1")).value[0].name,"Name 1");
  assert.equal((await cache.catalog(call,"2")).value[0].name,"Name 2");
  assert.equal(count,2);
  assert.equal((await cache.catalog(async () => ({ok:false,code:"busy"}),"3")).ok,false);
  assert.equal((await cache.catalog(call,"3")).ok,true);
});

test("immutable art is reused, serialized, tolerant of storage failures and never a remote URL",async () => {
  const png = "iVBORw0KGgoAAAA=";
  const saved = new Map();
  let requests = 0, active = 0;
  const call = async ({operation}) => {
    assert.equal(operation,"badgeArt");
    requests++;
    assert.equal(active++,0);
    await new Promise(resolve => setTimeout(resolve,2));
    active--;
    return {ok:true,value:{image:png}};
  };
  const cache = makeBadgeCache(id => saved.get(id),(id,image) => saved.set(id,image));
  await Promise.all(["a","a","b","a"].map(id => cache.image(call,id)));
  assert.equal(await cache.image(call,"a"),png);
  assert.equal(await makeBadgeCache(id => saved.get(id)).image(call,"a"),png);
  assert.equal(requests,2);
  const unavailable = () => {throw Error("blocked");};
  const empty = makeBadgeCache(unavailable,unavailable);
  assert.equal(await empty.image(async () => ({ok:true,value:{image:"https://invalid.invalid/"}}),"c"),null);
  assert.equal(await empty.image(call,"c"),png);
  assert.equal(requests,3);
  const blocked = makeBadgeCache(() => new Promise(() => {}),unavailable);
  assert.equal(await blocked.image(call,"d"),png);
  assert.equal(requests,4);
});
