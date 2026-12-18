import { PHYSICAL_ATLAS_STYLES, normalizePhysicalAtlas } from "../Game/Map/physicalAtlas.js";
import { STREAM_STYLES, streamChoice } from "../Game/Map/streamPalettes.js";

// Stored separately from the legacy Esri ids. In particular ocean-dark and
// midnight-terrain already exist in historical worlds with different meaning.
export const atlasBasemapId = styleId => "ef-" + styleId;
function entry(style, online) {
  return Object.freeze({ id: atlasBasemapId(style.id), label: style.label, style, online });
}
export const SCENARIO_ATLASES = Object.freeze([
  ...PHYSICAL_ATLAS_STYLES.map(style => entry(style, false)),
  ...STREAM_STYLES.map(style => entry(style, true)),
]);
export const scenarioAtlas = id => SCENARIO_ATLASES.find(item => item.id === id);

// Only an explicit local streaming choice authorizes online requests.
// A scenario can name a style but can never supply an endpoint or consent.
export function scenarioAppearance(id, localAtlas, localStream) {
  const selected = scenarioAtlas(id);
  const stream = streamChoice(localStream);
  return {
    atlas: selected && !selected.online ? selected.style.id : normalizePhysicalAtlas(localAtlas),
    stream: !selected ? stream : selected.online && stream ? selected.style.id : "",
  };
}
