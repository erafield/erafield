import Feature from "ol/Feature.js";
import Polygon from "ol/geom/Polygon.js";
import MultiPolygon from "ol/geom/MultiPolygon.js";
import Circle from "ol/geom/Circle.js";
import PointerInteraction from "ol/interaction/Pointer.js";
import VectorLayer from "ol/layer/Vector.js";
import VectorSource from "ol/source/Vector.js";
import { Fill, Stroke, Style } from "ol/style.js";
import { boundingExtent, buffer } from "ol/extent.js";
import { isWaterType } from "../runtime/regionTypes.js";
import { restoreCarvedEdited } from "./regionCarveHistory.js";
import { BORDER_CLEANUP } from "./topologySweep.js";
import { MAX_BRUSH_POINTS } from "./waterGeometry.js";

const geometry = mp => mp.length === 1 ? new Polygon(mp[0]) : new MultiPolygon(mp);
const coords = g => g.getType() === "Polygon" ? [g.getCoordinates()] : g.getCoordinates();
const sizeError = "This stroke touches too many vertices. Zoom in or use a smaller brush.";

export function waterInput(source, points, radius, target) {
  const box = buffer(boundingExtent(points), radius + 1);
  const masks = [];
  let size = points.length * 35;
  const read = f => {
    const g = f.getGeometry();
    if (!["Polygon", "MultiPolygon"].includes(g?.getType()) || g.getStride() !== 2) throw new Error("Check nearby region geometry.");
    size += g.getFlatCoordinates().length / 2;
    if (size > BORDER_CLEANUP.maxUnionVertices) throw new Error(sizeError);
    return coords(g);
  };
  source.forEachFeatureInExtent(box, f => {
    if (f !== target) masks.push(read(f));
  });
  return { points, radius, masks, target: target ? read(target) : null };
}

// Called only after final preview, explicit review and a source revision check.
export function waterCommand({ source, target, type, output, name, makeId, select }) {
  if (!isWaterType(type) || !type.id || !output?.length) throw new Error("Choose a water type.");
  const after = geometry(output);
  if (target) {
    if (source.getFeatureById(target.getId()) !== target || target.get("typeId") !== type.id) throw new Error("Select the water region again.");
    const before = target.getGeometry(), edited = target.get("edited");
    return {
      undo() { target.setGeometry(before); restoreCarvedEdited(target, edited); },
      redo() { target.setGeometry(after); target.set("edited", true); },
    };
  }
  const id = makeId();
  if (!id || source.getFeatureById(id) || !name?.trim()) throw new Error("Give the new water region a name.");
  const feature = new Feature({ geometry: after, name: name.trim(), typeId: type.id, owner: null, country: "", gid0: "", edited: true });
  feature.setId(id);
  return {
    undo() { source.removeFeature(feature); select([]); },
    redo() { source.addFeature(feature); select([id]); },
  };
}

export function startWaterBrush({ map, source, targetId, type, diameter, report, makeId, select, commit,
  createWorker = () => new Worker(new URL("./waterWorker.js", import.meta.url), { type: "module" }) }) {
  const overlay = new VectorSource({ wrapX: false });
  const cursor = new Feature(), area = new Feature();
  cursor.setStyle(new Style({ stroke: new Stroke({ color: "#f7f8fa", width: 1.5, lineDash: [4,3] }) }));
  area.setStyle(new Style({ stroke: new Stroke({ color: "#b3e3ed", width: 2 }), fill: new Fill({ color: "rgba(74,164,193,0.42)" }) }));
  overlay.addFeatures([cursor, area]);
  const layer = new VectorLayer({ source: overlay, zIndex: 61, updateWhileInteracting: true });
  map.addLayer(layer);
  let stroke = null;
  let closed = false;
  const radius = () => map.getView().getResolution() * diameter / 2;
  const reset = (error = "") => {
    stroke?.worker.terminate();
    stroke = null;
    area.setGeometry(undefined);
    report(error ? { error } : null);
  };
  const cancel = () => reset();
  const invalidate = () => { if (stroke) reset("Map changed. Paint the stroke again."); };
  const check = () => {
    const job = stroke;
    if (!job || job.busy) return;
    if (job.revision !== source.getRevision()) { invalidate(); return; }
    job.busy = true;
    const sent = job.points.length;
    const final = job.final;
    job.worker.onmessage = ({ data }) => {
      if (closed || stroke !== job) return;
      job.busy = false;
      if (job.revision !== source.getRevision()) { invalidate(); return; }
      area.setGeometry(data.added ? geometry(data.added) : undefined);
      if (!final) {
        if (job.final || sent !== job.points.length) check();
        return;
      }
      job.worker.terminate();
      if (data.error) { reset(data.error); return; }
      report({ cancel, apply: name => {
        if (closed || stroke !== job || job.revision !== source.getRevision()) return;
        try {
          const step = waterCommand({ source, target: job.target, type, output: data.output, name, makeId, select });
          cancel();
          commit(step);
        } catch (error) { reset(error.message); }
      } });
    };
    try { job.worker.postMessage(waterInput(source, job.points, job.radius, job.target)); }
    catch (error) { reset(error.message); }
  };
  const move = event => {
    const p = event.coordinate;
    cursor.setGeometry(new Circle(p, radius()));
    if (!stroke || stroke.final) return;
    if (event.activePointers?.length > 1 || event.originalEvent?.type === "pointercancel" || stroke.radius !== radius()) {
      cancel(); return;
    }
    const last = stroke.points.at(-1);
    if (Math.hypot(last[0]-p[0],last[1]-p[1]) < Math.min(stroke.radius/4, 3*map.getView().getResolution())) return;
    if (stroke.points.length >= MAX_BRUSH_POINTS) { reset("Stroke too long. Use several shorter strokes."); return; }
    stroke.points.push(p.slice());
    check();
  };
  const interaction = new PointerInteraction({
    handleMoveEvent: move,
    handleDownEvent(event) {
      const o = event.originalEvent;
      if (event.activePointers?.length > 1) { cancel(); return false; }
      if (o.button !== 0 || o.altKey || o.ctrlKey || o.metaKey || o.shiftKey) return false;
      if (stroke) return false;
      const target = targetId == null ? null : source.getFeatureById(targetId);
      if (!isWaterType(type) || (targetId != null && target?.get("typeId") !== type.id)) {
        reset("Choose a water type before painting."); return true;
      }
      try {
        const worker = createWorker();
        stroke = { worker, target, points: [event.coordinate.slice()], radius: radius(), revision: source.getRevision() };
        worker.onerror = worker.onmessageerror = () => {
          if (stroke?.worker === worker) reset("Brush preview failed. Try a smaller stroke.");
        };
        report({ cancel });
        move(event);
        check();
      } catch { reset("Could not start the water brush."); }
      return true;
    },
    handleDragEvent: move,
    handleUpEvent(event) {
      if (stroke && !stroke.final) {
        move(event);
        if (stroke) { stroke.final = true; check(); }
      }
      return false;
    },
    stopDown: handled => handled,
  });
  const hide = () => cursor.setGeometry(undefined);
  const abort = () => { if (stroke && !stroke.final) cancel(); hide(); };
  const cancelTouch = event => {
    if (event.pointerType === "touch" && !event.isPrimary) abort();
  };
  const viewport = map.getViewport();
  const view = map.getView();
  map.addInteraction(interaction);
  source.on("change", invalidate);
  view.on("change:resolution", abort);
  viewport.addEventListener("pointerdown", cancelTouch, true);
  viewport.addEventListener("pointerleave", hide);
  viewport.addEventListener("pointercancel", abort);
  window.addEventListener("blur", abort);
  return {
    cancel() { if (!stroke) return false; cancel(); return true; },
    dispose() {
      closed = true;
      cancel();
      source.un("change", invalidate);
      view.un("change:resolution", abort);
      viewport.removeEventListener("pointerdown", cancelTouch, true);
      viewport.removeEventListener("pointerleave", hide);
      viewport.removeEventListener("pointercancel", abort);
      window.removeEventListener("blur", abort);
      map.removeInteraction(interaction);
      map.removeLayer(layer);
      layer.dispose();
    },
  };
}
