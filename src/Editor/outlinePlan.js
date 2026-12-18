import GeoJSON from "ol/format/GeoJSON.js";
import Polygon from "ol/geom/Polygon.js";
import MultiPolygon from "ol/geom/MultiPolygon.js";
import { reduceCoverage } from "./reduceCoverage.js";
import { EDITOR_REGION_GEOJSON_OPTIONS } from "./editorZoomPrecision.js";

const count = shape => shape.reduce((sum, poly) => sum + poly.reduce((n, ring) => n + ring.length - 1, 0), 0);
const format = new GeoJSON();
export const asGeometry = (type, shape) => type === "Polygon" ? new Polygon(shape[0]) : new MultiPolygon(shape);
const bytes = (type, shape) => format.writeGeometry(asGeometry(type, shape), EDITOR_REGION_GEOJSON_OPTIONS).length;

// Choose a conservative tolerance from the selected outlines themselves.
// Sampling stays bounded when the selection is the entire map.
const adaptive = (shapes, movable, total) => {
  const lengths = [];
  const step = Math.max(1, Math.ceil(total / 20000));
  let n = 0;
  shapes.forEach((shape, i) => {
    if (!movable[i]) return;
    for (const poly of shape) for (const ring of poly) for (let j = 1; j < ring.length; j++) {
      if (n++ % step) continue;
      const [x, y] = ring[j - 1], [u, v] = ring[j];
      lengths.push(Math.hypot(x - u, y - v) / Math.cosh((y + v) / 12756274));
    }
  });
  lengths.sort((a, b) => a - b);
  return Math.max(1, Math.min(2000, Math.round((lengths[Math.floor(lengths.length / 2)] || 0) / 4)));
};

export function planOutlines({ shapes, types, movable, owners, mode, tolerance, lockBorders }) {
  if (!["lossless", "adaptive", "custom"].includes(mode) ||
      (mode === "custom" && (!Number.isFinite(tolerance) || tolerance < 1 || tolerance > 2000))) {
    throw new Error("Choose a tolerance between 1 and 2,000 metres.");
  }
  const sizes = shapes.map(count);
  const total = sizes.reduce((n, size, i) => n + (movable[i] ? size : 0), 0);
  const meters = mode === "adaptive" ? adaptive(shapes, movable, total) : mode === "custom" ? tolerance : 0;
  const { output, maxShift, protectedPoints } = reduceCoverage(shapes, { movable, owners, meters, lockBorders });
  const changes = [];
  let before = 0, after = 0, beforeBytes = 0, afterBytes = 0, neighbours = 0;
  output.forEach((shape, i) => {
    const next = count(shape);
    if (next !== sizes[i]) {
      changes.push({ index: i, shape });
      if (!movable[i]) neighbours++;
    } else if (!movable[i]) return;
    before += sizes[i];
    after += next;
    const size = bytes(types[i], shapes[i]);
    beforeBytes += size;
    afterBytes += next === sizes[i] ? size : bytes(types[i], shape);
  });
  return { changes, stats: { before, after, beforeBytes, afterBytes, neighbours, meters, maxShift, protectedPoints } };
}
