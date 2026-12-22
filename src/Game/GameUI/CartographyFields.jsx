import React from "react";
import { MAP_SETTING_KEYS, setMapSettingValue, useMapSettingValue } from "../../runtime/mapSettings.js";
import { ONLINE_STYLES, isReferenceStyle, streamChoice, sameMapProvider, streamPalette } from "../Map/streamPalettes.js";
import "./cartography.css";

import StreetSample from "../Map/StreetSample.jsx";

export default function CartographyFields({ scenario = null, offlineId = "" }) {
  const selected = streamChoice(useMapSettingValue(MAP_SETTING_KEYS.cartography));
  const active = streamPalette(selected);
  const reference = scenario ? scenario.style.id : isReferenceStyle(selected) ? selected : offlineId;
  const hybrid = isReferenceStyle(reference);
  const authorized = scenario ? sameMapProvider(scenario.style, active) : Boolean(active);
  const buildings = useMapSettingValue(MAP_SETTING_KEYS.buildings3D) === "1";
  const choose = id => setMapSettingValue(MAP_SETTING_KEYS.cartography, id);
  const detail = hybrid && (scenario ? authorized : selected === reference);
  return <section className="ef-cartography" aria-label="Online maps">
    <div className="ef-cartography-head">
      <strong>Online maps</strong>
      <button type="button" aria-pressed={!authorized} onClick={() => choose("")}>Offline only</button>
    </div>
    <p>Online detail shares your IP address and the area you view with OpenFreeMap for streets or NASA and Terrascope for satellite imagery.</p>
    {hybrid && <label>
      <input type="checkbox" checked={detail} onChange={event => choose(event.target.checked ? reference : "")} />
      <strong>Enable online detail for {streamPalette(reference).label}</strong>
    </label>}
    {(!scenario || !hybrid) && <div className="ef-cartography-options" role="group" aria-label="Streaming style">
      {(scenario ? [scenario.style] : ONLINE_STYLES).map(style =>
        <button key={style.id} type="button" aria-pressed={scenario ? authorized : selected === style.id} onClick={() => choose(style.id)}>
          <StreetSample palette={style} />
          <span>{style.label}</span>
        </button>
      )}
    </div>}
    <label>
      <input type="checkbox" checked={buildings} disabled={!authorized || active?.satellite}
        onChange={event => setMapSettingValue(MAP_SETTING_KEYS.buildings3D, event.target.checked ? "1" : "")} />
      <strong>3D buildings</strong>
    </label>
    <p>Zoom in to street level and tilt the map with the right mouse button. Buildings use modern footprints and estimated heights where available.</p>
  </section>;
}
