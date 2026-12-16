import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createXYZ } from "ol/tilegrid.js";
import { fromLonLat } from "ol/proj.js";
import { colorEditorRelief, editorReliefReader, EDITOR_RELIEF_MAX_ZOOM } from "./editorRelief.js";
import { readBackgroundPixels } from "./backgroundPixels.js";

const tile = (metres) => {
  const pixels = new Uint8ClampedArray(256 * 256 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const encoded = metres((i / 4) % 256) + 32768;
    pixels.set([encoded >> 8, encoded & 255, 0, 255], i);
  }
  return pixels;
};

test("the desktop editor and Fit use the same local level-6 relief, with a bundled fallback", () => {
  const map = readFileSync(new URL("./OlMap.jsx", import.meta.url), "utf8");
  assert.match(map, /if \(useOfflineRelief\)[\s\S]*if \(PRIVATE_DESKTOP_BUILD\)[\s\S]*editorReliefReader\(getPmtilesArchive\(editorReliefUrl\(\)\), basemap\)/);
  assert.match(map, /maxZoom = EDITOR_RELIEF_MAX_ZOOM;[\s\S]*new DataTileSource\(\{[\s\S]*tileSize: 256, maxZoom,[\s\S]*await loadTile\(z, x, y, options\)/);
  assert.match(map, /fitBackgroundsRef.current.tiles = \{ kind: "tiles", maxZoom, loadTile \}/);
  assert.match(map, /!options.signal.aborted[\s\S]*baseLayerRef.current === base[\s\S]*tiles = fallback;\s*base.setSource\(bundled\(\)\)/);
  const grid = createXYZ({ maxZoom: EDITOR_RELIEF_MAX_ZOOM });
  const point = fromLonLat([-63.57, 44.65]);
  const view = createXYZ({ maxZoom: 24 });
  for (const zoom of [6, 7, 8]) {
    const level = grid.getZForResolution(view.getResolution(zoom));
    assert.deepEqual(grid.getTileCoordForCoordAndZ(point, level), [6, 20, 23]);
    assert.equal(grid.getResolution(level) / view.getResolution(zoom), 2 ** (zoom - 6));
  }
});

test("whole-metre Terrarium decoding separates coast, depth and land without changing alpha", () => {
  for (const [height, rgb] of [[-11000, [22, 45, 62]], [-1, [91, 124, 136]], [0, [115, 121, 117]], [8800, [215, 222, 219]]]) {
    const pixels = tile(() => height);
    colorEditorRelief(pixels, "ocean", 6);
    assert.deepEqual([...pixels.slice(0, 4)], [...rgb, 255]);
    assert.deepEqual([...pixels.slice(-4)], [...rgb, 255]);
  }
  for (const [id, rgb] of [["midnight-terrain", [32, 34, 35]], ["ocean-dark", [67, 76, 65]]]) {
    const pixels = tile(() => 0);
    colorEditorRelief(pixels, id, 6);
    assert.deepEqual([...pixels.slice(0, 3)], rgb);
  }
});

test("shading follows terrain slope without wrapping across tile rows", () => {
  const left = tile(x => x * 100);
  const right = tile(x => (255 - x) * 100);
  colorEditorRelief(left, "ocean", 6);
  colorEditorRelief(right, "ocean", 6);
  assert.ok(left[0] > right[255 * 4]);
  assert.equal(left[0], left[256 * 4]);
  assert.equal(right[255 * 4], right.at(-4));
});

test("missing and cancelled archive reads cannot produce a fake tile", async () => {
  const calls = [];
  const read = editorReliefReader({ getZxy: async (...args) => { calls.push(args); } }, "ocean");
  await assert.rejects(read(6, 20, 23), /Missing editor relief tile/);
  const signal = AbortSignal.abort();
  await assert.rejects(read(6, 20, 23, { signal }), { name: "AbortError" });
  assert.deepEqual(calls, [[6, 20, 23, undefined], [6, 20, 23, signal]]);
});

test("Fit samples decoded relief in XYZ order and rejects holes in the mosaic", async t => {
  const drawn = [];
  const context = { drawImage: (...args) => drawn.push(args), getImageData: () => ({ data: [] }) };
  const old = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  t.after(() => { if (old) globalThis.document = old; else delete globalThis.document; });
  const [x, y] = fromLonLat([-63.57, 44.65]);
  const extent = [x - 4000, y - 4000, x + 4000, y + 4000];
  const bg = { kind: "tiles", maxZoom: 6, loadTile: async (z, col, row) => [z, col, row] };
  const { width, height } = await readBackgroundPixels(bg, extent);
  assert.deepEqual([width, height], [512, 512]);
  assert.equal(drawn.length, 4);
  assert.ok(drawn.some(([[z, col, row]]) => z === 6 && col === 20 && row === 23));
  await assert.rejects(readBackgroundPixels({ ...bg, loadTile: async () => { throw Error("missing"); } }, extent), { code: "unreadable" });
});
