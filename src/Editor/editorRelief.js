// The desktop editor uses the same local ETOPO 2022 archive as gameplay.
// This is a visual tracing aid. It never supplies region identities or geometry.
import { PHYSICAL_ATLAS_STYLES } from "../Game/Map/physicalAtlas.js";
import { scenarioAtlas } from "../runtime/scenarioAtlases.js";
import { mapArchiveUrl } from "../runtime/worldFiles.js";

export const EDITOR_RELIEF_MAX_ZOOM = 6;
export const EDITOR_RELIEF_CREDIT = "NOAA NCEI ETOPO 2022 (CC0-1.0)";
const SIZE = 256;

// The archive generator writes whole metres in Terrarium R/G, blue always 0.
// Interpolate once per elevation instead of per pixel. Separate ramps keep the
// coast distinct even where the land and seafloor are both close to sea level.
function buildColors(atlas) {
  const colors = new Uint8ClampedArray(65536 * 3);
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  for (const stops of [atlas.water, atlas.land]) {
    const ramp = stops.map(([h, color]) => [h, rgb(color)]);
    let j = 1;
    const water = stops === atlas.water;
    for (let h = water ? -32768 : 0; h < (water ? 0 : 32768); h++) {
      while (j < ramp.length - 1 && h > ramp[j][0]) j++;
      const [a, low] = ramp[j - 1], [b, high] = ramp[j];
      const t = Math.max(0, Math.min(1, (h - a) / (b - a)));
      for (let c = 0; c < 3; c++) colors[(h + 32768) * 3 + c] = low[c] + t * (high[c] - low[c]);
    }
  }
  return colors;
}

const palettes = new Map();
export function colorEditorRelief(pixels, basemap, z) {
  const authored = scenarioAtlas(basemap);
  const legacy = basemap === "midnight-terrain" || basemap === "ocean-dark" ? basemap : "slate-atlas";
  const id = authored && PHYSICAL_ATLAS_STYLES.some(style => style.id === authored.style.id) ? authored.style.id : legacy;
  if (!palettes.has(id)) palettes.set(id, buildColors(PHYSICAL_ATLAS_STYLES.find(a => a.id === id)));
  const colors = palettes.get(id);
  const heights = new Uint16Array(SIZE * SIZE);
  for (let i = 0; i < heights.length; i++) heights[i] = pixels[4 * i] * 256 + pixels[4 * i + 1];

  // Light from the northwest. Use a one-sided slope at tile edges and
  // attenuate at low zoom, where a pixel spans much more ground.
  const scale = 0.1 * 2 ** (z - EDITOR_RELIEF_MAX_ZOOM);
  for (let i = 0; i < heights.length; i++) {
    const x = i % SIZE;
    const west = x ? i - 1 : i, east = x < SIZE - 1 ? i + 1 : i;
    const north = i >= SIZE ? i - SIZE : i, south = i < heights.length - SIZE ? i + SIZE : i;
    const dx = (heights[east] - heights[west]) / (east - west);
    const dy = (heights[south] - heights[north]) * SIZE / (south - north);
    const slope = (dx + dy) * scale;
    const shade = slope / (1 + Math.abs(slope) / 24);
    const offset = heights[i] * 3;
    for (let c = 0; c < 3; c++) pixels[4 * i + c] = colors[offset + c] + shade;
  }
}

export function editorReliefReader(archive, basemap) {
  return async (z, x, y, { signal } = {}) => {
    const tile = await archive.getZxy(z, x, y, signal);
    signal?.throwIfAborted();
    if (!tile) throw new Error("Missing editor relief tile");
    const bitmap = await createImageBitmap(new Blob([tile.data], { type: "image/png" }), { colorSpaceConversion: "none" });
    try {
      signal?.throwIfAborted();
      if (bitmap.width !== SIZE || bitmap.height !== SIZE) throw new Error("Unexpected editor relief tile size");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = SIZE;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const image = ctx.getImageData(0, 0, SIZE, SIZE);
      colorEditorRelief(image.data, basemap, z);
      ctx.putImageData(image, 0, 0);
      return canvas;
    } finally {
      bitmap.close();
    }
  };
}

export const editorReliefUrl = () => new URL(mapArchiveUrl("physical-relief"), window.location.href).href;
