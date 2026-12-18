import React from "react";
import { MAP_SETTING_KEYS, setMapSettingValue, useMapSettingValue } from "../../runtime/mapSettings.js";
import { STREAM_STYLES, streamChoice } from "../Map/streamedStyle.js";
import "./cartography.css";

import StreetSample from "../Map/StreetSample.jsx";

export default function CartographyFields({ scenario = null }) {
  const selected = streamChoice(useMapSettingValue(MAP_SETTING_KEYS.cartography));
  const buildings = useMapSettingValue(MAP_SETTING_KEYS.buildings3D) === "1";
  const choose = id => setMapSettingValue(MAP_SETTING_KEYS.cartography, id);
  return <section className="ef-cartography" aria-label="Online maps">
    <div className="ef-cartography-head">
      <strong>Online maps</strong>
      <button type="button" aria-pressed={!selected} onClick={() => choose("")}>Offline only</button>
    </div>
    <p>Choosing a style streams modern map details from OpenFreeMap. It receives your IP address and the areas you view. Your offline atlas stays available.</p>
    <div className="ef-cartography-options" role="group" aria-label="Streaming style">
      {(scenario ? [scenario.style] : STREAM_STYLES).map(style =>
        <button key={style.id} type="button" aria-pressed={scenario ? Boolean(selected) : selected === style.id} onClick={() => choose(style.id)}>
          <StreetSample palette={style} />
          <span>{style.label}</span>
        </button>
      )}
    </div>
    <label>
      <input type="checkbox" checked={buildings} disabled={!selected}
        onChange={event => setMapSettingValue(MAP_SETTING_KEYS.buildings3D, event.target.checked ? "1" : "")} />
      <strong>3D buildings</strong>
    </label>
    <p>Zoom in to street level and tilt the map with the right mouse button. Buildings use modern footprints and estimated heights where available.</p>
  </section>;
}
