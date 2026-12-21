// A downloaded reference is local editor data, never scenario content.
import { createXYZ } from "ol/tilegrid.js";
import { request } from "../runtime/atlasRequest.js";

const versionPattern = /^[0-9]{8}_[0-9]{6}_pt$/;
const maxBytes = 64 * 1024 * 1024;
export const streetGrid = createXYZ({ tileSize: 512, maxZoom: 14 });
export const credit = '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>';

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

// Replace the previous complete area in one transaction, after all reads.
export function streetPack(value, signal, viewOnly = false) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("erafield-editor-streets", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("areas");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        signal.throwIfAborted();
        const tx = db.transaction("areas", value ? "readwrite" : "readonly");
        const store = tx.objectStore("areas");
        // The small bookmark avoids loading up to 64 MiB twice to recenter.
        if (value) store.put(value.view || null, "view");
        const op = value ? store.put(value, "last") : store.get(viewOnly ? "view" : "last");
        const cancel = () => { if (op.readyState !== "done") tx.abort(); };
        signal.addEventListener("abort", cancel, { once: true });
        tx.oncomplete = () => { signal.removeEventListener("abort", cancel); resolve(op.result); };
        tx.onabort = () => { signal.removeEventListener("abort", cancel); reject(tx.error || Error("Cancelled")); };
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}
