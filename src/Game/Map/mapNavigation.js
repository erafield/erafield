/*! erafield | Campaign camera controls. AGPL-3.0-or-later (see LICENSE). */
// Campaign camera controls. MapLibre keeps zoom and Shift+arrow rotation/tilt.
const DIRECTIONS = new Map([
  ["KeyW", [0, -1]], ["KeyA", [-1, 0]], ["KeyS", [0, 1]], ["KeyD", [1, 0]],
  ["ArrowUp", [0, -1]], ["ArrowLeft", [-1, 0]], ["ArrowDown", [0, 1]], ["ArrowRight", [1, 0]],
]);
const FIELDS = [
  "input", "textarea", "select", "[contenteditable]:not([contenteditable=false])",
  "[role=textbox]", "[role=combobox]", "[role=slider]", "[role=spinbutton]",
  "[role=menu]", "[role=listbox]", "[role=tablist]", "[role=tree]", "[role=grid]",
].join(",");
const OVERLAYS = 'dialog[open], [aria-modal=true], [data-ef-quick-menu], .ef-loading-map';
const SPEED = 600; // CSS pixels per second, independent of zoom and display density
const SEGMENT_MS = 320;
const EDGE = 16;
const DWELL_MS = 120;

function directionCode(event) {
  if (event.code) return event.code;
  return event.key?.length === 1 ? "Key" + event.key.toUpperCase() : event.key;
}

function edgeAt(container, { x, y }) {
  const doc = container.ownerDocument;
  const target = doc.elementFromPoint(x, y);
  if (!container.contains(target) || !target?.closest(".maplibregl-canvas, [data-oh-war-room-sheet]")) return null;

  // The War Room floats above the full canvas. Use its unobscured map area,
  // so reaching the roster can scroll the map, but browsing the roster cannot.
  const frame = doc.querySelector("[data-oh-war-room-frame]");
  const bounds = (frame || container).getBoundingClientRect();
  const top = frame?.querySelector("header")?.getBoundingClientRect().bottom ?? bounds.top;
  if (x < bounds.left || x >= bounds.right || y < top || y >= bounds.bottom) return null;
  const dx = Number(x >= bounds.right - EDGE) - Number(x < bounds.left + EDGE);
  const dy = Number(y >= bounds.bottom - EDGE) - Number(y < top + EDGE);
  return dx || dy ? [dx, dy] : null;
}

export function attachMapNavigation(map, readEdge) {
  const container = map.getContainer();
  const doc = container.ownerDocument;
  const view = doc.defaultView;
  const keys = new Set();
  let enabled = readEdge();
  let edge = null;
  let dwell, renew;
  let panning = false;
  let dragging = false;
  let space = false;
  const blocked = () => doc.hidden || !doc.hasFocus() || dragging || doc.activeElement?.closest(FIELDS) || doc.querySelector(OVERLAYS);

  function stop() {
    view.clearTimeout(renew);
    // stop() fires moveend synchronously. An intentional pause (e.g. W+S)
    // must keep both keys until the player releases one.
    if (!panning) return;
    panning = false;
    if (!map._removed) map.stop();
  }

  function reset() {
    keys.clear();
    edge = null;
    view.clearTimeout(dwell);
    stop();
  }

  function pan() {
    view.clearTimeout(renew);
    if (blocked() || map._removed) return reset();
    let x = 0, y = 0;
    for (const code of keys) {
      const [dx, dy] = DIRECTIONS.get(code);
      x += dx;
      y += dy;
    }
    if (edge) {
      const dir = edgeAt(container, edge);
      if (!dir) return reset();
      [x, y] = dir;
    }
    x = Math.sign(x);
    y = Math.sign(y);
    if (!x && !y) return stop();

    // Renew one continuous MapLibre ease. Starting a new move on every frame
    // would run the world's expensive moveend work throughout a held key.
    const step = SPEED * SEGMENT_MS / 1000 / Math.hypot(x, y);
    panning = true;
    map.panBy([x * step, y * step], {
      duration: SEGMENT_MS, easing: t => t, easeId: "campaign-pan", essential: true,
    }, { campaignPan: true });
    renew = view.setTimeout(pan, SEGMENT_MS / 2);
  }

  function moveEnd(event) {
    // A fit, wheel gesture or another camera command took over.
    if (panning && event.campaignPan) {
      panning = false;
      reset();
    }
  }

  function keyDown(event) {
    if (event.code === "Space") space = true;
    if (event.key === "Escape") return reset();
    const code = directionCode(event);
    if (!DIRECTIONS.has(code) || event.altKey || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.defaultPrevented || event.isComposing) return;
    if (blocked() || event.target?.closest?.(FIELDS)) {
      if (event.target === map.getCanvas()) event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation(); // don't also run MapLibre's discrete arrow step
    if (keys.has(code) || event.repeat) return;
    view.clearTimeout(dwell);
    edge = null;
    keys.add(code);
    pan();
  }

  function keyUp(event) {
    if (event.code === "Space") space = false;
    if (keys.delete(directionCode(event))) pan();
  }

  function pointerMove(event) {
    if (!enabled || keys.size) return;
    const point = { x: event.clientX, y: event.clientY };
    const dir = event.pointerType === "mouse" && !dragging && edgeAt(container, point);
    if (!dir) {
      if (edge) reset();
      return;
    }
    const changed = edge && (edge.dx !== dir[0] || edge.dy !== dir[1]);
    if (!edge || changed) {
      if (edge) reset();
      dwell = view.setTimeout(pan, DWELL_MS);
    }
    edge = { ...point, dx: dir[0], dy: dir[1] };
  }

  function pointerDown(event) {
    reset();
    // Only army plans have geographic samples. Moving a pixel-based selection
    // box, route or drag underneath the pointer would change its meaning.
    dragging = event.pointerType !== "mouse" || event.button !== 0 || space ||
      !event.target?.closest?.('[data-oh-war-room-sheet="armyPlan"]');
  }

  function pointerUp() {
    dragging = false;
    if (edge) reset();
  }

  function blur() {
    dragging = space = false;
    reset();
  }

  function settingsChanged() {
    enabled = readEdge();
    if (!enabled && edge) reset();
  }

  const handlers = {
    keydown: keyDown, keyup: keyUp, pointerdown: pointerDown, pointermove: pointerMove,
    pointerup: pointerUp, pointercancel: blur, wheel: reset,
    pointerout: event => { if (!event.relatedTarget) pointerUp(); },
    focusin: () => { if (blocked()) reset(); },
    "mapSettings:updated": settingsChanged,
  };
  for (const [type, handler] of Object.entries(handlers)) view.addEventListener(type, handler, true);
  view.addEventListener("blur", blur);
  doc.addEventListener("visibilitychange", blur);
  map.on("moveend", moveEnd);
  return () => {
    for (const [type, handler] of Object.entries(handlers)) view.removeEventListener(type, handler, true);
    view.removeEventListener("blur", blur);
    doc.removeEventListener("visibilitychange", blur);
    map.off("moveend", moveEnd);
    reset();
  };
}
