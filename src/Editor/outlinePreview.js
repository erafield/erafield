import { buffer } from "ol/extent.js";
import { asGeometry } from "./outlinePlan.js";

// Only candidate outlines reach the temporary layer. No feature, selection,
// autosave stamp or undo entry changes until an explicit, still-current Apply.
export function previewOutlines(source, ids, options, draw, commit, receive,
  createWorker = () => new Worker(new URL("./outlineWorker.js", import.meta.url), { type: "module" })) {
  const area = f => ["Polygon", "MultiPolygon"].includes(f?.getGeometry()?.getType());
  const selected = new Set(ids.map(id => source.getFeatureById(id)).filter(area));
  if (!selected.size) throw new Error("Select at least one region.");
  const all = new Set(selected);
  // Query each extent separately. A remote island must not bring the entire
  // world into a small selection. Include every neighbour, even inside holes.
  for (const f of selected) source.forEachFeatureInExtent(buffer(f.getGeometry().getExtent(), 1), other => {
    if (area(other)) all.add(other);
  });
  const features = [...all];
  const geometries = features.map(f => f.getGeometry());
  const types = geometries.map(g => g.getType());
  const revisions = geometries.map(g => g.getRevision());
  const revision = source.getRevision();
  let active = true;
  let changes = [];
  const worker = createWorker();
  const current = () => active && source.getRevision() === revision &&
    features.every((f, i) => f.getGeometry() === geometries[i] && geometries[i].getRevision() === revisions[i]);
  const cancel = () => {
    if (!active) return;
    active = false;
    source.un("change", invalidate);
    worker.terminate();
    draw([]);
  };
  const fail = error => {
    if (!active) return;
    cancel();
    receive({ error });
  };
  const invalidate = () => fail("The map changed. Preview the outlines again.");
  const apply = () => {
    if (!current() || !changes.length) { invalidate(); return false; }
    cancel();
    commit(changes);
    return true;
  };
  source.on("change", invalidate);
  worker.onerror = () => fail("Preview failed. Try a smaller selection.");
  worker.onmessageerror = worker.onerror;
  worker.onmessage = ({ data }) => {
    if (!current()) { invalidate(); return; }
    worker.terminate();
    if (data.error) { fail(data.error); return; }
    changes = data.changes.map(({ index, shape }) => ({
      feature: features[index], before: geometries[index],
      after: asGeometry(types[index], shape), edited: features[index].get("edited"),
    }));
    draw(changes.map(change => change.after));
    receive({ stats: data.stats, apply: changes.length ? apply : null });
  };
  try {
    worker.postMessage({
      ...options, types, movable: features.map(f => selected.has(f)),
      owners: features.map(f => f.get("owner") || ""),
      shapes: geometries.map((g, i) => types[i] === "Polygon" ? [g.getCoordinates()] : g.getCoordinates()),
    });
  } catch (error) {
    cancel();
    throw error;
  }
  return cancel;
}
