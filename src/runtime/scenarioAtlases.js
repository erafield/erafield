import { PHYSICAL_ATLAS_STYLES, normalizePhysicalAtlas } from "../Game/Map/physicalAtlas.js";
import { STREAM_STYLES, isReferenceStyle, streamChoice, streamPalette, sameMapProvider } from "../Game/Map/streamPalettes.js";

// Stored separately from the legacy Esri ids. In particular ocean-dark and
// midnight-terrain already exist in historical worlds with different meaning.
export const atlasBasemapId = styleId => "ef-" + styleId;
function entry(style, online) {
  return Object.freeze({ id: atlasBasemapId(style.id), label: style.label, style, online });
}
export const SCENARIO_ATLASES = Object.freeze([
  ...PHYSICAL_ATLAS_STYLES.map(style => entry(style, false)),
  ...STREAM_STYLES.map(style => entry(style, !isReferenceStyle(style.id))),
]);
export const scenarioAtlas = id => SCENARIO_ATLASES.find(item => item.id === id);

// Only an explicit local streaming choice authorizes online requests.
// A scenario can name a style but can never supply an endpoint or consent.
export function scenarioAppearance(id, localAtlas, localStream) {
  const selected = scenarioAtlas(id);
  const stream = streamChoice(localStream);
  const authored = selected && !selected.online ? selected.style.id : "";
  const reference = authored || (isReferenceStyle(stream) ? stream : localAtlas);
  const allowDetail = selected && (selected.online || isReferenceStyle(authored))
    && sameMapProvider(selected.style, streamPalette(stream));
  return {
    atlas: normalizePhysicalAtlas(authored && !isReferenceStyle(authored) ? authored : localAtlas),
    reference: isReferenceStyle(reference) ? reference : "",
    // An earlier OpenFreeMap opt-in cannot authorize a different service.
    stream: !selected ? stream : allowDetail ? selected.style.id : "",
  };
}

const legacyStyles = new Map([
  ["ocean", "obsidian-atlas"], ["ocean-dark", "ocean-dark"],
  ["atlas-relief", "imperial-atlas"], ["atlas-relief-dark", "slate-atlas"],
  ["midnight-terrain", "midnight-terrain"], ["streets", "streets"],
  ["topo", "imperial-atlas"], ["terrain", "midnight-terrain"],
  ["shaded", "slate-atlas"], ["physical", "obsidian-atlas"],
  ["natgeo", "bright"], ["natgeo-dark", "dark"],
  ["light-gray", "positron"], ["dark-gray", "dark"],
  ["imagery", "satellite"], ["osm", "streets"], ["light", "positron"],
]);

// Only convert known built-ins in the editor copy. Custom maps, persisted
// player choices and stream consent remain independent of imported metadata.
export function currentAtlasMetadata(metadata) {
  const convert = id => legacyStyles.has(id) ? atlasBasemapId(legacyStyles.get(id)) : id;
  const basemap = convert(metadata.basemap);
  const own = Boolean(metadata.customBackground);
  const choices = Array.isArray(metadata.allowedBasemaps) ? metadata.allowedBasemaps
    : own ? [] : SCENARIO_ATLASES.map(atlas => atlas.id);
  const allowedBasemaps = [...new Set(choices.map(convert))].filter(id => own || id !== basemap);
  return { ...metadata, basemap, allowedBasemaps };
}
