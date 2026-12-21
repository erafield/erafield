// A downloaded reference is local editor data, never scenario content.
import { createXYZ } from "ol/tilegrid.js";
import { request } from "../runtime/atlasRequest.js";

const versionPattern = /^[0-9]{8}_[0-9]{6}_pt$/;
const maxBytes = 64 * 1024 * 1024;
export const streetGrid = createXYZ({ tileSize: 512, maxZoom: 14 });
const providerCredit = '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · ';
export const dataCredit = '<a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>';

export const credit = providerCredit + dataCredit;

export async function streetVersion(signal) {
  const { version } = await (await request("style/liberty", signal)).json();
  if (!versionPattern.test(version)) throw Error("Invalid atlas revision");
  return version;
}

export async function streetTile(version, key, signal) {
  if (!versionPattern.test(version) || !/^\d{1,2}\/\d{1,5}\/\d{1,5}$/.test(key)) throw Error("Invalid street tile");
  return (await request("tile/" + version + "/" + key + ".pbf", signal)).arrayBuffer();
}

// Only the requested view, plus nearby zoom levels. Never enumerate a planet.
export function streetKeys(extent, resolution) {
  const zoom = streetGrid.getZForResolution(resolution);
  const keys = new Set();
  for (const z of [zoom, zoom-1, zoom-2, zoom+1]) {
    if (z < 0 || z > 14) continue;
    const range = streetGrid.getTileRangeForExtentAndZ(extent, z);
    if (range.getWidth() * range.getHeight() + keys.size > 128) {
      if (z === zoom) throw Error("View too large");
      continue;
    }
    const size = 2 ** z;
    for (let x = range.minX; x <= range.maxX; x++) {
      for (let y = Math.max(0, range.minY); y <= Math.min(size-1, range.maxY); y++) {
        keys.add([z, ((x % size) + size) % size, y].join("/"));
      }
    }
  }
  if (!keys.size) throw Error("No tiles in view");
  return [...keys];
}

export async function collectStreets(keys, version, signal, load = streetTile) {
  const tiles = new Map();
  let bytes = 0;
  if (!keys.length || keys.length > 128) throw Error("Invalid area");
  for (const key of keys) {
    signal.throwIfAborted();
    const tile = await load(version, key, signal);
    bytes += tile.byteLength;
    if (bytes > maxBytes) throw Error("Area too large");
    tiles.set(key, tile);
  }
  signal.throwIfAborted();
  return { tiles, version };
}

// Keep each XYZ once across the whole atlas. A new view refreshes overlapping
// tiles, and never evicts other towns. Bookmarks cost no tile reads.
function putArea(tx, { tiles, view }) {
  const store = tx.objectStore("tiles");
  for (const [key, bytes] of tiles) store.put(bytes, key);
  if (view) tx.objectStore("views").put(view, [...view.center, view.resolution].join("/"));
}

function storage(signal, write, operation) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const open = indexedDB.open("erafield-editor-streets", 2);
    open.onupgradeneeded = event => {
      const db = open.result;
      db.createObjectStore("tiles");
      db.createObjectStore("views");
      if (event.oldVersion === 1) {
        const old = open.transaction.objectStore("areas").get("last");
        old.onsuccess = () => {
          if (old.result) putArea(open.transaction, old.result);
          db.deleteObjectStore("areas");
        };
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      let tx;
      const cancel = () => { try { tx.abort(); } catch { /* already committed */ } };
      const done = () => signal.removeEventListener("abort", cancel);
      try {
        signal.throwIfAborted();
        tx = db.transaction(["tiles", "views"], write ? "readwrite" : "readonly");
        const op = operation(tx);
        signal.addEventListener("abort", cancel, { once: true });
        tx.oncomplete = () => { done(); resolve(op?.result); };
        tx.onabort = () => { done(); reject(tx.error || Error("Cancelled")); };
      } catch (error) {
        if (tx) cancel();
        reject(error);
      } finally { db.close(); }
    };
  });
}

export const streetPack = (area, signal) => storage(signal, true, tx => putArea(tx, area));
export const streetViews = signal => storage(signal, false, tx => tx.objectStore("views").getAll());
export const savedStreetTile = (key, signal) => storage(signal, false, tx => tx.objectStore("tiles").get(key));
export const clearStreets = signal => storage(signal, true, tx => {
  tx.objectStore("tiles").clear();
  tx.objectStore("views").clear();
});
