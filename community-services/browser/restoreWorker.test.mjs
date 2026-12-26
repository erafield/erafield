import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {Worker} from "node:worker_threads";
import JSZip from "jszip";
import {encodeBrowserBackup} from "../../src/runtime/web/browserBackups.js";
import {inspectPortableSave} from "../validation/zipEnvelope.mjs";

const campaignId = "11111111-2222-4333-8444-555555555555";
const gameVersion = "0.2.3";

function capture() {
  const name = "Synthetic campaign \u00c9";
  const data = {actions:[],advisor:[],chat:[],events:[],game:{round:3},prompts:{},world:{}};
  const scenario = {
    schema:"open-historia-scenario-bundle/2",version:2,mode:"full",scenario:{id:"local-map",name},data,
    assets:{regionsGeojson:{mode:"embedded",fileName:"regions.geojson",data:{
      type:"FeatureCollection",features:[{
        type:"Feature",properties:{id:"test-region"},
        geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}
      }]
    }}}
  };
  const bundle = {
    schema:"open-historia-game-bundle/1",exportedAt:"2026-12-26T00:00:00Z",
    game:{name,accentColor:"",createdAt:"",features:{},description:"",eyebrow:"",
      heroSubtitle:"",heroTitle:"",subtitle:"",updatedAt:""},
    data,scenarioRef:{scenarioId:scenario.scenario.id,scenarioName:name}
  };
  return {bundle,scenario,snapshots:[{id:"checkpoint",round:2,world:{test:"synthetic"}}]};
}

function fixture(t) {
  const worker = new Worker(new URL("./restoreWorker.mjs", import.meta.url));
  t.after(() => worker.terminate());
  return async (id, archive) => {
    const reply = once(worker, "message", {signal:AbortSignal.timeout(5_000)});
    worker.postMessage({id, archive}, [archive]);
    assert.equal(archive.byteLength, 0);
    return (await reply)[0];
  };
}

test("restore worker preserves the exact JSON for lifted and inline region assets", {timeout:10_000}, async t => {
  const restore = fixture(t);
  const save = capture();
  const lifted = await encodeBrowserBackup(save, campaignId, null, gameVersion);
  const zip = await JSZip.loadAsync(lifted);
  zip.remove("assets/regions.geojson");
  zip.file("scenario.json", JSON.stringify(save.scenario));
  const inline = await zip.generateAsync({type:"uint8array",compression:"STORE"});
  for (const [id, bytes] of [lifted, inline].entries()) {
    const {manifest,bundle,scenario,snapshots} = await inspectPortableSave(bytes);
    const expected = JSON.stringify({phase:"downloaded",value:{manifest,bundle,scenario,snapshots}});
    const reply = await restore(id, bytes.slice().buffer);
    assert.deepEqual(Object.keys(reply).sort(), ["body", "id"]);
    assert.equal(reply.id, id);
    assert.ok(reply.body instanceof ArrayBuffer);
    assert.deepEqual(Buffer.from(reply.body), Buffer.from(expected));
    assert.deepEqual(JSON.parse(expected).value.scenario.assets.regionsGeojson.data,
      save.scenario.assets.regionsGeojson.data);
  }
});

test("restore worker hides archive errors and stays available for the next job", {timeout:10_000}, async t => {
  const restore = fixture(t);
  const save = capture();
  const valid = await encodeBrowserBackup(save, campaignId, null, gameVersion);
  const zip = await JSZip.loadAsync(valid);
  save.bundle.data.world.apiKey = "synthetic-field-test";
  zip.file("game.json", JSON.stringify(save.bundle));
  const forbidden = await zip.generateAsync({type:"arraybuffer"});
  assert.deepEqual(await restore(1, new TextEncoder().encode("not a ZIP").buffer), {id:1,error:true});
  assert.deepEqual(await restore(2, forbidden), {id:2,error:true});
  assert.deepEqual(await restore("invalid", valid.slice().buffer), {id:null,error:true});
  const reply = await restore(3, valid.slice().buffer);
  assert.equal(reply.id, 3);
  assert.ok(reply.body instanceof ArrayBuffer);
});
