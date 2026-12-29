import React, { useEffect, useRef, useState } from "react";
import { readOpenHistoriaFile, readOpenHistoriaKeys } from "../../runtime/openHistoriaFile.js";
import { acceptsEndpoint, applyOpenHistoriaSettings, parseOpenHistoriaSettings } from "../../runtime/openHistoriaSettings.js";
import { applyImportedLanguage } from "../../runtime/translator.js";
import { PLAY_BROWSER } from "../../runtime/web/playProviders.js";
import { getStoredLanguage, getStoredChatLanguage, languageDisplayName } from "../../runtime/i18n.js";
import { getMapSetting, getMapSettingDefaultOn, getMapSettingValue, MAP_SETTING_KEYS as M } from "../../runtime/mapSettings.js";
import "./openHistoriaImport.css";

function currentValue(key) {
    try {
        if (key === "ui_language") return languageDisplayName(getStoredLanguage());
        if (key === "ai_chat_language") return languageDisplayName(getStoredChatLanguage());
        if (key === M.labelFont) return getMapSettingValue(key) || "scenario default";
        if (key === M.scenarioTerrain) return getMapSettingValue(key) === "painted" ? "off" : "on";
        if (key === "Globe" || key === "Terrain") {
            const value = localStorage.getItem(key);
            return value === null ? "default" : value === "true" ? "on" : "off";
        }
        const defaultOn = [M.soundEffects, M.seasonsWeather, M.weatherEffects, M.liveSkipEvents, "ai_reasoning_enabled"];
        return (defaultOn.includes(key) ? getMapSettingDefaultOn(key) : getMapSetting(key)) ? "on" : "off";
    } catch { return "—"; }
}

function FileButton({ accept, onFile, children, busy }) {
    const input = useRef(null);
    return <>
        <input hidden ref={input} type="file" accept={accept} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onFile(file);
        }} />
        <button type="button" disabled={busy} onClick={() => input.current.click()}>{children}</button>
    </>;
}

function KeyFields({ targets, keys, onChange, busy, onFile }) {
    return <div className="ef-oh-keys">
        <p>OpenHistoria reports hide keys. Paste your own or choose a separate connections JSON file.</p>
        <p>{PLAY_BROWSER ? "Keys stay in this tab until reload." : "Keys are saved on this device with your AI connections."}</p>
        <FileButton accept=".json" onFile={onFile} busy={busy}>Choose key file</FileButton>
        {targets.map(({ id, name, label, endpoint }) =>
            <label key={id} className="ef-oh-field">
                <span data-no-translate>{label} · {name} {endpoint}</span>
                <input type="password" autoComplete="new-password" spellCheck={false} maxLength={4096}
                    disabled={busy} placeholder="API key" value={keys.get(id)?.value ?? ""}
                    onChange={event => onChange(id, endpoint, event.target.value)} />
            </label>)}
    </div>;
}

function Review({ report, finish }) {
    const [selected, setSelected] = useState(() => new Set(report.changes.map(c => c.key)));
    const [models, setModels] = useState(false);
    const [custom, setCustom] = useState({});
    const [includeKeys, setIncludeKeys] = useState(false);
    const [keys, setKeys] = useState(new Map());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const revision = useRef(0);
    useEffect(() => () => { revision.current++; }, []);
    const clearKeys = () => {
        revision.current++;
        setBusy(false);
        setError("");
        setKeys(new Map());
        setIncludeKeys(false);
    };
    const targets = models ? report.connections.flatMap(c => {
        const endpoint = custom[c.id]?.endpoint?.trim() || "";
        return (!c.host || custom[c.id]?.enabled) && acceptsEndpoint(c, endpoint) ? [{ ...c, endpoint }] : [];
    }) : [];
    const invalidAddress = models && report.connections.some(c => c.host && custom[c.id]?.enabled &&
        !targets.some(t => t.id === c.id));
    const readKeys = async file => {
        const version = ++revision.current;
        setBusy(true);
        setError("");
        setKeys(new Map());
        try {
            const loaded = await readOpenHistoriaKeys(file, targets);
            if (version !== revision.current) return;
            setKeys(new Map(targets.filter(c => loaded.has(c.id)).map(c =>
                [c.id, { value: loaded.get(c.id), endpoint: c.endpoint }])));
        } catch {
            if (version === revision.current) setError("No matching keys. Check the connection names, providers and addresses.");
        } finally {
            if (version === revision.current) setBusy(false);
        }
    };
    const apply = () => {
        let result;
        try {
            result = applyOpenHistoriaSettings(report, { selected, targets, includeKeys, keys });
        } catch {
            setError("Could not save settings. Check the keys and available device storage.");
            return;
        }
        clearKeys();
        finish(result);
        if (result.language) applyImportedLanguage(result.language);
        window.dispatchEvent(new Event("oh:ui-language-changed"));
    };
    const updateAddress = (id, value) => {
        clearKeys();
        setCustom({ ...custom, [id]: value });
    };
    return <>
        <div className="ef-oh-summary">
            <strong>Review settings</strong>
            <span>{selected.size} / {report.changes.length}</span>
        </div>
        {report.changes.length > 0 && <div className="ef-oh-grid">
            {report.changes.map(c => <label key={c.key} className="ef-oh-choice">
                <input type="checkbox" checked={selected.has(c.key)} onChange={() => {
                    const next = new Set(selected);
                    if (next.has(c.key)) next.delete(c.key);
                    else next.add(c.key);
                    setSelected(next);
                }} />
                <span>{c.label}</span>
                <small>{currentValue(c.key)} → <b>{c.display}</b></small>
            </label>)}
        </div>}
        {report.skippedModels > 0 && <p>Some models are unsupported or incomplete and will be skipped.</p>}
        {report.entries.length > 0 && <>
            <label className="ef-oh-check">
                <input type="checkbox" checked={models} onChange={() => {
                    clearKeys();
                    setCustom({});
                    setModels(!models);
                }} />
                <strong>Include AI models</strong>
            </label>
            {models && <>
                <p>Models go at the end of your fallback list. Existing connections and task choices are kept. Duplicate names are skipped.</p>
                <ol className="ef-oh-list">
                    {report.entries.map(entry => {
                        const c = report.connections.find(item => item.id === entry.connectionId);
                        const active = targets.some(item => item.id === c.id);
                        return <li key={entry.id} data-active={active}>
                            <span data-no-translate>{c.label} · {c.name} / {entry.model || "default model"}</span>
                            {report.picks.filter(p => p.entryId === entry.id).map(p => <small key={p.key}>{p.label}</small>)}
                            {!active && <small>Skipped</small>}
                        </li>;
                    })}
                </ol>
                {report.connections.filter(c => c.host).map(c => <div key={c.id}>
                    <label className="ef-oh-check">
                        <input type="checkbox" checked={!!custom[c.id]?.enabled}
                            onChange={event => updateAddress(c.id, { enabled: event.target.checked, endpoint: "" })} />
                        <span>Trust custom endpoint</span>
                        <strong data-no-translate>{c.name} · {c.host}</strong>
                    </label>
                    {custom[c.id]?.enabled && <label className="ef-oh-field">
                        Enter the full URL you trust for this host. Future requests and any key will go there.
                        <input type="url" autoComplete="off" spellCheck={false} value={custom[c.id].endpoint}
                            placeholder="https://" onChange={event => updateAddress(c.id, { enabled: true, endpoint: event.target.value })} />
                    </label>}
                </div>)}
                {invalidAddress && <p role="alert">Use a supported address matching the reported host.</p>}
                {targets.length > 0 && !invalidAddress && <>
                    <label className="ef-oh-check">
                        <input type="checkbox" checked={includeKeys} onChange={() => {
                            clearKeys();
                            setIncludeKeys(!includeKeys);
                        }} />
                        <strong>Include API keys</strong>
                    </label>
                    {includeKeys && <KeyFields targets={targets} keys={keys} busy={busy} onFile={readKeys}
                        onChange={(id, endpoint, value) => {
                            const next = new Map(keys);
                            if (value) next.set(id, { value, endpoint });
                            else next.delete(id);
                            setKeys(next);
                            setError("");
                        }} />}
                </>}
            </>}
        </>}
        {error && <p role="alert">{error}</p>}
        <div className="ef-oh-actions">
            <button type="button" className="ef-oh-primary" onClick={apply}
                disabled={busy || invalidAddress || (!selected.size && !targets.length) || (includeKeys && !keys.size)}>
                Apply selected settings
            </button>
        </div>
    </>;
}

export default function OpenHistoriaImport({ onboarding = false, onDone }) {
    const [open, setOpen] = useState(false);
    const [source, setSource] = useState("main");
    const [report, setReport] = useState(null);
    const [result, setResult] = useState(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const revision = useRef(0);
    useEffect(() => () => { revision.current++; }, []);
    const reset = () => {
        revision.current++;
        setBusy(false);
        setFailed(false);
        setResult(null);
        setReport(null);
    };
    const load = async file => {
        reset();
        const version = revision.current;
        setBusy(true);
        try {
            const text = await readOpenHistoriaFile(file);
            if (version === revision.current) setReport(parseOpenHistoriaSettings(text, source));
        } catch {
            if (version === revision.current) setFailed(true);
        } finally {
            if (version === revision.current) setBusy(false);
        }
    };
    return <section className="ef-oh" data-open={open} aria-label="Import from OpenHistoria">
        {!open ? <button className="ef-oh-start" type="button" onClick={() => setOpen(true)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>
            </svg>
            Import from OpenHistoria
        </button> : result ? <>
            <strong role="status">Import complete</strong>
            <p>Settings applied <b>{result.updated}</b> · Connections added <b>{result.added}</b> · Skipped <b>{result.skipped}</b></p>
            <button type="button" className="ef-oh-primary" onClick={() => {
                reset();
                setOpen(false);
                onDone?.(onboarding && !!result.language);
            }}>Done</button>
        </> : <>
            <div className="ef-oh-summary">
                <strong>Import from OpenHistoria</strong>
                <button type="button" onClick={() => { reset(); setOpen(false); }}>Cancel</button>
            </div>
            <p>In the selected OpenHistoria app, open Settings → Diagnostics → Save log file.</p>
            <div className="ef-oh-actions">
                <div role="group" aria-label="OpenHistoria version">
                    {["main", "beta"].map(channel =>
                        <button key={channel} type="button" aria-pressed={channel === source} onClick={() => {
                            if (channel !== source) { reset(); setSource(channel); }
                        }}>{channel === "main" ? "Main" : "Beta"}</button>)}
                </div>
                <FileButton accept=".txt,.zip" onFile={load} busy={busy}>Choose report or ZIP</FileButton>
            </div>
            <p>Only compatible settings are applied. From a game ZIP we read only settings.txt. Files stay on this device.</p>
            {busy && <p role="status">Reading settings…</p>}
            {failed && <p role="alert">No compatible settings found. Choose an OpenHistoria diagnostics log or settings.txt.</p>}
            {report && <Review report={report} finish={setResult} />}
        </>}
    </section>;
}
