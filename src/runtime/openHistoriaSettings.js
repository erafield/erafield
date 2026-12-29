import { LANGUAGES, hasShippedPack } from "./i18n.js";
import { LABEL_FONT_SUGGESTIONS, MAP_SETTING_KEYS as M, refreshImportedMapSettings } from "./mapSettings.js";
import { AI_TASK_ROUTING, PROVIDER_OPTIONS, describeEntry, importFallbackConnections } from "../Game/AI/providerConfig.js";
import { normalizeStructuredMode } from "../Game/AI/structuredMode.js";
import { PLAY_BROWSER, playEndpointAllowed } from "./web/playProviders.js";
import { validImportedKey } from "./openHistoriaFile.js";

const MARKER = "-- Settings when this file was saved --";
const SWITCHES = [
    ["Sound", "Sound effects", M.soundEffects],
    ["Map", "3D Globe", "Globe"],
    ["Map", "3D Terrain", "Terrain"],
    ["Map", "Hide country labels", M.hideCountryLabels],
    ["Map", "Seasons and weather", M.seasonsWeather],
    ["Map", "Weather effects", M.weatherEffects],
    ["Map", "Disable idle globe rotation", M.disableIdleRotation],
    ["Map", "Disable camera movement during events", M.disableEventCamera],
    ["AI", "Model reasoning", "ai_reasoning_enabled"],
    ["AI", "Limit AI generation", M.limitAiGeneration],
    ["AI", "Generate long time skips in segments", M.chunkLongJumps],
    ["AI", "Show time skip events as they are written", M.liveSkipEvents],
    ["AI", "Stop when my events fail", M.stopOnPlayerFailures],
    ["AI", "Batch background AI tasks", M.batchBackgroundTasks],
];
const supported = new Set(["gemini", "openai", "anthropic", "openai-compatible", "anthropic-compatible"]);
const custom = provider => provider.endsWith("-compatible");
const invalid = () => { throw new Error("Invalid OpenHistoria settings"); };
const safeName = s => /^[\p{L}\p{N} _.,()+-]{1,80}$/u.test(s) && !/(?:sk-|AIza|AQ\.|user_|[a-zA-Z0-9_-]{40})/.test(s);
const allowedModel = s => typeof s === "string" && (/^[a-zA-Z0-9_][a-zA-Z0-9_.:+/-]{0,159}$/.test(s) &&
    !/(?:^sk-|^AIza|^AQ\.|^user_|\.\.|\/\/)/.test(s) || s === "(provider default)");

function hostOf(text) {
    if (!text || text.length > 255 || !/^[a-z0-9.:[\]-]+$/i.test(text)) return "";
    try {
        const url = new URL("https://" + text);
        return url.host === text.toLowerCase() ? url.host : "";
    } catch { return ""; }
}

export function acceptsEndpoint(connection, endpoint) {
    if (!supported.has(connection.provider)) return false;
    if (custom(connection.provider)) {
        if (!connection.host || !endpoint || endpoint.length > 512 || /[\\?#@\s]/.test(endpoint)) return false;
        try {
            const url = new URL(endpoint);
            if (url.host !== connection.host || url.username || url.password ||
                !(url.protocol === "https:" || (url.protocol === "http:" &&
                ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) return false;
        } catch { return false; }
    } else if (endpoint !== "") return false;
    return !PLAY_BROWSER || playEndpointAllowed(connection.provider, endpoint);
}

// Only the delimited block is authoritative. Never treat log lines, game
// data, custom parameters or values on "API key" lines as preferences.
function readBlock(text) {
    if (typeof text !== "string" || text.length > 8 * 1024 * 1024) invalid();
    const raw = text.replace(/^\uFEFF/, "").trimStart().replace(/\r\n?/g, "\n");
    if (!raw.startsWith(MARKER + "\n") && !/^OPEN HISTORIA (?:—|-) DIAGNOSTICS LOG\n/.test(raw)) invalid();
    const start = raw.indexOf(MARKER + "\n");
    if (start < 0 || (start && raw[start - 1] !== "\n") || raw.lastIndexOf(MARKER) !== start) invalid();
    const lines = raw.slice(start + MARKER.length + 1, start + MARKER.length + 1 + 262145).split("\n");
    const fields = new Map(), models = [];
    let section, entry, length = 0;
    for (const line of lines) {
        if (!line || line.startsWith("-- ")) break;
        length += line.length + 1;
        if (length > 262144) invalid();
        if (/^[^ \t].*:$/.test(line)) {
            section = line.slice(0, -1);
            entry = null;
            continue;
        }
        const field = /^  (.{1,128}?): (.*)$/.exec(line);
        if (!field || !section) continue;
        if (section === "Display" && line.startsWith("  Reduce motion: Map camera: ")) {
            fields.set("Display/Map camera", line.slice("  Reduce motion: Map camera: ".length).split(" (")[0]);
            continue;
        }
        const [, label, value] = field;
        if (section === "AI") {
            if (/^Entry \d+$/.test(label)) {
                if (models.length >= 64 || label !== "Entry " + (models.length + 1)) invalid();
                entry = { title: value };
                models.push(entry);
                continue;
            }
            if (["Model", "Structured output", "Endpoint", "Strict tool schema"].includes(label)) {
                if (entry && Object.hasOwn(entry, label)) invalid();
                if (entry) entry[label] = value;
                continue;
            }
        }
        const key = section + "/" + label;
        if (fields.has(key)) fields.set(key, null);
        else fields.set(key, value);
    }
    return { fields, models };
}

export function parseOpenHistoriaSettings(text, source) {
    if (!["main", "beta"].includes(source)) invalid();
    const { fields, models } = readBlock(text);
    const changes = [], connections = [], entries = [], picks = [];
    const add = (group, label, key, value, display) => changes.push({ group, label, key, value, display });
    for (const [label, key] of [["UI language", "ui_language"], ["AI chat language", "ai_chat_language"]]) {
        const language = LANGUAGES.find(l => l.name === fields.get("Display/" + label));
        if (language && (key !== "ui_language" || language.code === "en" || hasShippedPack(language.code))) {
            add("Display", label, key, language.code, language.name);
        }
    }
    const font = fields.get("Map/Label font");
    if (font === "scenario default" || LABEL_FONT_SUGGESTIONS.includes(font)) {
        add("Map", "Label font", M.labelFont, font === "scenario default" ? "" : font, font);
    }
    const detail = fields.get("Map/Show detailed maps");
    if (detail === "on" || detail === "off") {
        add("Map", "Show detailed maps", M.scenarioTerrain, detail === "on" ? "" : "painted", detail);
    }
    for (const [group, label, key] of SWITCHES) {
        let value = fields.get(group + "/" + label);
        // Main reports a combined switch. Beta can report camera motion
        // separately. An explicit per-map switch always takes precedence.
        if (value === undefined && [M.disableEventCamera, M.disableIdleRotation].includes(key)) {
            const motion = fields.get("Display/Reduce motion");
            if (source === "beta") value = fields.get("Display/Map camera");
            else if (motion === "on") value = "on";
        }
        if (value !== "on" && value !== "off") continue;
        add(group, label, key, ["Globe", "Terrain"].includes(key) ? String(value === "on") :
            (value === "on" ? "1" : "0"), value);
    }
    for (const row of models) {
        const option = PROVIDER_OPTIONS.find(o => supported.has(o.value) && row.title.endsWith(" (" + o.label + ")"));
        if (!option || !allowedModel(row.Model)) continue;
        const provider = option.value;
        const name = row.title.slice(0, -option.label.length - 3).trim();
        const host = custom(provider) ? hostOf(row.Endpoint) : "";
        if (!safeName(name) || (custom(provider) ? !host : row.Endpoint !== undefined ||
            (PLAY_BROWSER && !playEndpointAllowed(provider, "")))) continue;
        const strict = row["Strict tool schema"] === "on";
        let connection = connections.find(c => c.name === name && c.provider === provider && c.host === host);
        if (!connection) {
            connection = { id: connections.length + 1, name, provider, host, strict, label: option.label };
            connections.push(connection);
        }
        if (connection.strict !== strict) continue;
        entries.push({ id: entries.length + 1, connectionId: connection.id,
            model: row.Model === "(provider default)" ? "" : row.Model,
            structuredMode: normalizeStructuredMode(row["Structured output"]) });
    }
    for (const { key, label } of AI_TASK_ROUTING) {
        const wanted = fields.get("AI/" + label + " model");
        if (!wanted) continue;
        const matches = entries.filter(e => describeEntry(e.model, connections[e.connectionId - 1].name) === wanted);
        if (matches.length === 1) picks.push({ key, label, entryId: matches[0].id });
    }
    if (!changes.length && !entries.length) invalid();
    return { source, changes, connections, entries, picks, skippedModels: models.length - entries.length };
}

// The UI passes only the selected ids. Recheck the selection and addresses
// at commit time, so a changed host cannot inherit a key from the preview.
export function applyOpenHistoriaSettings(report, { selected, targets = [], includeKeys = false, keys = new Map() }) {
    const changes = report.changes.filter(c => selected.has(c.key));
    const connections = targets.map(({ id, endpoint }) => {
        const c = report.connections.find(item => item.id === id);
        if (!c || !acceptsEndpoint(c, endpoint)) invalid();
        const key = includeKeys ? keys.get(id) : undefined;
        if (key && (!validImportedKey(key.value) || key.endpoint !== endpoint)) invalid();
        return { ...c, endpoint, apiKey: key?.value.trim() || "" };
    });
    const ids = new Set(connections.map(c => c.id));
    if (ids.size !== connections.length || (!changes.length && !connections.length)) invalid();
    const before = new Map(changes.map(c => [c.key, localStorage.getItem(c.key)]));
    let added = 0;
    try {
        for (const { key, value } of changes) {
            if (value === "" || (key === "ui_language" && value === "en")) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        }
        if (connections.length) {
            added = importFallbackConnections({
                source: report.source, connections,
                entries: report.entries.filter(e => ids.has(e.connectionId)),
                picks: report.picks,
            });
        }
    } catch (error) {
        for (const [key, value] of before) {
            if (value === null) localStorage.removeItem(key);
            else if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
        }
        throw error;
    }
    refreshImportedMapSettings([...before.keys()]);
    return { updated: changes.length, added, skipped: connections.length - added,
        language: changes.find(c => c.key === "ui_language")?.value };
}
