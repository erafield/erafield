import { isReferenceStyle } from "../Game/Map/streamPalettes.js";
import { useEffect, useRef, useState } from "react";
import { getPmtilesArchive } from "../runtime/assets.js";
import { SCENARIO_ATLASES, scenarioAtlas } from "../runtime/scenarioAtlases.js";
import { PRIVATE_DESKTOP_BUILD } from "../runtime/privateBuild.js";
import { editorReliefReader, editorReliefUrl } from "./editorRelief.js";
import { builtinMapEntry } from "./scenarioMaps.js";
import StreetSample from "../Game/Map/StreetSample.jsx";
import "./scenarioAtlasPicker.css";

// Compare the same stretch of the Alps and Adriatic at each palette. The
// PMTiles cache shares the two local reads. No network preview or extra asset.
function ReliefPreview({ atlas }) {
  const canvas = useRef(null);
  const [unavailable, setUnavailable] = useState(!PRIVATE_DESKTOP_BUILD);
  useEffect(() => {
    if (!PRIVATE_DESKTOP_BUILD) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function paint() {
      const tile = editorReliefReader(getPmtilesArchive(editorReliefUrl()), atlas.id);
      const tiles = await Promise.all([16, 17].map(x => tile(5, x, 11, { signal })));
      if (signal.aborted) return;
      const ctx = canvas.current.getContext("2d");
      tiles.forEach((image, i) => ctx.drawImage(image, 256 * i, 0));
    }
    paint().catch(() => { if (!signal.aborted) setUnavailable(true); });
    return () => controller.abort();
  }, [atlas]);
  if (unavailable) {
    const ramp = [...atlas.style.water, ...atlas.style.land];
    return <svg viewBox={`0 0 ${ramp.length} 5`} preserveAspectRatio="none" aria-hidden="true">
      {ramp.map(([, color], i) => <rect x={i} width="1" height="5" key={i} fill={color} />)}
    </svg>;
  }
  return <canvas ref={canvas} width="512" height="256" aria-hidden="true" />;
}

export default function ScenarioAtlasPicker({ maps, onAdd, onStart, onRemove, children }) {
  const start = maps.find(map => map.starting);
  const current = scenarioAtlas(start?.builtinId);
  const [online, setOnline] = useState(Boolean(current?.online));
  const options = SCENARIO_ATLASES.filter(atlas => atlas.online === online && (PRIVATE_DESKTOP_BUILD || !isReferenceStyle(atlas.style.id)));
  const legacy = start?.kind === "builtin" && !current;
  return <section className="ef-scenario-atlas">
    <div className="ef-atlas-top">
      <div aria-live="polite">
        <span className="ef-atlas-caption">Starting map</span>
        <h2 data-no-translate>{legacy ? "Earth atlas" : start?.name}</h2>
      </div>
      <div className="ef-atlas-tabs" role="group" aria-label="Map source">
        <button type="button" aria-pressed={!online} onClick={() => setOnline(false)}>Offline</button>
        <button type="button" aria-pressed={online} onClick={() => setOnline(true)}>Online</button>
      </div>
    </div>
    <p>{online
      ? "Use Layers for a temporary reference. Players must enable the matching service in Settings or their offline atlas is used."
      : "Choose the starting map or add alternatives that players can switch to in Settings."}</p>
    {!online && PRIVATE_DESKTOP_BUILD && <p>Streets includes major roads and borders to zoom 7. Satellite shows July 2004 imagery to zoom 6. Enable online detail in Settings for closer views.</p>}
    <div className="ef-atlas-grid">
      {options.map(atlas => {
        const member = maps.find(map => map.builtinId === atlas.id);
        const selected = member?.starting;
        const makeStarting = () => onStart(member || builtinMapEntry(atlas.id));
        return <article key={atlas.id} data-atlas={atlas.id} data-starting={!!selected}>
          <div className="ef-atlas-preview">
            {online || isReferenceStyle(atlas.style.id) ? <StreetSample palette={atlas.style} /> : <ReliefPreview atlas={atlas} />}
          </div>
          <div className="ef-atlas-info">
            <h3 data-no-translate>{atlas.label}</h3>
            {selected ? <strong>★ Starting map</strong> :
              <div className="ef-atlas-actions">
                <button type="button" onClick={makeStarting}>Make starting map</button>
                <button type="button" aria-pressed={!!member}
                  aria-label={(member ? "Remove " : "Add ") + atlas.label}
                  onClick={() => member ? onRemove(member.key) : onAdd(atlas.id)}>
                  {member ? "✓ Added" : "+ Add"}
                </button>
              </div>}
          </div>
        </article>;
      })}
    </div>
    {!online && <p className="ef-atlas-credit">NOAA NCEI ETOPO 2022 · CC0-1.0 · NASA Earth Observatory · OpenFreeMap · OpenMapTiles · © OpenStreetMap contributors</p>}
    {children}
  </section>;
}
