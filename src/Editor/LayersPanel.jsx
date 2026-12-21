/*!
 * Open Historia Map Editor - native map layer visibility workspace.
 * The OpenLayers layers own visibility; the UI never writes scenario layer data.
 */
import { useEffect, useRef, useState } from "react";
import { PRIVATE_DESKTOP_BUILD, PRIVATE_BUILD } from "../runtime/privateBuild.js";
import { collectStreets, streetKeys, streetPack, streetVersion } from "./streetAtlas.js";
import { useBrowserOnline } from "../runtime/networkStatus.js";
import Panel from "./Panel.jsx";
import { pillButton } from "./editorStyles.js";
import {
  WorkspaceActions, WorkspaceHeading, WorkspaceStats, workspaceCard, workspaceMuted,
} from "./EditorWorkspaceControls.jsx";
import { EDITOR_LAYER_DEFS, overlayVisibilityPatch } from "./editorLayerVisibility.js";

const MAP_EDITOR_LAYER_OPTIONS = EDITOR_LAYER_DEFS;

function StreetDownload({ map, online, onChange, saved }) {
  const running = useRef(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    setBusy(false);
    setNote("");
    return () => { running.current?.abort(); running.current = null; };
  }, [map, saved]);
  async function locate() {
    if (!map || running.current) return;
    const job = new AbortController();
    running.current = job;
    setBusy(true);
    try {
      const area = await streetPack(null, job.signal, true);
      if (running.current !== job) return;
      if (!Array.isArray(area?.center) || area.center.length !== 2 || !area.center.every(Number.isFinite)
          || !Number.isFinite(area.resolution) || area.resolution <= 0) throw Error("No saved area");
      map.getView().setCenter(area.center);
      map.getView().setResolution(area.resolution);
      setNote("");
    } catch {
      if (running.current === job) setNote("No saved area found. Download an area while online first.");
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
    <div style={workspaceMuted}>Download the visible area and nearby zoom levels for offline editing. This replaces the last saved area on this device.</div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {saved
        ? <button type="button" style={pillButton(false)} disabled={busy || !map} onClick={locate}>Go to saved area</button>
        : <button type="button" style={pillButton(false)} disabled={!busy && (!online || !map)} onClick={save}>{busy ? "Cancel download" : "Download current area"}</button>}
      <button type="button" style={pillButton(saved)} disabled={busy || (!online && saved)} onClick={() => { setNote(""); onChange(saved ? true : "saved"); }}>{saved ? "Use live streets" : "Use saved streets"}</button>
    </div>
    {note && <span role="status" style={workspaceMuted}>{note}</span>}
  </div>;
}

export default function LayersPanel({ api, onClose, streetStatus, streetReference = false, onStreetReferenceChange, hasCustomBackground = false }) {
  const online = useBrowserOnline();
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
    <WorkspaceHeading title="Modern streets reference"
      detail="Use OpenStreetMap street and modern boundary context while tracing. This is a temporary visual aid, not a replacement for your scenario's historical map."/>
    <label style={{ ...workspaceCard, display: "flex", alignItems: "center", gap: 12, cursor: hasCustomBackground ? "not-allowed" : "pointer" }}>
      <span style={{ flex: 1, display: "grid", gap: 3 }}>
        <strong style={{ fontSize: 12.5 }}>Show OpenStreetMap street reference</strong>
        <span style={workspaceMuted}>Online map detail and current geographical context; available boundaries depend on OSM zoom and styling.</span>
      </span>
      <input type="checkbox" aria-label="Show OpenStreetMap street reference" checked={Boolean(streetReference)}
        disabled={!streetReference && (hasCustomBackground || (PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD))}
        onChange={(event) => onStreetReferenceChange?.(event.target.checked)}/>
    </label>
    {PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD && <p style={workspaceMuted}>Street reference is available in the desktop editor.</p>}
    <div style={workspaceMuted}>
      The temporary view is never stored in a map document or exported to a campaign.
      An imported custom background takes precedence. OpenStreetMap's modern boundaries are
      reference geography, not the historical borders being authored.
    </div>
    {PRIVATE_DESKTOP_BUILD && streetReference && !hasCustomBackground && <>
      <span role="status" style={workspaceMuted}>{streetStatus}</span>
      <StreetDownload map={api?.map} online={online} saved={streetReference === "saved" || !online} onChange={onStreetReferenceChange}/>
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
