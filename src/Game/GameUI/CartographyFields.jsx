import React from "react";
import { MAP_SETTING_KEYS, setMapSettingValue, useMapSettingValue } from "../../runtime/mapSettings.js";
import { STREAM_STYLES, streamChoice } from "../Map/streamedStyle.js";
import "./cartography.css";

function StreetSample({ palette }) {
  // A palette key only. Opening Settings never requests map tiles.
  return <svg viewBox="0 0 128 58" aria-hidden="true">
    <rect width="128" height="58" fill={palette.land} />
    <path d="M0 0H43L35 13 13 22 0 17ZM91 38 114 32 128 46V58H100Z" fill={palette.park} />
    <g fill="none">
      <path d="M-5 40Q30 41 52 24T135 13" stroke={palette.water} strokeWidth="10" />
      <path d="M4 28 44 12 77 63M26 61 46 36 96 24 113 -3M84 -5 76 24 112 56M91 2 131 28M18 5 38 36 8 56" stroke={palette.road} opacity=".68" strokeWidth="1.25" />
      <path d="M-5 54 46 36 60 12 80 -5M46 36 76 24 134 34" stroke={palette.road} strokeWidth="3" />
    </g>
  </svg>;
}

export default function CartographyFields() {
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
      {STREAM_STYLES.map(style =>
        <button key={style.id} type="button" aria-pressed={selected === style.id} onClick={() => choose(style.id)}>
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
