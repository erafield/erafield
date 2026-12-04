/*! Open Historia — Fantasy Map Generator driver © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// Runs Azgaar's Fantasy Map Generator (pinned v1.109; the game's own prepared copy,
// served at /fmg/: scripts/fmg-vendor.mjs says what is in it) headlessly
// in a hidden same-origin iframe, drives a generation from a few inputs, and pulls
// out the data fmgImport needs.
//
// Hard-won details this handles:
//  • FMG state (pack, grid, …) are `let` globals in classic scripts — global lexical
//    bindings, NOT window.pack — the pinned static bridge reads them directly.
//  • A hidden/headless frame reports innerWidth 0, so we set the map size explicitly
//    (else FMG builds an empty 0×0 map and crashes).
//  • We call FMG's generate() DIRECTLY (the data pipeline) — NOT regenerateMap, whose
//    undraw()/drawLayers()/fitMapToScreen() rendering hangs in a zero-layout frame.
//  • FMG's randomizeOptions() keeps LOCKED options and randomizes the rest, so we set
//    AND lock our options to make them stick. Crucially we force a SYNCHRONOUS heightmap
//    template: the "precreated" real-world heightmaps load a PNG whose onload never
//    fires on a 404 (no onerror handler), hanging generate() at the heightmap forever.
//  • Private FMG preferences are ephemeral inside its static headless bridge.

const FMG_PATH = "/fmg/index.html";
const READY_TIMEOUT_MS = 90000;
// The most cultures the driver asks FMG for; the panel's Cultures input stops here too.
export const MAX_CULTURES = 30;
const MAP_W = 1920;
const MAP_H = 1080;
// Synchronous, in-memory heightmap templates (no image load → never hang). The
// Generate panel lists exactly these, after "random".
export const SYNC_TEMPLATES = ["continents", "archipelago", "pangea", "mediterranean", "peninsula", "isthmus", "atoll", "highIsland", "lowIsland", "volcano", "shattered", "fractious"];
// For "random" (or an unknown template) pick only from world-scale shapes — skip the
// tiny-island templates (atoll/volcano/lowIsland) that make poor whole-world basemaps.
// Deterministic for a given seed so re-running the same seed reproduces the same map.
const WORLD_TEMPLATES = ["continents", "archipelago", "pangea", "mediterranean", "peninsula", "isthmus", "highIsland", "fractious"];
const resolveTemplate = (params) => {
  if (SYNC_TEMPLATES.includes(params.template)) return params.template;
  const s = String(params.seed || "").replace(/[^0-9]/g, "");
  const idx = s ? Number(s.slice(-4)) % WORLD_TEMPLATES.length : Math.floor(Math.random() * WORLD_TEMPLATES.length);
  return WORLD_TEMPLATES[idx];
};

// The private server verifies the exact vendor inventory before serving FMG.
// A missing or legacy copy is not run; both preparation markers are required.
export const PREPARED_MARK = "open-historia: prepared copy";
export const FMG_BRIDGE_MARK = "erafield: static-fmg-bridge-v1";
export const isFmgIndexPage = (html) => {
  const page = String(html || "");
  return /fantasy map generator/i.test(page) && page.includes(PREPARED_MARK) && page.includes(FMG_BRIDGE_MARK) && page.includes('src="erafield-bridge.js"');
};
export const checkFmgAvailable = async (fetchImpl = globalThis.fetch) => {
  try {
    const res = await fetchImpl(FMG_PATH, { cache: "no-store" });
    if (!res?.ok) return false;
    return isFmgIndexPage(await res.text());
  } catch {
    return false;
  }
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const getBridge = win => {
  const b = win?.erafieldFmgBridge;
  return b?.version === 1 && ["ready","configure","start","status","read"].every(k => typeof b[k] === "function") ? b : null;
};
const fmgReady = win => getBridge(win)?.ready() === true;

const waitUntil = async (win, pred, timeout = READY_TIMEOUT_MS) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (pred(win)) return true;
    await wait(300);
  }
  return false;
};

const need = (cond, what) => {
  if (!cond) throw new Error(`FMG data shape changed — ${what} not found. The v1.109 adapter needs updating.`);
};

// Set our options and LOCK them so randomizeOptions() (which keeps locked options
// and randomizes/resets the rest) uses them. Every id/mechanism here was verified
// against FMG v1.109's own source:
//  • template  — the <select> is populated LAZILY by the options UI, so it's EMPTY
//    when we run headless. Setting .value to a template key would fail silently (no
//    matching <option>) leaving value="" → generate() takes the fromPrecreated()
//    branch and loads ./heightmaps/.png, which 404s and hangs forever (onload never
//    fires, there's no onerror). So we ADD the option first (what applyOption does).
//  • points    — the real cell count is pointsInput.dataset.cells, set by
//    changeCellsDensity(level); randomizeOptions() resets it to 10k unless locked.
//  • states    — a <slider-input> custom element whose .value setter updates both
//    inner inputs; clamped to FMG's 1–100 range (120 silently fails).
const setup = (win, params) => {
  const states = Math.min(100, Math.max(1, Math.round(Number(params.states) || 12)));
  const cultures = Math.min(MAX_CULTURES, Math.max(1, Math.round(Number(params.cultures) || 8)));
  // Cities: FMG's burgs = one capital per state + `manors` non-capital towns. The
  // panel's count is a TOTAL, so towns = total − capitals (clamped to FMG's 0–999;
  // 1000 = "auto"). 0/blank leaves manors unlocked → FMG auto-scales cities to the map.
  const cities = Math.max(0, Math.round(Number(params.cities) || 0));
  const towns = cities > 0 ? Math.min(999, Math.max(0, cities - states)) : -1;
  const points = Number(params.points) || 0;
  const density = points >= 20000 ? 5 : points >= 10000 ? 4 : 3; // cellsDensityMap level
  const template = resolveTemplate(params);
  getBridge(win).configure({ width: MAP_W, height: MAP_H, states, cultures, towns, density, template });
};

// One bounded generation. No stale partial map or overlapping timeout retries.
const runGenerate = async (win, params) => {
  const bridge = getBridge(win);
  const seed = String(params.seed || "").replace(/[^0-9]/g, "");
  if (seed.length > 32) throw Error("FMG seed must contain at most 32 digits.");
  bridge.start(seed);
  const done = await waitUntil(win, () => {
    const result = bridge.status();
    if (result.phase === "error") throw Error("FMG generation failed: " + result.error);
    return result.phase === "complete";
  }, 60000);
  if (!done) throw Error("FMG generation timed out.");
};

// Read only the completed static bridge result, then copy into plain JS.
const extract = (win, onLog) => {
  const G = getBridge(win).read();
  need(G && G.pack && G.pack.cells && G.pack.vertices?.p, "pack.cells / pack.vertices");
  const { cells, vertices } = G.pack;
  need(cells.v && cells.h && cells.biome && cells.state, "cell arrays (v/h/biome/state)");
  const mc = G.mapCoordinates, gw = G.graphWidth, gh = G.graphHeight;
  need(mc && gw && gh && mc.lonT != null && mc.latT != null, "mapCoordinates / graph dimensions");

  const toGeo = (x, y) => [
    +(mc.lonW + (x / gw) * mc.lonT).toFixed(4),
    +(mc.latN - (y / gh) * mc.latT).toFixed(4),
  ];

  const features = [];
  const n = cells.i.length;
  for (let i = 0; i < n; i += 1) {
    const vs = cells.v[i];
    if (!vs || vs.length < 3) continue;
    const ring = vs.map((v) => { const p = vertices.p[v]; return toGeo(p[0], p[1]); });
    ring.push(ring[0]);
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [ring] },
      properties: {
        height: cells.h[i],
        biome: cells.biome[i],
        type: G.pack.features?.[cells.f?.[i]]?.type,
        state: cells.state[i],
        province: cells.province ? cells.province[i] : 0,
        population: cells.pop ? Math.round(cells.pop[i]) : 0,
      },
    });
  }
  need(features.length, "any cells");

  const states = Array.from(G.pack.states || []).map((s) => ({ i: s.i, name: s.name, color: s.color, removed: s.removed }));
  const provinces = Array.from(G.pack.provinces || []).map((p) => ({ i: p.i, name: p.name, color: p.color, state: p.state, removed: p.removed }));
  const burgs = Array.from(G.pack.burgs || [])
    .filter((b) => b && b.i && !b.removed && b.x != null && b.y != null)
    .map((b) => { const [lon, lat] = toGeo(b.x, b.y); return { i: b.i, name: b.name, population: b.population, capital: b.capital, lon, lat }; });

  const bd = G.biomesData;
  const biomes = bd && bd.name ? Array.from(bd.name).map((name, idx) => ({ i: idx, name, color: bd.color?.[idx] || "#8aa66a" })) : [];

  onLog?.(`Extracted ${features.length} cells, ${states.length} states, ${burgs.length} burgs.`);
  return { cells: { type: "FeatureCollection", features }, states, provinces, burgs, biomes };
};

// Public entry: generate a world and return the raw bundle for fmgImport.
export const generateFmgWorld = async (params = {}, onLog = () => {}) => {
  if (!(await checkFmgAvailable())) throw Error("The verified private Fantasy Map Generator is unavailable.");
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${MAP_W}px;height:${MAP_H}px;border:0;visibility:hidden;`;
  iframe.src = new URL(FMG_PATH, window.location.origin).toString();

  onLog("Loading Fantasy Map Generator…");
  let loadTimer;
  const loaded = new Promise((resolve, reject) => {
    loadTimer = setTimeout(() => reject(Error("FMG frame load timed out.")), READY_TIMEOUT_MS);
    iframe.onload = () => { clearTimeout(loadTimer); resolve(); };
    iframe.onerror = () => { clearTimeout(loadTimer); reject(Error("Could not load the verified FMG frame.")); };
  });
  document.body.appendChild(iframe);

  try {
    await loaded;
    const win = iframe.contentWindow;
    if (!win) throw new Error("No access to the FMG frame (must be served same-origin).");
    onLog("Starting the generator…");
    if (!(await waitUntil(win, fmgReady))) throw Error("FMG static bridge did not finish loading.");
    onLog("Generating the world…");
    setup(win, params);
    await runGenerate(win, params);
    return extract(win, onLog);
  } finally {
    clearTimeout(loadTimer);
    iframe.remove();
  }
};
