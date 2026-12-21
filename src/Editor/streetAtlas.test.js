import test from "node:test";
import assert from "node:assert/strict";
import { get as projection } from "ol/proj.js";
import { collectStreets, streetKeys, streetGrid, streetTile, streetVersion } from "./streetAtlas.js";
import { mountStreetLayer } from "./streetLayer.js";
import { currentAtlasMetadata, scenarioAtlas, scenarioAppearance } from "../runtime/scenarioAtlases.js";
import { ESRI_BASEMAPS } from "../runtime/assets.js";
import { scenarioMaps } from "./scenarioMaps.js";

const version = "20261221_110000_pt";
test("imported built-ins use only current styles without enabling streaming or changing custom maps", () => {
  const legacy = { basemap:"streets", allowedBasemaps:ESRI_BASEMAPS.map(row=>row.id) };
  const migrated = currentAtlasMetadata(legacy);
  const rows = scenarioMaps(migrated);
  assert.equal(rows[0].builtinId,"ef-liberty");
  assert.ok(rows.every(row=>scenarioAtlas(row.builtinId)));
  assert.equal(new Set(rows.map(row=>row.builtinId)).size,rows.length);
  assert.equal(scenarioAppearance(migrated.basemap,"","").stream,"");
  assert.deepEqual(currentAtlasMetadata(migrated),migrated);
  assert.equal(legacy.basemap,"streets");
  const own = { customBackground:{kind:"image"}, allowedBasemaps:null, ownBasemaps:[{id:"mine"}] };
  assert.deepEqual(currentAtlasMetadata(own),{...own,basemap:undefined,allowedBasemaps:[]});
  assert.ok(scenarioMaps(currentAtlasMetadata({...legacy,allowedBasemaps:null})).every(row=>scenarioAtlas(row.builtinId)));
});

test("street downloads fit a bounded view, wrap at the dateline and stop on failure", async () => {
  const keys = streetKeys([20037400,-1000,20037600,1000],streetGrid.getResolution(10));
  assert.ok(keys.includes("10/1023/511") && keys.includes("10/0/511"));
  assert.equal(keys.length,new Set(keys).size);
  assert.throws(()=>streetKeys([-2e7,-2e7,2e7,2e7],1),/too large/);
  const job = new AbortController();
  const ok = await collectStreets(keys,version,job.signal,async()=>new ArrayBuffer(3));
  assert.deepEqual([...ok.tiles.keys()],keys);
  await assert.rejects(collectStreets(keys,version,job.signal,async()=>({byteLength:67108865})),/large/);
  await assert.rejects(collectStreets(keys,version,job.signal,async()=>{throw Error("offline");}),/offline/);
  job.abort();
  await assert.rejects(collectStreets(keys,version,job.signal),{name:"AbortError"});
});

test("OpenLayers obtains vector tiles only via the desktop gateway and detaches on toggle", async t => {
  const calls = [];
  t.mock.method(globalThis,"fetch",async (path,options)=>{
    calls.push(path);
    assert.equal(options.headers["X-erafield-map"],"stream");
    assert.equal(options.mode,"same-origin");
    return path.endsWith("liberty") ? Response.json({version}) : new Response(new Uint8Array());
  });
  const signal = new AbortController().signal;
  await assert.rejects(streetTile("../", "1/0/0",signal));
  assert.equal(calls.length,0);
  assert.equal(await streetVersion(signal),version);
  let layer;
  const reports = [];
  const remove = mountStreetLayer({addLayer(value){layer=value;},removeLayer(value){assert.equal(value,layer);layer=null;}},false,msg=>reports.push(msg));
  await new Promise(resolve=>setImmediate(resolve));
  const source = layer.getSource();
  const tile = source.getTile(1,0,0,1,projection("EPSG:3857"));
  tile.load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(calls.includes("/api/erafield/atlas/tile/"+version+"/1/0/0.pbf"),calls.join(","));
  assert.equal(reports.at(-1),"Live streets");
  remove();
  assert.equal(layer,null);
});
