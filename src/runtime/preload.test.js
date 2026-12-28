import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Keep the real startup scheduler. Record what it asks the asset layer to
// warm without touching the network or a player's saved game.
const assetsUrl = new URL("./assets.js", import.meta.url).href;
const hooks = registerHooks({
  load(url, context, next) {
    if (url !== assetsUrl) return next(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: `
        export const JSON_URLS = { world: "world", citiesGeojson: "authored" };
        export const PMTILES_ARCHIVES = { cities: "stock" };
        export const TERRAIN_TILE_TEMPLATE = "";
        export const deleteRuntimeJsonByPrefix = async () => {};
        export const buildTileUrl = () => "", esriTileTemplate = () => "";
        export const loadCountryNames = () => {}, selectedBasemapId = () => "";
        export const warmRemoteResources = () => {};
        export const requests = [];
        export const world = { background: { kind: "image" } };
        export const readJson = async () => world;
        export const warmJson = (key, options) => {
          if (key === "authored") requests.push(["json", key, options.signal]);
        };
        export const warmPmtilesArchive = (key, options) => {
          if (key === "stock") requests.push(["pmtiles", key, options.signal]);
        };
      `,
    };
  },
});
const { runStartupPreload } = await import("./preload.js");
const { requests, world } = await import("./assets.js");
hooks.deregister();

for (const [flag, expected] of [[true, []], [false, [["pmtiles", "stock"]]], [undefined, [["pmtiles", "stock"]]]]) {
  test("startup skips the stock archive and extra JSON reads only for authored cities, customCities=" + flag, async () => {
    requests.length = 0;
    world.customCities = flag;
    const result = await runStartupPreload();
    assert.deepEqual(result.errors, []);
    assert.deepEqual(requests.map(([kind, key]) => [kind, key]), expected);
    for (const [, , signal] of requests) assert.ok(signal instanceof AbortSignal);
  });
}
