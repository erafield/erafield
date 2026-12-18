// Lossless editor transport only. A coordinate is emitted once at first use.
// Subsequent uses (including a neighbour walking a border in reverse) are
// zero-based references. No snapping, rounding, property or order changes.
const FORMAT = "erafield/compact-map/1";
const reject = () => { throw new Error("This is not a valid compact map copy."); };
const valid = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

function mapDocument(doc, visit, reading) {
  const regions = doc?.regions;
  if (doc?.version !== 1 || regions?.type !== "FeatureCollection" || !Array.isArray(regions.features)) reject();
  const record = value => value && typeof value === "object" && !Array.isArray(value);
  for (const key of ["metadata", "groups", "flags", "tags", "polities", "colorOverrides"]) {
    if (doc[key] != null && !record(doc[key])) reject();
  }
  for (const key of ["types", "features", "units", "puppets", "relations", "relationEdits", "actorGovernmentEdits"]) {
    if (doc[key] != null && !Array.isArray(doc[key])) reject();
  }
  if (doc.types?.some(t => !record(t)) || doc.features?.some(f => !record(f))) reject();
  for (const name of [doc.name, doc.metadata?.name]) if (name != null && typeof name !== "string") reject();
  const bg = doc.metadata?.customBackground;
  if (bg && (!["image", "plain", "vector"].includes(bg.kind) ||
    (bg.kind === "image" && (typeof bg.dataUrl !== "string" || !/^data:image\/[a-z0-9.+-]+[;,]/i.test(bg.dataUrl))))) reject();
  const ids = new Set();
  const ring = points => {
    if (!Array.isArray(points) || points.length < 4) reject();
    const converted = points.map(visit);
    const check = reading ? converted : points;
    if (!same(check[0], check.at(-1))) reject();
    return converted;
  };
  const polygon = rings => {
    if (!Array.isArray(rings) || !rings.length) reject();
    return rings.map(ring);
  };
  const features = regions.features.map(feature => {
    if (feature?.type !== "Feature" || (feature.properties != null && !record(feature.properties)) ||
        Object.hasOwn(feature.properties || {}, "geometry")) reject();
    const id = feature.id ?? feature.properties?.id;
    if (id != null) {
      if (!["string", "number"].includes(typeof id) || ids.has(String(id))) reject();
      ids.add(String(id));
    }
    const geometry = feature.geometry;
    const input = geometry?.coordinates;
    if (!Array.isArray(input) || !input.length || !["Polygon", "MultiPolygon"].includes(geometry.type)) reject();
    const coordinates = geometry.type === "Polygon" ? polygon(input) : input.map(polygon);
    return { ...feature, geometry: { ...geometry, coordinates } };
  });
  return { ...doc, regions: { ...regions, features } };
}

export function packMap(doc) {
  const seen = new Map();
  const map = mapDocument(doc, point => {
    if (!valid(point)) reject();
    const key = point[0] + "," + point[1];
    const index = seen.get(key);
    if (index !== undefined) return index;
    seen.set(key, seen.size);
    return point;
  }, false);
  return { format: FORMAT, map };
}

export function unpackMap(file) {
  if (file?.format !== FORMAT) reject();
  const table = [];
  return mapDocument(file.map, point => {
    if (valid(point)) {
      table.push(point);
      return point;
    }
    if (!Number.isSafeInteger(point) || point < 0 || point >= table.length) reject();
    // Edits to one region must never mutate a neighbour via an array alias.
    return table[point].slice();
  }, true);
}

export function parseCompactMap(text) {
  return unpackMap(JSON.parse(text, (key, value) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") reject();
    return value;
  }));
}
