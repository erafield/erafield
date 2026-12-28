/*!
 * Open Historia Map Editor - native map layer visibility workspace.
 * The OpenLayers layers own visibility; the UI never writes scenario layer data.
 */
import { useEffect, useRef, useState } from "react";
import { PRIVATE_DESKTOP_BUILD, PRIVATE_BUILD } from "../runtime/privateBuild.js";
import { acceptFor } from "../runtime/fileAccept.js";
import { confirmDialog } from "../runtime/uiDialog.js";
import { toLonLat } from "ol/proj.js";
import { REFERENCE_STYLES, sameMapProvider, streamPalette } from "../Game/Map/streamPalettes.js";
import { openStreetArchive } from "./localStreetArchive.js";
import { streetViews, clearStreets, collectStreets, streetKeys, streetPack, streetVersion } from "./streetAtlas.js";
import { useBrowserOnline } from "../runtime/networkStatus.js";
import Panel from "./Panel.jsx";
import { pillButton } from "./editorStyles.js";
import {
  WorkspaceActions, WorkspaceHeading, WorkspaceStats, workspaceCard, workspaceMuted,
} from "./EditorWorkspaceControls.jsx";
import { EDITOR_LAYER_DEFS, overlayVisibilityPatch } from "./editorLayerVisibility.js";

const selectStyle = { ...pillButton(false), width: "100%", background: "#182e32", color: "#ede7d7" };
const MAP_EDITOR_LAYER_OPTIONS = EDITOR_LAYER_DEFS;

function StreetDownload({ map, online, onChange, saved }) {
  const running = useRef(null);
  const [busy, setBusy] = useState(false);
  const [views, setViews] = useState([]);
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    setBusy(false);
    setNote("");
    const job = new AbortController();
    if (saved) streetViews(job.signal).then(list => {
      if (!job.signal.aborted) { setViews(list); setIndex(0); }
    }).catch(() => { if (!job.signal.aborted) setNote("Could not read saved areas."); });
    return () => { job.abort(); running.current?.abort(); running.current = null; };
  }, [map, saved]);
  function locate() {
    const area = views[index];
    if (!map || !area || !Array.isArray(area.center) || area.center.length !== 2 ||
        !area.center.every(Number.isFinite) || !Number.isFinite(area.resolution) || area.resolution <= 0) return;
    map.getView().setCenter(area.center);
    map.getView().setResolution(area.resolution);
  }
  async function clear() {
    const job = new AbortController();
    running.current = job;
    setBusy(true);
    try {
      if (!await confirmDialog("Remove all downloaded street areas from this device?", {
        confirmLabel: "Clear saved areas", danger: true,
      })) return;
      await clearStreets(job.signal);
      if (running.current === job) { setViews([]); onChange(false); }
    } catch {
      if (running.current === job) setNote("Could not clear saved areas.");
    } finally {
      if (running.current === job) { running.current = null; setBusy(false); }
    }
  }
  async function save() {
    if (running.current) { running.current.abort(); return; }
    const job = new AbortController();
    running.current = job;
    setBusy(true);
    setNote("");
    try {
      const view = map.getView();
      const bookmark = { center: view.getCenter(), resolution: view.getResolution() };
      const keys = streetKeys(view.calculateExtent(map.getSize()), bookmark.resolution);
      const version = await streetVersion(job.signal);
      const area = await collectStreets(keys, version, job.signal);
      await streetPack({ ...area, view: bookmark }, job.signal);
      if (running.current === job) setNote("Area saved. Switch to saved streets to use it offline.");
    } catch {
      if (running.current === job) setNote(job.signal.aborted ? "Download cancelled." : "Could not save this view. Try a smaller area or check the connection.");
    } finally {
      if (running.current === job) { running.current = null; setBusy(false); }
    }
  }
  return <div style={{ display: "grid", gap: 6 }}>
    <div style={workspaceMuted}>Save this view and nearby zoom levels. Other areas stay available in both street styles.</div>
    {saved && views.length > 0 && <select style={selectStyle} aria-label="Saved street areas" value={index} onChange={e => setIndex(Number(e.target.value))}>
      {views.map(({ center, resolution }, i) => <option key={i} value={i}>
        {toLonLat(center).reverse().map(n => n.toFixed(3)).join(", ")} · z{map?.getView().getZoomForResolution(resolution).toFixed(1)}
      </option>)}
    </select>}
    {saved && !views.length && <span style={workspaceMuted}>No saved areas yet.</span>}
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {saved
        ? <button type="button" style={pillButton(false)} disabled={busy || !map || !views.length} onClick={locate}>Go to saved area</button>
        : <button type="button" style={pillButton(false)} disabled={!busy && (!online || !map)} onClick={save}>{busy ? "Cancel download" : "Download current area"}</button>}
      <button type="button" style={pillButton(saved)} disabled={busy || (!online && saved)} onClick={() => { setNote(""); onChange(saved ? true : "saved"); }}>{saved ? "Use live streets" : "Use saved streets"}</button>
    </div>
    {saved && views.length > 0 && <button type="button" disabled={busy} style={pillButton(false)} onClick={clear}>Clear saved areas</button>}
    {note && <span role="status" style={workspaceMuted}>{note}</span>}
  </div>;
}

export default function LayersPanel({ api, onClose, streetStatus, streetReference = false, onStreetReferenceChange,
  referenceStyle = "streets", onReferenceStyle, onStreetArchive, hasCustomBackground = false }) {
  const online = useBrowserOnline();
  const palette = streamPalette(referenceStyle);
  const [fileError, setFileError] = useState("");
  const opening = useRef(0);
  useEffect(() => () => { opening.current++; }, []);
  async function loadArchive(file) {
    if (!file) return;
    const token = ++opening.current;
    setFileError("");
    try {
      const archive = await openStreetArchive(file);
      if (token !== opening.current) return;
      onStreetArchive(archive);
      onStreetReferenceChange("archive");
    } catch {
      if (token === opening.current) setFileError("Choose a PMTiles v3 file with OpenMapTiles roads and boundaries.");
    }
  }
  const [vis, setVis] = useState(() =>
    Object.fromEntries(MAP_EDITOR_LAYER_OPTIONS.map(({ key }) => [key, api?.getLayerVisibility?.(key) ?? true])),
  );
  const enabled = MAP_EDITOR_LAYER_OPTIONS.filter(({ key }) => vis[key]).length;
  const set = (key, value) => {
    api?.setLayerVisibility?.(key, value);
    setVis((current) => ({ ...current, [key]: value }));
  };
  const bulk = (mode) => {
    const patch = overlayVisibilityPatch(mode);
    for (const [key, show] of Object.entries(patch)) api?.setLayerVisibility?.(key, show);
    setVis(patch);
  };

  return <Panel title="Map layers" icon="layers" onClose={onClose} width={460}>
    <WorkspaceHeading title="Visibility & inspection" detail="Decide what you see while editing. These controls change only the editor canvas, not the saved scenario's geography."/>
    <WorkspaceStats items={[
      { label: "Available layers", value: MAP_EDITOR_LAYER_OPTIONS.length },
      { label: "Visible", value: enabled },
      { label: "Hidden", value: MAP_EDITOR_LAYER_OPTIONS.length - enabled },
    ]}/>
    <WorkspaceActions>
      <button type="button" style={pillButton(false)} onClick={() => bulk("show-all")}>Show all</button>
      <button type="button" style={pillButton(false)} onClick={() => bulk("regions-only")}>Focus on political regions</button>
    </WorkspaceActions>
    <WorkspaceHeading title="Map reference"
      detail="Trace modern geography without changing scenario borders. A custom background takes precedence."/>
    {PRIVATE_DESKTOP_BUILD && <select style={selectStyle} aria-label="Reference style" value={referenceStyle} onChange={e => {
      opening.current++;
      setFileError("");
      if (!sameMapProvider(palette, streamPalette(e.target.value))) onStreetReferenceChange(false);
      onReferenceStyle(e.target.value);
    }}>
      {REFERENCE_STYLES.map(style => <option key={style.id} value={style.id}>{style.label}</option>)}
    </select>}
    <label style={{ ...workspaceCard, display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ flex: 1, display: "grid", gap: 3 }}>
        <strong style={{ fontSize: 12.5 }}>{palette.satellite ? "Show satellite reference" : "Show OpenStreetMap street reference"}</strong>
        <span style={workspaceMuted}>{palette.satellite
          ? "Offline satellite overview to zoom 6. Online detail shares your IP and viewed area with NASA and Terrascope."
          : PRIVATE_DESKTOP_BUILD ? "Offline major roads and borders to zoom 7. Live streets share your IP and viewed area with OpenFreeMap and show administrative levels 1-6 where mapped."
          : "Available boundaries depend on OpenStreetMap coverage and zoom."}</span>
      </span>
      <input type="checkbox" aria-label={palette.satellite ? "Show satellite reference" : "Show OpenStreetMap street reference"} checked={Boolean(streetReference)}
        disabled={!streetReference && (hasCustomBackground || (PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD))}
        onChange={event => {
          opening.current++;
          onStreetReferenceChange?.(event.target.checked && (PRIVATE_DESKTOP_BUILD ? "overview" : true));
        }}/>
    </label>
    {PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD && <p style={workspaceMuted}>Map reference is available in the desktop editor.</p>}
    {PRIVATE_DESKTOP_BUILD && !hasCustomBackground && <>
      {streetReference && streetReference !== "archive" && streetReference !== "saved" && <label style={workspaceMuted}>
        <input type="checkbox" checked={streetReference === true} disabled={!online && streetReference !== true}
          onChange={event => onStreetReferenceChange(event.target.checked ? true : "overview")} />
        {" "}Enable online detail
      </label>}
      {streetReference && <span role="status" style={{ ...workspaceMuted, overflowWrap: "anywhere" }}>{streetStatus}</span>}
      {!palette.satellite && <>
        {!streetReference || streetReference === "archive" || streetReference === "overview"
          ? <button type="button" style={pillButton(false)} onClick={() => { opening.current++; onStreetReferenceChange("saved"); }}>Use saved streets</button>
          : <StreetDownload map={api?.map} online={online} saved={streetReference === "saved" || !online} onChange={onStreetReferenceChange}/>}
        <label style={{ ...workspaceMuted, display: "grid", gap: 4 }}>
          Open local OpenMapTiles street archive (.pmtiles)
          <input type="file" accept={acceptFor(".pmtiles")} style={{ maxWidth: "100%", minWidth: 0 }}
            onChange={e => { loadArchive(e.target.files[0]); e.target.value = ""; }}/>
        </label>
        {fileError && <span role="alert" style={workspaceMuted}>{fileError}</span>}
      </>}
    </>}
    {["Geography", "Scenario objects", "War geography"].map((group) =>
      <section key={group} style={{ display: "grid", gap: 6 }} aria-label={group}>
        <WorkspaceHeading title={group}/>
        {MAP_EDITOR_LAYER_OPTIONS.filter((row) => row.group === group).map(({ key, label, description }) =>
          <label key={key} style={{ ...workspaceCard, display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
            <span style={{ flex: 1, minWidth: 0, display: "grid", gap: 3 }}>
              <strong style={{ fontSize: 12.5 }}>{label}</strong>
              <span style={workspaceMuted}>{description}</span>
            </span>
            <input type="checkbox" aria-label={label} checked={Boolean(vis[key])}
              onChange={(event) => set(key, event.target.checked)} />
          </label>,
        )}
      </section>,
    )}
    <div style={{ ...workspaceCard, ...workspaceMuted }}>
      Terrain areas and climate zones appear while their corresponding Terrain & War tab or drawing tool is active. They are not ordinary persistent visibility layers.
    </div>
  </Panel>;
}
