import { useState } from "react";
import { isWaterType, normalizeRegionTypes } from "../runtime/regionTypes.js";
import { canCreateRegionType, uniqueRegionTypeId } from "./regionTypeManagement.js";
import { ACCENT, inputStyle, panelSurface, pillButton } from "./editorStyles.js";

const column = { display: "grid", gap: 7, minWidth: 0, fontSize: 12, lineHeight: 1.4 };
const row = { display: "flex", gap: 7, alignItems: "center" };
const field = { ...inputStyle, minWidth: 0, fontSize: 12, padding: "6px 8px" };
const muted = { color: "var(--oh-ui-muted, rgba(255,255,255,.68))", fontSize: 11.5 };

export function useWaterBrush(doc, api) {
  const [diameter, setDiameter] = useState(100);
  const [choice, setChoice] = useState("");
  const [name, setName] = useState("");
  const [preview, report] = useState(null);
  const enabled = doc.activeTool === "water-brush";
  const water = enabled ? doc.types.filter(isWaterType) : [];
  const single = enabled && doc.selection.length === 1 ? api?.getRegionSummary(doc.selection[0]) : null;
  const existingType = water.find(t => t.id === single?.typeId);
  const type = existingType || water.find(t => t.id === choice) || water[0];
  const target = existingType ? single : null;
  const addType = () => {
    const id = uniqueRegionTypeId(doc.types, "water");
    const [sea] = normalizeRegionTypes([{ id, name: "Water", water: true, interactable: false, passable: true,
      includedInLabels: false, overrideColor: [60, 113, 142], unownedOpacity: 0.55 }]);
    doc.setTypes(types => canCreateRegionType(types) && !types.some(t => t.id === id) ? [...types, sea] : types);
    setChoice(id);
  };
  return {
    enabled, options: { targetId: target?.id, type, diameter, report },
    water, target, name, setName, setChoice, setDiameter, preview,
    canAdd: canCreateRegionType(doc.types), addType,
    startNew: () => { doc.setSelection([]); setName(""); },
  };
}

export function WaterBrushControls({ brush, onTypes, floating = false }) {
  const { water, target, name, setName, setChoice, setDiameter, preview, options } = brush;
  const { type, diameter } = options;
  const ready = preview?.apply && (target || name.trim());
  return <div style={floating ? { ...panelSurface, ...column, position: "fixed", zIndex: 36, top: 10, right: 12,
    width: "min(310px, calc(100vw - 72px))", maxHeight: "45dvh", overflowY: "auto",
    padding: 11, boxSizing: "border-box" } : column}>
    {!type ? <>
      <span>Water regions need a type with Water enabled.</span>
      {brush.canAdd && <button type="button" style={pillButton(true)} onClick={brush.addType}>Add water type</button>}
      <button type="button" style={pillButton(false)} onClick={onTypes}>Region types</button>
    </> : <>
      {target ? <div style={row}>
        <strong style={{ flex: 1, overflowWrap: "anywhere" }}>Extend {target.name || target.id}</strong>
        <button type="button" disabled={!!preview?.cancel} style={pillButton(false)} onClick={brush.startNew}>New region</button>
      </div> : <>
        <input style={field} aria-label="Water region name" placeholder="Water region name" value={name}
          maxLength={120} onChange={event => setName(event.target.value)} />
        {!floating && <select style={field} aria-label="Water region type" value={type.id} disabled={!!preview?.cancel}
          onChange={event => setChoice(event.target.value)}>
          {water.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>}
      </>}
      {!preview?.cancel && <label style={row}>Diameter
        <input aria-label="Brush diameter in pixels" type="range" min="8" max="360" step="2" value={diameter}
          onChange={event => setDiameter(Number(event.target.value))} style={{ accentColor: ACCENT, flex: 1, minWidth: 0 }} />
        <span style={{ fontVariantNumeric: "tabular-nums" }}>{diameter} px</span>
      </label>}
      <div role="status" style={muted}>{preview?.error || (preview?.apply ?
        "Check the highlighted area is water before applying." : preview?.cancel ? "Clipping around existing regions..." :
          "Drag over empty space. Existing regions stay protected. Select a water region to extend it.")}</div>
      {preview?.cancel && <div style={row}>
        <button type="button" style={{ ...pillButton(false), flex: 1 }} onClick={preview.cancel}>Cancel</button>
        <button type="button" disabled={!ready} style={{ ...pillButton(!!ready), flex: 1, opacity: ready ? 1 : .55 }}
          onClick={() => preview.apply(name)}>Apply stroke</button>
      </div>}
    </>}
  </div>;
}
