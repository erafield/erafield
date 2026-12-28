import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import JSZip from "jszip";
import {inspectPortableUpload,withVerifiedUpload} from "../validation/portableUpload.mjs";
import {inspectPortableSave} from "../validation/zipEnvelope.mjs";
import {encodeBrowserBackup} from "../../src/runtime/web/browserBackups.js";

const gameVersion = "0.2.3";
const campaignId = "16fc7065-050e-4e51-94a9-51cfe46db401";
const gameDate = "1912-01-02";
const scenarioName = "Synthetic scenario";
const timeLimit = {timeout:15_000};

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise,resolve};
}

async function backup(name) {
  const data = {actions:[],advisor:[],chat:[],events:[],game:{gameDate,round:3},prompts:{},world:{}};
  const scenario = {schema:"open-historia-scenario-bundle/2",version:2,mode:"full",
    scenario:{id:"synthetic-map",name:scenarioName},data,assets:{}};
  const bundle = {schema:"open-historia-game-bundle/1",exportedAt:"2026-12-26T00:00:00Z",
    game:{name,accentColor:"",createdAt:"",features:{},description:"",eyebrow:"",
      heroSubtitle:"",heroTitle:"",subtitle:"",updatedAt:""},
    data,scenarioRef:{scenarioId:scenario.scenario.id,scenarioName}};
  return Buffer.from(await encodeBrowserBackup({bundle,scenario,snapshots:[]}, campaignId, null, gameVersion));
}

test("portable upload preflight returns the original parser's receipt without save contents", timeLimit, async () => {
  const archive = await backup("Synthetic campaign");
  const {manifest,presentation,sha256,bytes} = await inspectPortableSave(archive);
  const marker = {};
  assert.equal(await withVerifiedUpload(archive, new AbortController().signal, async () => {
    const verified = await inspectPortableUpload(Buffer.from(archive));
    assert.deepEqual(verified, {manifest,presentation,sha256,bytes});
    assert.deepEqual(verified.manifest, {schema:"erafield-portable-save/1",campaignId,
      baseRevisionId:null,gameVersion});
    assert.deepEqual(verified.presentation, {name:"Synthetic campaign",scenarioName,gameDate,round:3});
    assert.equal(verified.sha256, createHash("sha256").update(archive).digest("hex"));
    assert.equal(verified.bytes, archive.length);
    return marker;
  }), marker);
});

test("malformed portable uploads never enter the operation", timeLimit, async () => {
  const zip = await JSZip.loadAsync(await backup("Invalid field"));
  zip.file("snapshots.json", JSON.stringify([{accessToken:"synthetic rejected field"}]));
  const invalid = await zip.generateAsync({type:"nodebuffer"});
  for (const archive of [Buffer.from("not a ZIP"), invalid]) {
    let entered = false;
    await assert.rejects(withVerifiedUpload(archive, new AbortController().signal, () => { entered = true; }));
    assert.equal(entered, false);
  }
});

test("concurrent upload scopes verify their own bytes and reject changed bytes", timeLimit, async () => {
  const [first,second] = await Promise.all([backup("A"),backup("B")]);
  assert.equal(first.length, second.length);
  const bothEntered = latch();
  let active = 0;
  const verify = (archive, other, name) => withVerifiedUpload(archive, new AbortController().signal, async () => {
    if (++active === 2) bothEntered.resolve();
    await bothEntered.promise;
    assert.equal((await inspectPortableUpload(archive)).presentation.name, name);
    await assert.rejects(inspectPortableUpload(other));
    const mutated = Buffer.from(archive);
    mutated[0] ^= 1;
    await assert.rejects(inspectPortableUpload(mutated));
    assert.equal((await inspectPortableUpload(archive)).presentation.name, name);
  });
  await Promise.all([verify(first, second, "A"),verify(second, first, "B")]);
});

test("deferred work cannot reuse an expired upload scope", timeLimit, async () => {
  const [first,second] = await Promise.all([backup("Original"),backup("Deferred")]);
  const release = latch();
  let deferred;
  await withVerifiedUpload(first, new AbortController().signal, async () => {
    await assert.rejects(inspectPortableUpload(second));
    deferred = release.promise.then(() => inspectPortableUpload(second));
  });
  release.resolve();
  assert.equal((await deferred).presentation.name, "Deferred");
});

test("aborting upload verification prevents the operation and leaves later verification usable", timeLimit, async () => {
  const archive = await backup("Synthetic cancellation");
  const abort = new AbortController();
  let entered = false;
  const operation = () => { entered = true; };
  const pending = withVerifiedUpload(archive, abort.signal, operation);
  abort.abort();
  await assert.rejects(pending);
  await assert.rejects(withVerifiedUpload(archive, abort.signal, operation));
  assert.equal(entered, false);
  const active = new AbortController();
  await withVerifiedUpload(archive, active.signal, async () => {
    assert.equal((await inspectPortableUpload(archive)).presentation.name, "Synthetic cancellation");
    active.abort();
    await assert.rejects(inspectPortableUpload(archive), {name:"AbortError"});
  });
  assert.equal(await withVerifiedUpload(archive, new AbortController().signal, () => "complete"), "complete");
});
