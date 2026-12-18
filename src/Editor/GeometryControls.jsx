import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ACCENT, inputStyle, pillButton } from "./editorStyles.js";

const hint = { color: "var(--oh-ui-muted, rgba(255,255,255,0.64))", fontSize: 11.5, lineHeight: 1.45 };
const row = { display: "flex", gap: 6, alignItems: "center", justifyContent: "space-between", fontSize: 12 };
const size = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KiB" : (n / 1048576).toFixed(2) + " MiB";
const number = n => n.toLocaleString();
const modes = [["lossless", "Lossless"], ["adaptive", "Adaptive"], ["custom", "Custom"]];

export default function GeometryControls({ api, selection, onClose }) {
  const [mode, setMode] = useState("lossless");
  const [tolerance, setTolerance] = useState(25);
  const [lockBorders, setLockBorders] = useState(true);
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify(selection);
  // A new request immediately disables the previous Apply, even during debounce.
  const request = useMemo(() => ({ api, key, mode, tolerance, lockBorders, retry }),
    [api, key, mode, tolerance, lockBorders, retry]);
  const result = response?.request === request ? response.value : null;
  useLayoutEffect(() => {
    let cancel;
    const receive = value => setResponse({ request, value });
    const timer = setTimeout(() => {
      const { api, key, mode, tolerance, lockBorders } = request;
      if (mode === "custom" && (!Number.isInteger(tolerance) || tolerance < 1 || tolerance > 2000)) {
        receive({ error: "Enter a whole number from 1 to 2,000 metres.", invalid: true });
        return;
      }
      try {
        cancel = api.previewOutlines(JSON.parse(key), { mode, tolerance, lockBorders }, receive);
      } catch {
        receive({ error: "Preview failed. Try a smaller selection." });
      }
    }, 180);
    return () => { clearTimeout(timer); cancel?.(); };
  }, [request]);
  const stats = result?.stats;
  const group = useRef(null);
  const ready = !!result;
  useLayoutEffect(() => {
    group.current?.closest("section")?.scrollIntoView({ block: "nearest" });
  }, [mode, ready]);
  return (
    <>
      <div ref={group} role="group" aria-label="Geometry detail" style={{ ...row, gap: 4 }}>
        {modes.map(([id, label]) => (
          <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}
            style={{ ...pillButton(mode === id), flex: 1, padding: "6px 3px", minWidth: 0 }}>{label}</button>
        ))}
      </div>
      {mode === "custom" && (
        <div style={row}>
          <span>Tolerance</span>
          <input type="range" min="1" max="2000" step="1" value={tolerance} aria-label="Tolerance in metres"
            onChange={event => setTolerance(Number(event.target.value))}
            style={{ flex: 1, minWidth: 0, accentColor: ACCENT }} />
          <input type="number" min="1" max="2000" step="1" value={tolerance} aria-label="Exact tolerance in metres"
            aria-invalid={!!result?.invalid} onChange={event => setTolerance(event.target.value === "" ? "" : Number(event.target.value))}
            style={{ ...inputStyle, width: 63, padding: "4px 5px", fontSize: 12, textAlign: "right" }} />
          <span>m</span>
        </div>
      )}
      <div style={hint}>
        {mode === "lossless" ? "Remove duplicates and redundant points on straight lines. Keep every bend." :
          mode === "adaptive" ? "Use the selection's typical point spacing to set the tolerance." :
            "Higher values allow larger changes to the outline."}
      </div>
      <label style={{ ...row, justifyContent: "flex-start", cursor: "pointer" }}>
        <input type="checkbox" checked={lockBorders} onChange={event => setLockBorders(event.target.checked)}
          style={{ margin: 0, accentColor: ACCENT }} />
        Lock borders between polities
      </label>
      <div role="status" aria-live="polite" style={{ display: "grid", gap: 5, fontVariantNumeric: "tabular-nums" }}>
        {!result && <span style={hint}>Checking neighbouring regions...</span>}
        {result?.error && <span style={hint}>{result.error}</span>}
        {stats && <>
          <div style={row}><span>Vertices</span><span>{number(stats.before)} → {number(stats.after)}</span></div>
          <div style={row} title="Geometry only, before compression. Includes affected neighbours.">
            <span>GeoJSON</span><span>{size(stats.beforeBytes)} → {size(stats.afterBytes)}</span>
          </div>
          <div style={row}><span>Max. shift</span><span>{stats.maxShift ? "≈ " + stats.maxShift.toFixed(2) : "0"} m</span></div>
          {mode === "adaptive" && <div style={row}><span>Tolerance</span><span>{number(stats.meters)} m</span></div>}
          {!!stats.neighbours && <strong style={hint}>{stats.neighbours === 1 ? "Also updates one neighbouring region." : `Also updates ${number(stats.neighbours)} neighbouring regions.`}</strong>}
          <span style={hint}>{result.apply ? "Dashed lines show the proposed outlines. Apply as one undo step." :
            "No points can be removed safely at these settings."}</span>
          {mode === "lossless" && <span style={hint}>To keep every vertex, use Documents → Export compact copy.</span>}
        </>}
      </div>
      <div style={row}>
        <button type="button" style={{ ...pillButton(false), flex: 1 }} onClick={onClose}>Cancel</button>
        {result?.error && !result.invalid ? <button type="button" style={{ ...pillButton(true), flex: 1 }} onClick={() => setRetry(n => n + 1)}>Retry</button> :
          <button type="button" disabled={!result?.apply}
            style={{ ...pillButton(!!result?.apply), flex: 1, opacity: result?.apply ? 1 : 0.5, cursor: result?.apply ? "pointer" : "default" }}
            onClick={() => { if (result?.apply?.()) onClose(); }}>Apply</button>}
      </div>
    </>
  );
}
