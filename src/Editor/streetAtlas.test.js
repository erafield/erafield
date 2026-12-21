import test from "node:test";
import assert from "node:assert/strict";
import { get as projection } from "ol/proj.js";
import { collectStreets, streetKeys, streetGrid, streetTile, streetVersion } from "./streetAtlas.js";
import { openStreetArchive } from "./localStreetArchive.js";
import { streamPalette } from "../Game/Map/streamPalettes.js";
import { mountStreetLayer, streetPaint } from "./streetLayer.js";
import { currentAtlasMetadata, scenarioAtlas, scenarioAppearance } from "../runtime/scenarioAtlases.js";
import { ESRI_BASEMAPS } from "../runtime/assets.js";
import { scenarioMaps } from "./scenarioMaps.js";

const version = "20261221_110000_pt";
test("imported built-ins use only current styles without enabling streaming or changing custom maps", () => {
  const legacy = { basemap:"streets", allowedBasemaps:ESRI_BASEMAPS.map(row=>row.id) };
  const migrated = currentAtlasMetadata(legacy);
  const rows = scenarioMaps(migrated);
  assert.equal(rows[0].builtinId,"ef-streets");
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

test("both street references paint levels 1 through 6 at street scale and skip maritime boundaries", () => {
  for (const id of ["streets", "streets-dark"]) {
    const palette = streamPalette(id);
    const paint = streetPaint(palette);
    const edge = (admin_level, maritime = 0) => ({ get: name => ({ layer: "boundary", admin_level, maritime })[name] });
    for (let i = 1; i <= 6; i++) {
      assert.equal(paint(edge(String(i)), 1).getStroke().getColor(), palette.border);
      assert.equal(paint(edge(i, 1), 1), undefined);
    }
    assert.equal(paint(edge(7), 1), undefined);
    assert.equal(paint(edge(6), streetGrid.getResolution(2)), undefined);
  }
});

// One uncompressed z0 entry with a synthetic payload, no downloaded data.
function localFile(ids, type = 1) {
  const header = new Uint8Array(127);
  header.set(new TextEncoder().encode("PMTiles"));
  header[7] = 3;
  const dir = new Uint8Array([1, 0, 1, 2, 1]);
  const metadata = new TextEncoder().encode(JSON.stringify({ vector_layers: ids.map(id => ({ id })) }));
  const start = header.length + dir.length;
  const view = new DataView(header.buffer);
  [127, dir.length, start, metadata.length, start + metadata.length, 0, start + metadata.length, 2, 1, 1, 1]
    .forEach((value, i) => view.setUint32(8 + i * 8, value, true));
  header.set([1, 1, 1, type], 96);
  return new File([header, dir, metadata, new Uint8Array([26, 0])], "world.pmtiles");
}

test("local street archives need both schema layers, read on demand and never use the network", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; throw Error("offline"); });
  const ids = ["transportation", "boundary"];
  await assert.rejects(openStreetArchive("https://example.invalid"));
  await assert.rejects(openStreetArchive(localFile(ids, 2)));
  await assert.rejects(openStreetArchive(localFile(["transportation"])));
  const archive = await openStreetArchive(localFile(ids));
  const job = new AbortController();
  assert.deepEqual([...new Uint8Array(await archive.read("0/0/0", job.signal))], [26, 0]);
  assert.equal(await archive.read("1/0/0", job.signal), undefined);
  job.abort();
  await assert.rejects(archive.read("0/0/0", job.signal), { name: "AbortError" });
  assert.equal(calls, 0);
});
