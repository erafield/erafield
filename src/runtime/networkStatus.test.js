import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isBrowserOnline, subscribeToNetworkStatus } from "./networkStatus.js";
import { remoteMapsAvailable } from "./privateBuild.js";

test("private map capability is separate from network connectivity", () => {
  assert.equal(remoteMapsAvailable(true, true), false);
  assert.equal(remoteMapsAvailable(false, true), false);
  assert.equal(remoteMapsAvailable(true, false), true);
  assert.equal(remoteMapsAvailable(false, false), false);
  for (const [file, pattern] of [
    ["../Game/Map/World.jsx", /const browserOnline = useBrowserOnline\(\);[\s\S]+const online = remoteMapsAvailable\(browserOnline\);/],
    ["../Editor/OlMap.jsx", /const connected = useBrowserOnline\(\);[\s\S]*?const online = remoteMapsAvailable\(connected\);/],
    // Without an explicit reference the editor may show only the authored local overview.
    ["../Editor/OlMap.jsx", /if \(!PRIVATE_DESKTOP_BUILD \|\| !mapRef.current\) return;\s*if \(!streetReference\) \{\s*if \(!isReferenceStyle\(authoredReference\) \|\| customBackground\?\.kind\) return;\s*return mountStreetLayer\(mapRef.current, "overview", \(\) => \{\}, authoredReference\);\s*\}/],
    ["../Editor/OlMap.jsx", /const offline = streetReference === "saved" \|\| streetArchive \? true\s*: streetReference === "overview" \|\| !connected \? "overview" : "hybrid";[\s\S]*?return mountStreetLayer\(mapRef.current, offline, onStreetStatus, referenceStyle, streetArchive\)/],
    ["../Game/GameUI/CountryPickerMap.jsx", /!remoteMapsAvailable\(isBrowserOnline\(\)\)/],
  ]) assert.match(fs.readFileSync(new URL(file,import.meta.url),"utf8"),pattern);
});

test("streaming is opt-in on built-in desktop Earth and never authorizes inherited providers", () => {
  const read = name => fs.readFileSync(new URL("../Game/Map/" + name, import.meta.url), "utf8");
  const world = read("World.jsx");
  assert.match(world, /nativeEarth = PRIVATE_BUILD && !effectiveCustomBg && !effectiveBgDeclared;/);
  assert.match(world, /useCartography\(nativeEarth && shownMap.kind === "builtin", browserOnline, onlineStyle, referenceId\)/);
  assert.match(world, /if \(stream.style\) return stream.style;/);
  const stream = read("useCartography.js");
  assert.match(stream, /localId = PRIVATE_DESKTOP_BUILD && earth \? referenceId : ""/);
  assert.match(stream, /localId \? overviewStyle\(localId\) : null/);
  assert.match(stream, /enabled = PRIVATE_DESKTOP_BUILD && earth && Boolean\(choice\)/);
  assert.match(stream, /key = enabled && online \?/);
  assert.doesNotMatch(stream, /https?:\/\/|remoteMapsAvailable/);
});

const withGlobals = (globals, run) => {
  const saved = {};
  for (const key of Object.keys(globals)) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: globals[key], configurable: true, writable: true });
  }
  try {
    return run();
  } finally {
    for (const key of Object.keys(globals)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else delete globalThis[key];
    }
  }
};

test("online unless the browser says there is no network at all", () => {
  withGlobals({ navigator: { onLine: true } }, () => assert.equal(isBrowserOnline(), true));
  withGlobals({ navigator: { onLine: false } }, () => assert.equal(isBrowserOnline(), false));
  // Nothing to ask (a server render, a worker without the property): online.
  withGlobals({ navigator: {} }, () => assert.equal(isBrowserOnline(), true));
});

test("subscribing listens for both online and offline, and unsubscribing stops both", () => {
  const listeners = new Map();
  const fakeWindow = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type, fn) => {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };
  withGlobals({ window: fakeWindow }, () => {
    const listener = () => {};
    const unsubscribe = subscribeToNetworkStatus(listener);
    assert.deepEqual([...listeners.keys()].sort(), ["offline", "online"]);
    unsubscribe();
    assert.equal(listeners.size, 0);
  });
});

test("offline, the map draws the bundled relief and asks no remote tile server", () => {
  const world = fs.readFileSync(new URL("../Game/Map/World.jsx", import.meta.url), "utf8");
  assert.match(world, /const OFFLINE_RELIEF_TILES = "\/offline-relief\/\{z\}\/\{y\}\/\{x\}\.jpg";/);
  const branch = world.slice(world.indexOf("  if (offline) {"), world.indexOf("// The scenario's basemap is the basemap"));
  assert.match(branch, /"offline-relief": \{/);
  assert.doesNotMatch(branch, /arcgis|amazonaws|terrain-source|ohbase/, "the offline style names no remote source");
  assert.match(world, /buildWorldStyle\(\s*effectiveBasemap,[\s\S]*?terrainEnabled,\s*!online,\s*nativeEarth \? physicalAtlas : null,\s*\)/);
  assert.match(branch, /if \(physicalAtlas\) return buildPhysicalAtlasStyle\(physicalAtlas, new URL\(mapArchiveUrl\("physical-relief"\), window\.location\.href\)\.href, new URL\(mapArchiveUrl\("overture-physical"\), window\.location\.href\)\.href\)/);
  // A connectivity change remounts the map, as a basemap change does: swapped in
  // place, the style diff dropped the political layers the React tree had added.
  assert.match(world, /const connectivityKey = online \? "" : ":offline";/);
  assert.match(world, /: `\$\{basemapRenderKey\}\$\{connectivityKey\}`\) \+ appearanceKey;/);
  // Every tile the style can ask for below its maxzoom is in the bundle.
  for (let z = 0; z <= 3; z += 1) {
    for (let y = 0; y < 2 ** z; y += 1) {
      for (let x = 0; x < 2 ** z; x += 1) {
        const tile = new URL(`../../public/offline-relief/${z}/${y}/${x}.jpg`, import.meta.url);
        const head = fs.readFileSync(tile).subarray(0, 2);
        assert.deepEqual([...head], [0xff, 0xd8], `${z}/${y}/${x}.jpg is a JPEG`);
      }
    }
  }
});

test("offline, the startup preload does not warm remote textures", () => {
  const preload = fs.readFileSync(new URL("./preload.js", import.meta.url), "utf8");
  const textures = preload.slice(preload.indexOf('id: "textures"'), preload.indexOf('id: "countries"'));
  assert.match(textures, /if \(!remoteMapsAvailable\(isBrowserOnline\(\)\)\) return undefined;[\s\S]*warmRemoteResources\(/);
});

test("the loading screen's fonts come from the bundle, not Google", () => {
  const screen = fs.readFileSync(new URL("./StartupScreen.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /fonts\.googleapis|fonts\.gstatic/);
  assert.match(screen, /import "\.\.\/assets\/fonts\/fonts\.css";/);
  const css = fs.readFileSync(new URL("../assets/fonts/fonts.css", import.meta.url), "utf8");
  const files = [...css.matchAll(/url\(\.\/([^)]+\.woff2)\)/g)].map((m) => m[1]);
  assert.equal(files.length, 10);
  for (const file of files) {
    const head = fs.readFileSync(new URL(`../assets/fonts/${file}`, import.meta.url)).subarray(0, 4).toString("latin1");
    assert.equal(head, "wOF2", `${file} is a woff2 font`);
  }
});
