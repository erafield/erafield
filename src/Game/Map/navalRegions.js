/*! erafield | Regional naval control on the current water chart. AGPL-3.0-or-later. */
import { AIR_TINT } from "../GameUI/warAirMission.js";

// A war can span several oceans. Bound the total number of chart samples
// while giving small campaigns a finer shoreline than the navigation grid.
function footprint(chart, sector, columns, rows) {
  const { west, east, north, south, point } = sector;
  const dx = (east - west) / columns, dy = (north - south) / rows;
  const corner = (x, y) => [west + x * dx, north - y * dy];
  const pixels = new Uint8Array(columns * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const [lng, lat] = corner(x + .5, y + .5);
      if (chart.sea(lng, lat) && chart.holds("water", lng, lat) == null) pixels[y * columns + x] = 1;
    }
  }
  // Ask the chart about each body of water just once. Inland lakes do
  // not acquire the colour of the nearest naval patrol.
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] !== 1) continue;
    const queue = [i];
    const value = chart.joins(point, corner(i % columns + .5, Math.floor(i / columns) + .5)) ? 2 : 0;
    pixels[i] = value;
    function visit(n) {
      if (pixels[n] !== 1) return;
      pixels[n] = value;
      queue.push(n);
    }
    for (let j = 0; j < queue.length; j++) {
      const at = queue[j];
      if (at % columns) visit(at - 1);
      if (at % columns < columns - 1) visit(at + 1);
      visit(at - columns);
      visit(at + columns);
    }
  }

  // Keep the fill in merged runs, with strokes only at the exposed edges.
  const polygons = [], edges = [];
  let previous = new Map();
  for (let y = 0; y < rows; y++) {
    const current = new Map();
    for (let x = 0; x < columns;) {
      const at = y * columns + x;
      if (pixels[at] !== 2) { x++; continue; }
      const left = x;
      while (x < columns && pixels[y * columns + x] === 2) {
        const col = y * columns + x;
        if (pixels[col - columns] !== 2) edges.push([corner(x, y), corner(x + 1, y)]);
        if (pixels[col + columns] !== 2) edges.push([corner(x, y + 1), corner(x + 1, y + 1)]);
        x++;
      }
      const key = left + "/" + x;
      const ring = previous.get(key) || [corner(left, y), corner(x, y), null, null, corner(left, y)];
      ring[2] = corner(x, y + 1);
      ring[3] = corner(left, y + 1);
      if (!previous.has(key)) polygons.push([ring]);
      current.set(key, ring);
      edges.push([corner(left, y), corner(left, y + 1)], [corner(x, y), corner(x, y + 1)]);
    }
    previous = current;
  }
  return { polygons, edges };
}

export function navalFeatures(chart, sectors) {
  const features = [];
  if (!chart || !sectors?.length) return { type: "FeatureCollection", features };
  const n = Math.min(42, Math.max(3, Math.floor(Math.sqrt(85000 / (15 * sectors.length)))));
  for (const sector of sectors) {
    const { polygons, edges } = footprint(chart, sector, n * 5, n * 3);
    if (!polygons.length) continue;
    const props = { colour: AIR_TINT[sector.state], sector: sector.id, control: sector.state };
    features.push({ type: "Feature", properties: { ...props, part: "fill" },
      geometry: { type: "MultiPolygon", coordinates: polygons } });
    features.push({ type: "Feature", properties: { ...props, part: "edge" },
      geometry: { type: "MultiLineString", coordinates: edges } });
  }
  return { type: "FeatureCollection", features };
}

export function sectorName(sector, seas) {
  // The label belongs to the chart sector even when its lead fleet changes.
  const x = Math.round((sector.west + sector.east) / 2);
  const y = Math.round((sector.south + sector.north) / 2);
  const centre = Math.abs(y) + "°" + (y < 0 ? "S" : "N") + " " + Math.abs(x) + "°" + (x < 0 ? "W" : "E");
  let nearest = "", distance = 9;
  for (const sea of seas ?? []) {
    if (!sea?.name || !Array.isArray(sea.point)) continue;
    const diff = (x - sea.point[0] + 540) % 360 - 180;
    const d = Math.hypot(diff * Math.cos(y * Math.PI / 180), y - sea.point[1]);
    if (d < distance) { distance = d; nearest = sea.name; }
  }
  return nearest ? nearest + " · " + centre : centre;
}
