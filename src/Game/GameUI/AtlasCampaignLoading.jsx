import React from "react";
import "./atlasCampaignLoading.css";

// Original schematic graticule: not geographic data and not a map renderer.
// The longitude bands travel behind the circular mask, independently of text.
export default function AtlasCampaignLoading({ gameName, scenarioName, countryName, status }) {
  return (
    <div className="ef-campaign-loading" role="status" aria-live="polite">
      <svg className="ef-loading-globe" viewBox="0 0 320 320" aria-hidden="true">
        <defs><clipPath id="ef-globe-mask"><circle cx="160" cy="160" r="127" /></clipPath></defs>
        <circle cx="160" cy="160" r="153" fill="none" stroke="currentColor" opacity=".25" />
        <circle cx="160" cy="160" r="127" fill="none" stroke="currentColor" />
        <g clipPath="url(#ef-globe-mask)" fill="none" stroke="currentColor">
          {[70,105,160,215,250].map(y => <path key={y} d={`M30 ${y} Q160 ${y + (160-y)*.25} 290 ${y}`} />)}
          <g className="ef-loading-longitudes">
            {Array.from({ length: 21 }, (_,i) => <path key={i} d={`M${-160+i*40} 30 Q${-200+i*40} 160 ${-160+i*40} 290`} />)}
          </g>
        </g>
      </svg>
      <div className="ef-loading-copy">
        <img src="/logo.png" alt="" width="48" height="48" />
        <h1>{gameName || scenarioName || "erafield"}</h1>
        <div>{[scenarioName !== gameName ? scenarioName : "", countryName].filter(Boolean).join(" · ")}</div>
        <p>{status}</p>
      </div>
    </div>
  );
}
