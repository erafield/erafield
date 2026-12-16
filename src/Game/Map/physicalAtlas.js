// erafield native physical cartography. NOAA NCEI ETOPO 2022 (CC0-1.0).
// The shared DEM is physical data, not a sovereignty or authoritative water mask.
// All three relief palettes share the same ETOPO elevation stops in metres.
// The final water sample is placed just below sea level by buildPhysicalAtlasStyle.
const depths = [-11000, -6500, -5200, -4200, -3300, -2300, -1200, -400, -150, 0];
const heights = [0, 125, 450, 1100, 2200, 4000, 8800];
const reliefCartography = Object.freeze({ politicalOpacity: 0.42 });

function reliefAtlas(id, label, water, land, relief) {
  return {
    id, label, relief,
    water: depths.map((depth, i) => [depth, water[i]]),
    land: heights.map((height, i) => [height, land[i]]),
  };
}

export const PHYSICAL_ATLAS_STYLES = Object.freeze([
  {
    "id": "obsidian-atlas",
    "label": "Obsidian Atlas",
    "water": [
      [
        -11000,
        "#08191c"
      ],
      [
        -6000,
        "#0c252c"
      ],
      [
        -3500,
        "#103b40"
      ],
      [
        -1000,
        "#1c5052"
      ],
      [
        -150,
        "#356466"
      ],
      [
        0,
        "#477575"
      ]
    ],
    "land": [
      [
        0,
        "#424d44"
      ],
      [
        100,
        "#4e6255"
      ],
      [
        650,
        "#6b7967"
      ],
      [
        1800,
        "#858877"
      ],
      [
        3500,
        "#929887"
      ],
      [
        5500,
        "#a2afa1"
      ],
      [
        9000,
        "#b9c5b7"
      ]
    ]
  },
  {
    "id": "midnight-earth",
    "label": "Midnight Earth",
    "water": [
      [
        -11000,
        "#040811"
      ],
      [
        -6000,
        "#060c18"
      ],
      [
        -3500,
        "#0c192c"
      ],
      [
        -1000,
        "#172b43"
      ],
      [
        -150,
        "#243c56"
      ],
      [
        0,
        "#354e66"
      ]
    ],
    "land": [
      [
        0,
        "#28343f"
      ],
      [
        100,
        "#344451"
      ],
      [
        650,
        "#4b5d6e"
      ],
      [
        1800,
        "#687a88"
      ],
      [
        3500,
        "#788895"
      ],
      [
        5500,
        "#98a8b6"
      ],
      [
        9000,
        "#b9c9d4"
      ]
    ]
  },
  {
    "id": "imperial-atlas",
    "label": "Imperial Atlas",
    "water": [
      [
        -11000,
        "#0b0e0e"
      ],
      [
        -6000,
        "#141a18"
      ],
      [
        -3500,
        "#222b28"
      ],
      [
        -1000,
        "#333b32"
      ],
      [
        -150,
        "#485044"
      ],
      [
        0,
        "#606653"
      ]
    ],
    "land": [
      [
        0,
        "#504c38"
      ],
      [
        100,
        "#61583d"
      ],
      [
        650,
        "#80704a"
      ],
      [
        1800,
        "#9f8655"
      ],
      [
        3500,
        "#a38a59"
      ],
      [
        5500,
        "#b6a170"
      ],
      [
        9000,
        "#d4c398"
      ]
    ]
  },
  reliefAtlas("midnight-terrain", "Midnight Terrain",
    ["#040506", "#080a0b", "#0c0e0f", "#0f1112", "#121415", "#161819", "#1c1e20", "#202224", "#232526", "#25272a"],
    ["#202223", "#252729", "#2f3031", "#393b3b", "#4b4c4d", "#626265", "#85868a"],
    { shade: 0.37, shadow: "#000204", light: "#555b60", accent: "#060608",
      oceanOpacity: 0.035, coverOpacity: 0.032, inland: "#151a20" },
  ),
  reliefAtlas("slate-atlas", "Slate Atlas",
    ["#162d3e", "#223d4e", "#324e60", "#355764", "#365a6b", "#385d6e", "#3c6271", "#426675", "#4c6f7a", "#5b7c88"],
    ["#737975", "#788679", "#848781", "#8d8a82", "#a3a197", "#b7b2a1", "#d7dedb"],
    { shade: 0.26, shadow: "#111f29", light: "#9ca9aa", accent: "#243238",
      oceanOpacity: 0.08, coverOpacity: 0.16, inland: "#33546b" },
  ),
  reliefAtlas("ocean-dark", "Ocean Dark",
    ["#020421", "#030733", "#050959", "#070d55", "#101d5f", "#19316c", "#29487c", "#435786", "#526389", "#637499"],
    ["#434c41", "#4d5c41", "#656643", "#805b45", "#946d51", "#aa8d7b", "#d4d7d4"],
    { shade: 0.54, shadow: "#030414", light: "#8797aa", accent: "#06071a",
      oceanOpacity: 0.045, coverOpacity: 0.17, inland: "#23395e" },
  ),
]);
// Presentation is scoped to the actual private desktop Earth basemap, not a saved preference on its own.
export const usesMidnightPresentation = ({ desktop, earth, atlas }) => desktop === true && earth === true && atlas === "midnight-earth";
export const MIDNIGHT_PRESENTATION = Object.freeze({
  seasonTint: [0.065, 0.045, 0.035],
  weatherPattern: [0.24, 0.20, 0.14],
  weatherWash: 0.45,
  labelText: "rgba(228, 230, 224, 0.96)",
  labelHalo: "rgba(7, 12, 19, 0.74)",
  labelHaloWidth: 0.92,
  labelHaloBlur: 0.45,
  rasterHaloWidth: 3,
});
export const DEFAULT_PHYSICAL_ATLAS = "obsidian-atlas";
export const MAP_RENDER_QUALITIES = Object.freeze([
  { id: "balanced", label: "Balanced (1x)", pixelRatio: 1 },
  { id: "sharp", label: "Sharp (1.5x)", pixelRatio: 1.5 },
  { id: "ultra", label: "Ultra (2x)", pixelRatio: 2 },
]);
export const DEFAULT_MAP_RENDER_QUALITY = "sharp";
export const normalizePhysicalAtlas = value => PHYSICAL_ATLAS_STYLES.some(t => t.id === value) ? value : DEFAULT_PHYSICAL_ATLAS;
export const normalizeMapRenderQuality = value => MAP_RENDER_QUALITIES.some(t => t.id === value) ? value : DEFAULT_MAP_RENDER_QUALITY;
export const mapRenderPixelRatio = value => MAP_RENDER_QUALITIES.find(t => t.id === normalizeMapRenderQuality(value)).pixelRatio;
// Deliberate user quality changes remount; no automatic per-zoom DPR churn.
export function physicalAppearanceKey({ desktop, earth, atlas, quality }) {
  if (!desktop) return "";
  return ":" + (earth ? normalizePhysicalAtlas(atlas) + ":" : "") + normalizeMapRenderQuality(quality);
}
export function buildPhysicalAtlasStyle(atlas, archiveUrl, visualPhysicalUrl = null, vectorMaxZoom = 8) {
  const t = PHYSICAL_ATLAS_STYLES.find(t => t.id === normalizePhysicalAtlas(atlas));
  const { relief } = t;
  const midnight = t.id === "midnight-earth";
  const color = ["interpolate", ["linear"], ["elevation"], ...t.water.filter(s => s[0] < 0).flat(), -.01, t.water.at(-1)[1], ...t.land.flat()];
  const style = {
    version: 8,
    ...(relief && { metadata: { "erafield:cartography": reliefCartography } }),
    sources: {
      "physical-relief": {
        type: "raster-dem", url: "pmtiles://" + archiveUrl, encoding: "terrarium",
        tileSize: 256, maxzoom: 6, attribution: "NOAA NCEI ETOPO 2022 (CC0-1.0)",
      },
    },
    layers: [
      { id: "strategy-map-base", type: "background", paint: { "background-color": t.water[relief ? 2 : 0][1] } },
      { id: "physical-relief-color", type: "color-relief", source: "physical-relief", paint: { "color-relief-color": color } },
      { id: "physical-relief-shade", type: "hillshade", source: "physical-relief", paint: {
        "hillshade-exaggeration": relief?.shade ?? .23, "hillshade-illumination-direction": 315,
        "hillshade-shadow-color": relief?.shadow ?? "#121b1c",
        "hillshade-highlight-color": relief?.light ?? (midnight ? "#a8b9c5" : "#d2d7ca"),
        "hillshade-accent-color": relief?.accent ?? "#252d30",
      } },
    ],
    sky: { "atmosphere-blend": 0 },
  };
  if (visualPhysicalUrl) {
    // All geometry in this source is decorative. Gameplay selection and ownership
    // continue to use scenario regions; never query this source for political IDs.
    const landTint = midnight ? "#43535c" : t.land[0][1];
    const waterTint = relief ? t.water[4][1] : t.water.at(-2)[1];
    const inlandTint = relief?.inland ?? t.water.at(-3)[1];
    const naturalCover = {
      "obsidian-atlas": ["#304638", "#6a7455", "#56644a", "#8d8061", "#bcc8c1", "#45665f"],
      "midnight-earth": ["#253e38", "#5a6450", "#46564c", "#7d776d", "#a9b9c5", "#38575c"],
      "imperial-atlas": ["#4c5132", "#888054", "#6d7045", "#a18a62", "#c5c7b1", "#53665a"],
    }[relief ? DEFAULT_PHYSICAL_ATLAS : t.id];
    const coverColor = ["match", ["get", "kind"],
      "forest", naturalCover[0], "grass", naturalCover[1],
      ["shrub","tundra","moss","lichen"], naturalCover[2],
      "barren", naturalCover[3], "snow", naturalCover[4],
      ["wetland","mangrove"], naturalCover[5], landTint];
    style.sources["visual-physical"] = {
      type: "vector", url: "pmtiles://" + visualPhysicalUrl, maxzoom: vectorMaxZoom,
      attribution: "Overture Maps Foundation; © OpenStreetMap contributors (ODbL-1.0); Daylight Map Distribution; © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium (CC BY 4.0)",
    };
    const fill = (id, sourceLayer, color, opacity) => ({
      id, type: "fill", source: "visual-physical", "source-layer": sourceLayer,
      paint: { "fill-color": color, "fill-opacity": opacity, "fill-antialias": false },
    });
    // Preserve DEM gradients; the explicit physical land/ocean masks tint the
    // underlying relief independently, without clipping any scenario polygon.
    style.layers.splice(2, 0,
      fill("overture-visual-land", "land", landTint, relief ? .04 : .42),
      fill("overture-visual-cover", "land_cover", coverColor, relief?.coverOpacity ?? ["interpolate",["linear"],["zoom"],0,.06,4,.12,8,.16]),
    );
    // Water is above hillshade, below every political or scenario layer.
    // Ocean tint is deliberately translucent so bathymetry remains legible.
    style.layers.push(
      fill("overture-visual-ocean", "ocean", waterTint, relief?.oceanOpacity ?? .30),
      fill("overture-visual-water", "inland_water", inlandTint, relief ? .85 : .91),
      { id: "overture-visual-rivers", type: "line", source: "visual-physical",
        "source-layer": "river", minzoom: 6,
        paint: { "line-color": inlandTint, "line-opacity": .88,
          "line-width": ["interpolate",["linear"],["zoom"],6,.35,8,.7,12,1.4] } },
    );
  }
  return style;
}
