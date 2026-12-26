/* erafield — static adapter for the pinned Azgaar Fantasy Map Generator (MIT).
 * The generator retains its original notices. Trusted same-origin integration,
 * not a security sandbox for hostile code.
 */
/* global generate, pack, biomesData, mapCoordinates, graphWidth, graphHeight, d3, changeCellsDensity, lock, applyOption, applyStyleOnLoad */
(() => {
  "use strict";
  // Ordinary FMG preferences are ephemeral and never use the game storage.
  const values = new Map();
  const storage = Object.freeze({
    get length() { return values.size; },
    key: i => [...values.keys()][Number(i)] ?? null,
    getItem: key => values.get(String(key)) ?? null,
    setItem: (key, value) => { values.set(String(key), String(value)); },
    removeItem: key => { values.delete(String(key)); },
    clear: () => { values.clear(); },
  });
  Object.defineProperty(window, "localStorage", { value: storage, writable: false, configurable: false });
  const templates = Object.freeze(["continents","archipelago","pangea","mediterranean","peninsula","isthmus","atoll","highIsland","lowIsland","volcano","shattered","fractious"]);
  let phase = "idle", error = "";
  const ready = () => document.readyState !== "loading" &&
    typeof generate === "function" && typeof d3 !== "undefined" && typeof pack !== "undefined" &&
    typeof changeCellsDensity === "function" && typeof lock === "function" && typeof applyOption === "function" && typeof applyStyleOnLoad === "function";
  const valid = () => Boolean(pack?.cells?.i?.length && pack?.vertices?.p?.length &&
    pack?.states?.length > 1 && pack?.burgs?.length && mapCoordinates?.lonT > 0 &&
    mapCoordinates?.latT > 0 && graphWidth > 0 && graphHeight > 0);
  const element = id => {
    const el = document.getElementById(id);
    if (!el) throw Error("FMG control missing: " + id);
    return el;
  };
  const set = (id, value) => {
    const el = element(id);
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  function configure({ width, height, states, cultures, towns, density, template }) {
    if (!ready() || phase !== "idle") throw Error("FMG is not ready for configuration.");
    if (width !== 1920 || height !== 1080 || !Number.isInteger(states) || states < 1 || states > 100 ||
        !Number.isInteger(cultures) || cultures < 1 || cultures > 30 ||
        !Number.isInteger(towns) || towns < -1 || towns > 999 ||
        ![3,4,5].includes(density) || !templates.includes(template)) throw Error("Invalid FMG generation parameters.");
    set("mapWidthInput", width); set("mapHeightInput", height);
    changeCellsDensity(density); lock("points");
    set("statesNumber", states); lock("states");
    set("culturesInput", cultures); set("culturesOutput", cultures); lock("cultures");
    if (towns >= 0) { set("manorsInput", towns); lock("manors"); }
    applyOption(element("templateInput"), template, template); lock("template");
    phase = "configured";
  }
  function start(seed) {
    if (phase !== "configured" || typeof seed !== "string" || !/^\d{0,32}$/.test(seed)) throw Error("Invalid or repeated FMG generation.");
    phase = "running";
    // Single flight; the frame observes the actual generator promise.
    void Promise.resolve().then(() => applyStyleOnLoad()).then(() => generate(seed ? { seed } : undefined)).then(() => {
      if (!valid()) throw Error("FMG returned incomplete world data.");
      phase = "complete";
    }).catch(failure => {
      error = String(failure?.message || failure).slice(0, 500);
      phase = "error";
    });
  }
  function read() {
    if (phase !== "complete" || !valid()) throw Error("FMG world is not complete.");
    return { pack, biomesData, mapCoordinates, graphWidth, graphHeight };
  }
  Object.defineProperty(window, "erafieldFmgBridge", {
    value: Object.freeze({ version: 1, templates, ready, configure, start, status: () => ({ phase, error }), read }),
    writable: false, configurable: false,
  });
})();
