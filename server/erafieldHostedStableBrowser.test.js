import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {test} from "node:test";

import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import {playPolicy} from "../scripts/erafield-play-gate.mjs";
import {stableRendererHtml} from "../scripts/erafield-web-preview.mjs";
import {browserDelivery} from "../scripts/stable/browser.mjs";

const expected={gameVersion:"1.0.0",channel:"stable",sourceCommit:"f".repeat(40)};
const build="1798415480193",origin="https://erafield.net";
function fixture(t){
  const site=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-browser-")));
  t.after(()=>fs.rmSync(site,{recursive:true,force:true}));
  fs.mkdirSync(path.join(site,"play/assets"),{recursive:true});
  const put=(name,data)=>fs.writeFileSync(path.join(site,name),data);
  const marker={schemaVersion:1,...expected,build,platform:"web",stage:"stable",sourceState:"clean",baseCommit:expected.sourceCommit};
  const page=stampPrivateRendererHtml("<html><head></head><body></body></html>","web","1.0.0","stable");
  const html=stableRendererHtml(page,playPolicy("restricted"),expected.sourceCommit);
  put("index.html",'<a href="https://github.com/erafield/erafield">Source</a>');
  put("play/index.html",html);
  put("play/assets/erafield-build.json",JSON.stringify(marker));
  put("play/assets/regions.pmtiles",Buffer.alloc(17342,123));
  return {site,put,html};
}

test("offline delivery exercises protected and public play with the real gate and isolated gateway",async t=>{
  const {site}=fixture(t);
  const {send,services,id}=await browserDelivery(site,expected,build);
  assert.equal(id.build,build);
  assert.equal(services.size,0);
  const map=origin+"/play/assets/regions.pmtiles";
  const tail=await send(map,{headers:{Range:"bytes=17340-"}});
  assert.equal(tail.status,206);
  assert.equal(tail.headers.get("content-range"),"bytes 17340-17341/17342");
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()),Buffer.alloc(2,123));
  assert.equal((await send(map,{headers:{Range:"bytes=40000-40001"}})).status,416);
  assert.throws(()=>send("https://example.com/play/"));
  await assert.rejects(send(origin+"/play/..%2f..%2fpackage.json"));
  const catalogue=await send(origin+"/v1/workshop/featured");
  assert.deepEqual(await catalogue.json(),{schemaVersion:1,items:[]});
  assert(services.has("/v1/workshop/featured"));
});

test("browser gate rejects wrong web build, stale source link, permissive policy and missing range",async t=>{
  const {site,put,html}=fixture(t);
  await assert.rejects(browserDelivery(site,expected,"1798415480194"));
  put("play/index.html",html.replace(expected.sourceCommit,"d".repeat(40)));
  await assert.rejects(browserDelivery(site,expected,build),/source link/);
  put("play/index.html",html.replace(playPolicy("restricted"),playPolicy("direct")));
  await assert.rejects(browserDelivery(site,expected,build),/restricted providers/);
  put("play/index.html",html);
  put("play/assets/regions.pmtiles","small");
  await assert.rejects(browserDelivery(site,expected,build),/map prefix/);
});
