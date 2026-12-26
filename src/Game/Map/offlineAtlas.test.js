import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { bytesToHeader, TileType } from "pmtiles";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { staticCandidatePath } from "../../../scripts/erafield-runtime-inputs.mjs";
import { scenarioAppearance, scenarioAtlas } from "../../runtime/scenarioAtlases.js";
import { REFERENCE_STYLES, ONLINE_STYLES } from "./streamPalettes.js";
import { overviewStyle, withOverview } from "./offlineAtlas.js";
import { satelliteStyle } from "./atlasLayers.js";

test("both overview archives are packaged, pinned and cover the world", () => {
  for (const [file, type, z, pin] of [
    ["earth", TileType.Webp, 6, "2508d7dc1f19f045bd21c9a3d59200fc40c82194f45eecb93f55b76a9c144adc"],
    ["streets", TileType.Mvt, 7, "5d99e67a18b330cb8a16a128eb7567fcfcb4c2ac2c08f41aa552378e9f6f5e7b"],
  ]) {
    const path = "offline-atlas/" + file + ".pmtiles";
    assert.equal(staticCandidatePath("public/" + path), "dist/" + path);
    const bytes = readFileSync(new URL("../../../public/" + path, import.meta.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), pin);
    const header = bytesToHeader(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 127));
    assert.equal(header.tileType, type);
    assert.equal(header.minZoom, 0);
    assert.equal(header.maxZoom, z);
    assert.equal(header.minLon, -180);
    assert.equal(header.maxLon, 180);
  }
  assert.equal(staticCandidatePath("public/offline-atlas/unknown.pmtiles"), null);
});

test("four offline previews stay selectable without a network or automatic provider consent", () => {
  assert.deepEqual(REFERENCE_STYLES.map(s => s.id), ["streets", "streets-dark", "satellite", "satellite-dark"]);
  for (const palette of REFERENCE_STYLES) {
    const { id } = palette;
    assert.ok(!ONLINE_STYLES.includes(palette));
    const key = "ef-" + id;
    assert.equal(scenarioAtlas(key).online, false);
    assert.equal(scenarioAppearance(key, "", "").reference, id);
    assert.equal(scenarioAppearance(null, id, "").reference, id);
    assert.equal(scenarioAppearance(key, "", "").stream, "");
    assert.equal(scenarioAppearance(key, "", palette.satellite ? "streets" : "satellite").stream, "");
    assert.equal(scenarioAppearance(key, "", id).stream, id);
    const local = overviewStyle(id, "http://localhost/offline-atlas/test.pmtiles");
    assert.deepEqual(validateStyleMin(local), []);
    assert.equal(withOverview(local, null), local);
    if (palette.satellite) {
      const both = withOverview(local, satelliteStyle(palette, "efatlas2"));
      assert.deepEqual(validateStyleMin(both), []);
      assert.deepEqual(both.layers.map(l => l.id), ["ef-overview", "ef-earth", "ef-detail"]);
    }
  }
});

test("a streamed style can fall back to a different local overview without extra consent", () => {
  const local = scenarioAppearance("ef-bright", "satellite-dark", "");
  assert.equal(local.reference, "satellite-dark");
  assert.equal(local.stream, "");
  assert.equal(scenarioAppearance("ef-bright", "satellite-dark", "bright").stream, "bright");
  assert.equal(scenarioAppearance("ef-imperial-atlas", "satellite-dark", "streets").reference, "");
  assert.equal(scenarioAppearance(null, "imperial-atlas", "streets").reference, "streets");
  assert.equal(scenarioAppearance(null, "imperial-atlas", "streets").atlas, "imperial-atlas");
});
