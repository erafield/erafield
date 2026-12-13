/*! Open Historia — cheats panel © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import ColorPicker from "../../runtime/ColorPicker.jsx";
import { uiString } from "../../runtime/translator.js";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { APP_HEIGHT, SAFE_RIGHT, SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { CheatsWorkspace } from "./CheatsWorkspace.jsx";
import { PRIVATE_BUILD } from "../../runtime/privateBuild.js";
import GmDiscussion from "./GmDiscussion.jsx";
import AtlasIcon from "./AtlasIcon.jsx";
import { subscribeUnits, getInteractionMode, clearInteractionMode } from "../Map/unitsController.js";
import {
    JSON_URLS,
    loadCountryNames,
    loadRegionCatalog,
    readJson,
    writeJson,
} from "../../runtime/assets.js";
import {
    applyCountryStatPatchToWorld,
    applyEventImpactsToWorld,
    MARKER_STATUSES,
    mutateWorldState,
    mutateCanonicalTurnState,
    readEventsState,
    readGameData,
    readWorldState,
    writeGameData,
    writeWorldState,
} from "../../runtime/gameState.js";
import COUNTRY_NAMES from "../../runtime/generated/countryNames.js";
import {
    GROUP_DESCRIPTION_MAX,
    GROUP_NAME_MAX,
    GROUP_PALETTE,
    MAX_GROUPS,
    defaultGroupColor,
    findGroupKey,
    groupRegions,
    normalizeGroupAreas,
    normalizeGroupColor,
    normalizeGroupDescription,
    normalizeGroupName,
    normalizeGroups,
} from "../../runtime/groups.js";
import { mapAdminRegion, mapAdminRegionKey, prepareRegionImpact, mapAdminCoordinates, prepareMapMarkerImpact, assertMapAdminMarker, markerNameReserved, readScenarioCityCollection, citySelection, cityIdentity, resolveScenarioCity, assertCityNameAvailable, cityProminenceTier, cityPopulationDraft, prepareScenarioCityEdit } from "./worldwrightMapAdmin.js";
import { getMarkerPresentation } from "../Map/vnext/presentationPolicy.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { PUPPET_COUP_LOYALTY, puppetKindLabel } from "../../runtime/puppets.js";
import { PUPPET_KIND_OPTIONS, PUPPET_SECRECY_OPTIONS } from "../../Editor/scenarioPuppets.js";
import { applyGmPuppetChange, gmPuppetRows } from "./puppetStatesTool.js";
import { DIFFICULTY_LEVELS, normalizeDifficulty } from "../../runtime/difficulty.js";
import { applyGameMasterPreview, previewGameMasterCommand, previewGameMasterRevision, rollBackToSnapshot } from "../AI/gameplayLazy.js";
import { HISTORY_CONSOLIDATION, countWords, describeHistoryConsolidation, seedHistoryDocumentText } from "../AI/historyConsolidation.js";
import { normalizeCanonFacts, hasHistoryTiers } from "../../runtime/historyTiers.js";
import { historyEditBasis, prepareHistoryEdit, prepareReminderChange, prepareSceneOffer, prepareEventEditorChange } from "./worldwrightHistory.js";
import { unseenEventIdsFor } from "./useUnseenEvents.js";
import {
    POLITICAL_TRAIT_REGISTRY,
    canonicalPoliticalTraitKey,
    normalizePoliticalTraitValue,
} from "../../runtime/politicalTraitRegistry.js";
import { copyToClipboard } from "../../runtime/clipboard.js";
import { buildPoliticalDecisionContext } from "../AI/politicalDecisionContext.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { isOfferableEvent } from "../../runtime/interactiveOffer.js";
import { setRegionClickInterceptor } from "../Selection/Regions.jsx";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { tidyProse } from "./markdownText.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { compareGameDates, formatGameDateReadable, isGameDate } from "../../runtime/gameDates.js";
import { restorePointsFor, undoableTurns } from "../../runtime/turnCommit.js";
import { eventImpactCounts } from "../../runtime/eventImpactKeys.js";
import { beginSimulation, endSimulation, isSimulationBusy } from "../AI/simulationStatus.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { isDissolvedPolity } from "../../runtime/ownerNames.js";
import { getPoliticalProfile } from "../../runtime/politicalActors.js";
import { countryDraftReview, countryReviewInputKey, countryReviewStateKey, assertCountryReviewContext } from "./countryEditorReview.js";
import { switchPlayerControl } from "../../runtime/playerControlSwitch.js";
import { createSerialQueue } from "../../runtime/serialQueue.js";
import { annexationImpacts, regionOwnerNow, regionsHeldBy } from "../../runtime/gmAnnex.js";
import { polityNameInUse } from "../../runtime/gmPolityNames.js";
import { changedEditorFields, countryCustomStatEditFromForm, countryCustomStatFormFromSheet, countryEditorTreasuryText, countryNativeStatEditBlocker, compositionEditorKey, countryStatPatchFromForm, editorStateChanged } from "./countryEditorStats.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { isIntelligenceRated } from "../../runtime/spycraft.js";
import { nationalTreasuryView } from "../../runtime/nationalTreasuryView.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { economicCurrencySymbol, economicDisplayUnitLabel, fromDisplayCurrency, normalizeEconomicDisplayCurrency, toDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import {
    COUNTRY_CAPABILITY_FIELDS,
    applyCountryCapabilityPatchToWorld,
    countryCapabilityFormFromWorld,
    countryCapabilityPatchFromForm,
} from "../../runtime/countryCapabilities.js";
import { collectImpactOps, countImpactOps, otherImpactFamilies } from "./gmPreviewOps.js";
import { gmRevisionDiff, assertGmReviewBasis } from "../AI/gmReview.js";
import { GmTransactionInspector, GmApplyReceipt } from "./GmTransactionInspector.jsx";
import { useTurnRunning } from "./useTurnRunning.js";
// The feature types, with the glyph the map draws for each (mapFeatureKinds.js).
import { GM_MAP_FEATURE_FAMILIES, GM_MAP_FEATURE_KINDS as MAP_FEATURE_KINDS, gmFeatureFamily } from "./mapFeatureKinds.js";
import { applyPoliticalEditorStateToWorld, politicalActorToEditorState, politicalDebugSnapshotFromWorld, politicalEditorStateFromWorld, politicalEditorComposition } from "./countryEditorPolitical.js";
import { PARTY_ROLE_LABELS } from "../../runtime/politics.js";
import {
    GM_CHANGES_NARRATED_MAX,
    REMINDERS_LIMIT,
    REMINDER_MAX_CHARS,
    gmChangeKindLabel,
    gmChangesForRound,
    normalizeReminders,
    recordGmChange,
} from "../../runtime/gmChanges.js";

const PANEL_TOP = "4.75rem";

const capitalize = (text) => String(text ?? "").replace(/^./, (first) => first.toUpperCase());

// Every tool in this panel changes the world outside the simulation, and the
// next time skip is told so, once (runtime/gmChanges.js). A small world write of
// its own after the tool's save has succeeded, so no tool's save path changes
// shape — and a note that fails costs the note, never the edit.
// `step` ({ group, template, item }) is one step of a change made in many — a
// border redrawn region by region — and joins the line that change is building.
const noteGmChange = async (kind, summary, step = null) => {
    try {
        const [world, game] = await Promise.all([readWorldState({ force: true }), readGameData({ force: true })]);
        await writeWorldState(recordGmChange(world, {
            kind,
            summary,
            round: Number(game?.round) || 0,
            date: String(game?.gameDate || game?.startDate || ""),
            ...(step || {}),
        }));
    } catch (error) {
        console.warn("[cheats] the change was made, but the note for the next time skip was not:", error);
    }
};

// Through the event-impact seam, as the Region Inspector's edits and a
// time skip's annexations go: the title moves, old claims are settled
// and the sovereign is the new owner (runtime/gmAnnex.js).
const annexByHand = (world, impacts, game) => applyEventImpactsToWorld({
    world,
    round: game?.round || 0,
    events: [{
        id: `admin-annex-${Date.now().toString(36)}`,
        date: game?.gameDate || game?.startDate || "",
        title: "Cheats annexation",
        description: "Structured administrative annexation from the Cheats panel.",
        importance: "minor",
        kind: "world",
        notable: false,
        playerRelated: false,
        impacts,
        source: "manual-admin",
    }],
}).world;

// Every region `source` holds, handed to `owner`: the Annex Country tool's
// transfer, which the Puppet States tool's Annex hands its land to as well.
// Each region's owner as the map shows it (runtime/gmAnnex.js): a hand-drawn
// region carries its owner by name and no country code, so the code alone
// matched nothing and reported success.
// Returns how many regions moved; none moved writes nothing.
const transferWholeCountry = async (source, owner, game) => {
    const world = await readWorldState({ force: true });
    const held = regionsHeldBy(await loadRegionCatalog(), { ...world.regionOwnershipOverrides }, source);
    if (held.length === 0) return 0;
    await writeWorldState(annexByHand(world, annexationImpacts(world, held.map((region) => ({ ...region, from: source })), owner), game));
    return held.length;
};

const TOOLS = [
    { id: "master-ai", title: PRIVATE_BUILD ? "Game Master" : "GM Console", subtitle: PRIVATE_BUILD ? "Describe what you want to change in the world." : "Master AI · AI-assisted world intervention and canonical changes", icon: "✦", badge: "AI" },
    { id: "reminders", title: "Simulation Reminders", subtitle: "Standing facts every AI in the game is told until you withdraw them — and what the next skip will hear", icon: "❖" },
    { id: "roll-back-turn", title: "Roll Back Turn", subtitle: "Restore the game to the start of an earlier turn", icon: "↶" },
    { id: "your-country", title: "Play As Country", subtitle: "Change which country you're currently controlling", icon: "♛" },
    { id: "difficulty", title: "Difficulty", subtitle: "Decide how things tend to go for you", icon: "◈" },
    { id: "annex-country", title: "Annex Country", subtitle: "Transfer an entire country's mapped territory", icon: "⇢" },
    { id: "annex-regions", title: "Annex Regions", subtitle: "Transfer individual map regions to another country", icon: "⌖" },
    { id: "edit-country", title: "Country Editor", subtitle: "Edit a country's identity and properties", icon: "◆" },
    { id: "add-country", title: "Add Country", subtitle: "Create a new polity for custom or fantasy campaigns", icon: "+", badge: "Advanced" },
    { id: "regions", title: "Region Inspector", subtitle: "Inspect control, sovereignty, claims, and region identity", icon: "▦" },
    { id: "groups", title: "Groups", subtitle: "Cartels, militias, outbreaks: groups that control an area without owning it, and what each is", icon: "⬡" },
    { id: "puppets", title: "Puppet States", subtitle: "Protectorates, puppet states and client states: who answers to whom, how loyally, and ending it", icon: "⛓" },
    { id: "edit-feature", title: "Map Feature Editor", subtitle: "Inspect and edit runtime features and scenario cities", icon: "◉" },
    { id: "add-feature", title: "Add Map Feature", subtitle: "Place cities, HQs, landmarks, ports, and other world features", icon: "+" },
    { id: "clear-features", title: "Clear Map Features", subtitle: "Remove custom features or restore standard cities", icon: "⌫", badge: "Advanced" },
    { id: "events", title: "Event Editor", subtitle: "Search, create, and repair canonical timeline events", icon: "≡" },
    { id: "interactive-event", title: "Interactive Event", subtitle: "Play any event on the record out as a scene, the way a time skip offers one now and then", icon: "⚡" },
    { id: "history-document", title: "History Document", subtitle: "Read and edit the living history the AI is given in place of older events; the timeline keeps every event", icon: "≣" },
];

const TOOL_GROUPS = [
    {
        id: "gm-history",
        title: "GM & History",
        subtitle: "Intervene in the world, repair canon, or restore an earlier state.",
        icon: "✦",
        tools: ["master-ai", "reminders", "events", "interactive-event", "history-document", "roll-back-turn"],
    },
    {
        id: "countries-territory",
        title: "Countries & Territory",
        subtitle: "Edit political actors, borders, and individual regions.",
        icon: "◇",
        tools: ["edit-country", "annex-country", "annex-regions", "regions", "groups", "puppets", "add-country"],
    },
    {
        id: "military",
        title: "Military",
        subtitle: "Inspect and manually manipulate forces on the map.",
        icon: "⚔",
        tools: ["forces"],
    },
    {
        id: "simulation",
        title: "Simulation",
        subtitle: "Change player control and simulation challenge settings.",
        icon: "◈",
        tools: ["difficulty", "your-country"],
    },
    {
        id: "map",
        title: "Map",
        subtitle: "Manage visible cities, landmarks, and custom map features.",
        icon: "⌖",
        tools: ["edit-feature", "add-feature", "clear-features"],
    },
];

const inputStyle = {
    background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.28))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.16))",
    borderRadius: 8,
    boxSizing: "border-box",
    color: "var(--oh-ui-text, #fff)",
    fontSize: "0.83rem",
    outline: "none",
    padding: "0.5rem 0.6rem",
    width: "100%",
};

const buttonStyle = {
    alignItems: "center",
    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
    borderRadius: 8,
    color: "var(--oh-ui-text, #fff)",
    cursor: "pointer",
    display: "flex",
    fontSize: "0.82rem",
    fontWeight: 600,
    gap: "0.4rem",
    justifyContent: "center",
    padding: "0.5rem 0.7rem",
};

const primaryButtonStyle = {
    ...buttonStyle,
    background: "var(--oh-ui-active, rgba(255,255,255,0.1))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.28))",
};

const badgeStyle = {
    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
    borderRadius: 999,
    color: "var(--oh-ui-muted, rgba(255,255,255,0.55))",
    flexShrink: 0,
    fontSize: "0.58rem",
    fontWeight: 800,
    letterSpacing: "0.045em",
    padding: "0.16rem 0.38rem",
    textTransform: "uppercase",
};

const labelStyle = {
    color: "var(--oh-ui-text, rgba(255,255,255,0.75))",
    display: "block",
    fontSize: "0.72rem",
    fontWeight: 700,
    letterSpacing: "0.04em",
    margin: "0.6rem 0 0.25rem",
    textTransform: "uppercase",
};

// A <summary> is one line of small text, too thin for a thumb. On a touch
// screen its line is 44 px tall, which keeps the text and its ▸ centred (the
// tap classes set a min-height, and a summary would sit at the top of it).
const TOUCH_SUMMARY = { lineHeight: "2.75rem" };

const hexToRgb = (hex) => {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
    if (!match) return null;
    const value = Number.parseInt(match[1], 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const rgbToHex = (rgb) =>
    Array.isArray(rgb) && rgb.length === 3
        ? `#${rgb.map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, "0")).join("")}`
        : "#888888";

// The countries that ACTUALLY exist in the current game — enumerated from the map,
// not a fixed world list. Every defined polity, every current region owner, and the
// owners of the rendered geometry (the scenario's own custom regions when it has
// them, else the stock catalog), each resolved to its display NAME. On a fantasy
// map this yields the invented nations only, never real-Earth countries; a country
// you just created shows up too (it's in polityOverrides).
const loadPolities = async (providedWorld = null) => {
    const world = providedWorld ?? await readWorldState({ force: false });
    const overrides = world.regionOwnershipOverrides ?? {};
    const polityOverrides = world.polityOverrides ?? {};

    // identifier -> display name (stock ISO names first, era/custom polity names win).
    const nameByCode = new Map();
    for (const entry of (await loadCountryNames().catch(() => [])) ?? []) {
        if (entry?.code) nameByCode.set(String(entry.code), entry.name || String(entry.code));
    }
    for (const [code, polity] of Object.entries(polityOverrides)) {
        if (code && polity?.name) nameByCode.set(String(code), polity.name);
    }

    const owners = new Set();
    for (const code of Object.keys(polityOverrides)) if (code) owners.add(String(code));
    for (const owner of Object.values(overrides)) if (owner) owners.add(String(owner));
    for (const code of world.ownerCodes ?? []) if (code) owners.add(String(code));

    // R2.30: never reopen the full custom region geometry just to enumerate owners.
    // Nations already projects the active map to the compact region catalog.
    for (const region of await loadRegionCatalog().catch(() => [])) {
        const code = region.countryCode ? String(region.countryCode) : "";
        const owner =
            overrides[region.id] ??
            (Object.hasOwn(region,"bakedOwner") ? region.bakedOwner : region.country ?? COUNTRY_NAMES[code] ?? code);
        if (owner) owners.add(String(owner));
    }

    const polities = Array.from(owners)
        .filter((code) => code && code.toLowerCase() !== "unclaimed")
        .map((code) => ({ code, name: nameByCode.get(code) || code }))
        .sort((a, b) => a.name.localeCompare(b.name));
    return { polities, world };
};

const PolitySelect = ({ polities, value, onChange, placeholder = "Pick a country…" }) => (
    <select value={value} onChange={(event) => onChange(event.target.value)} style={{ ...inputStyle, colorScheme: "dark", cursor: "pointer" }}>
    <option value="">{placeholder}</option>
    {polities.map((polity) => (
        <option key={polity.code} value={polity.code} style={{ background: "#18181b", color: "var(--oh-ui-text, #fff)" }}>
        {polity.name}
        </option>
    ))}
    </select>
);

const CheatsPanel = ({ open, onClose, onForceHost }) => {
    const [tool, setTool] = useState(null);
    const [category, setCategory] = useState("overview");
    const [toolQuery, setToolQuery] = useState("");
    const [visitedCountry, setVisitedCountry] = useState(false);
    const [forceMode, setForceMode] = useState(() => getInteractionMode().kind);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    // What the last action said, and whether it failed: setStatus(text, "error")
    // carries the kind with the words, so their colour is never read back out of
    // them (a line starting "Failed" was red, and the same failure in any other
    // words, or in a translated message, would not have been).
    const [statusLine, setStatusLine] = useState({ text: "", failed: false });
    const setStatus = useCallback((text, kind = "ok") => setStatusLine({ text: String(text ?? ""), failed: kind === "error" }), []);
    const status = statusLine.text;
    const statusFailed = statusLine.failed;
    const [polities, setPolities] = useState([]);
    const [game, setGame] = useState(null);
    // Click-capture mode: while set, the panel hides behind a floating toast
    // and map clicks route here instead of opening the region popup.
    const [clickMode, setClickMode] = useState(null);
    const clickHandlerRef = useRef(null);
    const [enqueueClick] = useState(createSerialQueue);
    const isMobile = useIsMobile();
    // The Groups tool exists only while the game has groups switched on.
    const groupsOn = useActiveFeatures().groups?.enabled !== false;
    const forcePicking = tool === "forces" && ["deploy", "admin-place", "admin-create"].includes(forceMode);
    useEffect(() => subscribeUnits(() => setForceMode(getInteractionMode().kind)), []);
    // Disarm a map placement when explicitly leaving its administrative tool or campaign.
    useEffect(() => () => {
        if (tool === "forces" && ["idle", "deploy", "admin-place", "admin-create"].includes(getInteractionMode().kind)) clearInteractionMode();
    }, [tool]);

    const refresh = async () => {
        try {
            const [{ polities: nextPolities }, nextGame] = await Promise.all([
                loadPolities(),
                readGameData({ force: false }),
            ]);
            setPolities(nextPolities);
            setGame(nextGame);
        } catch (error) {
            setStatusLine({ text: `Failed to load game data: ${error.message}`, failed: true });
        }
    };

    useEffect(() => {
        if (open) {
            setStatusLine({ text: "", failed: false });
            void refresh();
        } else {
            setTool(null);
            setClickMode(null);
            clickHandlerRef.current = null;
        }
    }, [open]);

    useEffect(() => {
        if (!clickMode) {
            setRegionClickInterceptor(null);
            return undefined;
        }

        // One click at a time: each handler reads the world, changes it and
        // writes it back, so a second click landing before the first had
        // written overwrote it (two regions annexed in quick succession kept
        // only the second). A click waits for the one before it.
        setRegionClickInterceptor((props) => {
            const handler = clickHandlerRef.current;
            if (handler) enqueueClick(() => handler(props)).catch((error) => console.warn("[cheats] a map click failed:", error));
            return true;
        });
        return () => setRegionClickInterceptor(null);
    }, [clickMode, enqueueClick]);

    const beginClickMode = (label, handler) => {
        clickHandlerRef.current = handler;
        setClickMode({ label });
    };

    const endClickMode = () => {
        clickHandlerRef.current = null;
        setClickMode(null);
    };
    // While the panel waits for a pick on the map it is hidden behind the toast,
    // and Back on a phone ends the pick, as Done does, rather than closing a
    // panel the player cannot see.
    useBackToClose(Boolean(clickMode), endClickMode);

    const runBusy = async (work, doneMessage) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setStatus("");
        try {
            const message = await work();
            setStatus(message || doneMessage || "Done.");
        } catch (error) {
            setStatus(`Failed: ${error.message}`, "error");
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    if (!open) return null;

    const chooseTool = next => {
        if (busy) return;
        setTool(next);
        setStatus("");
        setToolQuery("");
        if (next === "edit-country") setVisitedCountry(true);
        const group = TOOL_GROUPS.find(entry => entry.tools.includes(next));
        if (group) setCategory(group.id);
    };
    const chooseCategory = next => {
        if (busy) return;
        setCategory(next);
        setTool(null);
        setToolQuery("");
        setStatus("");
    };
    const header = (title, subtitle) => (
        <div className="oh-cheats-tool-heading">
            <div style={{display:"flex",alignItems:"center",gap:"0.65rem"}}>
                {tool && <button type="button" className="oh-tap" aria-label="Back to the cheat tools" disabled={busy} onClick={() => chooseCategory(category)} style={{ ...buttonStyle, padding:"0.25rem 0.55rem" }}>←</button>}
                <h2>{title}</h2>
            </div>
            {subtitle && <p>{subtitle}</p>}
        </div>
    );
    const forceEntry = {id:"forces", title:"Force Manager", subtitle:"Deploy, inspect, edit, and repair forces on the map", icon:"⚔"};
    const query = toolQuery.trim().toLocaleLowerCase();
    const directory = TOOL_GROUPS
        .filter(group => query || category === "overview" || group.id === category)
        .map(group => ({...group, entries:group.tools.map(id=>id==="forces"?forceEntry:TOOLS.find(entry=>entry.id===id))
            .filter(entry=>entry && (entry.id!=="groups" || groupsOn) && (entry.id!=="forces" || typeof onForceHost==="function"))
            .filter(entry=>!query || [entry.title, entry.subtitle, group.title,uiString(entry.title),uiString(entry.subtitle),uiString(group.title)].join(" ").toLocaleLowerCase().includes(query))}))
        .filter(group=>group.entries.length);
    const groupIcons = {"overview":"globe","gm-history":"book","countries-territory":"diplomatic","military":"military","simulation":"info","map":"settlement"};
    const activeGroup = !query ? directory.find(group => group.id === category) : null;
    const featuredMaster = PRIVATE_BUILD && !query && (category==="overview" || category==="gm-history");
    const toolIcons = { "master-ai":"spark", reminders:"chat", events:"event", "interactive-event":"play", "history-document":"book", "roll-back-turn":"undo" };
    const navigation = (
        <nav className="oh-cheats-nav" aria-label={PRIVATE_BUILD?"World Tools":"Cheats"}>
            <input className="oh-cheats-search" type="search" placeholder="Search tools" aria-label="Search tools" disabled={busy} value={toolQuery}
                onChange={event=>{setToolQuery(event.target.value);setTool(null);setStatus("");}} />
            {[{id:"overview",title:"Overview",icon:"▦"},...TOOL_GROUPS].map(group=>(
                <button key={group.id} type="button" className="oh-cheats-nav-button" aria-current={!query && category===group.id} disabled={busy} onClick={()=>chooseCategory(group.id)}>
                    <span aria-hidden="true">{PRIVATE_BUILD ? <AtlasIcon name={groupIcons[group.id]}/> : group.icon}</span><span>{uiString(group.title)}</span>
                </button>
            ))}
            {PRIVATE_BUILD && activeGroup && <div className="ef-worldwright-tool-nav">
                <small>{uiString(activeGroup.title)}</small>
                {activeGroup.entries.map(entry => <button key={entry.id} type="button" className="ef-worldwright-tool-link" aria-current={tool===entry.id ? "page" : undefined} disabled={busy || tool===entry.id} onClick={()=>chooseTool(entry.id)}>{uiString(entry.title)}</button>)}
            </div>}
        </nav>
    );
    const toolProps = {header,busy,status,statusFailed,game,polities,refresh,runBusy,beginClickMode,endClickMode,setStatus,
        navigateTool:chooseTool,closePanel:onClose};
    return (
        <>
        {clickMode && (
            <div className="oh-hud-popover" style={{ alignItems: "center", display: "flex", gap: "0.6rem", background: "var(--oh-ui-overlay)", border: "1px solid var(--oh-ui-line)", borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,0.35)", color: "var(--oh-ui-text)", fontFamily: "sans-serif", fontSize: "0.85rem", left: "50%", padding: "0.6rem 0.9rem", position: "fixed", top: PANEL_TOP, transform: "translateX(-50%)", zIndex: 10070, ...(isMobile ? { boxSizing: "border-box", maxWidth: "calc(100vw - 1rem)", width: "max-content" } : null) }}>
                <span>{clickMode.label}</span>
                <button type="button" className="oh-tap-row" onClick={endClickMode} style={{ ...primaryButtonStyle, padding: "0.3rem 0.6rem" }}>Done</button>
            </div>
        )}
        <CheatsWorkspace mobile={isMobile} hidden={Boolean(clickMode) || forcePicking} onClose={onClose} navigation={navigation}>
            {!tool && <>
                {header(query ? "Search results" : category==="overview" ? "Overview" : TOOL_GROUPS.find(group=>group.id===category)?.title,
                    query ? "" : category==="overview" ? "Game Master, world editing, and simulation administration" : TOOL_GROUPS.find(group=>group.id===category)?.subtitle)}
                <div className="oh-cheats-directory">
                    {category==="overview" && !query && <div className="oh-cheats-info"><strong>Canonical world tools</strong>
                        Edits become the current canonical state, not permanent locks. Normal simulation remains free to evolve them afterward.
                    </div>}
                    {featuredMaster && <button type="button" className="ef-gm-featured" disabled={busy} onClick={()=>chooseTool("master-ai")}>
                        <span className="ef-gm-featured-icon"><AtlasIcon name="spark"/></span><span className="ef-gm-featured-copy"><strong>Game Master</strong><small>Describe what you want to change in the world.</small><span className="ef-gm-featured-cta">Open Game Master <AtlasIcon name="chevron"/></span></span><span className="ef-gm-featured-globe" aria-hidden="true"><AtlasIcon name="globe"/></span>
                    </button>}
                    {directory.map(group=>(
                        <section key={group.id} className="oh-cheats-directory-group">
                            {(query || category==="overview") && <><h3>{group.title}</h3><p>{group.subtitle}</p></>}
                            <div className="oh-cheats-directory-grid">{group.entries.filter(entry=>!featuredMaster||entry.id!=="master-ai").map(entry=>(
                                <button key={entry.id} type="button" className="oh-cheats-card" disabled={busy} onClick={()=>chooseTool(entry.id)}>
                                    <span className="oh-cheats-card-icon" aria-hidden="true">{PRIVATE_BUILD ? <AtlasIcon name={toolIcons[entry.id]||groupIcons[group.id]}/> : entry.icon}</span>
                                    <span className="oh-cheats-card-copy"><strong>{uiString(entry.title)}</strong><small>{uiString(entry.subtitle)}</small></span>
                                    <span className="oh-cheats-card-arrow" aria-hidden="true">›</span>
                                </button>
                            ))}</div>
                        </section>
                    ))}
                    {!directory.length && <div className="oh-cheats-info">No matching tools.</div>}
                </div>
            </>}
            {visitedCountry && <div className="oh-cheats-tool" hidden={tool!=="edit-country"}><ToolView tool="edit-country" {...toolProps}/></div>}
            {tool==="forces" && <div className="oh-cheats-tool">
                {header(forceEntry.title,forceEntry.subtitle)}
                <div className="oh-cheats-forces-host" ref={onForceHost}/>
            </div>}
            {tool && tool!=="edit-country" && tool!=="forces" && <div key={tool} className="oh-cheats-tool"><ToolView tool={tool} {...toolProps}/></div>}
            {status && !tool && <div role="status" style={{ color: statusFailed ? "#fca5a5" : "var(--oh-ui-text, #f4f4f5)",fontSize:"0.76rem",marginTop:"0.6rem" }}>{status}</div>}
        </CheatsWorkspace>
        </>
    );
};


const cleanEditorNumber = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    const rounded = Math.round(number * 1000) / 1000;
    return String(rounded);
};

const MAP_FEATURE_STATUS_META = {
    planned: { label: "Planned", color: "#e4e4e7" },
    under_construction: { label: "Under construction", color: "#fcd34d" },
    active: { label: "Active", color: "#86efac" },
    damaged: { label: "Damaged", color: "#fca5a5" },
    inactive: { label: "Inactive", color: "#d1d1d5" },
    abandoned: { label: "Abandoned", color: "#fdba74" },
    destroyed: { label: "Destroyed", color: "#f87171" },
};

const mapFeatureStatusMeta = (status) =>
    MAP_FEATURE_STATUS_META[String(status ?? "").trim().toLowerCase()] || MAP_FEATURE_STATUS_META.active;

const CITY_PROMINENCE = [
    { tier: 1, label: "Town" },
    { tier: 2, label: "City" },
    { tier: 3, label: "Major city" },
    { tier: 4, label: "Capital" },
];

const notifyCitiesUpdated = () => {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("oh:cities-updated"));
    }
};

const editorFieldStyle = {
    background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.22))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.11))",
    borderRadius: 9,
    padding: "0.55rem",
};

const editorSectionLabelStyle = {
    color: "var(--oh-ui-muted, rgba(255,255,255,0.55))",
    fontSize: "0.63rem",
    fontWeight: 850,
    letterSpacing: "0.07em",
    marginBottom: "0.45rem",
    textTransform: "uppercase",
};

const debugPreStyle = {
    background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
    borderRadius: 8,
    color: "var(--oh-ui-text, rgba(255,255,255,0.72))",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "0.61rem",
    lineHeight: 1.42,
    margin: "0.3rem 0 0",
    overflow: "auto",
    padding: "0.55rem",
    whiteSpace: "pre-wrap",
};

const CountryEditorView = ({ meta, header, busy, status, statusFailed, polities, refresh, runBusy, beginClickMode, endClickMode, setStatus }) => {
    const [target, setTarget] = useState("");
    const [page, setPage] = useState("identity");
    const scrollRef = useRef(null);
    const pageScroll = useRef({});
    const selectPage = next => {
        if (next === page) return;
        pageScroll.current[page] = scrollRef.current?.scrollTop || 0;
        setPage(next);
    };
    useLayoutEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = pageScroll.current[page] || 0; }, [page]);
    const [loading, setLoading] = useState(false);
    const [form, setForm] = useState({});
    const [customStatForm, setCustomStatForm] = useState({});
    const [capabilityForm, setCapabilityForm] = useState({});
    const [politicsForm, setPoliticsForm] = useState(() => politicalActorToEditorState(null));
    const [politicsDebug, setPoliticsDebug] = useState(null);
    const [decisionContextText, setDecisionContextText] = useState("");
    const [baseline, setBaseline] = useState(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [review, setReview] = useState(null);
    const applying = useRef(false);
    const reviewEpoch = useRef(0);
    const reviewRef = useRef(null);
    const touch = useTouchPrimary();

    const nameOf = useMemo(
        () => new Map(polities.map((polity) => [polity.code, polity.name])),
        [polities],
    );
    const nameOfRef = useRef(nameOf);
    useEffect(() => { nameOfRef.current = nameOf; }, [nameOf]);

    useEffect(() => {
        if (!target) {
            setForm({});
            setCustomStatForm({});
            setCapabilityForm({});
            setPoliticsForm(politicalActorToEditorState(null));
            setPoliticsDebug(null);
            setDecisionContextText("");
            setBaseline(null);
            setLoading(false);
            return undefined;
        }

        let cancelled = false;
        const campaignId = getLibraryState()?.activeGameId;
        const gameUrl = JSON_URLS.game;
        const epoch = reviewEpoch.current;
        const loadedName = nameOfRef.current.get(target) || target;
        setLoading(true);
        setBaseline(null);
        setReview(null);

        Promise.all([
            readWorldState({ force: true, strict: true }),
            readGameData({ force: true }),
            readJson(JSON_URLS.colors, { defaultValue: {}, force: true }).catch(() => ({})),
            // A Stats-definition fetch failure must not prevent editing this
            // country's identity or Political World. It must fail CLOSED for
            // Stats mutations rather than assuming a legacy sheet.
            loadStatSheetDefinition().then(
                (definition) => ({ definition, error: "" }),
                (error) => ({ definition: null, error: error?.message || "Could not load this scenario's Stats definition." }),
            ),
        ])
            .then(([world, gameData, colors, statsRead]) => {
                const statsDefinition = statsRead.definition;
                if (cancelled || epoch !== reviewEpoch.current) return;
                if (!campaignId || campaignId !== getLibraryState()?.activeGameId || gameUrl !== JSON_URLS.game) throw new Error("The campaign changed. Reload the country before editing.");
                const writeOptions = playerWriteOptions(gameData, campaignId);
                const polity = world?.polityOverrides?.[target] ?? {};
                const sheet = world?.countryStats?.[target] ?? null;
                const liveIntelligence = isIntelligenceRated(world, target) ? Number(world.intelligence[target]) : null;
                const displayCurrency = normalizeEconomicDisplayCurrency(gameData?.economicDisplayCurrency);
                const rgb = colors?.[target];
                const color = polity.color || (Array.isArray(rgb) ? rgbToHex(rgb) : "");
                const population = sheet?.population?.total;
                const gdp = sheet?.economy?.gdp;
                const perCapita = sheet?.economy?.gdpPerCapita;

                const treasuryCash = countryEditorTreasuryText(nationalTreasuryView(world, gameData, { target, shared: isSharedGame(gameData) }), gameData?.gameDate);
                const loadedCapabilities = countryCapabilityFormFromWorld(world, target);
                const loadedPolitics = politicalEditorStateFromWorld(world, target);
                const loadedForm = {
                    name: polity.name || loadedName,
                    color,
                    capital: sheet?.capital || "",
                    continent: sheet?.continent || "",
                    government: sheet?.government || "",
                    leader: sheet?.leader || "",
                    populationM: Number.isFinite(population) ? cleanEditorNumber(population / 1e6) : "",
                    gdpB: Number.isFinite(gdp) ? String(Number((toDisplayCurrency(gdp, displayCurrency) / 1e9).toPrecision(12))) : "",
                    gdpGrowth: sheet?.economy?.gdpGrowth ?? "",
                    annualGrowthRate: sheet?.population?.annualGrowthRate ?? "",
                    inflation: sheet?.economy?.inflation ?? "",
                    unemployment: sheet?.economy?.unemployment ?? "",
                    publicDebt: sheet?.economy?.publicDebt ?? "",
                    budgetBalance: sheet?.economy?.budgetBalance ?? "",
                    currency: sheet?.economy?.currency || "",
                    stability: sheet?.stability ?? "",
                    sovereignty: sheet?.indices?.sovereignty ?? "",
                    foodAutonomy: sheet?.indices?.foodAutonomy ?? "",
                    energyAutonomy: sheet?.indices?.energyAutonomy ?? "",
                    economicIndependence: sheet?.indices?.economicIndependence ?? "",
                    internalSecurity: sheet?.indices?.internalSecurity ?? "",
                    internationalReputation: sheet?.indices?.internationalReputation ?? "",
                    agriculture: sheet?.gdpBreakdown?.agriculture ?? "",
                    industry: sheet?.gdpBreakdown?.industry ?? "",
                    services: sheet?.gdpBreakdown?.services ?? "",
                };
                // What the form loaded with, so a Save writes only what the
                // player changed (countryEditorStats.js).
                setBaseline({
                    target, reloadKey, gameUrl, writeOptions, epoch,
                    sheet,
                    componentCount: Array.isArray(sheet?.territorialComponents) ? sheet.territorialComponents.length : 0,
                    statsDefinition,
                    statsError: statsRead.error,
                    treasuryCash,
                    liveIntelligence,
                    customStats: countryCustomStatFormFromSheet({ sheet, definition: statsDefinition, liveIntelligence, treasuryCash }),
                    capabilities: loadedCapabilities,
                    perCapita: Number.isFinite(perCapita) ? toDisplayCurrency(perCapita, displayCurrency) : null,
                    economicDisplayCurrency: displayCurrency,
                    form: loadedForm,
                    politics: loadedPolitics,
                });
                setPoliticsForm(loadedPolitics);
                setCustomStatForm(countryCustomStatFormFromSheet({ sheet, definition: statsDefinition, liveIntelligence, treasuryCash }));
                setCapabilityForm(loadedCapabilities);
                setPoliticsDebug(politicalDebugSnapshotFromWorld(world, target));
                setDecisionContextText(buildPoliticalDecisionContext(world, target, { maxChars: 12000 })?.text || "");
                setForm(loadedForm);
            })
            .catch((error) => {
                if (!cancelled) setStatus(`Failed: ${error.message}`, "error");
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [target, reloadKey, setStatus]);

    useEffect(() => {
        const changed = () => { reviewEpoch.current += 1; setBaseline(null); setReview(null); setTarget(""); setLoading(false); };
        window.addEventListener("oh:active-game-changed", changed);
        return () => { reviewEpoch.current += 1; window.removeEventListener("oh:active-game-changed", changed); };
    }, []);
    const ready = Boolean(baseline && baseline.target === target && baseline.reloadKey === reloadKey && !loading);
    const draft = useMemo(() => ({ form, customStatForm, capabilityForm, politicsForm }), [form, customStatForm, capabilityForm, politicsForm]);
    const reviewRows = useMemo(() => ready ? countryDraftReview(draft, baseline) : [], [draft, baseline, ready]);
    const draftKey = ready ? countryReviewInputKey(draft, baseline) : "";
    const reviewCurrent = Boolean(review && draftKey && review.draftKey === draftKey);
    const discardDraft = () => !reviewRows.length || window.confirm(uiString("Discard unsaved country edits?"));
    const selectTarget = code => {
        if (code === target) return true;
        if (busy || !discardDraft()) return false;
        reviewEpoch.current += 1; setBaseline(null); setReview(null); pageScroll.current = {}; setTarget(code);
        return true;
    };
    const resetDraft = () => { if (!busy && discardDraft()) { reviewEpoch.current += 1; setBaseline(null); setReview(null); setReloadKey(value => value + 1); } };
    const change = (key, value) => setForm((current) => ({ ...current, [key]: value }));
    const changeCustomStat = (key, value) => setCustomStatForm((current) => ({ ...current, [key]: value }));
    const changeCapability = (key, value) => setCapabilityForm((current) => ({ ...current, [key]: value }));
    const changePolitics = (key, value) => setPoliticsForm((current) => ({ ...current, [key]: value }));
    const changeTrait = (key, value) => setPoliticsForm((current) => {
        const next = {
            ...current,
            traitValues: { ...(current.traitValues || {}), [key]: value },
        };
        // Keep the raw power-user JSON synchronized whenever it is currently
        // valid. If the user is midway through typing invalid JSON, preserve it
        // verbatim and let the normal save-time validator explain the problem.
        try {
            const raw = JSON.parse(String(current.traitsJson || "{}").trim() || "{}");
            if (raw && typeof raw === "object" && !Array.isArray(raw)) {
                for (const rawKey of Object.keys(raw)) {
                    if (canonicalPoliticalTraitKey(rawKey) === key) delete raw[rawKey];
                }
                const normalized = normalizePoliticalTraitValue(value);
                if (normalized != null) raw[key] = normalized;
                next.traitsJson = JSON.stringify(raw, null, 2);
            }
        } catch { /* raw JSON stays exactly as typed */ }
        return next;
    });
    const changeTraitsJson = (value) => setPoliticsForm((current) => {
        const next = { ...current, traitsJson: value };
        try {
            const parsed = JSON.parse(String(value || "{}").trim() || "{}");
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return next;
            const traitValues = Object.fromEntries(POLITICAL_TRAIT_REGISTRY.map((definition) => [definition.key, ""]));
            for (const [rawKey, rawValue] of Object.entries(parsed)) {
                const key = canonicalPoliticalTraitKey(rawKey);
                if (!key) continue;
                const normalized = normalizePoliticalTraitValue(rawValue);
                if (normalized != null) traitValues[key] = String(normalized);
            }
            next.traitValues = traitValues;
        } catch { /* invalid in-progress JSON is allowed until Save */ }
        return next;
    });
    const changeParty = (index, key, value) => setPoliticsForm((current) => ({
        ...current,
        parties: (current.parties || []).map((party, partyIndex) => {
            if (partyIndex !== index) return party;
            if (key === "role") return { ...party, role: value, ruling: value === "governing", coalition: value === "coalition" };
            return { ...party, [key]: value };
        }),
    }));
    const changeBloc = (index, key, value) => setPoliticsForm((current) => ({
        ...current,
        powerBlocs: (current.powerBlocs || []).map((bloc, blocIndex) => (blocIndex === index ? { ...bloc, [key]: value } : bloc)),
    }));
    const addParty = () => setPoliticsForm((current) => ({
        ...current,
        parties: [...(current.parties || []), {
            _editorKey: `custom-party-row:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
            id: `custom-party-${Date.now().toString(36)}`, name: "New political entity", shortName: "", nameNative: "", shortNameNative: "",
            leader: "", ideology: "", ideologyFamily: "", subideology: "", politicalPosition: "", role: "opposition", seats: "", founded: "", color: "", publicDescription: "",
            publicPrioritiesText: "", publicForeignPolicyText: "", supportPercent: "", influencePercent: "", influenceLabel: "", ruling: false, coalition: false,
        }],
    }));
    const removeParty = (index) => setPoliticsForm((current) => ({ ...current, parties: (current.parties || []).filter((_, partyIndex) => partyIndex !== index) }));
    const addBloc = () => setPoliticsForm((current) => ({
        ...current,
        powerBlocs: [...(current.powerBlocs || []), {
            id: `custom-bloc-${Date.now().toString(36)}`, name: "New power bloc", shortName: "", kind: "", status: "", leader: "", ideology: "",
            publicDescription: "", publicPrioritiesText: "", publicForeignPolicyText: "", influencePercent: "", influenceLabel: "",
        }],
    }));
    const removeBloc = (index) => setPoliticsForm((current) => ({ ...current, powerBlocs: (current.powerBlocs || []).filter((_, blocIndex) => blocIndex !== index) }));

    const changeSectorShare = (key, rawValue) => {
        const nextValue = Math.max(0, Math.min(100, Math.round(Number(rawValue) || 0)));
        const sectorKeys = ["agriculture", "industry", "services"];
        setForm((current) => {
            const others = sectorKeys.filter((candidate) => candidate !== key);
            const remainder = 100 - nextValue;
            const currentOtherValues = others.map((candidate) =>
                Math.max(0, Math.min(100, Number(current[candidate]) || 0)));
            const otherTotal = currentOtherValues[0] + currentOtherValues[1];

            let distributed;
            if (remainder <= 0) {
                distributed = [0, 0];
            } else if (otherTotal > 0) {
                const exact = currentOtherValues.map((value) => remainder * (value / otherTotal));
                distributed = exact.map(Math.floor);
                let left = remainder - distributed[0] - distributed[1];
                const order = exact
                    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
                    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
                for (let i = 0; i < order.length && left > 0; i += 1, left -= 1) {
                    distributed[order[i].index] += 1;
                }
            } else {
                distributed = [Math.floor(remainder / 2), Math.ceil(remainder / 2)];
            }

            return {
                ...current,
                [key]: nextValue,
                [others[0]]: distributed[0],
                [others[1]]: distributed[1],
            };
        });
    };

    const hasComponentBaseline = baseline?.statsDefinition?.custom === false && Boolean(baseline?.componentCount);
    const hasCustomStatDefinition = baseline?.statsDefinition?.custom === true;
    const customHasIntelligence = hasCustomStatDefinition && (baseline.statsDefinition.sections || []).some((section) =>
        (section.stats || []).some((stat) => stat.key === "intelligenceService" && !stat.nativeMetric));
    const composition = useMemo(() => {
        try { return { ...politicalEditorComposition(politicsForm, { asRecorded: baseline?.politics || null }), error: "" }; }
        catch (error) { return { error: error?.message || "Invalid political landscape." }; }
    }, [politicsForm, baseline]);

    const assertContext = async () => {
        if (!ready) throw new Error("Reload the country before editing.");
        const liveGame = await readGameData({ force: true });
        assertCountryReviewContext(baseline, target, reloadKey, getLibraryState()?.activeGameId, JSON_URLS.game, reviewEpoch.current);
        assertActorStamp(baseline.writeOptions.expectedActor, liveGame);
        if (isSharedGame(liveGame)) throw new Error("Country review is unavailable in shared campaigns.");
        return liveGame;
    };
    // Detached preview and serialized application use the very same native edit preparation.
    const prepareCountryEdit = async (world, liveGame) => {
        if (isDissolvedPolity(world, target) || !(await loadPolities(world)).polities.some(polity => polity.code === target)) throw new Error("This polity is no longer editable. Reload the country.");
        const beforeKey = countryReviewStateKey(world, target, getPoliticalProfile(world, target), countryCapabilityFormFromWorld(world, target));
        const existing = world.polityOverrides?.[target] ?? {};
        // Only what the player changed since the form loaded: a turn may have
        // moved the rest meanwhile, and writing the form back undid it.
        const changed = changedEditorFields(form, baseline?.form);
        if (changed.has("gdpB")) {
            if (normalizeEconomicDisplayCurrency(liveGame?.economicDisplayCurrency) !== baseline?.economicDisplayCurrency) {
                throw new Error("GDP display currency changed while the Country Editor was open. Reload before editing GDP.");
            }
        }
        const politicsChanged = editorStateChanged(politicsForm, baseline?.politics);
        const requestedName = changed.has("name") ? String(form.name ?? "").trim() : "";
        const colorHex = changed.has("color") ? String(form.color ?? "").trim() : "";
        if (changed.has("name") && !requestedName) throw new Error("Display name cannot be cleared.");
        if (changed.has("color") && !hexToRgb(colorHex)) throw new Error("Enter a valid six-digit hex color.");
        if (changed.has("name") && String(existing.name || nameOf.get(target) || target) !== baseline.form.name) throw new Error("The country name changed while this editor was open. Reset and try again.");
        if (politicsChanged && editorStateChanged(politicalEditorStateFromWorld(world, target), baseline.politics)) throw new Error("Political World changed while this editor was open. Reset and try again.");
        const nextName = requestedName || existing.name || nameOf.get(target) || target;
        const aliases = [...new Set([
            ...(Array.isArray(existing.aliases) ? existing.aliases : []),
            target,
            existing.name,
            nextName,
        ].map((value) => String(value ?? "").trim()).filter(Boolean))];

        const nextOverride = {
            ...existing,
            aliases,
            code: target,
            name: nextName,
            ...(hexToRgb(colorHex) ? { color: colorHex.startsWith("#") ? colorHex : `#${colorHex}` } : {}),
        };
        const identityChanged = Boolean(requestedName || colorHex);
        if (identityChanged) world.polityOverrides = { ...(world.polityOverrides || {}), [target]: nextOverride };

        // Political World v2 is the sole political authority. The editor writes
        // directly into world.politicalActors and never creates a parallel
        // "country politics" copy inside Stats. Hidden/derived PWv2 fields not
        // exposed by this surface are preserved by the bridge. Left alone when
        // the political form was not touched.
        const nextPoliticalActor = politicsChanged ? applyPoliticalEditorStateToWorld(world, target, politicsForm) : null;

        // Before the patch, for the one-line note the next time skip is given.
        const previousName = String(existing.name || nameOf.get(target) || target).trim();
        const sheetBefore = world.countryStats?.[target] ?? null;
        const headlineBefore = {
            leader: String(sheetBefore?.leader ?? "").trim(),
            government: String(sheetBefore?.government ?? "").trim(),
            capital: String(sheetBefore?.capital ?? "").trim(),
            stability: Number.isFinite(Number(sheetBefore?.stability)) ? Number(sheetBefore.stability) : null,
        };

        let nextSheet = world.countryStats?.[target] ?? null;
        const changedCustom = changedEditorFields(customStatForm, baseline?.customStats);
        if (hasCustomStatDefinition && changedCustom.size) {
            const currentDefinition = await loadStatSheetDefinition({ force: true });
            if (JSON.stringify(currentDefinition) !== JSON.stringify(baseline.statsDefinition))
                throw new Error("The scenario Statistics definition changed while this editor was open. Reload before editing statistics.");
        }
        if (hasCustomStatDefinition && changedCustom.has("intelligenceService")) {
            const ratedNow = isIntelligenceRated(world, target);
            if (ratedNow !== Number.isFinite(baseline?.liveIntelligence)
                || (ratedNow && Number(world.intelligence[target]) !== baseline.liveIntelligence)) {
                throw new Error("The live intelligence rating changed while this editor was open. Reset the form and try again.");
            }
        }
        const customEdit = hasCustomStatDefinition
            ? countryCustomStatEditFromForm({
                form: customStatForm, loaded: baseline?.customStats,
                definition: baseline.statsDefinition, liveIntelligence: baseline.liveIntelligence, sheet: sheetBefore,
            })
            : { patch: null, intelligenceRating: null };
        const capabilityPatch = countryCapabilityPatchFromForm({
            world, country: target, form: capabilityForm, loaded: baseline?.capabilities,
        });
        const patch = hasCustomStatDefinition ? customEdit.patch : hasComponentBaseline
            ? countryStatPatchFromForm({
                form: changed.has("gdpB") && String(form.gdpB ?? "").trim() !== ""
                    ? { ...form, gdpB: fromDisplayCurrency(Number(form.gdpB) * 1e9, baseline.economicDisplayCurrency) / 1e9 }
                    : form,
                changed, politicalActor: nextPoliticalActor,
            })
            : null;
        if (patch && JSON.stringify(sheetBefore) !== JSON.stringify(baseline.sheet)) throw new Error("The national statistics changed while this editor was open. Reset and try again.");
        if (patch) {
            nextSheet = applyCountryStatPatchToWorld(world, target, patch);
            const reputation = Number(nextSheet?.indices?.internationalReputation);
            if (Number.isFinite(reputation)) {
                world.internationalReputation = {
                    ...(world.internationalReputation || {}),
                    [target]: Math.max(0, Math.min(100, Math.round(reputation))),
                };
            }
        }

        if (customEdit.intelligenceRating != null) {
            world.intelligence = {
                ...(world.intelligence || {}),
                [target]: customEdit.intelligenceRating,
            };
        }
        if (capabilityPatch) applyCountryCapabilityPatchToWorld(world, target, capabilityPatch);
        const rgb = hexToRgb(colorHex);
        if (patch && !nextSheet) throw new Error("The native statistics edit could not be applied.");
        if (!identityChanged && !politicsChanged && !patch && customEdit.intelligenceRating == null && !capabilityPatch) throw new Error("No writable changes were found.");
        const colorUrl = JSON_URLS.colors;
        const colors = rgb ? await readJson(colorUrl, { force: true }) : null;
        if (rgb && (!colors || typeof colors !== "object" || Array.isArray(colors))) throw new Error("Could not read the current color registry.");
        if (rgb && (existing.color || (Array.isArray(colors[target]) ? rgbToHex(colors[target]) : "")) !== baseline.form.color) throw new Error("The country color changed while this editor was open. Reset and try again.");
        const effective = { identity: identityChanged ? { name: nextName, ...(rgb ? { color: colorHex } : {}) } : null, politicalWorld: Boolean(nextPoliticalActor), statistics: patch, intelligence: customEdit.intelligenceRating, capabilities: capabilityPatch };
        const afterKey = countryReviewStateKey(world, target, politicsChanged ? nextPoliticalActor : getPoliticalProfile(world, target), countryCapabilityFormFromWorld(world, target));
        const colorBeforeKey = rgb ? JSON.stringify(colors[target] ?? null) : null;
        if (beforeKey === afterKey && (!rgb || colorBeforeKey === JSON.stringify(rgb))) throw new Error("No writable changes were found.");
        const planKey = JSON.stringify([beforeKey, afterKey, effective, colorBeforeKey]);

        const nativeUpdates = Object.entries(customEdit.patch || {}).filter(([key]) => key !== "customStats").flatMap(([key, value]) =>
            typeof value === "object" ? Object.entries(value).map(([field, reading]) => [key + "." + field, reading]) : [[key, value]]);
        const customUpdates = [...nativeUpdates, ...Object.entries(customEdit.patch?.customStats || {})];
        const customNotes = customUpdates.slice(0, 6).map(([key, value]) => key+": "+(typeof value==="object"?JSON.stringify(value):value));
        if (customUpdates.length > customNotes.length) customNotes.push(`and ${customUpdates.length - customNotes.length} more Stats edits`);
        const edits = [
            previousName && previousName !== nextName ? `renamed it from ${previousName}` : "",
            ...customNotes,
            customEdit.intelligenceRating != null ? `live intelligence: ${customEdit.intelligenceRating}` : "",
            ...Object.entries(capabilityPatch?.military || {}).map(([key, value]) => `military ${key}: ${value}`),
            ...["intelligence", "warWeariness", "warResources"].filter((key) => capabilityPatch?.[key] !== undefined)
                .map((key) => `${key}: ${capabilityPatch[key]}`),
            ...["leader", "government", "capital"].map((key) => {
                const after = String(nextSheet?.[key] ?? "").trim();
                return after && after !== headlineBefore[key] ? `${key}: ${after}` : "";
            }),
            Number.isFinite(Number(nextSheet?.stability)) && Number(nextSheet.stability) !== headlineBefore.stability
                ? `stability ${headlineBefore.stability ?? "unset"} → ${Number(nextSheet.stability)}`
                : "",
        ].filter(Boolean);
        const politicalSummary = [
            nextPoliticalActor?.government?.form,
            nextPoliticalActor?.government?.ideology,
        ].map((value) => String(value || "").trim()).filter(Boolean).join(" · ");
        const wroteStats = Boolean(patch || customEdit.intelligenceRating != null || capabilityPatch);
        const kind = wroteStats || (!hasCustomStatDefinition && hasComponentBaseline) ? "stats" : "polity";
        const summary = `Edited ${nextName} in the country editor${edits.length ? `: ${edits.join("; ")}` : ""}${politicalSummary ? `${edits.length ? "; " : ": "}Political World ${politicalSummary}` : ""}.`;
        const message = capabilityPatch
            ? `${nextName} live intelligence/military capabilities updated. Future simulation may change them naturally.`
            : hasCustomStatDefinition
            ? wroteStats
                ? `${nextName} scenario-defined Stats updated. Any hidden population/economy backend not explicitly edited remains unchanged.`
                : `${nextName} identity or Political World updated; no scenario-defined Stats were changed.`
            : hasComponentBaseline
                ? `${nextName} updated. These values are the current baseline; future simulation can change them naturally.`
                : `${nextName} identity updated. Generate a Stats baseline before editing standard national statistics.`;
        return { world, planKey, effective, rgb, colorUrl, colorBeforeKey, kind, summary, message };
    };
    const reviewChanges = () => runBusy(async () => {
        setReview(null);
        if (isSimulationBusy()) throw new Error("Finish the current turn before reviewing country changes.");
        if (!reviewRows.length) throw new Error("No writable changes were found.");
        const liveGame = await assertContext();
        const world = await readWorldState({ force: true, strict: true });
        const plan = await prepareCountryEdit(world, liveGame);
        await assertContext();
        setReview({ draftKey, planKey: plan.planKey, rows: reviewRows, effective: plan.effective });
        return "Review ready. Nothing has been written.";
    });
    useEffect(() => { if (reviewCurrent && !busy) reviewRef.current?.focus(); }, [reviewCurrent, busy]);
    const save = () => {
        if (applying.current) return;
        return runBusy(async () => {
        if (applying.current) throw new Error("A country edit is already being applied.");
        if (PRIVATE_BUILD && !reviewCurrent) throw new Error("Review the current changes before applying them.");
        if (isSimulationBusy()) throw new Error("Finish the current turn before applying country changes.");
        applying.current = true;
        beginSimulation();
        let plan;
        let worldSaved = false;
        try {
            await assertContext();
            const saved = await mutateWorldState(async world => {
                const liveGame = await assertContext();
                plan = await prepareCountryEdit(world, liveGame);
                if (PRIVATE_BUILD && plan.planKey !== review.planKey) throw new Error("Canonical country state changed after review. Review again before applying.");
                await assertContext();
                return recordGmChange(plan.world, { kind: plan.kind, summary: plan.summary, round: liveGame.round, date: liveGame.gameDate });
            }, { strictRead: true, ...baseline.writeOptions });
            if (!saved) throw new Error("The country edit was not saved.");
            worldSaved = true;
            if (plan.rgb) {
                await assertContext();
                if (plan.colorUrl !== JSON_URLS.colors) throw new Error("The color registry changed.");
                const colors = await readJson(plan.colorUrl, { force: true });
                if (!colors || typeof colors !== "object" || Array.isArray(colors)) throw new Error("Could not read the current color registry.");
                if (JSON.stringify(colors[target] ?? null) !== plan.colorBeforeKey) throw new Error("The separate color registry changed after review.");
                await assertContext();
                if (plan.colorUrl !== JSON_URLS.colors) throw new Error("The color registry changed.");
                await writeJson(JSON_URLS.colors, { ...colors, [target]: plan.rgb }, { pretty: true });
            }
            await assertContext();
            window.dispatchEvent(new CustomEvent("oh:country-stats-updated", { detail: { country: target } }));
            await refresh();
            return plan.message;
        } catch (error) {
            if (worldSaved) throw new Error("The canonical world edit was saved, but a separate follow-up failed. Reload before retrying. " + error.message);
            throw error;
        } finally {
            setReview(null);
            if (worldSaved) { reviewEpoch.current += 1; setBaseline(null); setReloadKey(value => value + 1); }
            applying.current = false;
            endSimulation();
        }
        });
    };

    const previewPopulation = Number(form.populationM) * 1e6;
    const previewGdp = Number(form.gdpB) * 1e9;
    const previewPerCapita = Number.isFinite(previewPopulation) && previewPopulation > 0 && Number.isFinite(previewGdp) && previewGdp > 0
        ? previewGdp / previewPopulation
        : baseline?.perCapita;
    const perCapitaText = Number.isFinite(previewPerCapita)
        ? `${economicCurrencySymbol(baseline?.economicDisplayCurrency)}${Math.round(previewPerCapita).toLocaleString()}`
        : "—";

    const pairedField = (label, key, props = {}) => (
        <div style={{ minWidth: 0 }}>
            <label style={{ ...labelStyle, marginTop: 0 }}>{label}</label>
            <input
                {...props}
                style={{ ...inputStyle, ...(props.style || {}) }}
                value={form[key] ?? ""}
                onChange={(event) => change(key, event.target.value)}
            />
        </div>
    );
    const politicsPairedField = (label, key, props = {}) => (
        <div style={{ minWidth: 0 }}>
            <label style={{ ...labelStyle, marginTop: 0 }}>{label}</label>
            <input
                {...props}
                style={{ ...inputStyle, ...(props.style || {}) }}
                value={politicsForm[key] ?? ""}
                onChange={(event) => changePolitics(key, event.target.value)}
            />
        </div>
    );
    const politicsTextarea = (label, key, placeholder = "") => (
        <div style={{ marginTop: "0.55rem" }}>
            <label style={{ ...labelStyle, marginTop: 0 }}>{label}</label>
            <textarea
                rows={4}
                placeholder={placeholder}
                style={{ ...inputStyle, lineHeight: 1.42, minHeight: "5.5rem", resize: "vertical" }}
                value={politicsForm[key] ?? ""}
                onChange={(event) => changePolitics(key, event.target.value)}
            />
        </div>
    );

    return (
        <>
        {header(meta.title, "Identity, Political World, national baseline, and present-state administration")}
        <div ref={scrollRef} className="oh-cheats-country-scroll" inert={busy || undefined} aria-busy={busy} style={{ overflowY: "auto", paddingRight: "0.12rem" }}>
            <div style={{
                background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))",
                border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
                borderRadius: 11,
                marginBottom: "0.72rem",
                padding: "0.62rem 0.7rem",
            }}>
                <div style={{ color: "#f4f4f5", fontSize: "0.66rem", fontWeight: 900, letterSpacing: "0.065em", textTransform: "uppercase" }}>
                    Canonical now · evolvable later
                </div>
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.67rem", lineHeight: 1.4, marginTop: "0.16rem" }}>
                    A manual edit sets the country's current baseline. Later wars, annexations, losses, growth, crises, and other world events remain free to change it.
                </div>
            </div>

            <button
                type="button"
                className="oh-tap-row"
                disabled={busy}
                onClick={() => {
                    beginClickMode(
                        target ? "Click another country on the map to edit it" : "Click a country on the map to edit it",
                        (props) => {
                            const normalize = (value) => String(value ?? "").trim().toLocaleLowerCase();
                            const gid0 = String(props?.gid0 || "").trim();
                            const candidates = [
                                props?.owner,
                                props?.GID_0,
                                props?.COUNTRY,
                                COUNTRY_NAMES[gid0],
                                gid0,
                            ].map((value) => String(value ?? "").trim()).filter(Boolean);

                            let match = null;
                            for (const candidate of candidates) {
                                const key = normalize(candidate);
                                match = polities.find((polity) =>
                                    normalize(polity.code) === key || normalize(polity.name) === key
                                );
                                if (match) break;
                            }

                            if (!match) {
                                setStatus("Failed: that map area does not resolve to an editable country.", "error");
                                endClickMode();
                                return;
                            }

                            if (!selectTarget(match.code)) { endClickMode(); return; }
                            setStatus(`Selected ${match.name}.`);
                            endClickMode();
                        },
                    );
                }}
                style={{ ...primaryButtonStyle, width: "100%" }}
            >
                {target ? "Pick another country on map →" : "Pick a country on map →"}
            </button>

            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.66rem", lineHeight: 1.4, marginTop: "0.35rem" }}>
                Click any owned region. The editor resolves the region's current live owner, not the map's historical provenance.
            </div>

            <details style={{ ...editorFieldStyle, marginTop: "0.6rem", padding: "0.5rem 0.6rem" }}>
                <summary style={{ cursor: "pointer", fontSize: "0.7rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>
                    Advanced · choose from country list
                </summary>
                <div style={{ marginTop: "0.5rem" }}>
                    <PolitySelect
                        polities={polities}
                        value={target}
                        onChange={(code) => {
                            if (selectTarget(code)) setStatus("");
                        }}
                    />
                </div>
            </details>

            {loading && (
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.75rem", marginTop: "0.75rem" }}>
                    Loading canonical country state…
                </div>
            )}

            {target && !loading && !ready && <div role="status" className="oh-cheats-info">Country state is unavailable. <button type="button" disabled={busy} onClick={resetDraft} style={buttonStyle}>Reload country</button></div>}
            {target && ready && (
                <>
                    <div className="oh-cheats-country-tabs" role="group" aria-label="Country Editor">
                        {[["identity","Identity"],["politics","Politics"],["economy","Economy & Treasury"],["stats","Stats"],["military","Military"]].map(([id,label])=><button type="button" key={id} aria-pressed={page===id} onClick={()=>selectPage(id)}>{uiString(label)}</button>)}
                    </div>
                    <div hidden={page!=="identity"} data-country-page="identity">
                    <div style={{ ...editorFieldStyle, marginTop: "0.75rem" }}>
                        <div style={editorSectionLabelStyle}>Identity</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", marginBottom: "0.4rem" }}>
                            Stable key: <code>{target}</code>
                        </div>
                        <label style={{ ...labelStyle, marginTop: 0 }}>Display name</label>
                        <input
                            style={inputStyle}
                            value={form.name ?? ""}
                            onChange={(event) => change("name", event.target.value)}
                        />
                        <label style={labelStyle}>Color</label>
                        <div style={{ alignItems: "center", display: "flex", gap: "0.45rem" }}>
                            <input
                                style={{ ...inputStyle, flex: 1 }}
                                value={form.color ?? ""}
                                onChange={(event) => change("color", event.target.value)}
                                placeholder="#a1a1aa"
                            />
                            <ColorPicker
                                className="oh-tap"
                                value={hexToRgb(form.color) ? (String(form.color).startsWith("#") ? form.color : `#${form.color}`) : "rgba(255,255,255,0.22)"}
                                onChange={nextColor => change("color", nextColor)}
                                style={{ background: "none", border: "none", cursor: "pointer", height: "2.2rem", padding: 0, width: "2.8rem" }}
                            />
                        </div>
                    </div>

                    </div>
                    <div hidden={page!=="politics"} data-country-page="politics">
                    <div style={{ ...editorFieldStyle, marginTop: "0.65rem" }}>
                        <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                            <div>
                                <div style={editorSectionLabelStyle}>Political World</div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.4 }}>
                                    Canonical political truth used by the Advisor, diplomacy, institutions and simulation. This is not a Stats-side copy.
                                </div>
                            </div>
                            <span style={{ background: politicsForm.exists ? "rgba(34,197,94,0.12)" : "rgba(245,158,11,0.12)", border: `1px solid ${politicsForm.exists ? "rgba(34,197,94,0.28)" : "rgba(245,158,11,0.28)"}`, borderRadius: 999, color: politicsForm.exists ? "#86efac" : "#fbbf24", flexShrink: 0, fontSize: "0.58rem", fontWeight: 850, padding: "0.14rem 0.42rem", textTransform: "uppercase" }}>
                                {politicsForm.exists ? "Canonical actor" : "New actor"}
                            </span>
                        </div>

                        <details open style={{ marginTop: "0.65rem" }}>
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Government & political system</summary>
                            <div style={{ display: "grid", gap: "0.48rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.58rem" }}>
                                {politicsPairedField("Government form", "governmentForm")}
                                {politicsPairedField("Government ideology", "governmentIdeology")}
                                {politicsPairedField("Head of state", "headOfState")}
                                {politicsPairedField("Head of government", "headOfGovernment")}
                                {politicsPairedField("Operative political leader", "politicalLeader")}
                                {politicsPairedField("Government status", "governmentStatus")}
                                {politicsPairedField("Coalition / cabinet name", "coalitionName")}
                                {politicsPairedField("Legislature", "legislature")}
                                {politicsPairedField("Legislature seats", "legislatureSeats", { type: "number", min: "0", max: "100000", step: "1" })}
                                {politicsPairedField("Vacant seats", "legislatureVacancies", { type: "number", min: "0", max: "100000", step: "1" })}
                                {politicsPairedField("Independent seats not represented by parties", "legislatureIndependentSeats", { type: "number", min: "0", max: "100000", step: "1" })}
                                {politicsPairedField("Next election", "nextElection")}
                                {politicsPairedField("Political system type", "politicalSystemType" )}
                                <div style={{ minWidth: 0 }}>
                                    <label style={{ ...labelStyle, marginTop: 0 }}>Representation model</label>
                                    <select style={inputStyle} value={politicsForm.politicalRepresentation ?? ""} onChange={(event) => changePolitics("politicalRepresentation", event.target.value)}>
                                        <option value="">Auto / unspecified</option>
                                        <option value="electoral">Electoral</option>
                                        <option value="court_factions">Court factions</option>
                                        <option value="party_state">Party state</option>
                                        <option value="elite_factions">Elite factions</option>
                                        <option value="military_factions">Military factions</option>
                                        <option value="revolutionary_factions">Revolutionary factions</option>
                                        <option value="colonial">Colonial</option>
                                        <option value="none">None</option>
                                    </select>
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <label style={{ ...labelStyle, marginTop: 0 }}>Regime character</label>
                                    <select style={inputStyle} value={politicsForm.regimeCharacter ?? ""} onChange={(event) => changePolitics("regimeCharacter", event.target.value)}>
                                        <option value="">Unspecified</option>
                                        <option value="democratic">Democratic</option>
                                        <option value="hybrid">Hybrid</option>
                                        <option value="authoritarian">Authoritarian</option>
                                        <option value="totalitarian">Totalitarian</option>
                                        <option value="theocratic">Theocratic</option>
                                        <option value="military">Military</option>
                                        <option value="colonial">Colonial</option>
                                        <option value="other">Other</option>
                                    </select>
                                </div>
                                {politicsPairedField("Government approval / 100", "approval", { type: "number", min: "0", max: "100", step: "0.1" })}
                                {politicsPairedField("Political stability / 100", "politicalStability", { type: "number", min: "0", max: "100", step: "0.1" })}
                            </div>
                            <div style={{ marginTop: "0.48rem" }}>
                                {politicsPairedField("Public system label", "politicalSystemLabel")}
                            </div>
                            {politicsTextarea("Political-system notes", "politicalSystemNotes")}
                        </details>

                        <details open style={{ marginTop: "0.7rem" }}>
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Strategic outlook · goals, fears, ambitions, pressure</summary>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.4, marginTop: "0.35rem" }}>One item per line. These are canonical causal inputs, not flavor text.</div>
                            {politicsTextarea("Goals", "goalsText", "One goal per line")}
                            {politicsTextarea("Fears", "fearsText", "One fear per line")}
                            {politicsTextarea("Ambitions", "ambitionsText", "One ambition per line")}
                            {politicsTextarea("Domestic pressure notes", "domesticPressuresText", "One pressure per line")}
                        </details>

                        <details open style={{ marginTop: "0.7rem" }}>
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Parties / political entities ({politicsForm.parties?.length || 0})</summary>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.4, marginTop: "0.35rem" }}>Party roles update the government's actual party IDs. Support (%) and legislature seats are separate measures; blank seats mean unknown, while 0 means no seats.</div>
                            <div role={composition.error ? "alert" : "status"} style={{ color: composition.error ? "#fca5a5" : "rgba(255,255,255,0.55)", fontSize: "0.64rem", lineHeight: 1.45, marginTop: "0.38rem" }}>
                                {composition.error || (
                                    <>
                                        {composition.totalSeats === null
                                            ? "Legislature size not specified."
                                            : `Seats assigned: ${composition.assignedSeats} / ${composition.totalSeats}. Unlisted or unassigned: ${composition.unlistedSeats}.`}
                                        {" "}
                                        {politicsForm.parties?.some((party) => party.supportPercent !== "" && party.supportPercent != null)
                                            ? `Named party support: ${composition.mappedSupport}% (remaining ${composition.otherSupport}% not individually mapped).`
                                            : "Party support not yet specified."}
                                    </>
                                )}
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.55rem" }}>
                                {(politicsForm.parties || []).map((party, index) => (
                                    <details key={party._editorKey || party.id || index} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.025))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 9, padding: "0.5rem" }}>
                                        <summary style={{ cursor: "pointer", fontSize: "0.7rem", fontWeight: 800 }}>
                                            {party.name || `Political entity ${index + 1}`}{party.ruling ? " · Government" : party.coalition ? " · Coalition" : ""}
                                        </summary>
                                        <div style={{ display: "grid", gap: "0.44rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.55rem" }}>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Name</label><input style={inputStyle} value={party.name ?? ""} onChange={(event) => changeParty(index, "name", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Short name</label><input style={inputStyle} value={party.shortName ?? ""} onChange={(event) => changeParty(index, "shortName", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Native name</label><input style={inputStyle} value={party.nameNative ?? ""} onChange={(event) => changeParty(index, "nameNative", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Native abbreviation</label><input style={inputStyle} value={party.shortNameNative ?? ""} onChange={(event) => changeParty(index, "shortNameNative", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Leader</label><input style={inputStyle} value={party.leader ?? ""} onChange={(event) => changeParty(index, "leader", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Ideology</label><input style={inputStyle} value={party.ideology ?? ""} onChange={(event) => changeParty(index, "ideology", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Political position</label><input style={inputStyle} value={party.politicalPosition ?? ""} onChange={(event) => changeParty(index, "politicalPosition", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Seats held</label><input type="number" min="0" max="100000" step="1" style={inputStyle} value={party.seats ?? ""} onChange={(event) => changeParty(index, "seats", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Founded</label><input style={inputStyle} value={party.founded ?? ""} onChange={(event) => changeParty(index, "founded", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Party colour (hex)</label><input style={inputStyle} value={party.color ?? ""} onChange={(event) => changeParty(index, "color", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Support (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={party.supportPercent ?? ""} onChange={(event) => changeParty(index, "supportPercent", event.target.value)} /></div>
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Influence (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={party.influencePercent ?? ""} onChange={(event) => changeParty(index, "influencePercent", event.target.value)} /></div>
                                        </div>
                                        <div style={{ marginTop: "0.5rem" }}>
                                            <label style={{ ...labelStyle, marginTop: 0 }}>Party role</label>
                                            <select style={inputStyle} value={party.ruling ? "governing" : party.coalition ? "coalition" : party.role || "opposition"} onChange={(event) => changeParty(index, "role", event.target.value)}>
                                                {Object.entries(PARTY_ROLE_LABELS).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
                                            </select>
                                        </div>
                                        <label style={labelStyle}>Public description</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicDescription ?? ""} onChange={(event) => changeParty(index, "publicDescription", event.target.value)} />
                                        <label style={labelStyle}>Public priorities · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicPrioritiesText ?? ""} onChange={(event) => changeParty(index, "publicPrioritiesText", event.target.value)} />
                                        <label style={labelStyle}>Foreign-policy outlook · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={party.publicForeignPolicyText ?? ""} onChange={(event) => changeParty(index, "publicForeignPolicyText", event.target.value)} />
                                        <button type="button" onClick={() => removeParty(index)} style={{ ...buttonStyle, color: "#fca5a5", marginTop: "0.5rem", width: "100%" }}>Remove political entity</button>
                                    </details>
                                ))}
                            </div>
                            <button type="button" onClick={addParty} style={{ ...buttonStyle, marginTop: "0.5rem", width: "100%" }}>+ Add political entity</button>
                        </details>

                        <details style={{ marginTop: "0.7rem" }}>
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Power blocs / non-party actors ({politicsForm.powerBlocs?.length || 0})</summary>
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.55rem" }}>
                                {(politicsForm.powerBlocs || []).map((bloc, index) => (
                                    <details key={bloc.id || index} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.025))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 9, padding: "0.5rem" }}>
                                        <summary style={{ cursor: "pointer", fontSize: "0.7rem", fontWeight: 800 }}>{bloc.name || `Power bloc ${index + 1}`}</summary>
                                        <div style={{ display: "grid", gap: "0.44rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.55rem" }}>
                                            {[["Name", "name"], ["Short name", "shortName"], ["Kind", "kind"], ["Status", "status"], ["Leader", "leader"], ["Ideology", "ideology"], ["Influence label", "influenceLabel"]].map(([label, key]) => (
                                                <div key={key}><label style={{ ...labelStyle, marginTop: 0 }}>{label}</label><input style={inputStyle} value={bloc[key] ?? ""} onChange={(event) => changeBloc(index, key, event.target.value)} /></div>
                                            ))}
                                            <div><label style={{ ...labelStyle, marginTop: 0 }}>Influence (%)</label><input type="number" min="0" max="100" step="0.1" style={inputStyle} value={bloc.influencePercent ?? ""} onChange={(event) => changeBloc(index, "influencePercent", event.target.value)} /></div>
                                        </div>
                                        <label style={labelStyle}>Public description</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicDescription ?? ""} onChange={(event) => changeBloc(index, "publicDescription", event.target.value)} />
                                        <label style={labelStyle}>Public priorities · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicPrioritiesText ?? ""} onChange={(event) => changeBloc(index, "publicPrioritiesText", event.target.value)} />
                                        <label style={labelStyle}>Foreign-policy outlook · one per line</label><textarea rows={3} style={{ ...inputStyle, resize: "vertical" }} value={bloc.publicForeignPolicyText ?? ""} onChange={(event) => changeBloc(index, "publicForeignPolicyText", event.target.value)} />
                                        <button type="button" onClick={() => removeBloc(index)} style={{ ...buttonStyle, color: "#fca5a5", marginTop: "0.5rem", width: "100%" }}>Remove power bloc</button>
                                    </details>
                                ))}
                            </div>
                            <button type="button" onClick={addBloc} style={{ ...buttonStyle, marginTop: "0.5rem", width: "100%" }}>+ Add power bloc</button>
                        </details>

                        <details open style={{ marginTop: "0.75rem" }} data-political-trait-catalog="true">
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Political traits · full supported catalog ({POLITICAL_TRAIT_REGISTRY.length})</summary>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
                                Every supported Political World trait is listed here. Blank means <strong>not specified</strong>, not 0. Values run from 0 to 100 and shape how this government behaves.
                            </div>
                            <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", marginTop: "0.6rem" }}>
                                {POLITICAL_TRAIT_REGISTRY.map((trait) => {
                                    const rawValue = politicsForm.traitValues?.[trait.key] ?? "";
                                    const isSet = rawValue !== "" && rawValue !== null && rawValue !== undefined;
                                    return (
                                        <div key={trait.key} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.025))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 9, padding: "0.52rem" }}>
                                            <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                                                <label style={{ ...labelStyle, margin: 0 }}>{trait.label}</label>
                                                <span style={{ color: isSet ? "#86efac" : "rgba(255,255,255,0.35)", fontSize: "0.56rem", fontWeight: 800, textTransform: "uppercase" }}>{isSet ? "set" : "unset"}</span>
                                            </div>
                                            <input
                                                type="number"
                                                min={trait.min}
                                                max={trait.max}
                                                step="0.1"
                                                placeholder="unset"
                                                style={{ ...inputStyle, marginTop: "0.3rem" }}
                                                value={rawValue}
                                                onChange={(event) => changeTrait(trait.key, event.target.value)}
                                            />
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.57rem", lineHeight: 1.35, marginTop: "0.32rem" }}>{trait.description}</div>
                                            <code style={{ color: "var(--oh-grey-muted)", display: "block", fontSize: "0.55rem", marginTop: "0.3rem" }}>{trait.key}</code>
                                        </div>
                                    );
                                })}
                            </div>
                        </details>

                        <details style={{ marginTop: "0.75rem" }} data-political-structured-json="true">
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Advanced structured traits & perceptions</summary>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
                                Raw JSON remains available for power users and legacy extension traits. Registered canonical trait keys stay synchronized with the controls above whenever this JSON is valid.
                            </div>
                            <label style={labelStyle}>Traits JSON</label>
                            <textarea
                                rows={10}
                                spellCheck={false}
                                style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.65rem", lineHeight: 1.4, resize: "vertical" }}
                                value={politicsForm.traitsJson ?? "{}"}
                                onChange={(event) => changeTraitsJson(event.target.value)}
                            />
                            <label style={labelStyle}>Perceptions JSON</label>
                            <textarea
                                rows={12}
                                spellCheck={false}
                                style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.65rem", lineHeight: 1.4, resize: "vertical" }}
                                value={politicsForm.perceptionsJson ?? "{}"}
                                onChange={(event) => changePolitics("perceptionsJson", event.target.value)}
                            />
                        </details>

                        <details style={{ marginTop: "0.75rem" }} data-political-debug="true">
                            <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 850 }}>Political Debug · prove what the simulator sees</summary>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
                                Read-only canonical and derived state. This includes values the editor cannot directly modify, plus the complete supported trait catalog with unset dimensions preserved.
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.42rem", marginTop: "0.55rem" }}>
                                <button type="button" style={buttonStyle} onClick={async () => {
                                    const ok = await copyToClipboard(JSON.stringify(politicsDebug?.actor ?? null, null, 2));
                                    setStatus(ok ? "Copied full Political World JSON." : "Failed to copy Political World JSON.", ok ? "ok" : "error");
                                }}>Copy full Political World JSON</button>
                                <button type="button" style={buttonStyle} onClick={async () => {
                                    const ok = await copyToClipboard(decisionContextText || "");
                                    setStatus(ok ? "Copied Political Decision Context capsule." : "Failed to copy decision capsule.", ok ? "ok" : "error");
                                }}>Copy decision capsule</button>
                                <button type="button" style={buttonStyle} onClick={async () => {
                                    const ok = await copyToClipboard(JSON.stringify(politicsDebug ?? null, null, 2));
                                    setStatus(ok ? "Copied political numeric/debug snapshot." : "Failed to copy political debug snapshot.", ok ? "ok" : "error");
                                }}>Copy numeric/debug snapshot</button>
                            </div>
                            <div style={{ marginTop: "0.65rem" }}>
                                <div style={editorSectionLabelStyle}>All supported traits · current canonical values</div>
                                <div style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", marginTop: "0.4rem" }}>
                                    {(politicsDebug?.traitCatalog?.traits || POLITICAL_TRAIT_REGISTRY.map((trait) => ({ ...trait, value: null, status: "unset" }))).map((trait) => (
                                        <div key={trait.key} style={{ alignItems: "center", background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.025))", borderRadius: 7, display: "flex", fontSize: "0.62rem", justifyContent: "space-between", padding: "0.35rem 0.45rem" }}>
                                            <span>{trait.label}</span>
                                            <code style={{ color: trait.value == null ? "rgba(255,255,255,0.34)" : "var(--oh-grey-text)" }}>{trait.value == null ? "unset" : trait.value}</code>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <label style={labelStyle}>Decision authority · derived/native</label>
                            <pre style={{ ...debugPreStyle, maxHeight: "13rem" }}>{JSON.stringify(politicsDebug?.decisionAuthority ?? null, null, 2)}</pre>
                            <label style={labelStyle}>Behavioral disposition · stored</label>
                            <pre style={{ ...debugPreStyle, maxHeight: "13rem" }}>{JSON.stringify(politicsDebug?.storedDisposition ?? null, null, 2)}</pre>
                            <label style={labelStyle}>Behavioral disposition · derived now</label>
                            <pre style={{ ...debugPreStyle, maxHeight: "13rem" }}>{JSON.stringify(politicsDebug?.derivedDisposition ?? null, null, 2)}</pre>
                            <label style={labelStyle}>Full Political World JSON</label>
                            <pre style={{ ...debugPreStyle, maxHeight: "22rem" }}>{JSON.stringify(politicsDebug?.actor ?? null, null, 2)}</pre>
                            <label style={labelStyle}>Political decision context · debug</label>
                            <textarea
                                readOnly
                                rows={18}
                                spellCheck={false}
                                style={{ ...inputStyle, color: "var(--oh-ui-text, rgba(255,255,255,0.72))", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: "0.62rem", lineHeight: 1.4, resize: "vertical" }}
                                value={decisionContextText || ""}
                            />
                        </details>
                    </div>

                    </div>
                    <div hidden={page!=="military"} data-country-page="military">
                    <div style={{ ...editorFieldStyle, marginTop: "0.65rem" }} data-country-editor-capabilities="true">
                        <div style={editorSectionLabelStyle}>Intelligence & military capabilities</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.56))", fontSize: "0.65rem", lineHeight: 1.48, marginBottom: "0.55rem" }}>
                            Edit the live values used by espionage and war simulation. Blank military ratings inherit their scenario defaults.
                            Military Power is calculated from these ratings, population, and wartime conditions - not stored as an independent score.
                            War weariness and resources can change again when time advances. These native capabilities are editable independently of the scenario Stats definition.
                        </div>
                        <div style={{ display: "grid", gap: "0.48rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr))" }}>
                            {COUNTRY_CAPABILITY_FIELDS.map((field) => {
                                return (
                                    <div key={field.key} style={{ minWidth: 0 }}>
                                        <label style={{ ...labelStyle, fontSize: "0.64rem", marginTop: 0 }} htmlFor={`country-capability-${field.key}`}>
                                            {field.label}
                                        </label>
                                        <input
                                            id={`country-capability-${field.key}`}
                                            aria-label={field.label}
                                            type="number"
                                            min={field.minimum}
                                            max={field.maximum}
                                            step={field.step}
                                            placeholder={field.key === "intelligence" ? "Unrated (default 40)" : field.key === "readiness" ? "Unassessed" : "Scenario/default"}
                                            style={{ ...inputStyle, width: "100%" }}
                                            value={field.key === "intelligence" && customHasIntelligence
                                                ? (customStatForm.intelligenceService ?? "")
                                                : (capabilityForm[field.key] ?? "")}
                                            disabled={busy}
                                            onChange={(event) => field.key === "intelligence" && customHasIntelligence
                                                ? changeCustomStat("intelligenceService", event.target.value)
                                                : changeCapability(field.key, event.target.value)}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    </div>
                    {page==="economy" && !(baseline?.statsDefinition?.sections || []).some(section=>section.stats.some(stat=>stat.nativeMetric==="treasuryCash")) && <div style={{...editorFieldStyle,marginTop:"0.65rem"}}>
                        <div style={editorSectionLabelStyle}>National Treasury (liquid cash)</div>
                        <div style={inputStyle}>{baseline?.treasuryCash ? "$"+baseline.treasuryCash : "\u2014"}</div>
                        <p style={{fontSize:"0.75rem",color:"var(--oh-ui-muted)"}}>Calculated readings and ledger-owned cash are read-only here. Native currency amounts are in modeled 2026 USD.</p>
                    </div>}
                    <div hidden={page!=="stats" && page!=="economy"} data-country-page="stats-economy">
                    {hasCustomStatDefinition ? (
                        <div style={{ ...editorFieldStyle, marginTop: "0.65rem" }} data-country-editor-custom-stats="true">
                            <div style={editorSectionLabelStyle}>Scenario-defined national statistics</div>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.58))", fontSize: "0.65rem", lineHeight: 1.5, marginBottom: "0.55rem" }}>
                                These values come from this scenario's canonical Stats definition. Only explicitly changed metrics are saved.
                                A blank metric is unset, not zero. Native bindings use their canonical sources; independent metrics keep their own values.
                                Calculated readings and ledger-owned cash are read-only here. Native currency amounts are in modeled 2026 USD.
                            </div>
                            {(baseline?.statsDefinition?.sections || []).map((section) => {
                                const rows = section.stats.filter(stat =>
                                    stat.key !== "intelligenceService"
                                    && !["intelligenceService", "militaryPower", "militaryReadiness"].includes(stat.nativeMetric)
                                    && ((page==="economy") === ["treasuryCash","gdp","gdpPerCapita","totalPopulation","annualPopulationGrowth","gdpGrowth","gdpGrowthMonthly","inflation","unemployment","publicDebt","budgetBalance"].includes(stat.nativeMetric)));
                                return rows.length > 0 && (
                                <div key={section.key} style={{ marginTop: "0.75rem" }}>
                                    <div style={{ ...editorSectionLabelStyle, color: "var(--oh-ui-text, rgba(255,255,255,0.72))", marginBottom: "0.4rem" }}>
                                        {section.icon || ""} {section.label}
                                    </div>
                                    <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr))" }}>
                                        {rows.map((stat) => stat.key === "intelligenceService" || ["intelligenceService", "militaryPower", "militaryReadiness"].includes(stat.nativeMetric) ? null : stat.kind==="composition"?(
                                            <div key={stat.key} style={{gridColumn:"1/-1",minWidth:0}}>
                                                <strong>{stat.label}</strong>
                                                <div style={{fontSize:"0.65rem",opacity:0.7}}>{uiString("Enter every category share; total must be 100%.")}</div>
                                                {stat.composition.mode==="dynamic"?<label style={{display:"block",fontSize:"0.7rem"}}>{uiString("One category: percentage per line, including Other")}<textarea rows={Math.min(8,stat.composition.maxCategories)} maxLength={5000} style={{...inputStyle,width:"100%"}} value={customStatForm[compositionEditorKey(stat.key,"dynamic")]??""} onChange={event=>changeCustomStat(compositionEditorKey(stat.key,"dynamic"),event.target.value)}/></label>:<div style={{display:"grid",gap:"0.4rem",gridTemplateColumns:"repeat(auto-fit,minmax(9rem,1fr))"}}>
                                                    {stat.composition.categories.map(category=>{const field=compositionEditorKey(stat.key,category.key);return <label key={category.key} style={{fontSize:"0.7rem"}}>{category.label} (%)<input type="number" min={0} max={100} step={0.01} style={{...inputStyle,width:"100%"}} value={customStatForm[field]??""} onChange={event=>changeCustomStat(field,event.target.value)}/></label>;})}
                                                </div>}
                                            </div>
                                        ) : (
                                            <div key={stat.key} style={{ minWidth: 0 }}>
                                                <label style={{ ...labelStyle, fontSize: "0.64rem", marginTop: 0 }} htmlFor={`country-stat-${stat.key}`}>
                                                    {stat.label}
                                                    {stat.nativeMetric && stat.kind === "currency" ? " (2026 USD)" : ""}
                                                    {stat.key === "intelligenceService" && Number.isFinite(baseline?.liveIntelligence) ? " (live intelligence)" : ""}
                                                </label>
                                                <input
                                                    id={`country-stat-${stat.key}`}
                                                    aria-label={stat.label}
                                                    type="number"
                                                    min={Number.isFinite(stat.minimum) ? stat.minimum : undefined}
                                                    max={Number.isFinite(stat.maximum) ? stat.maximum : undefined}
                                                    step={stat.decimals > 0 ? 10 ** -stat.decimals : 1}
                                                    style={{ ...inputStyle, width: "100%" }}
                                                    value={customStatForm[stat.key] ?? ""}
                                                    readOnly={Boolean(countryNativeStatEditBlocker(stat, baseline?.sheet))}
                                                    onChange={(event) => changeCustomStat(stat.key, event.target.value)}
                                                />
                                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.58rem", marginTop: "0.2rem", overflowWrap: "anywhere" }}>
                                                    {countryNativeStatEditBlocker(stat, baseline?.sheet) || stat.description || stat.key}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );})}
                        </div>
                    ) : baseline?.statsError ? (
                        <div style={{ ...editorFieldStyle, marginTop: "0.65rem", color: "#fca5a5", fontSize: "0.7rem", lineHeight: 1.45 }}>
                            Stats definition unavailable: {baseline.statsError} Identity and Political World editing remain available;
                            national-stat edits are disabled until the scenario Stats definition can be loaded.
                        </div>
                    ) : !hasComponentBaseline ? (
                        <div style={{
                            background: "rgba(245,158,11,0.08)",
                            border: "1px solid rgba(245,158,11,0.24)",
                            borderRadius: 10,
                            color: "rgba(254,243,199,0.88)",
                            fontSize: "0.7rem",
                            lineHeight: 1.45,
                            marginTop: "0.65rem",
                            padding: "0.62rem 0.7rem",
                        }}>
                            This country does not yet have a component-backed canonical Stats baseline. Identity can be edited now; open Stats → Economy once to establish the national baseline before editing GDP, population, or macro values here.
                        </div>
                    ) : (
                        <>
                            <div hidden={page!=="economy"} style={{ ...editorFieldStyle, marginTop: "0.65rem" }}>
                                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: "0.45rem" }}>
                                    <div style={editorSectionLabelStyle}>National baseline</div>
                                    <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem" }}>
                                        {baseline.componentCount} territorial component{baseline.componentCount === 1 ? "" : "s"}
                                    </span>
                                </div>
                                <div style={{ display: "grid", gap: "0.48rem", gridTemplateColumns: "1fr 1fr" }}>
                                    {pairedField("Population (millions) · whole polity", "populationM", { type: "number", min: "0.001", step: "0.1" })}
                                    {pairedField(`GDP (${economicCurrencySymbol(baseline?.economicDisplayCurrency)} billions) · whole polity`, "gdpB", { type: "number", min: "0", step: "any" })}
                                    <div style={{ gridColumn: "1 / -1", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.64rem" }}>Input shown in {economicDisplayUnitLabel(baseline?.economicDisplayCurrency)}. Saved using canonical USD; domestic currency is separate.</div>
                                    <div style={{ minWidth: 0 }}>
                                        <label style={{ ...labelStyle, marginTop: 0 }}>GDP / capita · derived</label>
                                        <div style={{ ...inputStyle, color: "var(--oh-ui-muted, rgba(255,255,255,0.62))", cursor: "default" }}>{perCapitaText}</div>
                                    </div>
                                    {pairedField("GDP growth (%)", "gdpGrowth", { type: "number", step: "0.1" })}
                                    {pairedField("Annual population change (%) · optional", "annualGrowthRate", { type: "number", min: "-20", max: "20", step: "0.01" })}
                                </div>
                                <div style={{
                                    background: "rgba(59,130,246,0.07)",
                                    border: "1px solid rgba(96,165,250,0.18)",
                                    borderRadius: 8,
                                    color: "rgba(219,234,254,0.72)",
                                    fontSize: "0.61rem",
                                    lineHeight: 1.45,
                                    marginTop: "0.5rem",
                                    padding: "0.5rem 0.58rem",
                                }}>
                                    These are whole-polity targets. Changing population proportionally rescales population across every current territorial component. Changing GDP proportionally rescales each component's GDP per capita, preserving existing regional and colonial differences. The displayed GDP/capita is derived from the edited totals, and future simulation can still move all of these values naturally.
                                </div>
                            </div>

                            <div hidden={page!=="economy"} style={{ ...editorFieldStyle, marginTop: "0.65rem" }}>
                                <div style={editorSectionLabelStyle}>Macroeconomy & administration</div>
                                <div style={{ display: "grid", gap: "0.48rem", gridTemplateColumns: "1fr 1fr" }}>
                                    {pairedField("Capital", "capital")}
                                    {pairedField("Currency", "currency")}
                                    {pairedField("Continent / region", "continent")}
                                    {pairedField("Stability / 100", "stability", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("Inflation (%)", "inflation", { type: "number", min: "-1000", step: "0.1" })}
                                    {pairedField("Unemployment (%)", "unemployment", { type: "number", min: "0", max: "100", step: "0.1" })}
                                    {pairedField("Public debt (% GDP)", "publicDebt", { type: "number", min: "0", step: "0.1" })}
                                    {pairedField("Budget balance (% GDP)", "budgetBalance", { type: "number", step: "0.1" })}
                                </div>
                            </div>

                            <details hidden={page!=="stats"} style={{ ...editorFieldStyle, marginTop: "0.65rem" }}>
                                <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>
                                    Strategic indices
                                </summary>
                                <div style={{ display: "grid", gap: "0.48rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.6rem" }}>
                                    {pairedField("Sovereignty", "sovereignty", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("Food autonomy", "foodAutonomy", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("Energy autonomy", "energyAutonomy", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("Economic independence", "economicIndependence", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("Internal security", "internalSecurity", { type: "number", min: "0", max: "100", step: "1" })}
                                    {pairedField("International reputation", "internationalReputation", { type: "number", min: "0", max: "100", step: "1" })}
                                </div>
                            </details>

                            <details hidden={page!=="economy"} style={{ ...editorFieldStyle, marginTop: "0.65rem" }}>
                                <summary style={{ cursor: "pointer", fontSize: "0.72rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>
                                    GDP sector breakdown
                                </summary>
                                <div style={{ display: "flex", flexDirection: "column", gap: "0.72rem", marginTop: "0.65rem" }}>
                                    {[
                                        ["Agriculture", "agriculture", "#22c55e"],
                                        ["Industry", "industry", "#3b82f6"],
                                        ["Services", "services", "#d4d4d8"],
                                    ].map(([label, key, tone]) => {
                                        const value = Math.max(0, Math.min(100, Math.round(Number(form[key]) || 0)));
                                        return (
                                            <div key={key} style={{ minWidth: 0 }}>
                                                <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", marginBottom: "0.32rem" }}>
                                                    <span style={{ ...labelStyle, margin: 0 }}>{label}</span>
                                                    <span data-no-translate style={{ color: tone, fontSize: "0.72rem", fontWeight: 900 }}>{value}%</span>
                                                </div>
                                                <input
                                                    aria-label={`${label} share`}
                                                    type="range"
                                                    min="0"
                                                    max="100"
                                                    step="1"
                                                    value={value}
                                                    onChange={(event) => changeSectorShare(key, event.target.value)}
                                                    style={{ accentColor: tone, cursor: "pointer", margin: 0, width: "100%" }}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>
                                <div style={{
                                    borderRadius: "999px",
                                    display: "flex",
                                    height: "7px",
                                    marginTop: "0.72rem",
                                    overflow: "hidden",
                                    width: "100%",
                                }}>
                                    <div style={{ background: "#22c55e", width: `${Math.max(0, Math.min(100, Number(form.agriculture) || 0))}%` }} />
                                    <div style={{ background: "#3b82f6", width: `${Math.max(0, Math.min(100, Number(form.industry) || 0))}%` }} />
                                    <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.07))", width: `${Math.max(0, Math.min(100, Number(form.services) || 0))}%` }} />
                                </div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.4, marginTop: "0.45rem" }}>
                                    Always totals 100%. Moving one sector keeps that value and redistributes the remainder across the other two in proportion to their current shares.
                                </div>
                            </details>
                        </>
                    )}

                    </div>
                    {PRIVATE_BUILD && reviewCurrent && <section className="ef-country-review" data-ef-country-review="" tabIndex={-1} ref={reviewRef} aria-label="Review country changes">
                        <h3>Review country changes</h3>
                        <p data-no-translate="">{nameOf.get(target) || target} / {target} / {baseline.writeOptions.expectedActor.gameDate}</p>
                        <p>These are edited inputs. Native validation and derived values govern the actual world update. Nothing has been written.</p>
                        <div className="ef-country-review-grid"><strong>Field</strong><strong>Loaded value</strong><strong>Proposed value</strong>
                        {review.rows.map(row => <React.Fragment key={row.id}><div><small>{uiString(row.group)}</small><span data-no-translate="">{row.label}</span></div><pre data-no-translate={row.before ? "" : undefined}>{row.before || uiString("Unset / blank")}</pre><pre data-no-translate={row.after ? "" : undefined}>{row.after || uiString("Unset / blank")}</pre></React.Fragment>)}
                        </div>
                        <details><summary>Validated native inputs</summary><pre data-no-translate="" className="ef-country-native-review">{JSON.stringify(review.effective, null, 2)}</pre></details>
                        {review.effective.identity?.color && <p>Color registry updates are saved separately from the canonical world edit.</p>}
                        <button type="button" style={buttonStyle} onClick={()=>setReview(null)} disabled={busy}>Back to editing</button>
                    </section>}
                    {PRIVATE_BUILD && review && !reviewCurrent && <p role="status">Draft changed. Review again before applying.</p>}
                    <div className="oh-cheats-country-save" style={{ display: "flex", gap: "0.45rem", marginTop: "0.72rem" }}>
                        {PRIVATE_BUILD && !reviewCurrent ? <button type="button" className="oh-tap-row" disabled={busy || !reviewRows.length} onClick={reviewChanges} style={{ ...primaryButtonStyle, flex: 1 }}>Review changes</button> : <button type="button" className="oh-tap-row" disabled={busy || !reviewRows.length} onClick={save} style={{ ...primaryButtonStyle, flex: 1 }}>
                            {PRIVATE_BUILD ? "Apply reviewed changes" : "Save present-state edit"}
                        </button>}
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={busy}
                            onClick={resetDraft}
                            style={buttonStyle}
                        >
                            Reset
                        </button>
                    </div>
                </>
            )}
            {status && (
                <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.76rem", marginTop: "0.6rem" }}>
                    {status}
                </div>
            )}
        </div>
        </>
    );
};


const cleanEventText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
// A description is multi-paragraph prose, so it cannot go through the one above:
// collapsing every run of whitespace turned an edited event into a single block
// and threw the paragraphs away.
const cleanEventBody = tidyProse;
// A label for every impact array (EVENT_IMPACT_KEYS), so the "State-linked"
// badge, the delete warning and the edit notice count all of them.
const EVENT_IMPACT_LABELS = {
    regionTransfers: "territory",
    regionControlOps: "control",
    regionClaims: "claims",
    groupOps: "groups",
    polityChanges: "polity",
    politicalActorOps: "politics",
    politicalPressureSignals: "political pressure",
    institutionLifecycleOps: "institutions",
    unitOps: "units",
    markerOps: "markers",
    spyOps: "spies",
    projectOps: "projects",
    createdChats: "chats",
    reports: "reports",
    actionIds: "actions",
};
const eventImpactSummary = (event) => {
    const populated = eventImpactCounts(event);
    const count = populated.reduce((sum, [, value]) => sum + value, 0);
    return {
        count,
        text: populated.map(([key, value]) => `${EVENT_IMPACT_LABELS[key] || key} ${value}`).join(" · "),
    };
};

const manualEventId = () => {
    try {
        const uuid = globalThis.crypto?.randomUUID?.();
        if (uuid) return `event-manual-${uuid}`;
    } catch {
        // Fall through to a compact local id.
    }
    return `event-manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
};

const eventBadgeStyle = (tone = "rgba(255,255,255,0.55)") => ({
    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))",
    border: `1px solid ${tone}`,
    borderRadius: 999,
    color: tone,
    fontSize: "0.55rem",
    fontWeight: 800,
    letterSpacing: "0.04em",
    lineHeight: 1,
    padding: "0.2rem 0.38rem",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
});

const eventFilterButtonStyle = (active) => ({
    ...buttonStyle,
    background: active ? "rgba(0,0,0,0.39)" : "rgba(255,255,255,0.05)",
    borderColor: active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)",
    color: active ? "#f4f4f5" : "rgba(255,255,255,0.7)",
    fontSize: "0.66rem",
    padding: "0.36rem 0.5rem",
});

// Simulation Reminders (runtime/gmChanges.js): the Game Master's standing facts,
// given to every AI in the game until they are withdrawn — and beneath them, the
// changes made by hand this round, which is exactly what the next time skip
// will be told. Nothing here costs a request.
const RemindersView = ({ meta, header, busy, status, statusFailed, game, runBusy }) => {
    const [world, setWorld] = useState(null);
    const [draft, setDraft] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [editText, setEditText] = useState("");

    const [context,setContext]=useState(null);
    const [loadError,setLoadError]=useState("");
    const [editBasis,setEditBasis]=useState(null);
    const epoch=useRef(0);
    const turnRunning=useTurnRunning();
    const blocked=busy||turnRunning||!context;
    const load=async()=>{
        const at=epoch.current,captured=await captureMapAdminContext();
        const next=await readWorldState({force:true,strict:true});
        await assertMapAdminContext(captured);
        if(at!==epoch.current)throw Error("The campaign changed. Reload the inspector.");
        setWorld(next);setContext(captured);setLoadError("");
    };
    useEffect(()=>{
        const reset=()=>{epoch.current++;setWorld(null);setContext(null);setDraft("");setEditText("");setEditingId(null);setEditBasis(null);setLoadError("The campaign changed. Reload the inspector.");};
        window.addEventListener("oh:active-game-changed",reset);
        const invalidate=()=>{epoch.current++;};
        Promise.resolve().then(load).catch(error=>{setContext(null);setLoadError(error.message);});
        return ()=>{invalidate();window.removeEventListener("oh:active-game-changed",reset);};
    },[]);
    const reminders=normalizeReminders(world?.simulationReminders);
    const pending=world?gmChangesForRound(world,Number(context?.writeOptions?.expectedActor?.round??game?.round)||0):[];
    const readable=value=>value?formatGameDateReadable(value):"";
    const perform=(change,message)=>runBusy(()=>withMapAdminLock(async()=>{
        const at=epoch.current,live=await assertMapAdminContext(context);
        const saved=await mutateWorldState(async fresh=>{
            await assertMapAdminContext(context);
            if(at!==epoch.current)throw Error("The campaign changed. Reload the inspector.");
            return prepareReminderChange(fresh,change,live);
        },{strictRead:true,...context.writeOptions});
        if(!saved)throw Error("The reminder change was not saved.");
        if(at!==epoch.current)return message;
        setEditingId(null);setEditBasis(null);
        if(change.kind==="issue")setDraft("");
        try{await load();}catch(error){setContext(null);setLoadError(error.message);throw Error("The reminder change was saved, but refreshing failed. "+error.message);}
        return message;
    }));
    const issue=()=>perform({kind:"issue",text:draft},"Reminder issued. Every AI in the game is told it from its next call.");
    const saveEdit=()=>perform({kind:"edit",shown:editBasis,text:editText},"Reminder updated. The next call is told the new wording.");
    const withdraw=entry=>{if(window.confirm(uiString("Withdraw this standing reminder?")))perform({kind:"withdraw",shown:entry},"Reminder withdrawn. The next time skip is told it no longer holds.");};
    const cardStyle = { background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.6rem" };
    const noteStyle = { color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", lineHeight: 1.45 };
    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.72rem", marginTop: "0.55rem" }}>
            {status}
        </div>
    );

    return (
        <>
        {header(meta.title, meta.subtitle)}
        <button type="button" disabled={busy||turnRunning} onClick={()=>runBusy(async()=>{await load();setEditingId(null);setEditBasis(null);return "Reminders reloaded.";})} style={buttonStyle}>Reload reminders</button>
        {loadError&&<p role="alert" className="ef-gm-hint">{loadError}</p>}
        <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.55rem", minHeight: 0, overflowY: "auto", paddingRight: "0.12rem" }}>
            <div style={noteStyle}>
                A reminder is a fact you declare for this game — "the Kerch bridge is down", "the harvest has failed across the south". The time skip, the checks after it, the advisor and every leader are told it on each call, ahead of the lore and the starting borders, until you withdraw it. Every AI sees every reminder, so keep secrets out of them.
            </div>

            <div style={editorFieldStyle}>
                <div style={editorSectionLabelStyle}>Issue a reminder</div><small>{draft.length} / {REMINDER_MAX_CHARS}</small>
                <textarea
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="The Kerch bridge is destroyed and cannot be crossed until it is rebuilt."
                    rows={3}
                    maxLength={REMINDER_MAX_CHARS}
                    style={{ ...inputStyle, fontFamily: "inherit", resize: "vertical", width: "100%" }}
                />
                <button type="button" className="oh-tap-row" disabled={blocked || !draft.trim() || reminders.length>=REMINDERS_LIMIT} onClick={issue} style={{ ...primaryButtonStyle, marginTop: "0.45rem", width: "100%" }}>
                    Issue reminder
                </button>
            </div>

            <div style={editorFieldStyle}>
                <div style={editorSectionLabelStyle}>Standing reminders · {reminders.length} of {REMINDERS_LIMIT}</div>
                {world === null && !loadError && <div style={noteStyle}>Loading…</div>}
                {world !== null && reminders.length === 0 && <div style={noteStyle}>None. Every AI is working from the record alone.</div>}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    {reminders.map((entry) => (
                        <div key={entry.id} style={cardStyle}>
                            {editingId === entry.id ? (
                                <>
                                <textarea
                                    value={editText}
                                    onChange={(event) => setEditText(event.target.value)}
                                    rows={3}
                                    maxLength={REMINDER_MAX_CHARS}
                                    style={{ ...inputStyle, fontFamily: "inherit", resize: "vertical", width: "100%" }}
                                />
                                <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.4rem" }}>
                                    <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => saveEdit()} style={{ ...primaryButtonStyle, flex: 1 }}>Save</button>
                                    <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => setEditingId(null)} style={{ ...buttonStyle, flex: 1 }}>Cancel</button>
                                </div>
                                </>
                            ) : (
                                <>
                                <div style={{ fontSize: "0.76rem", lineHeight: 1.45, whiteSpace: "pre-wrap" }}>{entry.text}</div>
                                <div style={{ alignItems: "center", display: "flex", gap: "0.35rem", justifyContent: "space-between", marginTop: "0.35rem" }}>
                                    <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem" }}>
                                        {entry.date ? `since ${readable(entry.date)}` : ""}{entry.round ? ` · round ${entry.round}` : ""}
                                    </span>
                                    <span style={{ display: "flex", gap: "0.3rem" }}>
                                        <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => { setEditingId(entry.id); setEditBasis(entry); setEditText(entry.text); }} style={{ ...buttonStyle, fontSize: "0.64rem", padding: "0.22rem 0.45rem" }}>Edit</button>
                                        <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => withdraw(entry)} style={{ ...buttonStyle, borderColor: "rgba(244,63,94,0.32)", color: "#fda4af", fontSize: "0.64rem", padding: "0.22rem 0.45rem" }}>Withdraw</button>
                                    </span>
                                </div>
                                </>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            <div style={editorFieldStyle}>
                <div style={editorSectionLabelStyle}>What the next time skip will be told</div>
                <div style={{ ...noteStyle, marginBottom: "0.4rem" }}>
                    Every change made by hand this round — here, in the GM console or with any other tool in this panel. The skip hears them once, as acts of authority it must not undo.
                </div>
                {pending.length>GM_CHANGES_NARRATED_MAX&&<p className="ef-gm-hint">Only the latest {GM_CHANGES_NARRATED_MAX} changes are narrated individually; earlier changes are counted.</p>}
                {pending.length === 0
                    ? <div style={noteStyle}>Nothing has been changed by hand this round.</div>
                    : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                            {pending.map((entry) => (
                                <div key={entry.id} style={{ ...cardStyle, fontSize: "0.7rem", lineHeight: 1.4 }}>
                                    <span style={{ color: "#e4e4e7", fontSize: "0.6rem", fontWeight: 750, marginRight: "0.4rem", textTransform: "uppercase" }}>{gmChangeKindLabel(entry.kind)}</span>
                                    {entry.summary}
                                </div>
                            ))}
                        </div>
                    )}
            </div>
            {statusLine}
        </div>
        </>
    );
};

// Interactive Event: offer any event on the record to be played out as a scene.
// A time skip does this by itself now and then — one skip in three, and never
// twice within three rounds (runtime/interactiveOffer.js). This puts the same
// offer on an event of the Game Master's choosing and opens the panel that
// plays it out (GameUI/interactive.jsx).
//
// It writes the offer and nothing else. The scene itself costs what it always
// costs (one request to open, one a move, one to end), and the cooldown is left
// alone, so skips go on offering their own.
const InteractiveEventView = ({ meta, header, busy, status, statusFailed, game, runBusy, closePanel }) => {
    // The shared store, like the panels that play the scene: an offer written
    // here reaches the buttons below without a re-read.
    const world = useRuntimeState("world");
    const events = useRuntimeState("events");
    const [search, setSearch] = useState("");
    const [limit, setLimit] = useState(30);
    // A scene starts from what the player has seen, so an event the reveal has
    // not reached cannot be offered yet (gameplay.js createInteractive).
    const unseen = useUnseenEventIds();
    const turnRunning=useTurnRunning();

    const sceneInProgress = isSceneInProgress(world?.activeInteractive);
    const offer = world?.interactiveOffer ?? null;
    const query = cleanEventText(search).toLowerCase();
    // Newest first: the moment closest to where the player stands is the one
    // worth playing out, and the one a scene can open on.
    const listed = useMemo(() => {
        const all = Array.isArray(events) ? [...events].reverse() : [];
        if (!query) return all;
        return all.filter((event) => [event?.title, event?.date, event?.description, event?.id]
            .some((value) => cleanEventText(value).toLowerCase().includes(query)));
    }, [events, query]);

    const openScene = () => {
        window.dispatchEvent(new Event("oh:open-interactive-event"));
        // The cheats panel sits above the scene, so it steps out of the way.
        closePanel?.();
    };

    const changeOffer=(event,clear=false)=>runBusy(()=>withMapAdminLock(async()=>{
        const context=await captureMapAdminContext();
        const live=await assertMapAdminContext(context);
        if(game?.country&&game.country!==live.country||game?.gameDate&&game.gameDate!==live.gameDate||game?.round!=null&&game.round!==live.round)throw Error("The campaign context changed. Reload the record.");
        const saved=await mutateWorldState(async fresh=>{
            const freshEvents=await readEventsState({force:true,strict:true});
            await assertMapAdminContext(context);
            return prepareSceneOffer(fresh,freshEvents,live,{shown:event,expectedOffer:offer,unseen:unseenEventIdsFor(fresh),clear});
        },{strictRead:true,...context.writeOptions});
        if(!saved)throw Error("The interactive offer was not saved.");
        await assertMapAdminContext(context);
        if(!clear)openScene();
        return clear?"The offer is gone. Nothing else changed.":"Moment offered. Starting the scene is a separate AI request.";
    }));
    const offerEvent=event=>{if(!offer||window.confirm(uiString("Replace the current interactive offer?")))changeOffer(event);};
    const clearOffer=()=>changeOffer(null,true);

    const noteStyle = { color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", lineHeight: 1.45 };
    const warnStyle = { background: "rgba(250,204,21,0.08)", border: "1px solid rgba(250,204,21,0.32)", borderRadius: 8, color: "#fde68a", fontSize: "0.68rem", lineHeight: 1.45, padding: "0.5rem 0.6rem" };
    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.72rem", marginTop: "0.55rem" }}>
            {status}
        </div>
    );
    const offeredTitle = offer && cleanEventText((Array.isArray(events) ? events : []).find((event) => cleanEventText(event?.id) === cleanEventText(offer.eventId))?.title);

    return (
        <>
        {header(meta.title, meta.subtitle)}
        <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: "0.55rem", minHeight: 0, overflowY: "auto", paddingRight: "0.12rem" }}>
            <div style={noteStyle}>
                Pick an event and it becomes the moment to play out: the scene opens inside it, you make the moves, and how it ends is written into the record as one event. Only the scene costs requests — offering one costs nothing, and letting it pass costs nothing.
            </div>

            {sceneInProgress && (
                <div style={warnStyle}>
                    A scene is already in progress. End it or set it aside before opening another.
                    <button type="button" className="oh-tap-row" onClick={openScene} style={{ ...buttonStyle, display: "block", marginTop: "0.4rem" }}>Open the scene</button>
                </div>
            )}

            {offer && !sceneInProgress && (
                <div style={warnStyle}>
                    <span data-no-translate>&quot;{offeredTitle || cleanEventText(offer.eventId)}&quot;</span> is offered now.
                    <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.4rem" }}>
                        <button type="button" className="oh-tap-row" onClick={openScene} style={{ ...primaryButtonStyle, flex: 1 }}>Play it out</button>
                        <button type="button" className="oh-tap-row" disabled={busy||turnRunning} onClick={clearOffer} style={{ ...buttonStyle, flex: 1 }}>Clear the offer</button>
                    </div>
                </div>
            )}

            <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search the record…"
                style={{ ...inputStyle, width: "100%" }}
            />

            {world === null && <div style={noteStyle}>Loading the record…</div>}
            {world !== null && listed.length === 0 && <div style={noteStyle}>{query ? "No event matches that." : "The record is empty: play a turn first."}</div>}

            <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                {listed.slice(0, limit).map((event) => {
                    const id = cleanEventText(event.id);
                    const revealing = unseen.has(id);
                    const wouldBeOffered = isOfferableEvent(event);
                    return (
                        <div key={id || `${event.title}-${event.date}`} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.6rem" }}>
                            <div data-no-translate style={{ fontSize: "0.76rem", fontWeight: 700, lineHeight: 1.35 }}>{cleanEventText(event.title) || "Untitled event"}</div>
                            <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.25rem" }}>
                                {isGameDate(event.date) && <span data-no-translate style={{ ...noteStyle, fontSize: "0.64rem" }}>{formatGameDateReadable(event.date)}</span>}
                                <span style={eventBadgeStyle(wouldBeOffered ? "rgba(134,239,172,0.5)" : "rgba(255,255,255,0.28)")}>
                                    {wouldBeOffered ? "a skip could offer this" : "a skip never would"}
                                </span>
                            </div>
                            <button
                                type="button"
                                className="oh-tap-row"
                                disabled={busy || turnRunning || unseen.size>0 || revealing || sceneInProgress || !id || !isGameDate(event.date) || compareGameDates(event.date,game?.gameDate)>0}
                                onClick={() => offerEvent(event)}
                                title={revealing
                                    ? "Finish revealing the last time skip first: a scene starts from what you have seen."
                                    : "Offer this moment and open the scene"}
                                style={{ ...primaryButtonStyle, marginTop: "0.45rem", opacity: busy || revealing || sceneInProgress ? 0.5 : 1, width: "100%" }}
                            >
                                {revealing ? "Not revealed yet" : "Offer moment"}
                            </button>
                        </div>
                    );
                })}
            </div>

            {listed.length > limit && (
                <button type="button" className="oh-tap-row" onClick={() => setLimit((value) => value + 30)} style={buttonStyle}>
                    Show {Math.min(30, listed.length - limit)} more of {listed.length}
                </button>
            )}
            {statusLine}
        </div>
        </>
    );
};

const EventEditorView = ({ meta, header, busy, status, statusFailed, game, runBusy }) => {
    const [events, setEvents] = useState(null);
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("all");
    const [sort, setSort] = useState("newest");
    const [limit, setLimit] = useState(80);
    const [editingKey, setEditingKey] = useState(null);
    const [editForm, setEditForm] = useState({});
    const [editBasis,setEditBasis]=useState(null);
    const [draftContext,setDraftContext]=useState(null);
    const [context,setContext]=useState(null);
    const [loadError,setLoadError]=useState("");
    const epoch=useRef(0);
    const turnRunning=useTurnRunning();
    const blocked=busy||turnRunning||!context;
    const [creating, setCreating] = useState(false);
    const [createForm, setCreateForm] = useState({});
    const [reactionQueue, setReactionQueue] = useState([]);
    const [reactionClock, setReactionClock] = useState(() => Date.now());
    const isMobile = useIsMobile();
    const touch = useTouchPrimary();

    const currentDate = cleanEventText(game?.gameDate || game?.startDate);
    const eventReactionIdentity = (event) => [
        cleanEventText(event?.id),
        cleanEventText(event?.createdAt),
    ].join("\u001f");
    const queueReactionIdentity = (entry) => [
        cleanEventText(entry?.sourceEventId),
        cleanEventText(entry?.sourceEventCreatedAt),
    ].join("\u001f");
    const pendingReactionFor = (event) => reactionQueue.find((entry) =>
        queueReactionIdentity(entry) === eventReactionIdentity(event));

    const announceReactionQueueChange = () => {
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("oh:event-outreach-queue-changed"));
        }
    };

    const load=async()=>{
        const at=epoch.current,captured=await captureMapAdminContext();
        const [list,world]=await Promise.all([readEventsState({force:true,strict:true}),readWorldState({force:true,strict:true})]);
        await assertMapAdminContext(captured);
        if(at!==epoch.current)throw Error("The campaign changed. Reload the inspector.");
        setContext(captured);setEvents(list);setReactionQueue(world.pendingEventOutreach??[]);setLoadError("");
    };
    useEffect(()=>{
        const reset=()=>{epoch.current++;setContext(null);setEvents(null);setReactionQueue([]);setEditingKey(null);setEditBasis(null);setCreating(false);setCreateForm({});setEditForm({});setLoadError("The campaign changed. Reload the inspector.");};
        const refresh=()=>load().catch(error=>{setContext(null);setLoadError(error.message);});
        const onJson=event=>{if([JSON_URLS.events,JSON_URLS.world].includes(event?.detail?.url))refresh();};
        window.addEventListener("oh:active-game-changed",reset);
        window.addEventListener("oh:event-outreach-evaluated",refresh);
        window.addEventListener("oh:event-outreach-queue-changed",refresh);
        window.addEventListener("oh:runtime-json-updated",onJson);
        refresh();
        const invalidate=()=>{epoch.current++;};
        return ()=>{invalidate();window.removeEventListener("oh:active-game-changed",reset);window.removeEventListener("oh:event-outreach-evaluated",refresh);window.removeEventListener("oh:event-outreach-queue-changed",refresh);window.removeEventListener("oh:runtime-json-updated",onJson);};
    },[]);
    useEffect(()=>{if(!reactionQueue.length)return undefined;const timer=setInterval(()=>setReactionClock(Date.now()),500);return()=>clearInterval(timer);},[reactionQueue.length]);
    const persist=(change,reviewContext=context)=>withMapAdminLock(async()=>{
        const context=reviewContext;
        const at=epoch.current;
        await assertMapAdminContext(context);
        const saved=await mutateCanonicalTurnState(async latest=>{
            await assertMapAdminContext(context);
            assertActorStamp(context.writeOptions.expectedActor,latest.game);
            if(at!==epoch.current)throw Error("The campaign changed. Reload the inspector.");
            return prepareEventEditorChange(latest,change,{outreachId:"event-outreach-"+Date.now()+"-"+Math.random().toString(36).slice(2,8)});
        },{strictRead:true,preserveApprovedEvents:true,expectedGameId:context.writeOptions.expectedGameId});
        if(saved?.skipped)throw Error("The event edit was not saved.");
        if(at!==epoch.current)throw Error("Event change committed in the previous campaign. Reload the inspector.");
        if(at===epoch.current){
            try{await load();announceReactionQueueChange();}catch(error){setContext(null);setLoadError(error.message);throw Error("The event change was saved, but refreshing failed. "+error.message);}
        }
        return saved.events;
    });

    const beginCreate = () => {
        if((creating||editingKey)&&!window.confirm(uiString("Discard the event draft?")))return;
        setEditingKey(null);
        setEditForm({});
        setCreating(true);
        setDraftContext(context);
        setCreateForm({
            date: currentDate,
            title: "",
            description: "",
            quoteText: "",
            quoteSpeaker: "",
            quoteRole: "",
            importance: "major",
            kind: "world",
            notable: true,
            playerRelated: false,
            allowNpcReactions: false,
        });
    };

    const beginEdit = (event, editorKey) => {
        if((events??[]).filter(e=>e.id===event.id).length!==1){window.alert(uiString("The selected event ID is ambiguous."));return;}
        if((creating||editingKey)&&!window.confirm(uiString("Discard the event draft?")))return;
        setCreating(false);
        setEditingKey(editorKey);
        setEditBasis(event);
        setDraftContext(context);
        setEditForm({
            title: event.title || "",
            date: event.date || "",
            description: event.description || "",
            quoteText: event?.quote?.text || "",
            quoteSpeaker: event?.quote?.speaker || "",
            quoteRole: event?.quote?.role || "",
            importance: event.importance || "minor",
            kind: event.kind || "world",
            notable: Boolean(event.notable),
            playerRelated: Boolean(event.playerRelated),
            allowNpcReactions: Boolean(event?.npcReaction?.enabled),
        });
    };

    const sourceGroup = (event) => {
        const source = cleanEventText(event?.source).toLowerCase();
        if (source.includes("manual") || source.includes("gm") || source==="game-master") return "manual";
        if (source === "scenario") return "scenario";
        return "campaign";
    };

    const importanceOptions = useMemo(() => {
        const values = new Set(["minor", "major"]);
        for (const event of events ?? []) if (cleanEventText(event?.importance)) values.add(cleanEventText(event.importance));
        return [...values];
    }, [events]);

    const kindOptions = useMemo(() => {
        const values = new Set(["world", "player", "diplomacy", "military", "economic", "domestic"]);
        for (const event of events ?? []) if (cleanEventText(event?.kind)) values.add(cleanEventText(event.kind));
        return [...values];
    }, [events]);

    // Event IDs in older/generated saves are not guaranteed to be globally unique.
    // The editor therefore uses a UI-local row locator instead of assuming event.id
    // uniquely identifies one canonical timeline entry. This avoids React key collisions
    // and, more importantly, prevents editing/deleting every event that shares an ID.
    const indexedEvents = useMemo(() => (events ?? []).map((event, sourceIndex) => ({
        event,
        sourceIndex,
        editorKey: [
            cleanEventText(event?.id) || "event",
            cleanEventText(event?.createdAt) || "no-created-at",
            sourceIndex,
        ].join("::"),
    })), [events]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = indexedEvents.filter(({ event }) => {
            if (filter === "campaign" && sourceGroup(event) !== "campaign") return false;
            if (filter === "manual" && sourceGroup(event) !== "manual") return false;
            if (filter === "notable" && !event?.notable) return false;
            if (filter === "player" && !event?.playerRelated) return false;
            if (!q) return true;
            const haystack = [
                event?.date,
                event?.title,
                event?.description,
                event?.quote?.text,
                event?.quote?.speaker,
                event?.quote?.role,
                event?.importance,
                event?.kind,
                event?.source,
                ...(Array.isArray(event?.combatants) ? event.combatants : []),
            ].map((value) => cleanEventText(value)).join(" ").toLowerCase();
            return haystack.includes(q);
        });
        return list.sort((a, b) => {
            const dateCompare = compareGameDates(cleanEventText(a.event?.date), cleanEventText(b.event?.date));
            const createdCompare = cleanEventText(a.event?.createdAt).localeCompare(cleanEventText(b.event?.createdAt));
            const sourceCompare = a.sourceIndex - b.sourceIndex;
            const result = dateCompare || createdCompare || sourceCompare;
            return sort === "oldest" ? result : -result;
        });
    }, [indexedEvents, filter, search, sort]);

    const counts = useMemo(() => ({
        total: (events ?? []).length,
        campaign: (events ?? []).filter((event) => sourceGroup(event) === "campaign").length,
        manual: (events ?? []).filter((event) => sourceGroup(event) === "manual").length,
        notable: (events ?? []).filter((event) => event?.notable).length,
    }), [events]);

    const eventQuoteFromForm = (form) => {
        const text = cleanEventText(form?.quoteText);
        if (!text) return null;
        const speaker = cleanEventText(form?.quoteSpeaker);
        const role = cleanEventText(form?.quoteRole);
        return {
            text,
            ...(speaker ? { speaker } : {}),
            ...(role ? { role } : {}),
        };
    };

    const renderQuoteEditor = (form, setForm) => (
        <details style={{ ...editorFieldStyle, marginTop: "0.5rem", padding: "0.45rem 0.55rem" }}>
            <summary style={{ cursor: "pointer", fontSize: "0.68rem", fontWeight: 750, ...(touch ? TOUCH_SUMMARY : null) }}>Optional quotation</summary>
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem", lineHeight: 1.4, marginTop: "0.45rem" }}>
                Quotes are occasional presentation metadata, not a mechanical impact. Leave blank for ordinary events.
            </div>
            <label style={{ display: "block", marginTop: "0.5rem" }}>
                <span style={labelStyle}>Quote text</span>
                <textarea
                    rows={3}
                    style={{ ...inputStyle, lineHeight: 1.4, resize: "vertical" }}
                    value={form.quoteText ?? ""}
                    onChange={(e) => setForm({ ...form, quoteText: e.target.value })}
                    placeholder="Quotation text without surrounding quotation marks"
                />
            </label>
            <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.5rem" }}>
                <label>
                    <span style={labelStyle}>Speaker</span>
                    <input style={inputStyle} value={form.quoteSpeaker ?? ""} onChange={(e) => setForm({ ...form, quoteSpeaker: e.target.value })} placeholder="Optional attribution" />
                </label>
                <label>
                    <span style={labelStyle}>Role / title</span>
                    <input style={inputStyle} value={form.quoteRole ?? ""} onChange={(e) => setForm({ ...form, quoteRole: e.target.value })} placeholder="Optional office or role" />
                </label>
            </div>
        </details>
    );

    // The inline minHeight would beat the tap class, so a touch screen gets the
    // thumb-sized one here.
    const choiceButton = (active) => ({
        ...buttonStyle,
        background: active ? "rgba(0,0,0,0.45)" : "rgba(255,255,255,0.05)",
        borderColor: active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)",
        color: active ? "#f4f4f5" : "rgba(255,255,255,0.7)",
        fontSize: "0.64rem",
        minHeight: touch ? "2.75rem" : "2rem",
        padding: "0.34rem 0.48rem",
        textTransform: "capitalize",
    });

    const renderMetadataEditor = (form, setForm) => (
        <details style={{ ...editorFieldStyle, marginTop: "0.5rem", padding: "0.45rem 0.55rem" }}>
            <summary style={{ cursor: "pointer", fontSize: "0.68rem", fontWeight: 750, ...(touch ? TOUCH_SUMMARY : null) }}>Advanced event metadata</summary>
            <div style={{ marginTop: "0.55rem" }}>
                <span style={labelStyle}>Importance</span>
                <div style={{ display: "grid", gap: "0.35rem", gridTemplateColumns: `repeat(${Math.max(1, Math.min(importanceOptions.length, 4))}, minmax(0, 1fr))` }}>
                    {importanceOptions.map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setForm({ ...form, importance: value })}
                            style={choiceButton((form.importance ?? "minor") === value)}
                        >
                            {value}
                        </button>
                    ))}
                </div>
            </div>
            <div style={{ marginTop: "0.5rem" }}>
                <span style={labelStyle}>Kind</span>
                {/* Two across on a phone: the list also carries every kind the
                    record uses, and a long one did not fit a third of it. */}
                <div style={{ display: "grid", gap: "0.35rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))" }}>
                    {kindOptions.map((value) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setForm({ ...form, kind: value })}
                            style={choiceButton((form.kind ?? "world") === value)}
                        >
                            {value}
                        </button>
                    ))}
                </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem 1rem", marginTop: "0.55rem" }}>
                <label className="oh-tap-row" style={{ alignItems: "center", cursor: "pointer", display: "flex", fontSize: "0.7rem", gap: "0.38rem" }}>
                    <input type="checkbox" checked={Boolean(form.notable)} onChange={(e) => setForm({ ...form, notable: e.target.checked })} />
                    Notable
                </label>
                <label className="oh-tap-row" style={{ alignItems: "center", cursor: "pointer", display: "flex", fontSize: "0.7rem", gap: "0.38rem" }}>
                    <input type="checkbox" checked={Boolean(form.playerRelated)} onChange={(e) => setForm({ ...form, playerRelated: e.target.checked })} />
                    Player-related
                </label>
            </div>
        </details>
    );

    const renderNpcReactionEditor = (form, setForm) => (
        <div style={{
            ...editorFieldStyle,
            background: form.allowNpcReactions ? "rgba(16,185,129,0.07)" : editorFieldStyle.background,
            borderColor: form.allowNpcReactions ? "rgba(52,211,153,0.28)" : editorFieldStyle.border,
            marginTop: "0.5rem",
            padding: "0.55rem 0.62rem",
        }}>
            <label style={{ alignItems: "flex-start", cursor: "pointer", display: "flex", gap: "0.5rem" }}>
                <input
                    type="checkbox"
                    checked={Boolean(form.allowNpcReactions)}
                    onChange={(e) => setForm({ ...form, allowNpcReactions: e.target.checked })}
                    style={{ marginTop: "0.12rem" }}
                />
                <span>
                    <span style={{ color: form.allowNpcReactions ? "#a7f3d0" : "rgba(255,255,255,0.82)", display: "block", fontSize: "0.7rem", fontWeight: 800 }}>
                        Allow NPC diplomatic reactions
                    </span>
                    <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", display: "block", fontSize: "0.6rem", lineHeight: 1.4, marginTop: "0.14rem" }}>
                        After a 12-second undo window, the AI may send one natural diplomatic follow-up — or none. Minor friendly reactions such as congratulations, condolences, curiosity, or simple goodwill are allowed; enabling this never guarantees a message.
                    </span>
                </span>
            </label>
        </div>
    );

    const renderSelectedEvent=()=>{
        if(!editingKey||!editBasis)return <p className="ef-gm-hint">Select an event to inspect and edit its metadata. Applied state effects are read-only here.</p>;
        const event=editBasis,impact=eventImpactSummary(event),source=cleanEventText(event.source)||"scenario";
        const pendingReaction=pendingReactionFor(event);
        const candidates=(events??[]).filter(e=>e.id===event.id);
        const stale=candidates.length!==1||JSON.stringify(candidates[0])!==JSON.stringify(editBasis)||JSON.stringify(draftContext)!==JSON.stringify(context);
        return <><h3>{event.title}</h3>{stale&&<p role="alert" className="ef-gm-hint">The selected event or campaign context changed. Reload the ledger and reopen the draft.</p>}
                                <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", marginTop: "0.55rem", paddingTop: "0.5rem" }}>
                                    <label>
                                        <span style={labelStyle}>Date</span>
                                        <input type="text" placeholder="YYYY-MM-DD" style={inputStyle} value={editForm.date ?? ""} onChange={(e) => setEditForm({ ...editForm, date: e.target.value })} />
                                    </label>
                                    <label style={{ display: "block", marginTop: "0.45rem" }}>
                                        <span style={labelStyle}>Title</span>
                                        <input style={inputStyle} value={editForm.title ?? ""} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
                                    </label>
                                    <label style={{ display: "block", marginTop: "0.45rem" }}>
                                        <span style={labelStyle}>Description</span>
                                        <textarea rows={5} style={{ ...inputStyle, lineHeight: 1.4, resize: "vertical" }} value={editForm.description ?? ""} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
                                    </label>
                                    {renderQuoteEditor(editForm, setEditForm)}
                                    {renderMetadataEditor(editForm, setEditForm)}
                                    {renderNpcReactionEditor(editForm, setEditForm)}
                                    {pendingReaction && (
                                        <div style={{ color: "rgba(167,243,208,0.72)", fontSize: "0.61rem", lineHeight: 1.4, marginTop: "0.45rem" }}>
                                            Reaction evaluation is pending. Saving text/date changes does not reset the timer; the worker will re-read this exact event before delivery.
                                        </div>
                                    )}
                                    {impact.count > 0 && (
                                        <div style={{ background: "rgba(127,29,29,0.13)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, color: "rgba(254,202,202,0.78)", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.5rem", padding: "0.45rem 0.52rem" }}>
                                            <strong>Structured state already applied:</strong> {impact.text}. Saving this editor changes the canonical event record only; those effects are preserved exactly as they are.
                                        </div>
                                    )}
                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.56rem", marginTop: "0.45rem", overflowWrap: "anywhere" }}>
                                        ID {event.id} · source {source}
                                    </div>
                                    <div style={{ display: "flex", gap: "0.45rem", marginTop: "0.55rem" }}>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={blocked||stale}
                                            onClick={() => runBusy(async () => {
                                                const title = cleanEventText(editForm.title);
                                                const description = cleanEventBody(editForm.description);
                                                const date = cleanEventText(editForm.date);
                                                const quote = eventQuoteFromForm(editForm);
                                                if (!isGameDate(date)) throw new Error("Events need a date.");
                                                if (!title) throw new Error("Events need a title.");
                                                const wasEnabled = Boolean(editBasis?.npcReaction?.enabled);
                                                const enabled = Boolean(editForm.allowNpcReactions);
                                                const deliberatelyReenabled = enabled && !wasEnabled;
                                                // Built on the row as it is in the ledger now, so a
                                                // reaction result that landed meanwhile is kept.
                                                const nextReaction = (entry) => (enabled
                                                    ? deliberatelyReenabled
                                                        ? { enabled: true }
                                                        : { ...(entry?.npcReaction || {}), enabled: true }
                                                    : { ...(entry?.npcReaction || {}), enabled: false });
                                                await persist({
                                                    shown: editBasis,
                                                    restart:deliberatelyReenabled,
                                                    summary:cleanEventText(editBasis?.title)!==title||cleanEventText(editBasis?.date)!==date||cleanEventBody(editBasis?.description)!==description?"Edited the event "+title+" by hand.":null,
                                                    update: (entry) => ({
                                                        ...entry,
                                                        date,
                                                        description,
                                                        importance: cleanEventText(editForm.importance) || entry.importance || "minor",
                                                        kind: cleanEventText(editForm.kind) || entry.kind || "world",
                                                        notable: Boolean(editForm.notable),
                                                        playerRelated: Boolean(editForm.playerRelated),
                                                        quote: quote || null,
                                                        npcReaction: nextReaction(entry),
                                                        title,
                                                        // The one-line digest later skips read
                                                        // (runtime/gameState.js normalizeEventDigest)
                                                        // was the old story's: a rewritten event
                                                        // drops it, and is read by its own opening.
                                                        ...(cleanEventBody(entry.description) !== description || cleanEventText(entry.title) !== title ? { digest: "" } : {}),
                                                    }),
                                                },draftContext);
                                                setEditingKey(null);
                                                setEditForm({});
                                                return `Canonical event updated: ${title}`;
                                            })}
                                            style={{ ...primaryButtonStyle, flex: 1 }}
                                        >
                                            Save canonical edit
                                        </button>
                                        <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => { setEditingKey(null); setEditForm({}); }} style={buttonStyle}>Cancel</button>
                                    </div>
                                </div></>;
    };

    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.72rem", marginTop: "0.55rem" }}>
            {status}
        </div>
    );

    return (
        <>
        {header(meta.title, meta.subtitle)}
        <button type="button" disabled={busy||turnRunning} onClick={()=>runBusy(async()=>{if(editingKey||creating){if(!window.confirm(uiString("Discard the event draft and reload?")))return;}await load();setEditingKey(null);setEditBasis(null);setCreating(false);return "Event ledger reloaded.";})} style={buttonStyle}>Reload event ledger</button>
        {loadError&&<p role="alert" className="ef-gm-hint">{loadError}</p>}
        <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, overflowY: "auto", paddingRight: "0.12rem" }}>
            <div style={{
                background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.045))",
                border: "1px solid rgba(96,165,250,0.2)",
                borderRadius: 10,
                color: "rgba(219,234,254,0.78)",
                fontSize: "0.66rem",
                lineHeight: 1.4,
                padding: "0.55rem 0.65rem",
            }}>
                <strong style={{ color: "#dbeafe" }}>Canonical history editor.</strong> Text, optional quotations, and metadata edits immediately change the persistent timeline. Already-applied state effects are deliberately not replayed, reverted, or reinterpreted here.
            </div>

            <div style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", marginTop: "0.55rem" }}>
                {[
                    ["Events", counts.total],
                    ["Campaign", counts.campaign],
                    ["Notable", counts.notable],
                    ["Manual", counts.manual],
                ].map(([label, value]) => (
                    <div key={label} style={{ ...editorFieldStyle, minWidth: 0, padding: "0.45rem 0.5rem" }}>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.52rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>{label}</div>
                        <div style={{ fontSize: "0.9rem", fontWeight: 850, marginTop: "0.1rem" }}>{value}</div>
                    </div>
                ))}
            </div>

            <button type="button" className="oh-tap-row" disabled={blocked} onClick={beginCreate} style={{ ...primaryButtonStyle, marginTop: "0.55rem", width: "100%" }}>
                + Add exact event
            </button>

            {creating && (
                <div style={{ ...editorFieldStyle, borderColor: "var(--oh-ui-line, rgba(255,255,255,0.23))", marginTop: "0.55rem" }}>
                    <div style={{ color: "#f4f4f5", fontSize: "0.7rem", fontWeight: 850, letterSpacing: "0.04em", textTransform: "uppercase" }}>New canonical event</div>
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.18rem" }}>
                        Inserts history directly and links it into the normal Events panel. Optional NPC reactions are evaluated separately only after the undo window.
                    </div>
                    <label style={{ display: "block", marginTop: "0.55rem" }}>
                        <span style={labelStyle}>Date</span>
                        <input type="text" placeholder="YYYY-MM-DD" style={inputStyle} value={createForm.date ?? ""} onChange={(e) => setCreateForm({ ...createForm, date: e.target.value })} />
                    </label>
                    <label style={{ display: "block", marginTop: "0.45rem" }}>
                        <span style={labelStyle}>Title</span>
                        <input style={inputStyle} value={createForm.title ?? ""} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} placeholder="Exact event title" />
                    </label>
                    <label style={{ display: "block", marginTop: "0.45rem" }}>
                        <span style={labelStyle}>Description</span>
                        <textarea rows={4} style={{ ...inputStyle, lineHeight: 1.4, resize: "vertical" }} value={createForm.description ?? ""} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} placeholder="What canonically happened?" />
                    </label>
                    {renderQuoteEditor(createForm, setCreateForm)}
                    {renderMetadataEditor(createForm, setCreateForm)}
                    {renderNpcReactionEditor(createForm, setCreateForm)}
                    <div style={{ display: "flex", gap: "0.45rem", marginTop: "0.55rem" }}>
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={blocked}
                            onClick={() => runBusy(async () => {
                                const title = cleanEventText(createForm.title);
                                const description = cleanEventBody(createForm.description);
                                const date = cleanEventText(createForm.date);
                                const quote = eventQuoteFromForm(createForm);
                                if (!isGameDate(date)) throw new Error("Exact events need a date.");
                                if (!title) throw new Error("Exact events need a title.");
                                if (!description) throw new Error("Exact events need a description.");
                                const nextEvent = {
                                    createdAt: new Date().toISOString(),
                                    date,
                                    description,
                                    id: manualEventId(),
                                    importance: cleanEventText(createForm.importance) || "major",
                                    kind: cleanEventText(createForm.kind) || "world",
                                    notable: Boolean(createForm.notable),
                                    playerRelated: Boolean(createForm.playerRelated),
                                    ...(quote ? { quote } : {}),
                                    ...(createForm.allowNpcReactions ? { npcReaction: { enabled: true } } : {}),
                                    source: "manual",
                                    title,
                                };
                                await persist({add:nextEvent,summary:"Wrote the event "+title+" ("+date+") into the record by hand."},draftContext);
                                setCreating(false);
                                setCreateForm({});
                                setFilter("all");
                                setSort("newest");
                                setLimit(80);
                                return createForm.allowNpcReactions
                                    ? `Exact event added: ${title}. NPC reactions may arrive after the 12-second undo window.`
                                    : `Exact event added to canonical history and linked to the Events panel: ${title}`;
                            })}
                            style={{ ...primaryButtonStyle, flex: 1 }}
                        >
                            Add to canonical history
                        </button>
                        <button type="button" className="oh-tap-row" disabled={blocked} onClick={() => { setCreating(false); setCreateForm({}); }} style={buttonStyle}>Cancel</button>
                    </div>
                </div>
            )}

            {/* On a phone the search has the whole row and the sort goes under
                it: beside a 9rem sort, the field was too short to read. */}
            <div style={{ display: "flex", flexWrap: isMobile ? "wrap" : undefined, gap: "0.4rem", marginTop: "0.55rem" }}>
                <input
                    style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                    value={search}
                    onChange={(event) => { setSearch(event.target.value); setLimit(80); }}
                    placeholder="Search title, description, date, kind…"
                />
                <div style={{ display: "grid", flexShrink: 0, gap: "0.25rem", gridTemplateColumns: "1fr 1fr", width: isMobile ? "100%" : "9rem" }}>
                    <button type="button" onClick={() => setSort("newest")} style={choiceButton(sort === "newest")}>Newest</button>
                    <button type="button" onClick={() => setSort("oldest")} style={choiceButton(sort === "oldest")}>Oldest</button>
                </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.45rem" }}>
                {[
                    ["all", "All"],
                    ["campaign", "Campaign"],
                    ["notable", "Notable"],
                    ["player", "Player"],
                    ["manual", "Manual"],
                ].map(([value, label]) => (
                    <button key={value} type="button" className="oh-tap-row" onClick={() => { setFilter(value); setLimit(80); }} style={eventFilterButtonStyle(filter === value)}>{label}</button>
                ))}
                <span style={{ alignSelf: "center", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", marginLeft: "auto" }}>
                    {filtered.length} match{filtered.length === 1 ? "" : "es"}
                </span>
            </div>

            <div className="ef-event-registry"><div className="ef-event-list" style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginTop: "0.5rem" }}>
                {events === null && !loadError && <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.74rem", padding: "0.5rem" }}>Loading canonical timeline…</div>}
                {events !== null && filtered.length === 0 && <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.74rem", padding: "0.5rem" }}>No matching events.</div>}

                {filtered.slice(0, limit).map(({ event, editorKey }) => {
                    const isEditing = editingKey !== null && eventReactionIdentity(event)===eventReactionIdentity(editBasis) && (events??[]).filter(e=>e.id===event.id).length===1;
                    const impact = eventImpactSummary(event);
                    const major = cleanEventText(event.importance).toLowerCase() === "major";
                    const manual = sourceGroup(event) === "manual";
                    const source = cleanEventText(event.source) || "scenario";
                    const pendingReaction = pendingReactionFor(event);
                    const pendingReactionMs = pendingReaction
                        ? Math.max(0, Date.parse(cleanEventText(pendingReaction.deliverAfter)) - reactionClock)
                        : 0;
                    const pendingReactionSeconds = pendingReaction ? Math.max(0, Math.ceil(pendingReactionMs / 1000)) : 0;
                    const reactionResult = cleanEventText(event?.npcReaction?.result).toLowerCase();
                    // A reaction whose request failed is tried again a few times, then
                    // given up (AI/eventReactionRetry.js): say so rather than showing a
                    // countdown that starts over as if it were still on its way.
                    const pendingReactionAttempts = Math.max(0, Math.trunc(Number(pendingReaction?.attempts) || 0));
                    const pendingReactionError = cleanEventText(pendingReaction?.lastError);
                    const failedReactionAttempts = Math.max(0, Math.trunc(Number(event?.npcReaction?.attempts) || 0));
                    const failedReactionError = cleanEventText(event?.npcReaction?.lastError);
                    return (
                        <div key={editorKey} style={{ ...editorFieldStyle, borderColor: isEditing ? "rgba(255,255,255,0.23)" : "rgba(255,255,255,0.1)", padding: "0.55rem 0.6rem" }}>
                            <div style={{ alignItems: "flex-start", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                                <div style={{ minWidth: 0 }}>
                                    <div data-no-translate style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", fontWeight: 700 }}>{event.date || "Undated"}</div>
                                    <div style={{ fontSize: "0.78rem", fontWeight: 780, lineHeight: 1.28, marginTop: "0.08rem" }}>{event.title || "(untitled)"}</div>
                                </div>
                                <div style={{ display: "flex", flexShrink: 0, gap: "0.3rem" }}>
                                    <button type="button" className="oh-tap-row" disabled={blocked} style={{ ...buttonStyle, padding: "0.28rem 0.5rem" }} onClick={() => isEditing ? setEditingKey(null) : beginEdit(event, editorKey)}>{isEditing ? "Close" : "Edit"}</button>
                                    <button
                                        type="button"
                                        className="oh-tap"
                                        disabled={blocked}
                                        aria-label="Delete event"
                                        title="Delete event from canonical history"
                                        style={{ ...buttonStyle, borderColor: "rgba(244,63,94,0.32)", color: "#fda4af", padding: "0.28rem 0.48rem" }}
                                        onClick={() => {
                                            const warning = impact.count
                                                ? `Delete “${event.title || "this event"}” from canonical history?\n\nThis event has ${impact.count} structured state impact(s). Deleting the timeline record will NOT undo state changes that were already applied.`
                                                : `Delete “${event.title || "this event"}” from canonical history?`;
                                            if (!window.confirm(warning)) return;
                                            void runBusy(async () => {
                                                await persist({shown:event,remove:true,summary:"Deleted the event "+cleanEventText(event.title)+" from the record; applied state effects were not undone."});
                                                if (editingKey === editorKey) setEditingKey(null);
                                                return pendingReaction
                                                    ? "Event removed from canonical history and its pending diplomatic reaction was cancelled. Existing world state was left untouched."
                                                    : "Event removed from canonical history. Existing world state was left untouched.";
                                            });
                                        }}
                                    >🗑</button>
                                </div>
                            </div>

                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginTop: "0.38rem" }}>
                                {major && <span style={eventBadgeStyle("rgba(251,191,36,0.85)")}>Major</span>}
                                {event.notable && <span style={eventBadgeStyle("#e4e4e7")}>Notable</span>}
                                {event.playerRelated && <span style={eventBadgeStyle("rgba(96,165,250,0.85)")}>Player</span>}
                                {manual && <span style={eventBadgeStyle("rgba(52,211,153,0.85)")}>Manual</span>}
                                {event?.quote?.text && <span style={eventBadgeStyle("rgba(148,163,184,0.82)")}>Quote</span>}
                                {pendingReaction && <span style={eventBadgeStyle("rgba(52,211,153,0.9)")}>NPC reaction pending · {pendingReactionSeconds}s</span>}
                                {!pendingReaction && reactionResult === "sent" && <span style={eventBadgeStyle("rgba(96,165,250,0.85)")}>NPC chat sent</span>}
                                {impact.count > 0 && <span title={impact.text} style={eventBadgeStyle("rgba(248,113,113,0.82)")}>State-linked · {impact.count}</span>}
                                <span style={eventBadgeStyle()}>{cleanEventText(event.kind) || "world"}</span>
                            </div>

                            {!isEditing && event.description && (
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.66rem", lineHeight: 1.4, marginTop: "0.38rem" }}>
                                    {event.description.length > 260 ? `${event.description.slice(0, 257)}…` : event.description}
                                </div>
                            )}
                            {pendingReaction && !isEditing && (
                                <div style={{ alignItems: "center", background: "rgba(16,185,129,0.055)", border: "1px solid rgba(52,211,153,0.18)", borderRadius: 8, display: "flex", gap: "0.5rem", justifyContent: "space-between", marginTop: "0.45rem", padding: "0.4rem 0.48rem" }}>
                                    {pendingReactionAttempts > 0 ? (
                                        <div style={{ color: "rgba(167,243,208,0.72)", fontSize: "0.61rem", lineHeight: 1.35, minWidth: 0, overflowWrap: "anywhere" }}>
                                            <div>
                                                {pendingReactionAttempts === 1
                                                    ? `The reaction request failed once. Trying again in ${pendingReactionSeconds}s.`
                                                    : `The reaction request failed ${pendingReactionAttempts} times. Trying again in ${pendingReactionSeconds}s.`}
                                            </div>
                                            {pendingReactionError && <div style={{ color: "rgba(254,202,202,0.72)", marginTop: "0.15rem" }}>{`Last error: ${pendingReactionError}`}</div>}
                                        </div>
                                    ) : (
                                        <div style={{ color: "rgba(167,243,208,0.72)", fontSize: "0.61rem", lineHeight: 1.35 }}>
                                            NPCs may react after the grace window. Editing this event before delivery changes what they evaluate. Delivery check in {pendingReactionSeconds}s.
                                        </div>
                                    )}
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={blocked}
                                        onClick={() => runBusy(async () => {
                                            await persist({
                                                shown: event,
                                                update: (entry) => ({ ...entry, npcReaction: { ...(entry?.npcReaction || {}), enabled: false } }),
                                            });
                                            return "Pending NPC reaction cancelled. The event remains canonical.";
                                        })}
                                        style={{ ...buttonStyle, flexShrink: 0, fontSize: "0.62rem", padding: "0.3rem 0.45rem" }}
                                    >
                                        Cancel delivery
                                    </button>
                                </div>
                            )}
                            {!pendingReaction && !isEditing && reactionResult === "failed" && (
                                <div style={{ alignItems: "center", background: "rgba(127,29,29,0.13)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, display: "flex", gap: "0.5rem", justifyContent: "space-between", marginTop: "0.45rem", padding: "0.4rem 0.48rem" }}>
                                    <div style={{ color: "rgba(254,202,202,0.78)", fontSize: "0.61rem", lineHeight: 1.35, minWidth: 0, overflowWrap: "anywhere" }}>
                                        <div>
                                            {failedReactionAttempts > 1
                                                ? `The reaction request failed ${failedReactionAttempts} times, so it was given up. No chat message was sent.`
                                                : "The reaction request failed, so it was given up. No chat message was sent."}
                                        </div>
                                        {failedReactionError && <div style={{ marginTop: "0.15rem" }}>{`Last error: ${failedReactionError}`}</div>}
                                    </div>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={blocked}
                                        onClick={() => runBusy(async () => {
                                            await persist({shown:event,restart:true,update:entry=>({...entry,npcReaction:{enabled:true}})});
                                            return "NPC reaction queued again. It is checked after the grace window.";
                                        })}
                                        style={{ ...buttonStyle, flexShrink: 0, fontSize: "0.62rem", padding: "0.3rem 0.45rem" }}
                                    >
                                        Retry
                                    </button>
                                </div>
                            )}
                            {!pendingReaction && !isEditing && reactionResult === "silent" && (
                                <div style={{ background: "rgba(148,163,184,0.055)", border: "1px solid rgba(148,163,184,0.16)", borderRadius: 8, color: "rgba(212,212,216,0.72)", fontSize: "0.61rem", lineHeight: 1.35, marginTop: "0.45rem", padding: "0.4rem 0.48rem" }}>
                                    NPC reaction check complete. No chat message sent.
                                </div>
                            )}
                            {!pendingReaction && !isEditing && reactionResult === "sent" && (
                                <div style={{ background: "rgba(59,130,246,0.055)", border: "1px solid rgba(96,165,250,0.18)", borderRadius: 8, color: "rgba(191,219,254,0.78)", fontSize: "0.61rem", lineHeight: 1.35, marginTop: "0.45rem", padding: "0.4rem 0.48rem" }}>
                                    NPC reaction check complete. 1 chat message sent.
                                </div>
                            )}
                            {!isEditing && event?.quote?.text && (
                                <div style={{ borderLeft: "2px solid rgba(148,163,184,0.38)", marginTop: "0.45rem", padding: "0.08rem 0 0.08rem 0.58rem" }}>
                                    <div style={{ color: "rgba(247,247,249,0.78)", fontSize: "0.65rem", fontStyle: "italic", lineHeight: 1.45 }}>
                                        “{event.quote.text}”
                                    </div>
                                    {(event.quote.speaker || event.quote.role) && (
                                        <div style={{ color: "rgba(206,206,210,0.46)", fontSize: "0.58rem", marginTop: "0.2rem" }}>
                                            — {event.quote.speaker || "Unknown speaker"}{event.quote.role ? `, ${event.quote.role}` : ""}
                                        </div>
                                    )}
                                </div>
                            )}


                        </div>
                    );
                })}

                {filtered.length > limit && (
                    <button type="button" className="oh-tap-row" onClick={() => setLimit((value) => value + 80)} style={{ ...buttonStyle, width: "100%" }}>
                        Show 80 more · {filtered.length - limit} remaining
                    </button>
                )}
            </div>
            <section className="ef-event-inspector" aria-label="Event inspector">{renderSelectedEvent()}</section></div>
            {statusLine}
        </div>
        </>
    );
};

// Groups (runtime/groups.js): actors that are not countries — a cartel, a
// militia, an outbreak — each controlling an area of regions that stay their
// countries'. Every change is the groupOps an AI event carries, applied through
// the same seam, so a hand edit lands as the simulation's would; the next time
// skip is told (runtime/gmChanges.js).
const GroupsView = ({ meta, header, busy, status, statusFailed, game, runBusy, beginClickMode, setStatus }) => {
    const [world, setWorld] = useState(null);
    const [selected, setSelected] = useState(null);
    const [form, setForm] = useState({ name: "", description: "", color: GROUP_PALETTE[0] });
    const [deleteArmed, setDeleteArmed] = useState(false);

    useEffect(() => {
        readWorldState({ force: true })
            .then((next) => setWorld(next ?? {}))
            .catch(() => setWorld({}));
        const onWorldUpdated = (event) => {
            if (event?.detail?.world) setWorld(event.detail.world);
        };
        window.addEventListener("oh:world-updated", onWorldUpdated);
        return () => window.removeEventListener("oh:world-updated", onWorldUpdated);
    }, []);

    const groups = useMemo(() => normalizeGroups(world?.groups), [world]);
    const areas = useMemo(() => groupRegions(normalizeGroupAreas(world?.groupAreas, groups)), [world, groups]);
    const [regionNames, setRegionNames] = useState(new Map());
    useEffect(() => {
        loadRegionCatalog()
            .then((catalog) => setRegionNames(new Map((catalog ?? []).map((region) => [String(region.id), region.name]))))
            .catch(() => {});
    }, []);
    const names = Object.keys(groups);
    const editing = selected !== null;
    const current = selected ? groups[selected] : null;
    const currentArea = selected ? areas[selected] ?? [] : [];

    const open = (name) => {
        const group = groups[name];
        setSelected(name);
        setForm({ name: group?.name ?? name, description: group?.description ?? "", color: group?.color ?? GROUP_PALETTE[0] });
        setDeleteArmed(false);
        setStatus("");
    };
    const startNew = () => {
        setSelected("");
        setForm({ name: "", description: "", color: GROUP_PALETTE[names.length % GROUP_PALETTE.length] });
        setDeleteArmed(false);
        setStatus("");
    };

    // One administrative event carrying the operations, applied as an AI event is,
    // to the world as it stands when the write's turn in the queue comes.
    const applyOps = async (ops, patch = null) => {
        let next = null;
        await mutateWorldState((world) => {
            const result = applyEventImpactsToWorld({
                world,
                round: game?.round || 0,
                events: [{
                    id: `admin-groups-${Date.now().toString(36)}`,
                    date: game?.gameDate || game?.startDate || "",
                    title: "Groups administrative change",
                    description: "Structured administrative mutation from the Groups tool.",
                    importance: "minor",
                    kind: "world",
                    notable: false,
                    playerRelated: false,
                    impacts: { groupOps: ops },
                    source: "manual-admin",
                }],
            });
            next = patch ? patch(result.world) : result.world;
            return next;
        });
        setWorld(next);
        return next;
    };

    const save = () => runBusy(async () => {
        const name = normalizeGroupName(form.name);
        if (!name) throw new Error("Give the group a name.");
        const description = normalizeGroupDescription(form.description);
        const color = normalizeGroupColor(form.color) || defaultGroupColor(name);
        const clash = findGroupKey(groups, name);
        if (!selected) {
            if (clash) throw new Error(`There is already a group called ${clash}.`);
            const next = await applyOps([{ op: "create", name, description, color }]);
            // Checked on the result, not counted beforehand: the create is dropped
            // at the cap, and the note must never tell the next skip a group exists
            // that the map and the prompts do not have.
            if (!findGroupKey(next.groups, name)) throw new Error(`A game holds at most ${MAX_GROUPS} groups; erase one first.`);
            await noteGmChange("groups", `Created the group ${name} by hand${description ? ` — ${description.slice(0, 160)}` : ""}.`);
            setSelected(name);
            return `${name} created. Give it an area: Edit the area on the map.`;
        }
        if (clash && clash !== selected) throw new Error(`There is already a group called ${clash}.`);
        const renamed = name !== selected;
        // An emptied description is cleared here: an AI update never clears one.
        await applyOps(
            [{ op: "update", name: selected, ...(renamed ? { newName: name } : {}), ...(description ? { description } : {}), color }],
            description ? null : (next) => ({ ...next, groups: { ...next.groups, [name]: { ...next.groups?.[name], description: "" } } }),
        );
        await noteGmChange("groups", `Changed the group ${selected}${renamed ? `, now called ${name},` : ""} by hand${description ? ` — ${description.slice(0, 160)}` : ""}.`);
        setSelected(name);
        return `${name} saved.`;
    });

    const erase = () => runBusy(async () => {
        const name = selected;
        await applyOps([{ op: "dissolve", name }]);
        await noteGmChange("groups", `Erased the group ${name} and the area it controlled by hand.`);
        setSelected(null);
        setDeleteArmed(false);
        return `${name} erased.`;
    });

    const clearArea = () => runBusy(async () => {
        const name = selected;
        await applyOps([{ op: "release", name, regionIds: [] }]);
        await noteGmChange("groups", `Took away all of ${name}'s area by hand.`);
        return `${name} controls no area now.`;
    });

    // A click puts a region under the group, or takes it out when it is already
    // the group's.
    const editArea = () => {
        const name = selected;
        beginClickMode(`Click regions to add to or take out of ${name}'s area — Done when finished`, async (props) => {
            try {
                const regionId = String(props?.GID_1 ?? props?.id ?? "").trim();
                if (!regionId) return;
                const world = await readWorldState({ force: true });
                const had = normalizeGroupAreas(world?.groupAreas, normalizeGroups(world?.groups))[regionId] === name;
                await applyOps([{ op: had ? "release" : "take", name, regionIds: [regionId] }]);
                const label = String(props?.NAME_1 || regionNames.get(regionId) || regionId);
                await noteGmChange("groups", "", {
                    group: `group-${had ? "release" : "take"}→${name}`,
                    template: had ? `Took {items} out of ${name}'s area by hand.` : `Put {items} under ${name}'s control by hand.`,
                    item: label,
                });
                setStatus(`${label}: ${had ? `no longer ${name}'s` : `now controlled by ${name}`}. Keep clicking, or press Done.`);
            } catch (error) {
                setStatus(`Failed: ${error.message}`, "error");
            }
        });
    };

    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.76rem", marginTop: "0.6rem" }}>
        {status}
        </div>
    );
    const swatch = (color, size = "0.8rem") => (
        <span aria-hidden="true" style={{ background: color, borderRadius: 3, boxShadow: "0 0 0 1px rgba(0,0,0,0.5)", display: "inline-block", flexShrink: 0, height: size, width: size }} />
    );

    return (
        <>
        {header(meta.title, meta.subtitle)}
        <div style={{ overflowY: "auto", paddingRight: "0.08rem" }}>
            <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.17))", borderRadius: 10, color: "#e4e4e7", fontSize: "0.68rem", lineHeight: 1.45, padding: "0.55rem 0.65rem" }}>
                A group controls an area without owning it: the regions stay their countries', and the map outlines and tints the group's area in its colour. The description is what the AI is told the group is; the AI can found, change, move and erase groups too.
            </div>

            {!editing && (
                <>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.32rem", marginTop: "0.55rem" }}>
                    {world === null ? (
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>Loading…</div>
                    ) : names.length === 0 ? (
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>No groups yet.</div>
                    ) : names.map((name) => (
                        <button
                            key={name}
                            type="button"
                            className="oh-tap-row"
                            onClick={() => open(name)}
                            style={{ ...buttonStyle, alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "flex-start", textAlign: "left", width: "100%" }}
                        >
                            {swatch(groups[name].color)}
                            <span style={{ flex: 1, fontWeight: 750, minWidth: 0, overflowWrap: "anywhere" }}>{name}</span>
                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", flexShrink: 0, fontSize: "0.66rem" }}>
                                {(areas[name] ?? []).length === 1 ? "1 region" : `${(areas[name] ?? []).length} regions`}
                            </span>
                        </button>
                    ))}
                </div>
                <button type="button" className="oh-tap-row" disabled={busy || world === null} onClick={startNew} style={{ ...primaryButtonStyle, marginTop: "0.55rem", width: "100%" }}>
                    New group
                </button>
                </>
            )}

            {editing && (
                <>
                <button type="button" className="oh-tap-row" onClick={() => { setSelected(null); setStatus(""); }} style={{ ...buttonStyle, marginTop: "0.55rem" }}>
                    ← All groups
                </button>
                <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                    <div style={editorSectionLabelStyle}>{selected ? "Group" : "New group"}</div>
                    <label style={labelStyle}>Name</label>
                    <input style={inputStyle} value={form.name} maxLength={GROUP_NAME_MAX} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Cartel del Norte" />
                    <label style={labelStyle}>What it is (the AI is told this)</label>
                    <textarea
                        style={{ ...inputStyle, minHeight: "5.5rem", resize: "vertical" }}
                        value={form.description}
                        maxLength={GROUP_DESCRIPTION_MAX}
                        onChange={(event) => setForm({ ...form, description: event.target.value })}
                        placeholder="A drug cartel that runs the border towns, taxes the smuggling routes and fights the army for the highways."
                    />
                    <label style={labelStyle}>Tint colour</label>
                    <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                        {GROUP_PALETTE.map((color) => (
                            <button
                                key={color}
                                type="button"
                                className="oh-tap"
                                aria-label={color}
                                onClick={() => setForm({ ...form, color })}
                                style={{ background: color, border: normalizeGroupColor(form.color) === color ? "2px solid #fff" : "1px solid rgba(0,0,0,0.5)", borderRadius: 5, cursor: "pointer", height: "1.5rem", padding: 0, width: "1.5rem" }}
                            />
                        ))}
                        <ColorPicker
                            className="oh-tap"
                            aria-label="Custom colour"
                            value={normalizeGroupColor(form.color) || GROUP_PALETTE[0]}
                            onChange={nextColor => setForm({ ...form, color: nextColor })}
                            style={{ background: "none", border: "none", cursor: "pointer", height: "1.7rem", padding: 0, width: "2.2rem" }}
                        />
                    </div>
                    <button type="button" className="oh-tap-row" disabled={busy || !form.name.trim()} onClick={save} style={{ ...primaryButtonStyle, marginTop: "0.6rem", width: "100%" }}>
                        {selected ? "Save group" : "Create group"}
                    </button>
                </div>

                {selected && current && (
                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Area</div>
                        <div style={{ color: currentArea.length ? "#f4f4f5" : "rgba(255,255,255,0.45)", fontSize: "0.72rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>
                            {currentArea.length
                                ? `${currentArea.length === 1 ? "1 region" : `${currentArea.length} regions`}: ${currentArea.slice(0, 24).map((id) => regionNames.get(id) || id).join(", ")}${currentArea.length > 24 ? ` and ${currentArea.length - 24} more` : ""}`
                                : "It controls no area yet."}
                        </div>
                        <button type="button" className="oh-tap-row" disabled={busy} onClick={editArea} style={{ ...primaryButtonStyle, marginTop: "0.5rem", width: "100%" }}>
                            Edit the area on the map →
                        </button>
                        {currentArea.length > 0 && (
                            <button type="button" className="oh-tap-row" disabled={busy} onClick={clearArea} style={{ ...buttonStyle, marginTop: "0.4rem", width: "100%" }}>
                                Clear the whole area
                            </button>
                        )}
                    </div>
                )}

                {selected && current && (
                    <button
                        type="button"
                        className="oh-tap-row"
                        disabled={busy}
                        onClick={() => (deleteArmed ? erase() : setDeleteArmed(true))}
                        style={{ ...buttonStyle, borderColor: "rgba(248,113,113,0.5)", color: "#fca5a5", marginTop: "0.55rem", width: "100%" }}
                    >
                        {deleteArmed ? `Erase ${selected} and its area — click again to confirm` : "Erase group"}
                    </button>
                )}
                </>
            )}
            {statusLine}
        </div>
        </>
    );
};

// The puppet ledger (world.puppets) by hand, at no AI request: every change is
// one of the ledger's own verbs, run as the GM Console runs them
// (puppetStatesTool.js), and noted for the next time skip. Annex ends the
// arrangement, then hands the land over through the Annex Country transfer.
const PUPPET_FORM_DEFAULTS = { overlord: "", puppet: "", kind: "satellite", secrecy: "open", loyalty: 50 };

const PuppetStatesView = ({ meta, header, busy, status, statusFailed, game, polities, runBusy, setStatus }) => {
    const [world, setWorld] = useState(null);
    // null: the list; "": a new arrangement; otherwise the row being edited.
    const [editing, setEditing] = useState(null);
    const [form, setForm] = useState(PUPPET_FORM_DEFAULTS);
    const [armed, setArmed] = useState("");

    useEffect(() => {
        readWorldState({ force: true })
            .then((next) => setWorld(next ?? {}))
            .catch(() => setWorld({}));
        const onWorldUpdated = (event) => {
            if (event?.detail?.world) setWorld(event.detail.world);
        };
        window.addEventListener("oh:world-updated", onWorldUpdated);
        return () => window.removeEventListener("oh:world-updated", onWorldUpdated);
    }, []);

    const rows = useMemo(() => gmPuppetRows(world), [world]);
    const keyOf = (row) => `${row.overlord}→${row.puppet}`;
    const kindName = (kind) => capitalize(puppetKindLabel(kind || "client"));
    const loyaltyNumber = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Math.round(Number(value)))) : 50);
    const current = editing ? rows.live.find((row) => keyOf(row) === editing) ?? null : null;

    const apply = async (change) => {
        const latest = await readWorldState({ force: true });
        // Only an install asks whether the puppet still holds land, and it asks
        // of the regions this map renders, as the GM Console does.
        let regionCatalog = [];
        if (change.op === "install") {
            const [{ filterToRenderedRegions }, catalog] = await Promise.all([
                import("../AI/promptContext.js"),
                loadRegionCatalog().catch(() => []),
            ]);
            regionCatalog = filterToRenderedRegions(catalog, latest);
        }
        const result = applyGmPuppetChange(latest, change, {
            regionCatalog,
            date: game?.gameDate || game?.startDate || "",
            round: game?.round || 0,
        });
        if (result.error) throw new Error(result.error);
        if (!result.summary) return false;
        await writeWorldState(result.world);
        setWorld(result.world);
        await noteGmChange("puppets", result.summary);
        return true;
    };

    const startNew = () => {
        setEditing("");
        setForm(PUPPET_FORM_DEFAULTS);
        setArmed("");
        setStatus("");
    };
    const openRow = (row) => {
        setEditing(keyOf(row));
        setForm({ overlord: row.overlord, puppet: row.puppet, kind: row.kind || "client", secrecy: row.secrecy === "covert" ? "covert" : "open", loyalty: loyaltyNumber(row.loyalty) });
        setArmed("");
        setStatus("");
    };
    const backToList = () => {
        setEditing(null);
        setArmed("");
        setStatus("");
    };

    const save = () => runBusy(async () => {
        if (editing === "") {
            await apply({ op: "install", ...form });
            setEditing(null);
            const nameOf = (code) => polities.find((polity) => polity.code === code)?.name || code;
            return `${nameOf(form.puppet)} now answers to ${nameOf(form.overlord)} as its ${puppetKindLabel(form.kind)}.`;
        }
        if (!current) throw new Error("That arrangement has ended since you opened it.");
        const changed = await apply({ op: "edit", overlord: current.overlord, puppet: current.puppet, kind: form.kind, loyalty: form.loyalty });
        return changed ? `Saved ${current.overlord}'s hold on ${current.puppet}.` : "Nothing to change.";
    });

    const reveal = () => runBusy(async () => {
        await apply({ op: "reveal", overlord: current.overlord, puppet: current.puppet });
        return `${current.overlord}'s hold on ${current.puppet} is public now.`;
    });

    const release = () => runBusy(async () => {
        const { overlord, puppet } = current;
        await apply({ op: "release", overlord, puppet });
        setEditing(null);
        setArmed("");
        return `${puppet} is free of ${overlord}.`;
    });

    // The ledger first, then the land, through the Annex Country transfer.
    const annex = () => runBusy(async () => {
        const { overlord, puppet } = current;
        await apply({ op: "annex", overlord, puppet });
        setEditing(null);
        setArmed("");
        const count = await transferWholeCountry(puppet, overlord, game);
        if (!count) return `${puppet} no longer answers to ${overlord} as a puppet, but no regions were found under its name: move its land with Annex Country.`;
        await noteGmChange("territory", `Annexed the whole of ${puppet} into ${overlord} by hand (${count} regions).`);
        return count === 1
            ? `${puppet} annexed into ${overlord} (1 region). The map updates within a few seconds.`
            : `${puppet} annexed into ${overlord} (${count} regions). The map updates within a few seconds.`;
    });

    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.76rem", marginTop: "0.6rem" }}>
        {status}
        </div>
    );

    const loyalty = loyaltyNumber(form.loyalty);
    const rowButton = (row) => (
        <button
            key={keyOf(row)}
            type="button"
            className="oh-tap-row"
            onClick={() => openRow(row)}
            style={{ ...buttonStyle, alignItems: "flex-start", display: "flex", flexDirection: "column", gap: "0.15rem", justifyContent: "flex-start", textAlign: "left", width: "100%" }}
        >
            <span style={{ fontWeight: 750, overflowWrap: "anywhere" }}>{row.overlord} → {row.puppet}</span>
            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.66rem", fontWeight: 500 }}>
                {`${kindName(row.kind)} · ${row.secrecy === "covert" ? "Covert" : "Openly known"} · Loyalty ${loyaltyNumber(row.loyalty)}`}
            </span>
        </button>
    );

    return (
        <>
        {header(meta.title, meta.subtitle)}
        <div style={{ overflowY: "auto", paddingRight: "0.08rem" }}>
            <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.17))", borderRadius: 10, color: "#e4e4e7", fontSize: "0.68rem", lineHeight: 1.45, padding: "0.55rem 0.65rem" }}>
                A puppet stays a separate country with its own land; its overlord directs it. The rules are the ledger's: one overlord each, no puppet holds puppets of its own, and a secret once public stays public. The next time skip is told of each change.
            </div>

            {editing === null && (
                <>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.32rem", marginTop: "0.55rem" }}>
                    {world === null ? (
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>Loading…</div>
                    ) : rows.live.length === 0 ? (
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>No country is anyone's puppet now.</div>
                    ) : rows.live.map(rowButton)}
                </div>
                <button type="button" className="oh-tap-row" disabled={busy || world === null} onClick={startNew} style={{ ...primaryButtonStyle, marginTop: "0.55rem", width: "100%" }}>
                    New puppet state
                </button>
                {rows.ended.length > 0 && (
                    <details style={{ marginTop: "0.55rem" }}>
                        <summary style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", cursor: "pointer", fontSize: "0.7rem" }}>{`Ended arrangements (${rows.ended.length})`}</summary>
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", marginTop: "0.4rem" }}>
                            {rows.ended.map((row, index) => (
                                <div key={`${keyOf(row)}-${index}`} style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", overflowWrap: "anywhere" }}>
                                    {`${row.overlord} → ${row.puppet} · ${capitalize(row.status)}${row.endedDate ? ` · ${(formatGameDateReadable(row.endedDate) || row.endedDate)}` : ""}`}
                                </div>
                            ))}
                        </div>
                    </details>
                )}
                </>
            )}

            {editing !== null && (
                <>
                <button type="button" className="oh-tap-row" onClick={backToList} style={{ ...buttonStyle, marginTop: "0.55rem" }}>
                    ← All puppet states
                </button>
                <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                    <div style={editorSectionLabelStyle}>{editing === "" ? "New puppet state" : `${form.overlord} → ${form.puppet}`}</div>
                    {editing === "" && (
                        <>
                        <label style={labelStyle}>Overlord</label>
                        <PolitySelect polities={polities} value={form.overlord} onChange={(overlord) => setForm({ ...form, overlord })} placeholder="Pick the overlord…" />
                        <label style={labelStyle}>Puppet</label>
                        <PolitySelect polities={polities} value={form.puppet} onChange={(puppet) => setForm({ ...form, puppet })} placeholder="Pick the puppet…" />
                        </>
                    )}
                    <label style={labelStyle}>Kind</label>
                    <select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })} style={{ ...inputStyle, colorScheme: "dark", cursor: "pointer" }}>
                        {PUPPET_KIND_OPTIONS.map((option) => <option key={option.id} value={option.id} style={{ background: "#18181b", color: "var(--oh-ui-text, #fff)" }}>{option.label}</option>)}
                    </select>
                    {editing === "" && (
                        <>
                        <label style={labelStyle}>Known</label>
                        <select value={form.secrecy} onChange={(event) => setForm({ ...form, secrecy: event.target.value })} style={{ ...inputStyle, colorScheme: "dark", cursor: "pointer" }}>
                            {PUPPET_SECRECY_OPTIONS.map((option) => <option key={option.id} value={option.id} style={{ background: "#18181b", color: "var(--oh-ui-text, #fff)" }}>{option.label}</option>)}
                        </select>
                        </>
                    )}
                    <label style={labelStyle}>Loyalty</label>
                    <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
                        <input type="range" min="0" max="100" value={loyalty} onChange={(event) => setForm({ ...form, loyalty: Number(event.target.value) })} style={{ flex: 1 }} aria-label="Loyalty" />
                        <span style={{ fontSize: "0.76rem", textAlign: "right", width: "2rem" }}>{loyalty}</span>
                    </div>
                    {loyalty < PUPPET_COUP_LOYALTY && (
                        <div style={{ color: "#fbbf24", fontSize: "0.68rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                            This low, the puppet starts plotting against its overlord.
                        </div>
                    )}
                    {current?.secrecy === "covert" && (
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                            Covert: only the two of them know, until someone's spies find out.
                        </div>
                    )}
                    <button type="button" className="oh-tap-row" disabled={busy || (editing === "" && (!form.overlord || !form.puppet))} onClick={save} style={{ ...primaryButtonStyle, marginTop: "0.6rem", width: "100%" }}>
                        {editing === "" ? "Make it a puppet state" : "Save"}
                    </button>
                </div>

                {current && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginTop: "0.55rem" }}>
                        {current.secrecy === "covert" && (
                            <button type="button" className="oh-tap-row" disabled={busy} onClick={reveal} style={{ ...buttonStyle, width: "100%" }}>
                                Make it public
                            </button>
                        )}
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={busy}
                            onClick={() => (armed === "release" ? release() : setArmed("release"))}
                            style={{ ...buttonStyle, width: "100%" }}
                        >
                            {armed === "release" ? `Release ${current.puppet} — click again to confirm` : "Release"}
                        </button>
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={busy}
                            onClick={() => (armed === "annex" ? annex() : setArmed("annex"))}
                            style={{ ...buttonStyle, borderColor: "rgba(248,113,113,0.5)", color: "#fca5a5", width: "100%" }}
                        >
                            {armed === "annex" ? `Annex ${current.puppet} and all its land into ${current.overlord} — click again to confirm` : "Annex"}
                        </button>
                    </div>
                )}
                </>
            )}
            {statusLine}
        </div>
        </>
    );
};

// An inspector belongs to the campaign and clock it read, not whichever
// campaign happens to be active by the time the map click or PUT completes.
const assertMapAdminContext = async context => {
    if (!context?.writeOptions?.expectedGameId || context.writeOptions.expectedGameId !== getLibraryState()?.activeGameId || context.gameUrl !== JSON_URLS.game)
        throw new Error("The campaign changed. Reload the inspector.");
    const liveGame = await readGameData({ force: true, strict:true });
    if (context.writeOptions.expectedGameId !== getLibraryState()?.activeGameId || context.gameUrl !== JSON_URLS.game)
        throw new Error("The campaign changed. Reload the inspector.");
    assertActorStamp(context.writeOptions.expectedActor, liveGame);
    if (isSharedGame(liveGame)||isSharedMultiplayerSession()) throw new Error("World Tools administration is unavailable in shared campaigns.");
    return liveGame;
};
const captureMapAdminContext = async () => {
    const campaignId = getLibraryState()?.activeGameId, gameUrl = JSON_URLS.game;
    const liveGame = await readGameData({ force: true, strict:true });
    const context = { gameUrl, writeOptions: playerWriteOptions(liveGame, campaignId) };
    await assertMapAdminContext(context);
    return context;
};
const withMapAdminLock = async work => {
    if (isSimulationBusy()) throw new Error("Finish the current turn before making an administrative change.");
    beginSimulation();
    try { return await work(); } finally { endSimulation(); }
};
const regionGeometryName = feature => String(feature?.properties?.name ?? feature?.properties?.NAME_1 ?? "").trim();
const regionGeometryMatches = (geojson, id) => (Array.isArray(geojson?.features) ? geojson.features : []).filter(entry => String(entry?.properties?.id ?? entry?.properties?.GID_1 ?? entry?.id ?? "") === id);

const ToolView = ({ tool, header, busy, status, statusFailed, game, polities, refresh, runBusy, beginClickMode, endClickMode, setStatus, navigateTool, closePanel }) => {
    const meta = TOOLS.find((entry) => entry.id === tool);
    const [text, setText] = useState("");
    const [gmMode, setGmMode] = useState("auto");
    const [gmPreview, setGmPreview] = useState(null);
    const [gmEditOpen, setGmEditOpen] = useState(false);
    const [gmEditText, setGmEditText] = useState("");
    const [gmApplyResult, setGmApplyResult] = useState(null);
    const [gmExpandedSections, setGmExpandedSections] = useState({});
    const [gmRevisionRows,setGmRevisionRows]=useState([]);
    const [gmAdvancedMode,setGmAdvancedMode]=useState(false);
    const gmEpoch=useRef(0);
    const gmTurnRunning=useTurnRunning(tool==="master-ai"||tool==="history-document");
    const gmLiveGame=useRuntimeState("game");
    const [target, setTarget] = useState("");
    const [fields, setFields] = useState({});
    const [items, setItems] = useState(null);
    const [search, setSearch] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [regionReview, setRegionReview] = useState(null);
    const [featureRecord,setFeatureRecord] = useState(null);
    const [featureBaseline,setFeatureBaseline] = useState(null);
    const [featureFamily,setFeatureFamily] = useState("");
    const [featureStatus,setFeatureStatus] = useState("");
    const [cityTierFilter,setCityTierFilter] = useState("");
    const isMobile = useIsMobile();
    const touch = useTouchPrimary();
    // Groups switched off for this game (server/gameFeatures.js): no hand
    // edits to them here, as for puppet states; the world keeps them.
    const groupsOn = useActiveFeatures().groups?.enabled !== false;

    const loadMapFeatureData = async () => {
        const context = await captureMapAdminContext();
        const world = await readWorldState({ force:true, strict:true });
        const cityUrl = JSON_URLS.citiesGeojson;
        const collection = world.customCities ? readScenarioCityCollection(await readJson(cityUrl,{force:true})) : null;
        await assertMapAdminContext(context);
        if (cityUrl !== JSON_URLS.citiesGeojson) throw new Error("The campaign changed. Reload the inspector.");
        const data = {
            context, cityUrl, collection, customCities:Boolean(world.customCities), markers:world.markers ?? [], cities:collection?.features ?? [],
            cityWorld:{cityPopulations:world.cityPopulations,cityRenames:world.cityRenames},
        };
        setItems(data);
        return data;
    };

    // History Document: the living document, the ledger of passes behind it, and
    // where the next pass stands. Every read is forced: this tool exists to show
    // what the save says right now.
    const loadHistoryDocument = async () => {
        const epoch=gmEpoch.current,context=await captureMapAdminContext();
        const [world,events,chats,actions]=await Promise.all([
            readWorldState({force:true,strict:true}),readEventsState({force:true,strict:true}),
            readJson(JSON_URLS.chat,{force:true}),readJson(JSON_URLS.actions,{force:true}),
        ]);
        if(!Array.isArray(chats)||!Array.isArray(actions))throw new Error("The campaign history inputs could not be read.");
        const liveGame=await assertMapAdminContext(context);
        if(epoch!==gmEpoch.current)throw new Error("The campaign changed. Reload the inspector.");
        const data={context,basis:historyEditBasis(world),document:world.historyDocument??null,
            seeded:world.historyDocument?seedHistoryDocumentText(world):"",passSeed:world.historyDocument?"":seedHistoryDocumentText(world),
            canon:normalizeCanonFacts(world.canonFacts),passes:world.consolidatedHistory??[],
            status:describeHistoryConsolidation({world,events,chats,actions,game:liveGame}),totalEvents:events.length};
        setItems(data);setFields({document:data.seeded});setEditingId(null);
        return data;
    };

    // The scenario collection and World population overrides have distinct
    // native owners. Read the actual collection before constructing a patch.
    const saveScenarioCities = async edit => withMapAdminLock(async () => {
        const context=items?.context;
        const liveGame=await assertMapAdminContext(context);
        const world=await readWorldState({force:true,strict:true});
        if (!items?.customCities || !world.customCities || items.cityUrl !== JSON_URLS.citiesGeojson) throw new Error("The active scenario city layer changed. Reload the registry.");
        const url=items.cityUrl;
        const collection=readScenarioCityCollection(await readJson(url,{force:true}));
        const plan=edit(collection,world,liveGame);
        const next=readScenarioCityCollection(plan.collection);
        let accepted=false;
        try {
            if (JSON.stringify(next)!==JSON.stringify(collection)) {
                await assertMapAdminContext(context);
                if (url !== JSON_URLS.citiesGeojson) throw new Error("The campaign changed. Reload the inspector.");
                await writeJson(JSON_URLS.citiesGeojson,next,{pretty:true});
                accepted=true;
                notifyCitiesUpdated();
            }
            const saved=await mutateWorldState(async fresh=>{
                await assertMapAdminContext(context);
                if (!fresh.customCities) throw new Error("The active scenario city layer changed. Reload the registry.");
                if (plan.populationPatch) {
                    if (JSON.stringify(cityPopulationDraft(plan.populationFeature,fresh,liveGame.gameDate))!==JSON.stringify(plan.populationPatch.expected)) throw new Error("The live city population changed. Reload the registry.");
                    fresh.cityPopulations={...(fresh.cityPopulations ?? {}),[plan.populationPatch.key]:plan.populationPatch.value};
                }
                return recordGmChange(fresh,{kind:"feature",summary:plan.summary,round:liveGame.round,date:liveGame.gameDate});
            },{strictRead:true,...context.writeOptions});
            if (!saved) throw new Error("The city change receipt was not saved.");
            accepted=true;
            await assertMapAdminContext(context);
            await loadMapFeatureData();
            return plan;
        } catch(error) {
            if (accepted) {setItems({loadError:"Reload the registry before continuing."});setEditingId(null);setFields({});throw new Error("Part of the city change was saved, but a separate follow-up failed. Reload the registry. " + error.message);}
            throw error;
        }
    });

    // One line for the next time skip, from the operations themselves.
    const describeAdminMarkerOps = (markerOps) => {
        const ops = Array.isArray(markerOps) ? markerOps : [];
        const named = (op) => String(op?.marker?.name ?? op?.newName ?? op?.name ?? op?.markerId ?? "a feature").trim();
        const group = (verb, list) => {
            if (!list.length) return "";
            const names = list.map(named);
            return `${verb} ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
        };
        const byOp = (kind) => ops.filter((op) => String(op?.op ?? "").toLowerCase() === kind);
        const parts = [
            group("placed", byOp("build")),
            group("renamed", byOp("rename")),
            group("changed", byOp("update")),
            group("removed", byOp("remove").concat(byOp("delete"))),
        ].filter(Boolean);
        return parts.length
            ? `${capitalize(parts.join("; "))} on the map by hand.`
            : "Edited the map's features by hand.";
    };

    const applyAdminMarkerOps = async markerOps => withMapAdminLock(async () => {
        const context=items?.context;
        const liveGame=await assertMapAdminContext(context);
        const catalog=await loadRegionCatalog();
        const eventId="admin-map-feature-" + Date.now().toString(36);
        let accepted=false;
        try {
            const saved=await mutateWorldState(async world=>{
                await assertMapAdminContext(context);
                if (Boolean(world.customCities)!==items.customCities) throw new Error("The active scenario city layer changed. Reload the registry.");
                const next=prepareMapMarkerImpact({world,catalog,ops:markerOps,expectedMarkers:items.markers,removeAll:tool==="clear-features",game:liveGame,eventId});
                await assertMapAdminContext(context);
                return recordGmChange(next,{kind:"feature",summary:describeAdminMarkerOps(markerOps),round:liveGame.round,date:liveGame.gameDate});
            },{strictRead:true,...context.writeOptions});
            if (!saved) throw new Error("The runtime feature edit was not saved.");
            accepted=true;
            await assertMapAdminContext(context);
            await refresh();
            return await loadMapFeatureData();
        } catch(error) {
            if (accepted) {setItems({loadError:"Reload the registry before continuing."});setEditingId(null);setFields({});throw new Error("The runtime feature edit was saved, but refreshing the registry failed. Reload the registry. " + error.message);}
            throw error;
        }
    });

    useEffect(()=>{
        if(!["regions","edit-feature","add-feature","clear-features"].includes(tool))return undefined;
        const changed=()=>{setFields({});setEditingId(null);setRegionReview(null);setFeatureRecord(null);setFeatureBaseline(null);setItems({loadError:"The campaign changed. Reload the inspector."});};
        window.addEventListener("oh:active-game-changed",changed);
        return ()=>window.removeEventListener("oh:active-game-changed",changed);
    },[tool]);

    useEffect(()=>{
        if(!["master-ai","history-document"].includes(tool))return undefined;
        const changed=()=>{gmEpoch.current++;setGmPreview(null);setGmEditOpen(false);setGmEditText("");setGmApplyResult(null);setGmRevisionRows([]);setGmExpandedSections({});setText("");setItems({loadError:"The campaign changed. Reload the inspector."});setFields({});setEditingId(null);};
        window.addEventListener("oh:active-game-changed",changed);
        const invalidate=()=>{gmEpoch.current++;};
        return ()=>{invalidate();window.removeEventListener("oh:active-game-changed",changed);};
    },[tool]);

    // Tools that browse existing data load it on entry.
    useEffect(() => {
        setItems(null);
        setEditingId(null);
        setGmPreview(null);
        setGmEditOpen(false);
        setGmEditText("");
        setGmApplyResult(null);
        setGmExpandedSections({});
        setGmRevisionRows([]);setGmAdvancedMode(false);
        setRegionReview(null);
        setFeatureRecord(null);setFeatureBaseline(null);setFeatureFamily("");setFeatureStatus("");setCityTierFilter("");
        setSearch("");
        setFields({});
        setTarget("");
        if (tool === "roll-back-turn") {
            // Not one saved for a turn whose write then failed: it is at the
            // current round, and would be listed as the most recent turn.
            Promise.all([
                // The cached archive, shared (gameplay.js loadRollbackSnapshots):
                // a forced read with a copy re-parsed and deep-copied all of it.
                readJson(JSON_URLS.snapshots, { defaultValue: [], clone: false }),
                // Unread, the round is unknown and every restore point is listed.
                readJson(JSON_URLS.game, { force: true }).catch(() => null),
            ])
                .then(([list, game]) => {
                    if (!game) {setItems([]);return;}
                    const options={round:game.round||1,game};
                    const points=restorePointsFor(list,options);
                    setItems(points.slice(0,undoableTurns(points,options)));
                })
                .catch(() => setItems([]));
        }
        if (tool === "edit-feature" || tool === "add-feature" || tool === "clear-features") {
            loadMapFeatureData().catch(error => setItems({ loadError:error.message }));
        }
        if (tool === "history-document") {
            loadHistoryDocument().catch(error=>setItems({loadError:error.message}));
        }
    }, [tool]);

    const statusLine = status && (
        <div style={{ color: statusFailed ? "#fca5a5" : "rgba(191,219,254,0.9)", fontSize: "0.76rem", marginTop: "0.6rem" }}>
        {status}
        </div>
    );

    const politiesByCode = useMemo(() => new Map(polities.map((polity) => [polity.code, polity])), [polities]);
    const nameOf = (code) => politiesByCode.get(code)?.name || code || "unclaimed land";

    // ----- individual tools -----
    if (["edit-feature","add-feature","clear-features"].includes(tool) && !items?.context) return <>{header(meta.title,meta.subtitle)}<div className="oh-cheats-info" role="status">{items?.loadError ? <><p>Map registry is unavailable.</p><p data-no-translate="">{items.loadError}</p><button type="button" disabled={busy} style={buttonStyle} onClick={()=>runBusy(async()=>{await loadMapFeatureData();return "Registry reloaded.";})}>Reload registry</button></> : "Loading map registry."}{statusLine}</div></>;

    if (tool === "groups" && !groupsOn) {
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", fontSize: "0.72rem", lineHeight: 1.45 }}>
                Groups are switched off for this game. Turn them back on in the scenario or game editor (Features) to edit them here.
            </div>
            </>
        );
    }

    if (tool === "groups") {
        return (
            <GroupsView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                game={game}
                runBusy={runBusy}
                beginClickMode={beginClickMode}
                setStatus={setStatus}
            />
        );
    }

    if (tool === "puppets") {
        return (
            <PuppetStatesView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                game={game}
                polities={polities}
                runBusy={runBusy}
                setStatus={setStatus}
            />
        );
    }

    if (tool === "reminders") {
        return (
            <RemindersView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                game={game}
                runBusy={runBusy}
            />
        );
    }

    if (tool === "events") {
        return (
            <EventEditorView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                game={game}
                runBusy={runBusy}
            />
        );
    }

    if (tool === "interactive-event") {
        return (
            <InteractiveEventView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                game={game}
                runBusy={runBusy}
                closePanel={closePanel}
            />
        );
    }

    if (tool === "edit-country") {
        return (
            <CountryEditorView
                meta={meta}
                header={header}
                busy={busy}
                status={status}
                statusFailed={statusFailed}
                polities={polities}
                refresh={refresh}
                runBusy={runBusy}
                beginClickMode={beginClickMode}
                endClickMode={endClickMode}
                setStatus={setStatus}
            />
        );
    }

    if (tool === "master-ai") {
        const transaction = gmPreview?.transaction ?? null;
        const gmApplied = Boolean(gmApplyResult?.applied);
        const gmUncertain=Boolean(gmApplyResult?.uncertain);
        let gmStale=false;
        if(gmPreview){try{assertGmReviewBasis(gmPreview.reviewBasis,String(getLibraryState()?.activeGameId??""),String(JSON_URLS.game),gmLiveGame?.country&&gmLiveGame?.gameDate?gmLiveGame:undefined);}catch{gmStale=true;}}
        const gmBlocked=busy||gmTurnRunning;
        const assertGmResponse=(epoch,preview)=>{if(epoch!==gmEpoch.current)throw new Error("The campaign changed. Generate a fresh preview.");assertGmReviewBasis(preview.reviewBasis,String(getLibraryState()?.activeGameId??""),String(JSON_URLS.game));};
        const events = Array.isArray(transaction?.events) ? transaction.events : [];
        const statPatches = Array.isArray(transaction?.countryStatPatches) ? transaction.countryStatPatches : [];
        const storylineUpdates = Array.isArray(transaction?.storylineUpdates) ? transaction.storylineUpdates : [];
        const warUpdates = Array.isArray(transaction?.warUpdates) ? transaction.warUpdates : [];
        const relationUpdates = Array.isArray(transaction?.relationUpdates) ? transaction.relationUpdates : [];
        const agreementUpdates = Array.isArray(transaction?.agreementUpdates) ? transaction.agreementUpdates : [];
        const puppetUpdates = Array.isArray(transaction?.puppetUpdates) ? transaction.puppetUpdates : [];
        // What could not be made and was left out, in the administrator's words.
        const gmNotes = Array.isArray(gmPreview?.notes) ? gmPreview.notes : [];
        const outreach = Array.isArray(transaction?.diplomaticOutreach) ? transaction.diplomaticOutreach : [];
        // Every impact family is counted and listed (gmPreviewOps.js): one
        // with no section of its own goes under "Other operations". Control
        // and project operations have chips of their own, so they are taken
        // out of the territory and other counts rather than shown twice.
        const sectionCounts = countImpactOps(events);
        const controlCount = collectImpactOps(events, "regionControlOps").length;
        const projectCount = collectImpactOps(events, "projectOps").length;
        const impactCounts = {
            ...sectionCounts,
            territory: sectionCounts.territory - controlCount,
            control: controlCount,
            projects: projectCount,
            other: sectionCounts.other - projectCount,
        };
        const eventOps = (field) => collectImpactOps(events, field);
        const transferOps = eventOps("regionTransfers");
        const claimOps = eventOps("regionClaims");
        const controlOps = eventOps("regionControlOps");
        const polityOps = eventOps("polityChanges");
        const politicalOps = eventOps("politicalActorOps");
        const unitOps = eventOps("unitOps");
        const markerOps = eventOps("markerOps");
        const eventChats = eventOps("createdChats");
        const groupOps = eventOps("groupOps");
        const institutionOps = eventOps("institutionLifecycleOps");
        const otherFamilies = otherImpactFamilies(events);

        const compactJson = (value) => {
            try { return JSON.stringify(value); } catch { return String(value ?? ""); }
        };
        const eventRef = (entry) => `event ${entry._eventIndex}`;
        const exactRowStyle = {
            background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))",
            border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))",
            borderRadius: 7,
            color: "var(--oh-ui-muted, rgba(255,255,255,0.66))",
            fontSize: "0.65rem",
            lineHeight: 1.38,
            marginTop: "0.24rem",
            padding: "0.42rem 0.5rem",
            wordBreak: "break-word",
        };
        const subsectionTitle = (title, count, note = "") => (
            <div style={{ alignItems: "baseline", display: "flex", gap: "0.35rem", justifyContent: "space-between", marginTop: "0.48rem" }}>
                <div style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.76))", fontSize: "0.67rem", fontWeight: 750, letterSpacing: "0.02em" }}>
                    {title} <span style={{ color: "rgba(147,197,253,0.72)", fontWeight: 600 }}>({count})</span>
                </div>
                {note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.58rem", textAlign: "right" }}>{note}</div> : null}
            </div>
        );

        const GM_COLLAPSED_OPERATION_LIMIT = 4;
        const visibleOperationRows = (sectionId, entries) => {
            const expanded = Boolean(gmExpandedSections[sectionId]);
            return expanded ? entries : entries.slice(0, GM_COLLAPSED_OPERATION_LIMIT);
        };
        const operationExpander = (sectionId, count) => {
            if (count <= GM_COLLAPSED_OPERATION_LIMIT) return null;
            const expanded = Boolean(gmExpandedSections[sectionId]);
            const hidden = Math.max(0, count - GM_COLLAPSED_OPERATION_LIMIT);
            return (
                <button
                    type="button"
                    className="oh-tap-row"
                    onClick={() => setGmExpandedSections((current) => ({ ...current, [sectionId]: !expanded }))}
                    style={{
                        background: "transparent",
                        border: 0,
                        color: "rgba(147,197,253,0.82)",
                        cursor: "pointer",
                        fontSize: "0.63rem",
                        fontWeight: 650,
                        marginTop: "0.28rem",
                        padding: "0.15rem 0",
                        textAlign: "left",
                    }}
                >
                    {expanded ? "Show fewer" : `… ${hidden} more · click to show all`}
                </button>
            );
        };

        const modeOptions = [
            {
                id: "auto",
                title: "Auto - Recommended",
                description: "Describe the change freely. GM selects one validated mode before preview.",
            },
            {
                id: "direct",
                title: "Direct / OOC correction",
                description: "Exact canonical/admin edits with the smallest possible scope.",
            },
            {
                id: "exact-event",
                title: "Exact Event",
                description: "Author one timeline event and all structured effects it establishes.",
            },
            {
                id: "world-intervention",
                title: "World Intervention",
                description: "Orchestrate a coherent multi-event change across territory, polities, wars, diplomacy, forces and Stats.",
            },
        ];

        const countChip = (label, value) => (
            <span
                key={label}
                style={{
                    background: value ? "rgba(59,130,246,0.13)" : "rgba(255,255,255,0.04)",
                    border: `1px solid ${value ? "rgba(96,165,250,0.28)" : "rgba(255,255,255,0.08)"}`,
                    borderRadius: 999,
                    color: value ? "rgba(219,234,254,0.95)" : "rgba(255,255,255,0.42)",
                    fontSize: "0.66rem",
                    padding: "0.18rem 0.42rem",
                }}
            >
                {label} {value}
            </span>
        );

        return (
            <>
            {header(meta.title, PRIVATE_BUILD ? meta.subtitle : "Unified GM · natural-language canonical transaction planner")}
            <div className="ef-gm-workspace" style={{ overflowY: "auto", paddingRight: "0.15rem" }}>
              {PRIVATE_BUILD&&<GmDiscussion busy={busy} turnRunning={gmTurnRunning} runBusy={runBusy} onDraft={draft=>{
                if(gmBlocked)return;
                if((text.trim()||gmPreview)&&!window.confirm(uiString("Replace the current GM request and discard its preview?")))return;
                setText(draft);setGmPreview(null);setGmEditOpen(false);setGmEditText("");setGmApplyResult(null);setGmExpandedSections({});setGmRevisionRows([]);
              }}/>}
              <section className="ef-gm-request" aria-label="GM transaction request" inert={busy||undefined}>
                <div style={{
                    background: "rgba(30,64,175,0.09)",
                    border: "1px solid rgba(96,165,250,0.18)",
                    borderRadius: 9,
                    color: "rgba(219,234,254,0.82)",
                    fontSize: "0.72rem",
                    lineHeight: 1.45,
                    marginBottom: "0.7rem",
                    padding: "0.55rem 0.65rem",
                }}>
                    <strong style={{ color: "#bfdbfe" }}>Preview → Apply.</strong> Generate a transaction, inspect every canonical operation, then apply that exact preview. Apply performs no second AI call, revalidates the live world immediately before writing, and never advances the date or round.
                </div>

                <div className="ef-gm-mode-heading"><strong>{uiString("Transaction mode")}: {modeOptions.find(option=>option.id===gmMode)?.title}</strong><button type="button" disabled={gmBlocked} aria-expanded={gmAdvancedMode} onClick={()=>setGmAdvancedMode(value=>!value)} style={buttonStyle}>{gmAdvancedMode?"Hide advanced modes":"Advanced modes"}</button></div>
                {/* One per row on a phone: a third of the panel squeezed each
                    mode's description into a column a word or two wide. */}
                {gmAdvancedMode&&<div className="ef-gm-mode-grid" style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: "minmax(0, 1fr)", marginBottom: "0.7rem" }}>
                    {modeOptions.map((option) => {
                        const active = gmMode === option.id;
                        return (
                            <button
                                key={option.id}
                                type="button"
                                disabled={gmBlocked}
                                aria-pressed={active}
                                onClick={() => { if(gmPreview&&!gmApplied&&!window.confirm(uiString("Discard the current GM preview?")))return;setGmMode(option.id); setGmPreview(null); setGmEditOpen(false); setGmEditText(""); setGmApplyResult(null); setGmExpandedSections({});setGmRevisionRows([]); }}
                                style={{
                                    ...buttonStyle,
                                    alignItems: "flex-start",
                                    background: active ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.04)",
                                    borderColor: active ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)",
                                    flexDirection: "column",
                                    gap: "0.18rem",
                                    justifyContent: "flex-start",
                                    minHeight: 74,
                                    padding: "0.55rem",
                                    textAlign: "left",
                                }}
                            >
                                <span style={{ color: active ? "#f4f4f5" : "rgba(255,255,255,0.8)", fontSize: "0.74rem" }}>{option.title}</span>
                                <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", fontWeight: 400, lineHeight: 1.3 }}>{option.description}</span>
                            </button>
                        );
                    })}
                </div>}

                <label style={labelStyle} htmlFor="ef-gm-request">GM request</label>
                <textarea
                    id="ef-gm-request"
                    value={text}
                    disabled={gmBlocked}
                    onChange={(event) => { setText(event.target.value); setGmPreview(null); setGmEditOpen(false); setGmEditText(""); setGmApplyResult(null); setGmExpandedSections({});setGmRevisionRows([]); }}
                    placeholder={gmMode === "auto"
                        ? 'Example: "A major Berlin bank collapses, triggering a prolonged financial panic. Let the game reflect the consequences over time."'
                        : gmMode === "direct"
                        ? 'Example: "Germany should have a population of 72 million and GDP of $500 billion. Do not add a timeline event."'
                        : gmMode === "exact-event"
                            ? 'Example: "On 4 March 1927 Britain and Germany sign a naval consultation accord. Make it major and notable, create the agreement, and set relations to +45."'
                            : 'Example: "Russia enters a constitutional crisis; Finland gains broad autonomy, Polish unrest spreads, Nicholas II replaces the government, and Russia asks Germany for consultations."'}
                    rows={5}
                    style={{ ...inputStyle, resize: "vertical" }}
                />
                <button
                    type="button"
                    className="oh-tap-row"
                    disabled={gmBlocked || !text.trim()}
                    onClick={() => runBusy(async () => {
                        const epoch=gmEpoch.current;
                        const result = await previewGameMasterCommand(text.trim(), { mode: gmMode });
                        assertGmResponse(epoch,result);
                        setGmRevisionRows([]);
                        setGmPreview(result);
                        setGmEditOpen(false);
                        setGmEditText("");
                        setGmApplyResult(null);
                        setGmExpandedSections({});
                        return result?.summary
                            ? `Preview ready — ${result.summary}`
                            : "GM transaction preview ready. Nothing has been applied.";
                    })}
                    style={{ ...primaryButtonStyle, marginTop: "0.6rem", opacity: busy || !text.trim() ? 0.6 : 1, width: "100%" }}
                >
                    {busy ? "Planning canonical transaction…" : gmPreview ? "Generate New Preview" : "Generate Preview"}
                </button>
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.69rem", lineHeight: 1.4, marginTop: "0.45rem" }}>
                    AI interpretation is constrained by the live native GM schema. Wars, relations, agreements and subordinations are structured objects now — no encoded string mini-language and no turn simulation path.
                </div>

                {gmTurnRunning&&<p className="ef-gm-hint">Finish the running or held turn before generating, revising or applying a GM transaction.</p>}
              </section>
              <section className="ef-gm-review" aria-label="GM transaction review" inert={busy||undefined}>
                {!gmPreview&&<p className="ef-gm-hint">Generate a preview to inspect its exact operations here. A preview is an AI request, not a world write.</p>}
                {gmPreview && (
                    <div style={{
                        background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.18))",
                        border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.11))",
                        borderRadius: 10,
                        marginTop: "0.8rem",
                        padding: "0.7rem",
                    }}>
                        <div style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between" }}>
                            <div>
                                <div style={{ color: gmApplied ? "#86efac" : "#93c5fd", fontSize: "0.65rem", fontWeight: 800, letterSpacing: "0.08em" }}>{gmUncertain ? "APPLICATION STATUS UNCERTAIN" : gmStale&&!gmApplied ? "STALE PREVIEW" : gmApplied ? "APPLIED · CANON UPDATED" : "PREVIEW ONLY · NOTHING CHANGED"}</div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", marginTop: "0.16rem" }}>
                                    {gmPreview.date || "Current date"} · {gmPreview.mode} · source {gmPreview?.generation?.source || "unknown"}
                                </div>
                            </div>
                            <span style={{ border: `1px solid ${gmNotes.length ? "rgba(251,191,36,0.4)" : "rgba(74,222,128,0.25)"}`, borderRadius: 999, color: gmNotes.length ? "#fbbf24" : "#86efac", fontSize: "0.62rem", padding: "0.2rem 0.42rem" }}>
                                {gmUncertain ? "RECEIPT UNCONFIRMED" : gmStale&&!gmApplied ? "STALE" : gmApplied ? (gmNotes.length ? "APPLIED · PARTIAL" : "APPLIED") : (gmNotes.length ? "VALIDATED · PARTIAL" : "VALIDATED")}
                            </span>
                        </div>

                        {/* The model's words, already in the player's language: not the interface's to translate. */}
                        <div data-no-translate={gmPreview.summary ? "" : undefined} style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.82))", fontSize: "0.75rem", lineHeight: 1.45, marginTop: "0.55rem" }}>
                            {gmPreview.summary || "No summary returned."}
                        </div>
                        {gmPreview.requestedMode === "auto" && (
                            <div style={{ border: "1px solid rgba(147,197,253,0.2)", borderRadius: 8, color: "rgba(219,234,254,0.88)", fontSize: "0.68rem", lineHeight: 1.4, marginTop: "0.5rem", padding: "0.48rem 0.55rem" }}>
                                <strong>Auto mode selected:</strong> {modeOptions.find((option) => option.id === gmPreview.mode)?.title || gmPreview.mode}.
                                <span data-no-translate={gmPreview.modeReason ? "" : undefined}> {gmPreview.modeReason || "The selected native GM mode governs all proposed operations."}</span>
                            </div>
                        )}

                        {gmUncertain&&<p role="alert" className="ef-gm-hint">Apply did not return a confirmed receipt. Inspect the canonical audit and any separate flag writes before generating another preview.</p>}
                        {gmStale&&!gmApplied&&<p role="alert" className="ef-gm-hint">This preview belongs to an earlier campaign context. Generate a fresh preview.</p>}
                        {!gmApplied && !gmUncertain && !gmStale && (
                            <div style={{ marginTop: "0.65rem" }}>
                                <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "space-between" }}>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={gmBlocked}
                                        onClick={() => { setGmEditOpen((open) => !open); setGmEditText(""); }}
                                        style={{ ...buttonStyle, fontSize: "0.68rem", padding: "0.38rem 0.65rem" }}
                                    >
                                        {gmEditOpen ? "Cancel Edit" : "Edit Preview"}
                                    </button>
                                    {gmPreview.revisionCount > 0 && (
                                        <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.64rem" }}>
                                            {`Revision ${gmPreview.revisionCount}`}
                                        </span>
                                    )}
                                </div>
                                {gmEditOpen && (
                                    <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.035))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", borderRadius: 8, marginTop: "0.5rem", padding: "0.55rem" }}>
                                        <label style={labelStyle} htmlFor="gm-preview-revision">What should change?</label>
                                        <textarea
                                            id="gm-preview-revision"
                                            aria-label="GM preview revision instructions"
                                            value={gmEditText}
                                            onChange={(event) => setGmEditText(event.target.value)}
                                            placeholder='Example: Change only the REPLACE-LEADER office to headOfState. Preserve the coalition, strategy and event.'
                                            rows={3}
                                            style={{ ...inputStyle, marginTop: "0.35rem", resize: "vertical" }}
                                        />
                                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", lineHeight: 1.35, marginTop: "0.35rem" }}>
                                            Unmentioned operations stay in the preview. Nothing is applied until you approve the full revised transaction.
                                        </div>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={gmBlocked || !gmEditText.trim()}
                                            onClick={() => runBusy(async () => {
                                                const epoch=gmEpoch.current;
                                                const result = await previewGameMasterRevision(gmPreview, gmEditText.trim());
                                                assertGmResponse(epoch,result);
                                                setGmRevisionRows(gmRevisionDiff(gmPreview.transaction,result.transaction));
                                                setGmPreview(result);
                                                setGmEditOpen(false);
                                                setGmEditText("");
                                                setGmApplyResult(null);
                                                setGmExpandedSections({});
                                                return result?.summary ? `Edited preview ready - ${result.summary}` : "Edited preview ready. Nothing applied.";
                                            })}
                                            style={{ ...primaryButtonStyle, marginTop: "0.55rem", opacity: busy || !gmEditText.trim() ? 0.55 : 1, width: "100%" }}
                                        >
                                            {busy ? "Editing Preview…" : "Generate Edited Preview"}
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        {gmNotes.length > 0 && (
                            <div style={{ border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.14))", borderRadius: 8, marginTop: "0.55rem", padding: "0.45rem 0.55rem" }}>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem", fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>Left out of this preview</div>
                                {gmNotes.map((text) => (
                                    <div key={text} style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.78))", fontSize: "0.7rem", lineHeight: 1.4, marginTop: "0.25rem" }}>{text}</div>
                                ))}
                            </div>
                        )}

                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.6rem" }}>
                            {countChip("events", events.length)}
                            {countChip("territory", impactCounts.territory)}
                            {countChip("control", impactCounts.control)}
                            {countChip("groups", impactCounts.groups)}
                            {countChip("polities", impactCounts.polities)}
                            {countChip("politics", impactCounts.politics)}
                            {countChip("institutions", impactCounts.institutions)}
                            {countChip("stats", statPatches.length)}
                            {countChip("storylines", storylineUpdates.length)}
                            {countChip("units", impactCounts.units)}
                            {countChip("markers", impactCounts.markers)}
                            {countChip("projects", impactCounts.projects)}
                            {countChip("wars", warUpdates.length)}
                            {countChip("relations", relationUpdates.length)}
                            {countChip("agreements", agreementUpdates.length)}
                            {countChip("subordinations", puppetUpdates.length)}
                            {countChip("chats", impactCounts.chats + outreach.length)}
                            {impactCounts.other > 0 && countChip("other", impactCounts.other)}
                        </div>

                        <GmTransactionInspector key={gmPreview.id+":"+String(gmPreview.revisionCount??0)} preview={gmPreview} revisionDiff={gmRevisionRows}/>
                        {events.length > 0 && (
                            <div style={{ marginTop: "0.7rem" }}>
                                <div style={{ ...labelStyle, marginBottom: "0.3rem", marginTop: 0 }}>Authored events</div>
                                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                                    {events.map((event, index) => (
                                        <div key={event.id || `${event.date}-${index}`} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.55rem" }}>
                                            <div style={{ color: "rgba(147,197,253,0.82)", fontSize: "0.61rem" }}>EVENT {index} · {event.date || "undated"}</div>
                                            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", marginTop: "0.28rem" }}>
                                                {[
                                                    String(event.importance || "minor").toUpperCase(),
                                                    String(event.kind || "world").toUpperCase(),
                                                    ...(event.notable ? ["NOTABLE"] : []),
                                                    ...(event.playerRelated ? ["PLAYER-RELATED"] : []),
                                                    ...(event.warId ? [`WAR · ${event.warId}`] : []),
                                                ].map((badge) => (
                                                    <span key={badge} style={{
                                                        background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))",
                                                        border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.09))",
                                                        borderRadius: 999,
                                                        color: "var(--oh-ui-muted, rgba(255,255,255,0.55))",
                                                        fontSize: "0.56rem",
                                                        padding: "0.14rem 0.34rem",
                                                    }}>{badge}</span>
                                                ))}
                                            </div>
                                            <div data-no-translate style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.9))", fontSize: "0.74rem", fontWeight: 650, marginTop: "0.22rem" }}>{event.title}</div>
                                            <div data-no-translate style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", lineHeight: 1.35, marginTop: "0.2rem" }}>{event.description}</div>
                                            {Array.isArray(event.combatants) && event.combatants.length > 0 ? (
                                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", marginTop: "0.24rem" }}>Combatants: {event.combatants.join(" · ")}</div>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ marginTop: "0.72rem" }}>
                            <div style={{ ...labelStyle, marginBottom: "0.15rem", marginTop: 0 }}>Exact canonical changes</div>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.35 }}>
                                These are the individual operations the Apply step would execute. Authored prose above is not a substitute for these state changes.
                            </div>

                            {(transferOps.length > 0 || claimOps.length > 0 || controlOps.length > 0) && (
                                <div style={{ marginTop: "0.5rem" }}>
                                    {subsectionTitle("Territory · legal sovereignty", transferOps.length, transferOps.length ? "legal owner changes" : "unchanged")}
                                    {transferOps.length === 0 ? (
                                        <div style={{ ...exactRowStyle, color: "rgba(134,239,172,0.72)" }}>
                                            NONE · legal sovereignty remains with the current sovereigns.
                                        </div>
                                    ) : visibleOperationRows("territory-sovereignty", transferOps).map((entry, index) => (
                                        <div key={`transfer-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{entry.regionName || entry.regionId || "Unknown region"}</strong>
                                            {` · ${entry.fromCode || "unclaimed"} → ${entry.toCode || "unclaimed"}${entry.wholeCountry ? " · whole country" : ""}`}
                                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                            {entry.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.note}</div> : null}
                                        </div>
                                    ))}
                                    {operationExpander("territory-sovereignty", transferOps.length)}

                                    {subsectionTitle("Territory · de-facto control / contest", controlOps.length, "does not change legal sovereignty")}
                                    {controlOps.length === 0 ? (
                                        <div style={exactRowStyle}>NONE</div>
                                    ) : visibleOperationRows("territory-control", controlOps).map((entry, index) => {
                                        const region = entry.regionName || entry.regionId || "Unknown region";
                                        let detail = entry.op || "operation";
                                        if (entry.op === "contest") detail = `CONTEST · current controller ${entry.fromCode || "unknown"} · challenger ${entry.actorCode || "unknown"}`;
                                        if (entry.op === "control") detail = `CONTROL · ${entry.fromCode || "unknown"} → ${entry.toCode || "unknown"}`;
                                        if (entry.op === "clear_contest") detail = `CLEAR CONTEST · controller ${entry.fromCode || "unknown"}${entry.clearAll ? " · all claimants" : ` · claimant ${entry.claimantCode || "unknown"}`}`;
                                        return (
                                            <div key={`control-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                                <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{region}</strong> · {detail}
                                                <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                                {entry.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.note}</div> : null}
                                            </div>
                                        );
                                    })}
                                    {operationExpander("territory-control", controlOps.length)}

                                    {subsectionTitle("Territory · claims", claimOps.length, "does not move the border")}
                                    {claimOps.length === 0 ? (
                                        <div style={exactRowStyle}>NONE</div>
                                    ) : visibleOperationRows("territory-claims", claimOps).map((entry, index) => (
                                        <div key={`claim-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{entry.regionName || entry.regionId || "Unknown region"}</strong>
                                            {` · ${entry.drop ? "CLAIM WITHDRAWN" : "CLAIMED"} by ${entry.claimantCode || "unknown"}`}
                                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                            {entry.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.note}</div> : null}
                                        </div>
                                    ))}
                                    {operationExpander("territory-claims", claimOps.length)}
                                </div>
                            )}

                            {polityOps.length > 0 && (
                                <div>
                                    {subsectionTitle("Polities", polityOps.length)}
                                    {polityOps.map((entry, index) => {
                                        const stableIdentity = entry.code || entry.name || "Unknown polity";
                                        const displayName = String(entry.name || "").trim();
                                        const hasDistinctDisplayName = displayName && displayName.toLocaleLowerCase() !== String(stableIdentity).trim().toLocaleLowerCase();
                                        const details = Object.fromEntries(Object.entries(entry).filter(([key, value]) =>
                                            !key.startsWith("_") && !["operation", "code", "name"].includes(key) && value !== "" && value !== undefined && value !== null
                                        ));
                                        return (
                                            <div key={`polity-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                                <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>
                                                    {String(entry.operation || "update").toUpperCase()} · {stableIdentity}{hasDistinctDisplayName ? ` → ${displayName}` : ""}
                                                </strong>
                                                <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                                {hasDistinctDisplayName ? (
                                                    <div style={{ color: "rgba(147,197,253,0.62)", marginTop: "0.14rem" }}>
                                                        Stable identity: {stableIdentity} · current/display name: {displayName}
                                                    </div>
                                                ) : null}
                                                {Object.keys(details).length > 0 ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{compactJson(details)}</div> : null}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {politicalOps.length > 0 && (
                                <div data-gm-political-actor-ops="true">
                                    {subsectionTitle("Political World", politicalOps.length, "exact political changes")}
                                    {politicalOps.map((entry, index) => {
                                        let args = entry.argsJson;
                                        try { args = JSON.parse(entry.argsJson); } catch { /* keep raw text */ }
                                        return (
                                            <div key={`politics-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                                <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>
                                                    {String(entry.op || "update").toUpperCase()} · {entry.polityKey || entry.polity || entry.country || "Unknown polity"}
                                                </strong>
                                                <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>
                                                    {compactJson(args)}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {statPatches.length > 0 && (
                                <div>
                                    {subsectionTitle("Authoritative Stats baselines", statPatches.length)}
                                    {statPatches.map((entry, index) => (
                                        <div key={`stat-${entry.country}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{entry.country}</strong> · {compactJson(entry.patch)}
                                            {Array.isArray(entry.eventIndexes) && entry.eventIndexes.length > 0 ? <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · events {entry.eventIndexes.join(", ")}</span> : null}
                                            {entry.reason ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.reason}</div> : null}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {unitOps.length > 0 && (
                                <div>
                                    {subsectionTitle("Military units", unitOps.length)}
                                    {unitOps.map((entry, index) => {
                                        let detail = compactJson(Object.fromEntries(Object.entries(entry).filter(([key]) => !key.startsWith("_"))));
                                        if (entry.op === "spawn") detail = `SPAWN · ${entry.unit?.name || "unnamed"} · ${entry.unit?.ownerCode || "unknown owner"} · ${entry.unit?.type || "unit"} · strength ${entry.unit?.strength ?? "?"} · ${entry.unit?.regionId || `${entry.unit?.lat ?? "?"}, ${entry.unit?.lng ?? "?"}`}`;
                                        if (entry.op === "move") detail = `MOVE · ${entry.unitId || "unknown unit"} → ${entry.regionId || `${entry.toLat ?? "?"}, ${entry.toLng ?? "?"}`}`;
                                        if (entry.op === "attack") detail = `ATTACK · ${entry.unitId || "unknown unit"} → ${entry.targetUnitId || "unknown target"}`;
                                        if (entry.op === "strength") detail = `STRENGTH · ${entry.unitId || "unknown unit"} → ${entry.strength ?? "?"}`;
                                        if (entry.op === "remove") detail = `REMOVE · ${entry.unitId || "unknown unit"}`;
                                        return <div key={`unit-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}><strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{detail}</strong><span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>{entry.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.note}</div> : null}</div>;
                                    })}
                                </div>
                            )}

                            {markerOps.length > 0 && (
                                <div>
                                    {subsectionTitle("Map features", markerOps.length)}
                                    {markerOps.map((entry, index) => {
                                        const patch = entry?.changes && typeof entry.changes === "object" ? entry.changes : entry;
                                        const displayName = entry.name || entry.marker?.name || "unnamed feature";
                                        let detail = `${String(entry.op || "operation").toUpperCase()} · ${displayName}`;
                                        if (entry.markerId) detail += ` · id ${entry.markerId}`;
                                        if (entry.op === "build") {
                                            detail += ` · ${entry.marker?.kind || "feature"} · owner ${entry.marker?.ownerCode || "none"} · status ${mapFeatureStatusMeta(entry.marker?.status).label} · ${entry.marker?.lat ?? "?"}, ${entry.marker?.lng ?? "?"}`;
                                        }
                                        if (entry.op === "update") {
                                            const changes = [];
                                            if (patch.status) changes.push(`status → ${mapFeatureStatusMeta(patch.status).label}`);
                                            if (patch.kind) changes.push(`type → ${patch.kind}`);
                                            if (Object.prototype.hasOwnProperty.call(patch, "ownerCode")) changes.push(`owner → ${patch.ownerCode || "none"}`);
                                            if (Number.isFinite(Number(patch.lat)) && Number.isFinite(Number(patch.lng))) changes.push(`location → ${Number(patch.lat).toFixed(2)}, ${Number(patch.lng).toFixed(2)}`);
                                            if (patch.foundedAt) changes.push(`founded → ${patch.foundedAt}`);
                                            if (changes.length) detail += ` · ${changes.join(" · ")}`;
                                        }
                                        if (entry.op === "rename") detail += ` → ${entry.newName || "unnamed"}`;
                                        return <div key={`marker-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}><strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{detail}</strong><span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>{patch.note || entry.marker?.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{patch.note || entry.marker?.note}</div> : null}</div>;
                                    })}
                                </div>
                            )}

                            {groupOps.length > 0 && (
                                <div data-gm-group-ops="true">
                                    {subsectionTitle("Groups", groupOps.length, "world.groups")}
                                    {groupOps.map((entry, index) => {
                                        const regions = Array.isArray(entry.regionIds) ? entry.regionIds : [];
                                        return (
                                            <div key={`group-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                                <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>
                                                    {String(entry.op || "update").toUpperCase()} · {entry.name || "Unnamed group"}{entry.newName ? ` → ${entry.newName}` : ""}
                                                </strong>
                                                <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                                {regions.length > 0 ? <div style={{ marginTop: "0.12rem" }}>{`Regions: ${regions.join(", ")}`}</div> : null}
                                                {entry.description ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.12rem" }}>{entry.description}</div> : null}
                                                {entry.note ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.note}</div> : null}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {institutionOps.length > 0 && (
                                <div data-gm-institution-ops="true">
                                    {subsectionTitle("Institutions", institutionOps.length, "world.institutions")}
                                    {institutionOps.map((entry, index) => (
                                        <div key={`institution-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>
                                                {String(entry.op || "update").toUpperCase()} · {entry.name || entry.institutionId || "Unknown institution"}
                                            </strong>
                                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                            <div style={{ marginTop: "0.12rem" }}>
                                                {entry.targetPolity
                                                    ? `Actor: ${entry.actorPolity || "—"} · Target: ${entry.targetPolity}`
                                                    : `Actor: ${entry.actorPolity || "—"}`}
                                            </div>
                                            {entry.reason || entry.terms ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>{entry.reason || entry.terms}</div> : null}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {otherFamilies.map(({ field, ops }) => (
                                <div key={`other-${field}`} data-gm-other-ops={field}>
                                    {subsectionTitle("Other operations", ops.length, field)}
                                    {ops.map((entry, index) => (
                                        <div key={`other-${field}-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{String(entry.op || entry.operation || "operation").toUpperCase()}</strong>
                                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · {eventRef(entry)}</span>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.14rem" }}>
                                                {compactJson(Object.fromEntries(Object.entries(entry).filter(([key]) => !key.startsWith("_"))))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ))}

                            {storylineUpdates.length > 0 && (
                                <div>
                                    {subsectionTitle("Persistent storylines", storylineUpdates.length, "world.storylines")}
                                    {storylineUpdates.map((entry, index) => (
                                        <div key={`storyline-${entry.id}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>
                                                {String(entry.status || "active").toUpperCase()} · {entry.id || "unnamed-storyline"}
                                            </strong>
                                            <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}>
                                                {` · pressure ${Number.isFinite(Number(entry.pressure)) ? Number(entry.pressure) : "—"} · momentum ${Number.isFinite(Number(entry.momentum)) ? Number(entry.momentum) : "—"}`}
                                            </span>
                                            {entry.title ? <div style={{ marginTop: "0.12rem", color: "var(--oh-ui-muted, rgba(255,255,255,0.68))" }}>{entry.title}</div> : null}
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>
                                                Participants: {entry.participants?.join(", ") || "—"} · Events: {entry.eventIndexes?.join(", ") || "—"}
                                                {entry.startedDate ? ` · Started: ${entry.startedDate}` : ""}
                                            </div>
                                            {entry.state ? <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.12rem", lineHeight: 1.35 }}>{entry.state}</div> : null}
                                        </div>
                                    ))}
                                </div>
                            )}

                            {warUpdates.length > 0 && (
                                <div>
                                    {subsectionTitle("Wars", warUpdates.length, "world.wars")}
                                    {warUpdates.map((entry, index) => (
                                        <div key={`war-${entry.id}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{String(entry.op || "update").toUpperCase()} · {entry.id}</strong>
                                            <div style={{ marginTop: "0.12rem" }}>Actors: {entry.actors?.join(", ") || "—"}{entry.opponents?.length ? ` · Opponents: ${entry.opponents.join(", ")}` : ""}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {entry.eventIndexes?.join(", ") || "—"}{entry.note ? ` · ${entry.note}` : ""}</div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {relationUpdates.length > 0 && (
                                <div>
                                    {subsectionTitle("Relations", relationUpdates.length, "world.relations")}
                                    {relationUpdates.map((entry, index) => (
                                        <div key={`relation-${entry.a}-${entry.b}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{entry.a} ↔ {entry.b}</strong> · {entry.score} · {entry.status}
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {entry.eventIndexes?.join(", ") || "—"}{entry.summary ? ` · ${entry.summary}` : ""}</div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {agreementUpdates.length > 0 && (
                                <div>
                                    {subsectionTitle("Agreements", agreementUpdates.length, "world.agreements")}
                                    {agreementUpdates.map((entry, index) => (
                                        <div key={`agreement-${entry.id}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{String(entry.op || "update").toUpperCase()} · {entry.id}</strong> · {entry.type}
                                            <div style={{ marginTop: "0.12rem" }}>Parties: {entry.parties?.join(", ") || "—"}{entry.title ? ` · ${entry.title}` : ""}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {entry.eventIndexes?.join(", ") || "—"}{entry.terms ? ` · ${entry.terms}` : ""}</div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {puppetUpdates.length > 0 && (
                                <div data-gm-puppet-updates="true">
                                    {subsectionTitle("Subordinations", puppetUpdates.length, "world.puppets")}
                                    {puppetUpdates.map((entry, index) => (
                                        <div key={`puppet-${entry.overlord}-${entry.puppet}-${entry.op}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>{String(entry.op || "update").toUpperCase()} · {entry.overlord || "Unknown overlord"} → {entry.puppet || "Unknown puppet"}</strong>
                                            <div style={{ marginTop: "0.12rem" }}>Kind: {entry.kind || "—"} · Secrecy: {entry.secrecy || "—"} · Loyalty: {Number.isFinite(Number(entry.loyalty)) ? Number(entry.loyalty) : "—"}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {entry.eventIndexes?.join(", ") || "—"}{entry.note ? ` · ${entry.note}` : ""}</div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {(eventChats.length > 0 || outreach.length > 0) && (
                                <div>
                                    {subsectionTitle("Diplomatic chats", eventChats.length + outreach.length)}
                                    {eventChats.map((entry, index) => (
                                        <div key={`event-chat-${entry._eventIndex}-${entry._opIndex}-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>EVENT CHAT · {entry.title || "Untitled"}</strong> · speaker {entry.speaker || "unknown"}
                                            <div style={{ marginTop: "0.12rem" }}>Participants: {(entry.countries || []).map((country) => country?.name || country).filter(Boolean).join(", ") || "—"}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>{entry.openingMessage || ""}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>{eventRef(entry)}</div>
                                        </div>
                                    ))}
                                    {outreach.map((entry, index) => (
                                        <div key={`outreach-${index}`} style={exactRowStyle}>
                                            <strong style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.88))" }}>OUTREACH · {entry.title || "Untitled"}</strong> · speaker {entry.speaker || "unknown"}
                                            <div style={{ marginTop: "0.12rem" }}>Participants: {(entry.countries || []).map((country) => country?.name || country).filter(Boolean).join(", ") || "—"}</div>
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>{entry.openingMessage || ""}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={gmBlocked || gmApplied || gmUncertain || gmStale}
                            title={gmApplied ? "This exact transaction has already been applied." : "Apply exactly the validated preview above. No second AI call."}
                            onClick={() => runBusy(async () => {
                                // Native validation of the retained operations is not
                                // proof that every requested change survived. Require
                                // explicit acceptance of any omissions before Apply.
                                if (gmNotes.length > 0 && !window.confirm("Some requested operations were left out of this preview. Apply the partial transaction anyway?")) {
                                    return "Partial transaction not applied.";
                                }
                                const epoch=gmEpoch.current;
                                assertGmResponse(epoch,gmPreview);
                                const result = await applyGameMasterPreview(gmPreview).catch(error=>{if(epoch===gmEpoch.current)setGmApplyResult({uncertain:true});throw error;});
                                if(!result?.applied){if(epoch===gmEpoch.current)setGmApplyResult({uncertain:true});throw new Error("No confirmed GM application receipt was returned.");}
                                if(epoch!==gmEpoch.current)return "GM application finished in the previous campaign. Inspect its audit before retrying.";
                                setGmApplyResult(result);
                                // world.json writes already emit the canonical update consumed by
                                // the map. Do not make the first post-Apply frames compete with a
                                // heavyweight admin-panel refresh; refresh this panel when idle.
                                const refreshLater = () => epoch===gmEpoch.current?Promise.resolve(refresh()).catch((error) => {
                                    console.warn("[GM] deferred admin refresh failed:", error);
                                }):undefined;
                                if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
                                    window.requestIdleCallback(refreshLater, { timeout: 1200 });
                                } else {
                                    setTimeout(refreshLater, 0);
                                }
                                return result?.summary
                                    ? `Applied — ${result.summary}`
                                    : `Applied GM transaction ${result?.transactionId || ""}.`;
                            })}
                            style={{
                                ...primaryButtonStyle,
                                cursor: busy || gmApplied ? "not-allowed" : "pointer",
                                bottom: "0.45rem",
                                boxShadow: "0 -10px 24px rgba(8,12,20,0.88)",
                                marginTop: "0.75rem",
                                opacity: busy || gmApplied ? 0.52 : 1,
                                position: "sticky",
                                width: "100%",
                                zIndex: 4,
                            }}
                        >
                            {busy ? "Applying canonical transaction…" : gmApplied ? "Applied ✓" : "Apply Transaction"}
                        </button>
                        <div style={{ color: gmApplied ? "rgba(134,239,172,0.72)" : "rgba(255,255,255,0.4)", fontSize: "0.64rem", lineHeight: 1.35, marginTop: "0.35rem", textAlign: "center" }}>
                            {gmApplied
                                ? `Applied as ${gmApplyResult.transactionId}. Date and round were not advanced.`
                                : "Apply uses this exact preview, revalidates current canon, writes through native seams, and records a persistent GM audit entry."}
                        </div>
                        <GmApplyReceipt receipt={gmApplyResult}/>
                    </div>
                )}
              </section>
                <div className="ef-gm-status">{statusLine}</div>
            </div>
            </>
        );
    }

    if (tool === "history-document") {
        const data = items;
        const doc = data?.document ?? null;
        const passes = data?.passes ?? [];
        const savedText = data?.seeded ?? doc?.text ?? "";
        const canon = data?.canon ?? [];
        const draft = typeof fields.document === "string" ? fields.document : savedText;
        const dirty = draft !== savedText;
        const draftWords = countWords(draft);
        const confirmingReset = editingId === "reset-history";
        const locked=busy||gmTurnRunning||!data?.context;
        const writeHistory=(reset=false,flatten=false)=>withMapAdminLock(async()=>{
            const epoch=gmEpoch.current,liveGame=await assertMapAdminContext(data.context);
            const saved=await mutateWorldState(async world=>{
                await assertMapAdminContext(data.context);
                if(epoch!==gmEpoch.current)throw new Error("The campaign changed. Reload the inspector.");
                return prepareHistoryEdit(world,data.basis,draft,liveGame,{reset,flatten});
            },{strictRead:true,...data.context.writeOptions});
            if(!saved)throw new Error("The history change was not saved.");
            if(epoch!==gmEpoch.current)return "History change saved in the previous campaign.";
            try{await loadHistoryDocument();}
            catch(error){setItems({loadError:"Reload the inspector before continuing."});throw new Error("History change saved, but the inspector could not be refreshed. "+error.message);}
            if(reset)return "Compression reset. The timeline and standing canon facts are retained.";
            const next=saved.historyDocument;
            return next?"History document saved (revision "+next.revision+", "+countWords(next.text)+" words). The AI reads it from its next call.":"History document cleared. The AI reads the retained pass summaries until the next pass.";
        });
        const saveDocument=()=>{
            const flatten=hasHistoryTiers(doc);
            if(flatten&&!window.confirm(uiString("Saving this manual draft replaces the year and era tiers with one document. Keep the standing facts and pass ledger?")))return;
            if(doc&&!draft.trim()&&!window.confirm(uiString("Clear the history document? The timeline, pass ledger and standing facts are retained.")))return;
            runBusy(()=>writeHistory(false,flatten));
        };
        const reload=()=>{if(dirty&&!window.confirm(uiString("Discard unsaved history edits?")))return;runBusy(async()=>{try{await loadHistoryDocument();return "History inspector reloaded.";}catch(error){setItems({loadError:error.message});throw error;}});};
        if(data?.loadError)return <>{header(meta.title,meta.subtitle)}<div className="oh-cheats-info" role="alert">{data.loadError}<button type="button" disabled={busy} onClick={reload} style={buttonStyle}>Reload inspector</button></div>{statusLine}</>;
        return (
            <>
            {header(meta.title, meta.subtitle)}
            {/* Scrolls on a phone: a sixteen-row document under the notes is
                taller than a phone's panel, which cut off the Save buttons. */}
            <div className="ef-history-workspace" inert={busy||undefined} style={{ display: "flex", flexDirection: "column", minHeight: 0, overflowY:"auto" }}>
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.76rem", marginBottom: "0.5rem" }}>
            Every event stays in the timeline in full. When enough have piled up, a pass folds the older ones into this document — the first pass writes it, every later one rewrites it with the new period added and unimportant older material condensed to stay near {HISTORY_CONSOLIDATION.documentWordBudget} words — and the AI is shown the document in their place, plus the newest {HISTORY_CONSOLIDATION.retainEvents} events one by one.
            </div>
            {data === null && (
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.76rem" }}>Reading the campaign…</div>
            )}
            {data !== null && (
                <div style={{ ...editorFieldStyle, color: "var(--oh-ui-text, rgba(255,255,255,0.72))", fontSize: "0.74rem", lineHeight: 1.45, marginBottom: "0.5rem" }}>
                <div className="ef-history-metrics">{[[data.totalEvents,"Timeline events"],[data.status.eventsSinceLastPass,"Events since last pass"],[passes.length,"Compression passes"],[canon.length,"Standing facts"]].map(([value,label])=><div key={label}><strong>{value}</strong><small>{uiString(label)}</small></div>)}</div>
                <p>{data.status.text}</p>
                <p>{doc?uiString("Document revision")+": "+doc.revision+" · "+uiString("Through date")+": "+(doc.throughDate||uiString("Not recorded")):uiString("No authored history document")}</p>
                {hasHistoryTiers(doc)&&<p>{uiString("Native history tiers")}: {doc.years?.length??0} {uiString("years")} · {doc.eras?.length??0} {uiString("eras")}</p>}
                <p>{uiString("Draft budget")}: {draftWords} / {HISTORY_CONSOLIDATION.documentWordBudget} {uiString("words")} · {data.status.dueNow?uiString("Compression due"):uiString("Compression not due")}</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.45rem" }}>
                {confirmingReset ? (
                    <>
                    <button type="button" className="oh-tap-row" disabled={locked} style={{ ...primaryButtonStyle, padding: "0.3rem 0.6rem" }} onClick={()=>{if(dirty&&!window.confirm(uiString("Discard the draft and reset compression?")))return;runBusy(()=>writeHistory(true));}}>Confirm reset</button>
                    <button type="button" className="oh-tap-row" disabled={busy} style={{ ...buttonStyle, padding: "0.3rem 0.6rem" }} onClick={() => setEditingId(null)}>Keep</button>
                    </>
                ) : (
                    <button
                    type="button"
                    className="oh-tap-row"
                    disabled={locked || (!doc && passes.length === 0)}
                    title="Deletes the document and the pass ledger; every event is shown to the AI in full again until the next pass"
                    style={{ ...buttonStyle, opacity: busy || (!doc && passes.length === 0) ? 0.55 : 1, padding: "0.3rem 0.6rem" }}
                    onClick={() => setEditingId("reset-history")}
                    >
                    Reset compression
                    </button>
                )}
                <button type="button" disabled={busy} onClick={reload} style={buttonStyle}>Reload inspector</button>
                {!doc&&data.passSeed&&<button type="button" disabled={locked} style={buttonStyle} onClick={()=>{if(!dirty||window.confirm(uiString("Replace the draft with the retained pass summaries?")))setFields({document:data.passSeed});}}>Seed from pass summaries</button>}
                </div>
                </div>
            )}
            {data !== null && (
                <>
                <div style={editorSectionLabelStyle}>The document{doc || draft ? ` · ${draftWords} words${dirty ? " · unsaved changes" : ""}` : ""}</div>
                <textarea
                value={draft}
                aria-label="History document draft"
                disabled={locked}
                onChange={(event) => setFields({ document: event.target.value })}
                rows={16}
                placeholder="No history document yet. The first pass writes it — or type one here and save it."
                style={{ ...inputStyle, fontFamily: "inherit", lineHeight: 1.45, resize: "vertical", width: "100%" }}
                />
                <div style={{ display: "flex", gap: "0.3rem", marginTop: "0.4rem" }}>
                <button
                type="button"
                className="oh-tap-row"
                disabled={locked || !dirty}
                style={{ ...primaryButtonStyle, opacity: locked || !dirty ? 0.55 : 1, padding: "0.3rem 0.6rem" }}
                onClick={saveDocument}
                >
                Save document
                </button>
                <button type="button" className="oh-tap-row" disabled={locked || !dirty} style={{ ...buttonStyle, opacity: busy || !dirty ? 0.55 : 1, padding: "0.3rem 0.6rem" }} onClick={() => setFields({ document: savedText })}>Revert</button>
                </div>
                </>
            )}
            <p className="ef-gm-hint">Manual editing does not rewrite the timeline, replay events, or run an AI request. Reset compression removes the document and its pass ledger, not standing canon facts.</p>
            {canon.length > 0 && (
                <details style={{ marginTop: "0.6rem" }}>
                <summary style={{ cursor: "pointer", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", fontSize: "0.74rem", ...(touch ? TOUCH_SUMMARY : null) }}>{canon.length} standing fact{canon.length === 1 ? "" : "s"} the AI is always shown</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", marginTop: "0.4rem", maxHeight: "14rem", overflowY: "auto" }}>
                {canon.map((fact, index) => (
                    <div key={`${fact.date}-${index}`} style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.78))", fontSize: "0.74rem", lineHeight: 1.45 }}>
                    <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}>{fact.date} · {fact.kind} · </span>{fact.text}
                    </div>
                ))}
                </div>
                </details>
            )}
            {passes.length > 0 && (
                <details style={{ marginTop: "0.6rem" }}>
                <summary style={{ cursor: "pointer", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", fontSize: "0.74rem", ...(touch ? TOUCH_SUMMARY : null) }}>{passes.length} pass{passes.length === 1 ? "" : "es"} so far — what each one folded</summary>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", marginTop: "0.4rem", maxHeight: "18rem", overflowY: "auto" }}>
                {passes.map((entry, index) => {
                    const summary = String(entry?.summary ?? "");
                    const metaLine = [
                        `Pass ${index + 1}`,
                        entry?.throughRound ? `through round ${entry.throughRound}` : "",
                        entry?.throughDate ? `to ${entry.throughDate}` : "",
                        entry?.chatIds?.length ? `${entry.chatIds.length} chat${entry.chatIds.length === 1 ? "" : "s"}` : "",
                        entry?.actionIds?.length ? `${entry.actionIds.length} order${entry.actionIds.length === 1 ? "" : "s"}` : "",
                        entry?.source === "fallback" ? "written without the AI" : "",
                    ].filter(Boolean).join(" · ");
                    return (
                        <div key={`${entry?.throughEventId || "pass"}-${index}`} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.6rem" }}>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem", marginBottom: "0.3rem" }}>{metaLine}</div>
                        <div style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.78))", fontSize: "0.74rem", lineHeight: 1.45, maxHeight: "8rem", overflowY: "auto", whiteSpace: "pre-wrap" }}>{summary}</div>
                        </div>
                    );
                })}
                </div>
                </details>
            )}
            {statusLine}
            </div>
            </>
        );
    }

    if (tool === "roll-back-turn") {
        const snapshots = items ?? [];
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.76rem", marginBottom: "0.5rem" }}>
            Restore the game to how it was at the start of an earlier turn. This permanently discards every turn played after the one you pick.
            </div>
            {items === null && (
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.76rem" }}>Loading restore points…</div>
            )}
            {items !== null && snapshots.length === 0 && (
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.76rem" }}>
                No restore points yet — one is captured automatically at the start of each turn. Play a turn, then come back.
                </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", overflowY: "auto" }}>
            {snapshots.map((snap, index) => {
                const confirming = editingId === snap.id;
                const dateLabel = snap.fromDate ? String(snap.fromDate) : "";
                return (
                    <div key={snap.id} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.6rem" }}>
                    <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                    <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "0.82rem", fontWeight: 700 }}>Round {snap.round}{dateLabel ? ` · ${dateLabel}` : ""}</div>
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.68rem" }}>
                    {index === 0 ? "undoes the most recent turn" : `undoes the last ${index + 1} turns`}
                    </div>
                    </div>
                    {confirming ? (
                        <div style={{ display: "flex", flexShrink: 0, gap: "0.3rem" }}>
                        <button
                        type="button"
                        className="oh-tap-row"
                        disabled={busy}
                        style={{ ...primaryButtonStyle, padding: "0.25rem 0.55rem" }}
                        onClick={() => runBusy(async () => {
                            if (isSimulationBusy()) throw new Error("Finish the current turn before restoring a snapshot.");
                            const restored=await rollBackToSnapshot(index,{expectedSnapshotId:snap.id});
                            if (!restored) throw new Error("The selected restore point no longer exists.");
                            const remaining=snapshots.slice(index+1);
                            // Noted in the restored world, so the next skip hears it — along
                            // with any change made in this round before the undone turn,
                            // which it is now hearing for the first time again.
                            await noteGmChange("rollback", `Rolled the world back to the start of round ${snap.round}${dateLabel ? ` (${dateLabel})` : ""}: the ${index === 0 ? "turn" : `${index + 1} turns`} after it never happened.`);
                            setItems(remaining);
                            setEditingId(null);
                            await refresh();
                            return `Rolled back to Round ${snap.round}. The map, date and panels catch up within a few seconds.`;
                        })}
                        >
                        Confirm
                        </button>
                        <button type="button" className="oh-tap-row" style={{ ...buttonStyle, padding: "0.25rem 0.55rem" }} onClick={() => setEditingId(null)}>Cancel</button>
                        </div>
                    ) : (
                        <button type="button" className="oh-tap-row" disabled={busy} style={{ ...buttonStyle, flexShrink: 0, padding: "0.25rem 0.55rem" }} onClick={() => setEditingId(snap.id)}>Roll back</button>
                    )}
                    </div>
                    </div>
                );
            })}
            </div>
            {statusLine}
            </div>
            </>
        );
    }

    if (tool === "your-country") {
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div>
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", fontSize: "0.78rem" }}>
            Currently playing: <strong>{nameOf(game?.country)}</strong>
            </div>
            <label style={labelStyle}>New country</label>
            <PolitySelect polities={polities} value={target} onChange={setTarget} />
            <button
            type="button"
            className="oh-tap-row"
            disabled={busy || !target}
            onClick={() => runBusy(async () => {
                const legacyOwner=game?.playerControl===undefined?game?.country:undefined;
                const confirmed=window.confirm(uiString("Changing countries saves the campaign and returns to the main menu. Finish all drafts first. On the first switch, continue only if you have verified that the current government owns the existing unassigned records."));
                if (!confirmed) return uiString("Country change cancelled.");
                await switchPlayerControl({game,target,eligibleCountries:polities.map(row=>row.code),legacyOwner});
                window.location.reload();
                return uiString("Country changed. Reopen the campaign.");
            })}
            style={{ ...primaryButtonStyle, marginTop: "0.6rem", width: "100%" }}
            >
            Switch country
            </button>
            {statusLine}
            </div>
            </>
        );
    }

    if (tool === "difficulty") {
        const current = normalizeDifficulty(game?.difficulty);
        const currentMeta = DIFFICULTY_LEVELS.find((level) => level.id === current) || DIFFICULTY_LEVELS[2];
        const profileRows = [
            ["Player leniency", currentMeta?.profile?.playerLeniency],
            ["NPC competence", currentMeta?.profile?.npcCompetence],
            ["Consequence pressure", currentMeta?.profile?.consequencePressure],
            ["Diplomatic firmness", currentMeta?.profile?.diplomaticFirmness],
        ];

        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div style={{ overflowY: "auto", paddingRight: "0.12rem" }}>
                <div style={{
                    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.06))",
                    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.21))",
                    borderRadius: 9,
                    color: "var(--oh-ui-text, rgba(255,255,255,0.72))",
                    fontSize: "0.68rem",
                    lineHeight: 1.45,
                    marginBottom: "0.55rem",
                    padding: "0.58rem 0.68rem",
                }}>
                    <strong style={{ color: "#f4f4f5", display: "block", fontSize: "0.72rem", marginBottom: "0.12rem" }}>
                        HOW THINGS GO FOR YOU
                    </strong>
                    Difficulty decides how things tend to go for you. On the easy levels your orders usually succeed and luck breaks your way; on Medium the world is realistic; on the hard levels your orders fall short and luck breaks against you. At every level each outcome has a cause, and what you order is always attempted.
                    <div style={{ marginTop: "0.32rem" }}>
                        On battlefields the level is also a stated handicap. Medium is realistic and fair. Above it the armies fighting you fight harder, advance faster and are reinforced more, hugely so on Impossible. Below it they are the ones held back.
                    </div>
                </div>

                <div style={{ display: "grid", gap: "0.42rem", gridTemplateColumns: "1fr 1fr" }}>
                    {DIFFICULTY_LEVELS.map((level) => {
                        const active = current === level.id;
                        return (
                            <button
                                key={level.id}
                                type="button"
                                disabled={busy}
                                onClick={() => runBusy(async () => {
                                    const nextGame = await readGameData({ force: true });
                                    await writeGameData({ ...nextGame, difficulty: level.id });
                                    await refresh();
                                    return `Difficulty set to ${level.label} ${level.emoji}. Future simulation and diplomatic bargaining use this rigor; GM/admin edits remain exact.`;
                                })}
                                style={{
                                    ...buttonStyle,
                                    alignItems: "flex-start",
                                    background: active ? "rgba(0,0,0,0.42)" : "rgba(255,255,255,0.05)",
                                    border: active ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.10)",
                                    flexDirection: "column",
                                    gap: "0.26rem",
                                    minHeight: "6.1rem",
                                    padding: "0.58rem 0.62rem",
                                    textAlign: "left",
                                }}
                            >
                                <div style={{ alignItems: "center", display: "flex", gap: "0.42rem", width: "100%" }}>
                                    <span style={{ fontSize: "1.15rem", lineHeight: 1 }}>{level.emoji}</span>
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}>
                                            <strong style={{ color: "var(--oh-ui-text, #fff)", fontSize: "0.76rem" }}>{level.label}</strong>
                                            {active && (
                                                <span style={{
                                                    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.1))",
                                                    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.23))",
                                                    borderRadius: 999,
                                                    color: "#f4f4f5",
                                                    fontSize: "0.5rem",
                                                    fontWeight: 900,
                                                    letterSpacing: "0.04em",
                                                    padding: "0.08rem 0.28rem",
                                                }}>ACTIVE</span>
                                            )}
                                        </div>
                                        <div style={{ color: active ? "#e4e4e7" : "rgba(255,255,255,0.48)", fontSize: "0.58rem", marginTop: "0.06rem" }}>
                                            {level.blurb}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.58))", fontSize: "0.59rem", lineHeight: 1.35 }}>
                                    {level.description}
                                </div>
                            </button>
                        );
                    })}
                </div>

                <div style={{ ...editorFieldStyle, marginTop: "0.58rem" }}>
                    <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                        <div>
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.56rem", fontWeight: 900, letterSpacing: "0.08em" }}>CURRENT BEHAVIOR</div>
                            <div style={{ color: "var(--oh-ui-text, #fff)", fontSize: "0.82rem", fontWeight: 800, marginTop: "0.08rem" }}>
                                {currentMeta.emoji} {currentMeta.label}
                            </div>
                        </div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.58rem", textAlign: "right" }}>
                            Applies from the next AI decision
                        </div>
                    </div>

                    <div style={{ display: "grid", gap: "0.34rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.5rem" }}>
                        {profileRows.map(([label, value]) => (
                            <div key={label} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", borderRadius: 7, padding: "0.38rem 0.45rem" }}>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.51rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>{label}</div>
                                <div style={{ color: "var(--oh-ui-text, rgba(255,255,255,0.82))", fontSize: "0.67rem", fontWeight: 700, marginTop: "0.08rem" }}>{value}</div>
                            </div>
                        ))}
                    </div>

                    <div style={{ display: "grid", gap: "0.22rem", marginTop: "0.48rem" }}>
                        {(currentMeta.effects ?? []).map((effect) => (
                            <div key={effect} style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.56))", fontSize: "0.6rem", lineHeight: 1.38 }}>
                                <span style={{ color: "#d4d4d8", marginRight: "0.28rem" }}>◆</span>{effect}
                            </div>
                        ))}
                    </div>
                </div>

                <div style={{
                    border: "1px solid rgba(34,197,94,0.20)",
                    borderRadius: 8,
                    color: "var(--oh-ui-muted, rgba(255,255,255,0.55))",
                    fontSize: "0.58rem",
                    lineHeight: 1.42,
                    marginTop: "0.5rem",
                    padding: "0.48rem 0.58rem",
                }}>
                    <strong style={{ color: "rgba(187,247,208,0.82)" }}>Difficulty-neutral systems:</strong> GM/Cheats edits, canonical Stats arithmetic, geography resolution, territory/control semantics, timeline curation, and unit/territory directors. Difficulty cannot silently rewrite those systems.
                </div>

                {statusLine}
            </div>
            </>
        );
    }

    if (tool === "annex-country" || tool === "annex-regions") {
        const wholeCountry = tool === "annex-country";
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div>
            <label style={labelStyle}>Annex into</label>
            <PolitySelect polities={polities} value={target} onChange={setTarget} placeholder="Pick the new owner…" />
            <button
            type="button"
            className="oh-tap-row"
            disabled={!target}
            onClick={() => {
                const owner = target;
                beginClickMode(
                    wholeCountry
                        ? `Click the country to annex into ${nameOf(owner)}`
                        : `Click regions to hand to ${nameOf(owner)} — Done when finished`,
                    async (props) => {
                        try {
                            const world = await readWorldState({ force: true });
                            const overrides = { ...world.regionOwnershipOverrides };
                            if (wholeCountry) {
                                // Resolve the clicked region's CURRENT owner. On a stock
                                // map a region reassigned via regionOwnershipOverrides still
                                // carries its original GID_0 in the tile, so reading the raw
                                // property annexed the wrong country — consult the override
                                // for this region id first.
                                const clickedId =
                                    props.id != null
                                        ? String(props.id)
                                        : props.GID_1 != null
                                            ? String(props.GID_1)
                                            : "";
                                // Both sides of the comparison below must be in ONE
                                // namespace. `source` came from the click (an owner
                                // name, or a GADM code via the tail) and `effective`
                                // from the catalog (always a code), so a miss here
                                // transfers nothing and reports success.
                                const clickedGid0 = String(props.GID_0 || props.gid0 || "");
                                const source =
                                    (clickedId && overrides[clickedId])
                                    || props.owner
                                    || COUNTRY_NAMES[clickedGid0]
                                    || clickedGid0;
                                if (!source || source === owner) return;
                                const count = await transferWholeCountry(source, owner, game);
                                if (count === 0) {
                                    setStatus(`Failed: no regions of ${nameOf(source)} were found on the map, so nothing was annexed.`, "error");
                                    return;
                                }
                                await noteGmChange("territory", `Annexed the whole of ${nameOf(source)} into ${nameOf(owner)} by hand (${count} regions).`);
                                setStatus(`${nameOf(source)} annexed into ${nameOf(owner)} (${count} regions). The map updates within a few seconds.`);
                            } else {
                                if (!props.GID_1) return;
                                const regionId = String(props.GID_1);
                                const label = String(props.NAME_1 || props.GID_1);
                                const from = regionOwnerNow({ id: regionId, country: props.owner, countryCode: props.GID_0 || props.gid0 }, overrides);
                                if (from !== owner) {
                                    await writeWorldState(annexByHand(world, annexationImpacts(world, [{ id: regionId, name: label, from }], owner), game));
                                    await noteGmChange("territory", "", {
                                        group: `regions→${owner}`,
                                        template: `Moved {items} to ${nameOf(owner)} by hand.`,
                                        item: label,
                                    });
                                }
                                setStatus(`${label} → ${nameOf(owner)}. Keep clicking, or press Done.`);
                            }
                        } catch (error) {
                            setStatus(`Failed: ${error.message}`, "error");
                        }
                    },
                );
            }}
            style={{ ...primaryButtonStyle, marginTop: "0.6rem", width: "100%" }}
            >
            Start clicking the map
            </button>
            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.72rem", marginTop: "0.5rem" }}>
            The map repaints ownership within ~5 seconds of each change.
            </div>
            {statusLine}
            </div>
            </>
        );
    }

    if (tool === "add-country") {
        const createCountry = () => runBusy(async () => {
            // One naming scheme, no codes: the country's NAME is its identifier.
            const code = (fields.name ?? "").trim();
            const colorHex = (fields.color ?? "").trim();
            if (!code) throw new Error("Give the country a name.");
            // A name in use anywhere — an override, a map owner, a stock
            // country on the map — is refused, not merged into (gmPolityNames.js):
            // changing a country is the Country Editor's job.
            const { polities: mapPolities } = await loadPolities();
            const world = await readWorldState({ force: true });
            if (polityNameInUse(world, code, mapPolities)) {
                throw new Error(`${code} already exists. Use the Country Editor to change it.`);
            }
            const nextOverride = {
                code,
                name: code,
                ...(hexToRgb(colorHex) ? { color: colorHex.startsWith("#") ? colorHex : `#${colorHex}` } : null),
            };
            await writeWorldState({
                ...world,
                polityOverrides: { ...world.polityOverrides, [code]: nextOverride },
            });
            const rgb = hexToRgb(colorHex);
            if (rgb) {
                const colors = await readJson(JSON_URLS.colors, { defaultValue: {}, force: true });
                await writeJson(JSON_URLS.colors, { ...colors, [code]: rgb }, { pretty: true });
            }
            await noteGmChange("polity", `Created the polity ${nextOverride.name} by hand; it holds no land until it is given some.`);
            await refresh();
            return `${nextOverride.name} created. Use Annex Country or Annex Regions to give it territory.`;
        });

        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div style={{ overflowY: "auto" }}>
            <label style={labelStyle}>Name</label>
            <input style={inputStyle} value={fields.name ?? ""} onChange={(event) => setFields({ ...fields, name: event.target.value })} placeholder="Atlantis" />
            <label style={labelStyle}>Color (hex)</label>
            <div style={{ alignItems: "center", display: "flex", gap: "0.45rem" }}>
            <input style={{ ...inputStyle, width: "8rem" }} value={fields.color ?? ""} onChange={(event) => setFields({ ...fields, color: event.target.value })} placeholder="#a1a1aa" />
            <ColorPicker
            className="oh-tap"
            value={hexToRgb(fields.color) ? (fields.color.startsWith("#") ? fields.color : `#${fields.color}`) : "#a1a1aa"}
            onChange={nextColor => setFields({ ...fields, color: nextColor })}
            style={{ background: "none", border: "none", cursor: "pointer", height: "2.1rem", padding: 0, width: "2.6rem" }}
            />
            </div>
            <button type="button" className="oh-tap-row" disabled={busy} onClick={createCountry} style={{ ...primaryButtonStyle, marginTop: "0.7rem", width: "100%" }}>
            Create country
            </button>
            {statusLine}
            </div>
            </>
        );
    }

    if (tool === "regions") {
        const regionId = String(fields.id ?? "").trim();
        const controller = String(fields.controller ?? fields.owner ?? "").trim();
        const owner = controller;
        const sovereign = String(fields.sovereign ?? controller).trim();
        const claimants = Array.isArray(fields.claimants) ? fields.claimants : [];
        const isContested = claimants.length > 0;
        const isOccupied = Boolean(controller && sovereign && controller !== sovereign);
        const stateLabel = !controller ? "Unclaimed" : isOccupied ? "Occupied" : isContested ? "Disputed" : "Held";
        const stateTone = isOccupied ? "#fcd34d" : isContested ? "#e4e4e7" : controller ? "#86efac" : "rgba(255,255,255,0.55)";

        const countryNameFromBaseCode = code => COUNTRY_NAMES[String(code ?? "").trim()] || String(code ?? "").trim();
        const reviewCurrent = regionReview && regionReview.draftKey === JSON.stringify(fields);
        const readRegionState = async ({ id, rawProps = null } = {}) => {
            const resolvedId = String(id ?? rawProps?.GID_1 ?? rawProps?.id ?? "").trim();
            if (!resolvedId) throw new Error("That map click did not resolve to a region id.");
            const context = await captureMapAdminContext();
            const [world, catalog] = await Promise.all([readWorldState({ force: true, strict: true }), loadRegionCatalog()]);
            const view = mapAdminRegion(world, catalog, resolvedId);
            const geojson = view.custom ? await readJson(JSON_URLS.regionsGeojson, { force: true }).catch(() => null) : null;
            const matches = regionGeometryMatches(geojson, resolvedId);
            const feature = matches.length === 1 ? matches[0] : null;
            const displayName = regionGeometryName(feature) || view.name;
            await assertMapAdminContext(context);
            setRegionReview(null);
            setFields({
                ...view, name: displayName, renameName: displayName, recordedGeometryName: regionGeometryName(feature),
                context, regionKey: mapAdminRegionKey(view), owner: view.controller,
                groupRegistry: normalizeGroups(world.groups), groupTarget: "", canRename: Boolean(feature),
                controllerTarget: view.controller, sovereignTarget: view.sovereign, claimantTarget: "",
            });
        };
        const applyReviewedTerritory = async pending => withMapAdminLock(async () => {
            let accepted = false;
            try {
                const liveGame = await assertMapAdminContext(pending.context);
                const catalog = await loadRegionCatalog();
                const saved = await mutateWorldState(async world => {
                    await assertMapAdminContext(pending.context);
                    const plan = prepareRegionImpact({ world, catalog, id: pending.id, impacts: pending.impacts, game: liveGame, eventId: pending.eventId, expectedKey: pending.beforeKey });
                    if (mapAdminRegionKey(plan.after) !== pending.afterKey) throw new Error("The native region result changed after review. Review again.");
                    await assertMapAdminContext(pending.context);
                    return recordGmChange(plan.world, { kind:"territory", summary: pending.summary, round:liveGame.round, date:liveGame.gameDate });
                }, { strictRead:true, ...pending.context.writeOptions });
                if (!saved) throw new Error("The regional edit was not saved.");
                accepted = true;
                await assertMapAdminContext(pending.context);
                await refresh();
                await readRegionState({ id:pending.id });
                return pending.message;
            } catch (error) {
                if (accepted) { setFields({}); throw new Error("The regional edit was saved, but refreshing the inspector failed. Pick the region again. " + error.message); }
                throw error;
            } finally { setRegionReview(null); }
        });
        // Preparing a review never writes the world or sends a model request.
        const applyTerritoryImpacts = async (impacts, message) => {
            setRegionReview(null);
            if (isSimulationBusy()) throw new Error("Finish the current turn before editing the map.");
            const liveGame = await assertMapAdminContext(fields.context);
            const [world, catalog] = await Promise.all([readWorldState({ force:true, strict:true }), loadRegionCatalog()]);
            const eventId = "admin-region-" + Date.now().toString(36);
            const plan = prepareRegionImpact({ world, catalog, id:regionId, impacts, game:liveGame, eventId, expectedKey:fields.regionKey });
            await assertMapAdminContext(fields.context);
            const pending = { id:regionId, context:fields.context, impacts, eventId, draftKey:JSON.stringify(fields),
                before:plan.before, after:plan.after, beforeKey:mapAdminRegionKey(plan.before), afterKey:mapAdminRegionKey(plan.after),
                message, summary:"Edited " + (fields.name || regionId) + " by hand: " + message };
            if (!PRIVATE_BUILD) return applyReviewedTerritory(pending);
            setRegionReview(pending);
            return "Regional review ready. Nothing has been written.";
        };
        const infoRow = (label, value, tone = "rgba(255,255,255,0.86)") => (
            <div style={{ display: "grid", gap: "0.45rem", gridTemplateColumns: "7.4rem minmax(0, 1fr)", alignItems: "start" }}>
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.66rem", fontWeight: 750, textTransform: "uppercase" }}>{label}</div>
                <div style={{ color: tone, fontSize: "0.76rem", fontWeight: 650, minWidth: 0, overflowWrap: "anywhere" }}>{value || "—"}</div>
            </div>
        );

        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div inert={busy || undefined} aria-busy={busy} style={{ overflowY: "auto", paddingRight: "0.08rem" }}>
                <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.17))", borderRadius: 10, color: "#e4e4e7", fontSize: "0.68rem", lineHeight: 1.45, padding: "0.55rem 0.65rem" }}>
                    <strong style={{ color: "#f4f4f5" }}>Canonical now · evolvable later.</strong> Region edits change the present territorial state only. Future wars, treaties and simulated events remain free to move it again.
                </div>

                <button
                    type="button"
                    className="oh-tap-row"
                    disabled={busy}
                    onClick={() => beginClickMode("Click a region on the map to inspect it", async (props) => {
                        try {
                            setStatus("");
                            await readRegionState({ rawProps: props });
                        } catch (error) {
                            setRegionReview(null); setFields({});
                            setStatus(`Failed: ${error.message}`, "error");
                        } finally {
                            endClickMode();
                        }
                    })}
                    style={{ ...primaryButtonStyle, marginTop: "0.55rem", width: "100%" }}
                >
                    {regionId ? "Pick another region on map →" : "Pick a region on map →"}
                </button>

                {regionId && (
                    <>
                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem", padding: "0.58rem 0.65rem" }}>
                        <div style={{ alignItems: "flex-start", display: "flex", gap: "0.65rem", justifyContent: "space-between" }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ color: "var(--oh-ui-text, #fff)", fontSize: "0.92rem", fontWeight: 850, overflowWrap: "anywhere" }}>{fields.name || regionId}</div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", marginTop: "0.12rem" }}>{regionId}</div>
                            </div>
                            <span style={{ background: `${stateTone}18`, border: `1px solid ${stateTone}55`, borderRadius: 999, color: stateTone, flexShrink: 0, fontSize: "0.6rem", fontWeight: 800, letterSpacing: "0.04em", padding: "0.22rem 0.5rem", textTransform: "uppercase" }}>
                                {stateLabel}
                            </span>
                        </div>
                        <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", display: "grid", gap: "0.38rem", marginTop: "0.52rem", paddingTop: "0.52rem" }}>
                            {infoRow("Base geography", fields.baseGeography || countryNameFromBaseCode(fields.baseGid0))}
                            {infoRow("Seed political owner", fields.baseOwner ? nameOf(fields.baseOwner) : "Unclaimed")}
                            {fields.baseGid0 && infoRow("Base GID₀", fields.baseGid0, "rgba(255,255,255,0.58)")}
                            {infoRow("Controller", nameOf(controller), isOccupied ? "#fcd34d" : "#d1fae5")}
                            {infoRow("Sovereign", nameOf(sovereign), isOccupied ? "#fde68a" : "rgba(255,255,255,0.86)")}
                            {infoRow("Claimants", claimants.length ? claimants.map(nameOf).join(", ") : "None", claimants.length ? "#f4f4f5" : "rgba(255,255,255,0.55)")}
                            {infoRow("Group control", fields.group || "None")}
                        </div>
                    </div>

                    {PRIVATE_BUILD && reviewCurrent && <section className="ef-country-review" data-ef-region-review="" aria-label="Review regional changes">
                        <h3>Review regional changes</h3>
                        <p data-no-translate="">{fields.name} / {regionId} / {regionReview.context.writeOptions.expectedActor.gameDate}</p>
                        <p>Native territorial preview. Other territorial component or accounting effects are governed by the engine. Nothing has been written.</p>
                        <div className="ef-country-review-grid"><strong>Field</strong><strong>Current value</strong><strong>Proposed value</strong>
                            {[["Controller","controller"],["Sovereign","sovereign"],["Claimants","claimants"],["Group control","group"]].map(([label,key])=>{
                                const display = value => Array.isArray(value) ? value.map(nameOf).join(", ") : key === "group" ? value : value ? nameOf(value) : "";
                                return <React.Fragment key={key}><div>{uiString(label)}</div><pre data-no-translate="">{display(regionReview.before[key]) || uiString("None")}</pre><pre data-no-translate="">{display(regionReview.after[key]) || uiString("None")}</pre></React.Fragment>;
                            })}
                        </div>
                        <div style={{display:"flex",gap:8}}><button type="button" disabled={busy} style={buttonStyle} onClick={()=>setRegionReview(null)}>Cancel review</button>
                        <button type="button" disabled={busy} style={{...primaryButtonStyle,flex:1}} onClick={()=>runBusy(()=>applyReviewedTerritory(regionReview))}>Apply reviewed region change</button></div>
                    </section>}
                    {PRIVATE_BUILD && regionReview && !reviewCurrent && <p role="status">Draft changed. Review again before applying.</p>}
                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>De-facto control</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Changes who physically administers the region. This uses the same canonical control semantics as occupation/liberation: legal sovereignty stays put and displaced parties may remain claimants.
                        </div>
                        <PolitySelect polities={polities} value={fields.controllerTarget ?? controller} onChange={(value) => setFields({ ...fields, controllerTarget: value })} placeholder="Unclaimed / no controller" />
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={busy || !fields.controllerTarget || fields.controllerTarget === controller}
                            onClick={() => runBusy(() => applyTerritoryImpacts({
                                regionControlOps: [{
                                    op: "control",
                                    regionId,
                                    regionName: fields.name || "",
                                    fromCode: controller,
                                    toCode: fields.controllerTarget,
                                    note: "Authoritative Region Inspector control edit",
                                }],
                            }, `Controller → ${nameOf(fields.controllerTarget)}.`))}
                            style={{ ...primaryButtonStyle, marginTop: "0.45rem", width: "100%" }}
                        >
                            {PRIVATE_BUILD ? "Review controller change" : "Apply controller change"}
                        </button>
                        {isOccupied && (
                            <button
                                type="button"
                                className="oh-tap-row"
                                disabled={busy || !sovereign}
                                onClick={() => runBusy(() => applyTerritoryImpacts({
                                    regionControlOps: [
                                        {
                                            op: "control",
                                            regionId,
                                            regionName: fields.name || "",
                                            fromCode: controller,
                                            toCode: sovereign,
                                            note: "Region Inspector restores legal sovereign control",
                                        },
                                        {
                                            op: "clear_contest",
                                            regionId,
                                            regionName: fields.name || "",
                                            fromCode: sovereign,
                                            claimantCode: controller,
                                            clearAll: false,
                                            note: "Remove displaced foreign controller after restoration",
                                        },
                                    ],
                                }, `Control restored to sovereign ${nameOf(sovereign)}.`))}
                                style={{ ...buttonStyle, marginTop: "0.4rem", width: "100%" }}
                            >
                                {PRIVATE_BUILD ? "Review sovereign restoration" : "Restore sovereign control"}
                            </button>
                        )}
                    </div>

                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Legal sovereignty</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Formal title only. A legal transfer also moves administration when the old sovereign still controls the ground; a genuine third-party occupier is preserved.
                        </div>
                        <PolitySelect polities={polities} value={fields.sovereignTarget ?? sovereign} onChange={(value) => setFields({ ...fields, sovereignTarget: value })} placeholder="Pick legal sovereign…" />
                        <button
                            type="button"
                            className="oh-tap-row"
                            disabled={busy || !fields.sovereignTarget || fields.sovereignTarget === sovereign}
                            onClick={() => runBusy(() => applyTerritoryImpacts({
                                regionTransfers: [{
                                    regionId,
                                    regionName: fields.name || "",
                                    fromCode: sovereign,
                                    toCode: fields.sovereignTarget,
                                    note: "Authoritative Region Inspector sovereignty transfer",
                                }],
                            }, `Legal sovereignty → ${nameOf(fields.sovereignTarget)}.`))}
                            style={{ ...primaryButtonStyle, marginTop: "0.45rem", width: "100%" }}
                        >
                            {PRIVATE_BUILD ? "Review sovereignty transfer" : "Transfer legal sovereignty"}
                        </button>
                    </div>


                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Claims & disputed state</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            A claim marks the region disputed — striped in the claimant's colour — without moving the border. The legal sovereign's occupation stripe is retained when other claims are withdrawn.
                        </div>
                        {claimants.length ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.32rem" }}>
                                {claimants.map((claimant) => (
                                    <div key={claimant} style={{ alignItems: "center", background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", borderRadius: 8, display: "flex", gap: "0.5rem", justifyContent: "space-between", padding: "0.38rem 0.5rem" }}>
                                        <span style={{ color: "#f4f4f5", fontSize: "0.73rem", fontWeight: 700, minWidth: 0, overflowWrap: "anywhere" }}>{nameOf(claimant)}</span>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={busy || (isOccupied && claimant===sovereign)}
                                            onClick={() => runBusy(() => applyTerritoryImpacts({
                                                regionClaims: [{
                                                    regionId,
                                                    regionName: fields.name || "",
                                                    claimantCode: claimant,
                                                    drop: true,
                                                    note: "Region Inspector withdraws a claim",
                                                }],
                                            }, `${nameOf(claimant)}'s claim withdrawn.`))}
                                            style={{ ...buttonStyle, flexShrink: 0, fontSize: "0.66rem", padding: "0.24rem 0.42rem" }}
                                        >
                                            {isOccupied && claimant===sovereign ? "Legal sovereign" : PRIVATE_BUILD ? "Review withdrawal" : "Withdraw"}
                                        </button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>No active claimants.</div>
                        )}

                        <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.5rem" }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <PolitySelect polities={polities} value={fields.claimantTarget ?? ""} onChange={(value) => setFields({ ...fields, claimantTarget: value })} placeholder="Add a claimant…" />
                            </div>
                            <button
                                type="button"
                                className="oh-tap-row"
                                disabled={busy || !fields.claimantTarget || fields.claimantTarget === owner || claimants.includes(fields.claimantTarget)}
                                onClick={() => runBusy(() => applyTerritoryImpacts({
                                    regionClaims: [{
                                        regionId,
                                        regionName: fields.name || "",
                                        claimantCode: fields.claimantTarget,
                                        note: "Region Inspector asserts a claim",
                                    }],
                                }, `${nameOf(fields.claimantTarget)} now claims the region.`))}
                                style={{ ...primaryButtonStyle, flexShrink: 0, padding: "0.5rem 0.7rem" }}
                            >
                                {PRIVATE_BUILD ? "Review claim" : "Add"}
                            </button>
                        </div>

                        {claimants.some(claimant=>!isOccupied || claimant!==sovereign) && (
                            <button
                                type="button"
                                className="oh-tap-row"
                                disabled={busy}
                                onClick={() => runBusy(() => applyTerritoryImpacts({
                                    regionClaims: [{regionId,regionName:fields.name||"",drop:true,allClaimants:true,note:"Region Inspector clears all claims"}],
                                }, "All other claims withdrawn; legal sovereignty is unchanged."))}
                                style={{ ...buttonStyle, marginTop: "0.42rem", width: "100%" }}
                            >
                                {PRIVATE_BUILD ? "Review all claim withdrawals" : "Withdraw all claims"}
                            </button>
                        )}
                    </div>

                    {groupsOn && (
                    <div style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Group control</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            A group controls the region without owning it: the border stays where it is, and the group's area is outlined and tinted in its colour. Groups are made in the Groups tool.
                        </div>
                        {fields.group ? (
                            <div style={{ alignItems: "center", background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))", borderRadius: 8, display: "flex", gap: "0.5rem", justifyContent: "space-between", padding: "0.38rem 0.5rem" }}>
                                <span style={{ alignItems: "center", display: "flex", gap: "0.4rem", minWidth: 0 }}>
                                    <span aria-hidden="true" style={{ background: fields.groupRegistry?.[fields.group]?.color, borderRadius: 3, flexShrink: 0, height: "0.75rem", width: "0.75rem" }} />
                                    <span style={{ color: "#f4f4f5", fontSize: "0.73rem", fontWeight: 700, overflowWrap: "anywhere" }}>{fields.group}</span>
                                </span>
                                <button
                                    type="button"
                                    className="oh-tap-row"
                                    disabled={busy}
                                    onClick={() => runBusy(() => applyTerritoryImpacts({
                                        groupOps: [{ op: "release", name: fields.group, regionIds: [regionId], note: "Region Inspector ends a group's control" }],
                                    }, `${fields.group} no longer controls the region.`))}
                                    style={{ ...buttonStyle, flexShrink: 0, fontSize: "0.66rem", padding: "0.24rem 0.42rem" }}
                                >
                                    {PRIVATE_BUILD ? "Review release" : "Release"}
                                </button>
                            </div>
                        ) : (
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.7rem" }}>No group controls this region.</div>
                        )}
                        {Object.keys(fields.groupRegistry ?? {}).length > 0 && (
                            <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.5rem" }}>
                                <select
                                    style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                                    value={fields.groupTarget ?? ""}
                                    onChange={(event) => setFields({ ...fields, groupTarget: event.target.value })}
                                >
                                    <option value="">Put under a group…</option>
                                    {Object.keys(fields.groupRegistry ?? {}).map((name) => (
                                        <option key={name} value={name}>{name}</option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    className="oh-tap-row"
                                    disabled={busy || !fields.groupTarget || fields.groupTarget === fields.group}
                                    onClick={() => runBusy(() => applyTerritoryImpacts({
                                        groupOps: [{ op: "take", name: fields.groupTarget, regionIds: [regionId], note: "Region Inspector sets a group's control" }],
                                    }, `${fields.groupTarget} now controls the region.`))}
                                    style={{ ...primaryButtonStyle, flexShrink: 0, padding: "0.5rem 0.7rem" }}
                                >
                                    {PRIVATE_BUILD ? "Review group control" : "Set"}
                                </button>
                            </div>
                        )}
                    </div>
                    )}

                    <details style={{ ...editorFieldStyle, marginTop: "0.55rem", padding: "0.5rem 0.6rem" }}>
                        <summary style={{ cursor: "pointer", fontSize: "0.69rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>Advanced · region identity</summary>
                        <div style={{ marginTop: "0.5rem" }}>
                            <label style={labelStyle}>Region name</label>
                            <input
                                style={inputStyle}
                                value={fields.renameName ?? ""}
                                disabled={!fields.canRename || busy}
                                onChange={(event) => setFields({ ...fields, renameName: event.target.value })}
                            />
                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                                {fields.canRename
                                    ? "This scenario has editable custom region geometry. Renaming preserves the stable region ID."
                                    : "Stock-map region names come from immutable map tiles, so this name is read-only here."}
                            </div>
                            {fields.canRename && (
                                <button
                                    type="button"
                                    className="oh-tap-row"
                                    disabled={busy || !String(fields.renameName ?? "").trim() || fields.renameName.trim() === fields.name}
                                    onClick={() => runBusy(() => withMapAdminLock(async () => {
                                        const liveGame = await assertMapAdminContext(fields.context);
                                        const url = JSON_URLS.regionsGeojson;
                                        const geojson = await readJson(url, { force: true });
                                        const matches = regionGeometryMatches(geojson, regionId);
                                        if (matches.length !== 1 || regionGeometryName(matches[0]) !== fields.recordedGeometryName) throw new Error("The editable region geometry changed; pick the region again.");
                                        const feature = matches[0], formerName = regionGeometryName(feature), nextName = String(fields.renameName).trim();
                                        feature.properties = { ...(feature.properties ?? {}), name:nextName };
                                        await assertMapAdminContext(fields.context);
                                        if (url !== JSON_URLS.regionsGeojson) throw new Error("The campaign changed. Reload the inspector.");
                                        await writeJson(JSON_URLS.regionsGeojson, geojson, { pretty:true });
                                        try {
                                            await assertMapAdminContext(fields.context);
                                            await mutateWorldState(world=>recordGmChange(world,{kind:"territory",summary:"Renamed the region " + (formerName || regionId) + " to " + nextName + " by hand; it is the same place.",round:liveGame.round,date:liveGame.gameDate}),{strictRead:true,...fields.context.writeOptions});
                                            await readRegionState({ id:regionId });
                                        } catch (error) { setRegionReview(null); setFields({}); throw new Error("The region name was saved, but a separate follow-up failed. Reload the inspector. " + error.message); }
                                        return "Region name updated: " + nextName;
                                    }))}
                                    style={{ ...primaryButtonStyle, marginTop: "0.45rem", width: "100%" }}
                                >
                                    Save region name
                                </button>
                            )}
                            <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.45, marginTop: "0.5rem", paddingTop: "0.45rem" }}>
                                Region ID: <code>{regionId}</code><br />
                                Base geography: {fields.baseGeography || countryNameFromBaseCode(fields.baseGid0) || "unknown"}
                                {fields.baseGid0 ? <> · GID₀ <code>{fields.baseGid0}</code></> : null}
                            </div>
                        </div>
                    </details>
                    </>
                )}

                {!regionId && (
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.55rem" }}>
                        Pick any map region to inspect who holds it, who claims it, and its geographic provenance.
                    </div>
                )}
                {statusLine}
            </div>
            </>
        );
    }

    if (tool === "edit-feature") {
        const data = items && !Array.isArray(items)
            ? items
            : { customCities: false, markers: [], cities: [] };
        const markers = data.markers ?? [];
        const cities = data.cities ?? [];
        const q = search.trim().toLowerCase();
        const defaultTab = markers.length || !data.customCities ? "runtime" : "cities";
        const activeTab = fields.featureTab || defaultTab;
        const kindLabel = (kind) => MAP_FEATURE_KINDS.find((entry) => entry.id === String(kind ?? "").toLowerCase())?.label
            || String(kind || "landmark").replace(/\b\w/g, (letter) => letter.toUpperCase());
        const choiceButton = (active) => ({
            ...buttonStyle,
            background: active ? "rgba(0,0,0,0.48)" : "rgba(255,255,255,0.05)",
            border: active ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.1)",
            color: active ? "#f4f4f5" : "rgba(255,255,255,0.72)",
            fontSize: "0.68rem",
            padding: "0.38rem 0.45rem",
        });
        const discardDraft = () => !editingId || JSON.stringify(fields)===JSON.stringify(featureBaseline) || window.confirm(uiString("Discard unsaved feature edits?"));
        const clearSelection = featureTab => {setEditingId(null);setFeatureRecord(null);setFeatureBaseline(null);setFields({featureTab});};
        const selectRecord = (record,key,form) => {
            if (busy || !discardDraft()) return;
            if (editingId===key) {clearSelection(form.featureTab);return;}
            try {
                if (form.featureTab==="runtime") assertMapAdminMarker(markers,record);
                else resolveScenarioCity(cities,citySelection(record.feature));
                setEditingId(key);setFeatureRecord(record);setFeatureBaseline(form);setFields(form);
            } catch(error) {setStatus("Failed: " + error.message,"error");}
        };
        const setFeatureTab = featureTab => {
            if (!discardDraft()) return;
            clearSelection(featureTab);setSearch("");setFeatureFamily("");setFeatureStatus("");setCityTierFilter("");
        };
        const filteredMarkers = markers.filter(marker => (!featureFamily || getMarkerPresentation(marker).family===featureFamily) && (!featureStatus || marker.status===featureStatus) && (!q || [marker.name,marker.id,marker.kind,nameOf(marker.ownerCode),marker.ownerCode,marker.status,marker.note,...(marker.aliases ?? [])].some(value=>String(value??"").toLowerCase().includes(q))));
        const filteredCities = cities.map((feature,index)=>({feature,index})).filter(({feature}) => (!cityTierFilter || String(cityProminenceTier(feature))===cityTierFilter) && (!q || [feature?.id,feature?.properties?.id,feature?.properties?.city,feature?.properties?.name].some(value=>String(value??"").toLowerCase().includes(q))));
        const markerRows=filteredMarkers.slice(0,80),cityRows=filteredCities.slice(0,80);

        // How the map draws it: its type's family, or the one picked for a type
        // of the player's own (mapFeatureKinds.js), never a family left over
        // from before its type changed.
        const formFamily = marker => {
            const original=MAP_FEATURE_KINDS.some(entry=>entry.id===marker.kind)?marker.kind:"other";
            const choice=fields.kind ?? original;
            if (choice===original && (choice!=="other" || (String(fields.customKind??"").trim()===marker.kind && String(fields.family??"")===String(marker.family??"")))) return marker.family;
            return gmFeatureFamily(choice,fields.family ?? marker.family) || "landmark";
        };
        const markerFromForm = (marker, coords = null) => ({
            ...marker,
            id: marker.id,
            name: String(fields.name ?? marker.name ?? "").trim(),
            kind: ((fields.kind === "other" ? String(fields.customKind ?? "").trim() : String(fields.kind ?? marker.kind ?? "landmark").trim()) || "landmark").toLowerCase(),
            family: formFamily(marker),
            ownerCode: String(fields.ownerCode ?? marker.ownerCode ?? "").trim(),
            lng: Number(coords?.lng ?? fields.lng ?? marker.lng),
            lat: Number(coords?.lat ?? fields.lat ?? marker.lat),
            note: String(fields.note ?? marker.note ?? "").trim(),
            status: MARKER_STATUSES.includes(String(fields.status ?? marker.status ?? "active").trim().toLowerCase())
                ? String(fields.status ?? marker.status ?? "active").trim().toLowerCase()
                : "active",
            foundedAt: String(fields.foundedAt ?? marker.foundedAt ?? "").trim(),
            createdAt: marker.createdAt,
        });

        const saveMarker = async (marker, coords = null) => {
            const nextMarker = markerFromForm(marker, coords);
            if (!nextMarker.name) throw new Error("Give the feature a name.");
            if (markerNameReserved(markers,nextMarker.name,marker.id)) {
                throw new Error(`Another runtime feature is already named “${nextMarker.name}”. Use a unique name so stable marker identities never become ambiguous.`);
            }
            mapAdminCoordinates(coords?.lng ?? fields.lng ?? marker.lng,coords?.lat ?? fields.lat ?? marker.lat);
            if (fields.kind === "other" && !String(fields.customKind ?? "").trim()) throw new Error("Give the custom feature type a name.");
            if (nextMarker.foundedAt && !isGameDate(nextMarker.foundedAt) && nextMarker.foundedAt !== marker.foundedAt) throw new Error("Enter a valid established date.");
            const markerOps = [];
            if (String(nextMarker.name).trim() !== String(marker.name || "").trim()) {
                markerOps.push({
                    op: "rename",
                    markerId: marker.id,
                    name: marker.name,
                    newName: nextMarker.name,
                    note: "Map Feature Editor rename",
                });
            }
            const changes={};
            for (const key of ["kind","ownerCode","status","lng","lat","note","foundedAt"]) if(nextMarker[key]!==marker[key]) changes[key]=nextMarker[key];
            if (nextMarker.family!==marker.family || nextMarker.kind!==marker.kind) changes.family=nextMarker.family || "landmark";
            if (Object.hasOwn(changes,"lng") || Object.hasOwn(changes,"lat")) {changes.lng=nextMarker.lng;changes.lat=nextMarker.lat;}
            if (Object.keys(changes).length) markerOps.push({op:"update",markerId:marker.id,name:nextMarker.name,...changes});
            if (!markerOps.length) throw new Error("No writable changes were found.");
            const refreshed = await applyAdminMarkerOps(markerOps);
            return (refreshed?.markers ?? []).find((entry) => entry.id === marker.id) || nextMarker;
        };

        const editCity = async (feature, coords = null) => {
            const selection=citySelection(feature);
            const loadedPopulation=fields.loadedPopulation;
            const placement=coords?mapAdminCoordinates(coords.lng,coords.lat,{allowOrigin:true}):null;
            return saveScenarioCities((collection,world,liveGame)=>{
                const plan=prepareScenarioCityEdit({collection,world,selection,fields,coords:placement,date:liveGame.gameDate,loadedPopulation});
                return {...plan,populationFeature:feature,summary:"Edited the scenario city " + plan.name + " by hand."};
            });
        };

        const renderMarkerEditor = marker => (
            <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", marginTop: "0.5rem", paddingTop: "0.5rem" }}>
                                    <label style={{ ...labelStyle, marginTop: 0 }}>Name</label>
                                    <input style={inputStyle} value={fields.name ?? ""} onChange={(event) => setFields({ ...fields, name: event.target.value })} />

                                    <label style={labelStyle}>Feature type</label>
                                    {/* Two across on a phone, where a third of the card could
                                        not hold "Research facility" or "Industrial plant". */}
                                    <div style={{ display: "grid", gap: "0.28rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))" }}>
                                    {MAP_FEATURE_KINDS.map((kind) => (
                                        <button key={kind.id} type="button" className="oh-tap-row" onClick={() => setFields({ ...fields, kind: kind.id })} style={choiceButton(fields.kind === kind.id)}>
                                            {kind.icon} {kind.label}
                                        </button>
                                    ))}
                                    </div>
                                    {fields.kind === "other" && (
                                        <input style={{ ...inputStyle, marginTop: "0.38rem" }} value={fields.customKind ?? ""} onChange={(event) => setFields({ ...fields, customKind: event.target.value })} placeholder="Custom type, e.g. observatory" />
                                    )}
                                    {fields.kind === "other" && (
                                        <>
                                        <label style={labelStyle}>Drawn as</label>
                                        <select value={fields.family || "landmark"} onChange={(event) => setFields({ ...fields, family: event.target.value })} style={inputStyle}>
                                            {GM_MAP_FEATURE_FAMILIES.map((family) => (
                                                <option key={family.id} value={family.id}>{family.icon} {family.label}</option>
                                            ))}
                                        </select>
                                        </>
                                    )}

                                    <label style={labelStyle}>Associated country (optional)</label>
                                    <PolitySelect polities={polities} value={fields.ownerCode ?? ""} onChange={(value) => setFields({ ...fields, ownerCode: value })} placeholder="Neutral / no associated country" />

                                    <label style={labelStyle}>Lifecycle status</label>
                                    <select
                                        value={fields.status || "active"}
                                        onChange={(event) => setFields({ ...fields, status: event.target.value })}
                                        style={{ ...inputStyle, colorScheme: "dark", cursor: "pointer" }}
                                    >
                                        {MARKER_STATUSES.map((markerStatus) => (
                                            <option key={markerStatus} value={markerStatus} style={{ background: "#18181b", color: "var(--oh-ui-text, #fff)" }}>
                                                {mapFeatureStatusMeta(markerStatus).label}
                                            </option>
                                        ))}
                                    </select>

                                    <label style={labelStyle}>Note (optional)</label>
                                    <textarea style={{ ...inputStyle, minHeight: "4.2rem", resize: "vertical" }} value={fields.note ?? ""} onChange={(event) => setFields({ ...fields, note: event.target.value })} />

                                    <label style={labelStyle}>Founded / established date (optional)</label>
                                    <input style={inputStyle} value={fields.foundedAt ?? ""} onChange={(event) => setFields({ ...fields, foundedAt: event.target.value })} placeholder={game?.gameDate || "YYYY-MM-DD"} />

                                    <div style={{ display: "grid", gap: "0.38rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.55rem" }}>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={busy}
                                            onClick={() => {
                                                beginClickMode(`Click the new map position for “${marker.name}”`, async (props) => {
                                                    try {
                                                        if (!props?.lngLat) throw new Error("That click did not contain map coordinates.");
                                                        await assertMapAdminContext(data.context);
                                                        const coords=mapAdminCoordinates(props.lngLat.lng,props.lngLat.lat);
                                                        setFields(current=>({...current,lng:String(coords.lng),lat:String(coords.lat)}));
                                                        endClickMode();
                                                        setStatus("Map position selected. Save to apply the placement.");
                                                    } catch (error) {
                                                        endClickMode();
                                                        setStatus(`Failed: ${error.message}`, "error");
                                                    }
                                                });
                                            }}
                                            style={buttonStyle}
                                        >
                                            Place on map →
                                        </button>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={busy}
                                            onClick={() => runBusy(async () => {
                                                const saved = await saveMarker(marker);
                                                setEditingId(null);
                                                setFields({ featureTab: "runtime" });
                                                return `${saved.name} saved.`;
                                            })}
                                            style={primaryButtonStyle}
                                        >
                                            Save feature
                                        </button>
                                    </div>

                                    <details style={{ marginTop: "0.45rem" }}>
                                        <summary style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", cursor: "pointer", fontSize: "0.64rem", ...(touch ? TOUCH_SUMMARY : null) }}>Manual coordinates · advanced</summary>
                                        <div style={{ display: "grid", gap: "0.38rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.38rem" }}>
                                            <input style={inputStyle} value={fields.lng ?? ""} onChange={(event) => setFields({ ...fields, lng: event.target.value })} placeholder="Longitude" />
                                            <input style={inputStyle} value={fields.lat ?? ""} onChange={(event) => setFields({ ...fields, lat: event.target.value })} placeholder="Latitude" />
                                        </div>
                                    </details>
                                </div>
        );
        const renderCityEditor = ({feature,index}) => {
            const props=feature.properties ?? {},coords=feature.geometry?.coordinates ?? [];
            return (
                <div style={{ borderTop: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", marginTop: "0.5rem", paddingTop: "0.5rem" }}>
                                    <label style={{ ...labelStyle, marginTop: 0 }}>Name</label>
                                    <input style={inputStyle} value={fields.name ?? ""} onChange={(event) => setFields({ ...fields, name: event.target.value })} />

                                    <label style={labelStyle}>Prominence</label>
                                    <div style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))" }}>
                                    {CITY_PROMINENCE.map((entry) => (
                                        <button key={entry.tier} type="button" className="oh-tap-row" onClick={() => setFields({ ...fields, tier: String(entry.tier) })} style={choiceButton(Number(fields.tier) === entry.tier)}>
                                            {entry.label}
                                        </button>
                                    ))}
                                    </div>

                                    <label style={labelStyle}>Population</label>
                                    <p className="ef-feature-hint">{fields.loadedPopulation?.source==="live"?"Live population override":fields.loadedPopulation?.source==="series"?"Historical series at the campaign date; edits set a live override.":"Authored population"}</p>
                                    <input type="number" min="0" step="1000" style={inputStyle} value={fields.population ?? ""} onChange={(event) => setFields({ ...fields, population: event.target.value })} />

                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", lineHeight: 1.45, marginTop: "0.4rem" }}>
                                        Tier controls historical-map visibility: Town → City → Major city → Capital. Capital uses the renderer's canonical <code>primary</code> flag.
                                    </div>

                                    <div style={{ display: "grid", gap: "0.38rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.55rem" }}>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={busy}
                                            onClick={() => {
                                                const oldName = props.city || props.name || `City ${index + 1}`;
                                                beginClickMode(`Click the new map position for “${oldName}”`, async (clickProps) => {
                                                    try {
                                                        if (!clickProps?.lngLat) throw new Error("That click did not contain map coordinates.");
                                                        await assertMapAdminContext(data.context);
                                                        const position=mapAdminCoordinates(clickProps.lngLat.lng,clickProps.lngLat.lat,{allowOrigin:true});
                                                        setFields(current=>({...current,placement:position}));
                                                        endClickMode();
                                                        setStatus("Map position selected. Save to apply the placement.");
                                                    } catch (error) {
                                                        endClickMode();
                                                        setStatus(`Failed: ${error.message}`, "error");
                                                    }
                                                });
                                            }}
                                            style={buttonStyle}
                                        >
                                            Place on map →
                                        </button>
                                        <button
                                            type="button"
                                            className="oh-tap-row"
                                            disabled={busy}
                                            onClick={() => runBusy(async () => {
                                                const saved = await editCity(feature,fields.placement);
                                                setEditingId(null);
                                                setFields({ featureTab: "cities" });
                                                return `${saved.name} saved and refreshed on the map.`;
                                            })}
                                            style={primaryButtonStyle}
                                        >
                                            Save city
                                        </button>
                                    </div>
                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem", marginTop: "0.35rem" }}>
                                        Coordinates: {Number(fields.placement?.lng ?? coords[0]).toFixed?.(4) ?? "—"}, {Number(fields.placement?.lat ?? coords[1]).toFixed?.(4) ?? "—"}
                                    </div>
                                </div>
            );
        };

        return (
            <>
            {header(PRIVATE_BUILD ? "Map Feature Registry" : meta.title, "Runtime world features + scenario-authored cities")}
            {/* On a phone the whole tool scrolls as one, the list with it: with
                the notes, tabs and search held in place, a phone held sideways
                had no room left for the list at all. */}
            <div inert={busy || undefined} aria-busy={busy} className="ef-feature-registry-root">
                <div style={{
                    background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
                    border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.1))",
                    borderRadius: 10,
                    color: "var(--oh-ui-muted, rgba(255,255,255,0.55))",
                    fontSize: "0.66rem",
                    lineHeight: 1.45,
                    marginBottom: "0.55rem",
                    padding: "0.55rem 0.62rem",
                }}>
                    <strong style={{ color: "#f4f4f5" }}>Two native layers, one editor.</strong> Runtime features live in the canonical world and coexist with cities. Scenario cities are the authored historical city set used when this scenario has custom cities enabled.
                </div>

                <button
                    type="button"
                    className="oh-tap-row"
                    disabled={busy} onClick={() => {if(discardDraft())navigateTool?.("add-feature");}}
                    style={{ ...primaryButtonStyle, marginBottom: "0.5rem", width: "100%" }}
                >
                    + Add new map feature
                </button>

                <div style={{ display: "grid", gap: "0.4rem", gridTemplateColumns: "1fr 1fr", marginBottom: "0.5rem" }}>
                    <button type="button" className="oh-tap-row" onClick={() => setFeatureTab("runtime")} style={choiceButton(activeTab === "runtime")}>
                        World features · {markers.length}
                    </button>
                    <button type="button" className="oh-tap-row" onClick={() => setFeatureTab("cities")} style={choiceButton(activeTab === "cities")}>
                        Scenario cities · {cities.length}
                    </button>
                </div>

                <input
                    style={inputStyle}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={activeTab === "runtime" ? "Search name, type, owner, status…" : "Search scenario cities…"}
                />

                <button type="button" disabled={busy} style={buttonStyle} onClick={()=>{if(!discardDraft())return;runBusy(async()=>{clearSelection(activeTab);try{await loadMapFeatureData();return "Registry reloaded.";}catch(error){setItems({loadError:error.message});throw error;}});}}>Reload registry</button>
                <div className="ef-feature-filters">
                    {activeTab==="runtime" ? <>
                        <select aria-label="Feature family" value={featureFamily} onChange={event=>setFeatureFamily(event.target.value)} style={inputStyle}><option value="">All feature families</option>{GM_MAP_FEATURE_FAMILIES.map(family=><option key={family.id} value={family.id}>{family.label}</option>)}</select>
                        <select aria-label="Feature status" value={featureStatus} onChange={event=>setFeatureStatus(event.target.value)} style={inputStyle}><option value="">All statuses</option>{MARKER_STATUSES.map(value=><option key={value} value={value}>{mapFeatureStatusMeta(value).label}</option>)}</select>
                    </> : <select aria-label="City prominence" value={cityTierFilter} onChange={event=>setCityTierFilter(event.target.value)} style={inputStyle}><option value="">All prominence tiers</option>{CITY_PROMINENCE.map(tier=><option key={tier.tier} value={tier.tier}>{tier.label}</option>)}</select>}
                </div>
                <p className="ef-feature-hint" aria-live="polite">{activeTab==="runtime"?markerRows.length:cityRows.length} / {activeTab==="runtime"?filteredMarkers.length:filteredCities.length} {uiString("matching records")}</p>
                <div className="ef-feature-registry-grid">
                <div className="ef-feature-list" aria-label="Map feature records">
                {activeTab === "runtime" && markerRows.length === 0 && (
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.72rem", lineHeight: 1.45, padding: "0.55rem 0" }}>
                        No runtime world features match this view. Use + Add new map feature above to create HQs, ports, landmarks, temporary markers, and more without replacing the city layer.
                    </div>
                )}

                {activeTab === "runtime" && markerRows.map((marker,rowIndex) => {
                    const key = `marker:${marker.id}`;
                    const isEditing = editingId === key && featureRecord===marker;
                    return (
                        <div key={key+":"+rowIndex} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: isEditing ? "1px solid var(--ef-accent,#aaa)" : "1px solid rgba(255,255,255,0.09)", borderRadius: 10, padding: "0.55rem 0.62rem" }}>
                            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ alignItems: "center", display: "flex", gap: "0.36rem", minWidth: 0 }}>
                                        <span style={{ color: "#f4f4f5", fontSize: "0.8rem", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{marker.name}</span>
                                        <span style={{ ...badgeStyle, color: "#e4e4e7" }}>RUNTIME</span>
                                        <span style={{ ...badgeStyle, color: mapFeatureStatusMeta(marker.status).color }}>
                                            {mapFeatureStatusMeta(marker.status).label}
                                        </span>
                                    </div>
                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", marginTop: "0.1rem" }}>
                                        <span aria-hidden="true">{getMarkerPresentation(marker).glyph}</span> {kindLabel(marker.kind)}{marker.ownerCode ? ` · ${nameOf(marker.ownerCode)}` : ""}
                                    </div>
                                </div>
                                <div style={{ display: "flex", gap: "0.3rem", flexShrink: 0 }}>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        onClick={() => {
                                            const knownKind=MAP_FEATURE_KINDS.some(entry=>entry.id===marker.kind)?marker.kind:"other";
                                            selectRecord(marker,key,{featureTab:"runtime",name:marker.name||"",kind:knownKind,customKind:knownKind==="other"?marker.kind||"":"",family:knownKind==="other"?marker.family||"":"",ownerCode:marker.ownerCode||"",status:marker.status||"active",note:marker.note||"",foundedAt:marker.foundedAt||"",lng:String(marker.lng??""),lat:String(marker.lat??"")});
                                        }}
                                        style={{ ...buttonStyle, padding: "0.25rem 0.5rem" }}
                                    >
                                        {isEditing ? "Close" : "Inspect"}
                                    </button>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={busy}
                                        onClick={() => {
                                            if (!discardDraft()) return;
                                            if (!window.confirm(`Delete “${marker.name}” from the canonical world?`)) return;
                                            runBusy(async () => {
                                                await applyAdminMarkerOps([{ op: "remove", markerId: marker.id, name: marker.name, note: "Map Feature Editor delete" }]);
                                                setEditingId(null);
                                                setFields({ featureTab: "runtime" });
                                                return `${marker.name} deleted.`;
                                            });
                                        }}
                                        style={{ ...buttonStyle, color: "#fda4af", padding: "0.25rem 0.5rem" }}
                                    >
                                        Delete
                                    </button>
                                </div>
                            </div>


                        </div>
                    );
                })}

                {activeTab === "cities" && !data.customCities && (
                    <div style={{ background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.22)", borderRadius: 9, color: "rgba(253,230,138,0.92)", fontSize: "0.68rem", lineHeight: 1.45, padding: "0.55rem 0.62rem" }}>
                        This campaign currently uses the stock PMTiles city database. Those source records are immutable at runtime. Add Map Feature will therefore create new cities as runtime world features instead of replacing every stock city.
                    </div>
                )}

                {activeTab === "cities" && data.customCities && cityRows.length === 0 && (
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.72rem", lineHeight: 1.45, padding: "0.55rem 0" }}>
                        No scenario cities match this view.
                    </div>
                )}

                {activeTab === "cities" && data.customCities && cityRows.map(({ feature, index }) => {
                    const props = feature?.properties ?? {};
                    const coords = feature?.geometry?.coordinates ?? [];
                    const key = "city:" + cityIdentity(feature);
                    const isEditing = editingId === key && featureRecord?.feature===feature;
                    const tier = cityProminenceTier(feature);
                    return (
                        <div key={key+":"+index} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: isEditing ? "1px solid var(--ef-accent,#aaa)" : "1px solid rgba(255,255,255,0.09)", borderRadius: 10, padding: "0.55rem 0.62rem" }}>
                            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ alignItems: "center", display: "flex", gap: "0.36rem", minWidth: 0 }}>
                                        <span style={{ color: "var(--oh-ui-text, #fff)", fontSize: "0.8rem", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{props.city || props.name || `City ${index + 1}`}</span>
                                        <span style={{ ...badgeStyle, color: "#bfdbfe" }}>CITY</span>
                                    </div>
                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", marginTop: "0.1rem" }}>
                                        {CITY_PROMINENCE.find((entry) => entry.tier === tier)?.label || `Tier ${tier}`}{Number(props.population) > 0 ? ` · ${Number(props.population).toLocaleString()}` : ""}
                                    </div>
                                </div>
                                <div style={{ display: "flex", gap: "0.3rem", flexShrink: 0 }}>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        onClick={() => {
                                            const loadedPopulation=cityPopulationDraft(feature,data.cityWorld,data.context.writeOptions.expectedActor.gameDate);
                                            selectRecord({feature,index},key,{featureTab:"cities",name:props.city||props.name||"",tier:String(tier),population:loadedPopulation.value,loadedPopulation});
                                        }}
                                        style={{ ...buttonStyle, padding: "0.25rem 0.5rem" }}
                                    >
                                        {isEditing ? "Close" : "Inspect"}
                                    </button>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={busy}
                                        onClick={() => {
                                            if (!discardDraft()) return;
                                            const name = props.city || props.name || `City ${index + 1}`;
                                            if (!window.confirm(`Delete scenario city “${name}”?` + " Existing live population, rename and capital references are not rewritten.")) return;
                                            runBusy(async () => {
                                                await saveScenarioCities(collection=>{const selected=resolveScenarioCity(collection.features,citySelection(feature));return {collection:{...collection,features:collection.features.filter((_,i)=>i!==selected.index)},summary:"Removed the scenario city " + name + " by hand."};});
                                                setEditingId(null);
                                                setFields({ featureTab: "cities" });
                                                return `${name} deleted from the scenario city layer.`;
                                            });
                                        }}
                                        style={{ ...buttonStyle, color: "#fda4af", padding: "0.25rem 0.5rem" }}
                                    >
                                        Delete
                                    </button>
                                </div>
                            </div>


                        </div>
                    );
                })}
                </div>
                <section className="ef-feature-inspector" aria-label="Selected map feature">
                    {editingId && featureRecord ? activeTab==="runtime" ? <><div className="ef-feature-inspector-heading"><h3 data-no-translate="">{featureRecord.name}</h3><code data-no-translate="">{featureRecord.id}</code><p><span aria-hidden="true">{getMarkerPresentation(featureRecord).glyph}</span> {GM_MAP_FEATURE_FAMILIES.find(family=>family.id===getMarkerPresentation(featureRecord).family)?.label || getMarkerPresentation(featureRecord).family}</p><p data-no-translate="">{featureRecord.updatedDate || featureRecord.foundedAt || ""} / {featureRecord.lng}, {featureRecord.lat}</p></div>{renderMarkerEditor(featureRecord)}</> : <><div className="ef-feature-inspector-heading"><h3 data-no-translate="">{featureRecord.feature.properties?.city || featureRecord.feature.properties?.name}</h3><p>{featureRecord.feature.id != null || featureRecord.feature.properties?.id != null ? "Authored city ID" : "Legacy city record"}</p>{featureRecord.feature.id != null || featureRecord.feature.properties?.id != null ? <code data-no-translate="">{String(featureRecord.feature.id ?? featureRecord.feature.properties.id)}</code> : null}</div>{renderCityEditor(featureRecord)}</> : <p className="ef-feature-hint">Select a record to inspect and edit its native fields.</p>}
                </section>
                </div>
                {statusLine}
            </div>
            </>
        );
    }

    if (tool === "add-feature") {
        const type = fields.addType || "landmark";
        const isCity = type === "city";
        const customKind = type === "other" ? String(fields.customKind ?? "").trim() : type;
        // How the map draws it (mapFeatureKinds.js gmFeatureFamily).
        const family = isCity ? "" : gmFeatureFamily(type, fields.family);
        const choiceStyle = (active) => ({
            ...buttonStyle,
            background: active ? "rgba(0,0,0,0.48)" : "rgba(255,255,255,0.05)",
            border: active ? "1px solid rgba(255,255,255,0.28)" : "1px solid rgba(255,255,255,0.1)",
            color: active ? "#f4f4f5" : "rgba(255,255,255,0.72)",
            fontSize: "0.68rem",
            padding: "0.42rem 0.45rem",
        });
        const currentUsesCustomCities = Boolean(items && !Array.isArray(items) && items.customCities);


        const beginPlacement = () => {
            const name=String(fields.name ?? "").trim();
            if (!name || (type==="other" && !customKind)) {setStatus("Give the feature and its custom type a name.","error");return;}
            beginClickMode("Choose the map position for " + name,async props=>{
                try {
                    if (!props?.lngLat) throw new Error("That click did not contain map coordinates.");
                    await assertMapAdminContext(items.context);
                    const placement=mapAdminCoordinates(props.lngLat.lng,props.lngLat.lat,{allowOrigin:isCity && currentUsesCustomCities});
                    setFields(current=>({...current,placement}));
                    setStatus("Map position selected. Review the draft, then create the feature.");
                } catch(error) {setStatus("Failed: " + error.message,"error");}
                finally {endClickMode();}
            });
        };
        const createFeature = () => runBusy(async()=>{
            const name=String(fields.name ?? "").trim();
            if (!name) throw new Error("Give the feature a name.");
            if (type==="other" && !customKind) throw new Error("Give the custom feature type a name.");
            await assertMapAdminContext(items.context);
            const {lng,lat}=mapAdminCoordinates(fields.placement?.lng,fields.placement?.lat,{allowOrigin:isCity && currentUsesCustomCities});
            if (isCity && currentUsesCustomCities) {
                const tier=Number(fields.tier ?? 2), typed=String(fields.population ?? "").trim(), population=Number(typed);
                if (!Number.isInteger(tier) || tier<1 || tier>4) throw new Error("Choose a valid city prominence.");
                if (typed && (!Number.isSafeInteger(population) || population<0)) throw new Error("Enter an explicit nonnegative whole city population.");
                await saveScenarioCities(collection=>{
                    assertCityNameAvailable(collection.features,name);
                    const feature={type:"Feature",geometry:{type:"Point",coordinates:[lng,lat]},properties:{city:name,name,tier,capital:tier===4?"primary":"",...(typed?{population}:{})}};
                    return {collection:{...collection,features:[...collection.features,feature]},summary:"Added the scenario city " + name + " by hand."};
                });
                setFields({addType:"city"});
                return name + " added to the scenario city layer and refreshed live.";
            }
            const foundedAt=String(fields.foundedAt ?? items.context.writeOptions.expectedActor.gameDate).trim();
            if (foundedAt && !isGameDate(foundedAt)) throw new Error("Enter a valid established date.");
            const markerStatus=String(fields.status ?? "active").trim().toLowerCase();
            if (!MARKER_STATUSES.includes(markerStatus)) throw new Error("Choose a valid feature status.");
            await applyAdminMarkerOps([{op:"build",marker:{name,kind:isCity?"city":customKind,...(family?{family}:{}),ownerCode:String(fields.ownerCode??"").trim(),status:markerStatus,lng,lat,note:String(fields.note??"").trim(),foundedAt}}]);
            setFields({addType:type,status:"active"});
            return name + " added as a persistent world feature.";
        });

        const kindChoices = MAP_FEATURE_KINDS;

        return (
            <>
            {header(meta.title, "Create a persistent city or world feature without replacing unrelated map data")}
            <div inert={busy || undefined} aria-busy={busy} style={{ overflowY: "auto", paddingRight: "0.08rem" }}>
                <button
                    type="button"
                    className="oh-tap"
                    onClick={() => navigateTool?.("edit-feature")}
                    style={{ ...buttonStyle, marginBottom: "0.55rem", width: "100%" }}
                >
                    ← Back to Map Feature Editor
                </button>
                <div style={{ background: "rgba(59,130,246,0.07)", border: "1px solid rgba(96,165,250,0.2)", borderRadius: 10, color: "rgba(219,234,254,0.82)", fontSize: "0.66rem", lineHeight: 1.45, marginBottom: "0.55rem", padding: "0.55rem 0.62rem" }}>
                    <strong>Safe coexistence:</strong> HQs, ports, landmarks, and other live features go into <code>world.markers</code>. A new city joins the scenario city dataset only when this scenario already uses one; otherwise it becomes a runtime city marker so the stock city database stays intact.
                </div>

                <label style={{ ...labelStyle, marginTop: 0 }}>Feature type</label>
                <div style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))" }}>
                {kindChoices.map((kind) => (
                    <button key={kind.id} type="button" className="oh-tap-row" onClick={() => setFields({ ...fields, addType: kind.id })} style={choiceStyle(type === kind.id)}>
                        {kind.icon} {kind.label}
                    </button>
                ))}
                </div>
                {type === "other" && (
                    <input style={{ ...inputStyle, marginTop: "0.38rem" }} value={fields.customKind ?? ""} onChange={(event) => setFields({ ...fields, customKind: event.target.value })} placeholder="Custom type, e.g. observatory" />
                )}
                {type === "other" && (
                    <>
                    <label style={labelStyle}>Drawn as</label>
                    <select value={fields.family || "landmark"} onChange={(event) => setFields({ ...fields, family: event.target.value })} style={inputStyle}>
                        {GM_MAP_FEATURE_FAMILIES.map((entry) => (
                            <option key={entry.id} value={entry.id}>{entry.icon} {entry.label}</option>
                        ))}
                    </select>
                    </>
                )}

                <label style={labelStyle}>Name</label>
                <input style={inputStyle} value={fields.name ?? ""} onChange={(event) => setFields({ ...fields, name: event.target.value })} placeholder={isCity ? "Alexandria" : "German Military Mission HQ"} />

                {isCity && currentUsesCustomCities ? (
                    <>
                    <label style={labelStyle}>Prominence</label>
                    <div style={{ display: "grid", gap: "0.3rem", gridTemplateColumns: isMobile ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))" }}>
                    {CITY_PROMINENCE.map((entry) => (
                        <button key={entry.tier} type="button" className="oh-tap-row" onClick={() => setFields({ ...fields, tier: String(entry.tier) })} style={choiceStyle(Number(fields.tier || 2) === entry.tier)}>
                            {entry.label}
                        </button>
                    ))}
                    </div>
                    <label style={labelStyle}>Population (optional)</label>
                    <input type="number" min="0" step="1000" style={inputStyle} value={fields.population ?? ""} onChange={(event) => setFields({ ...fields, population: event.target.value })} />
                    <div style={{ color: "#bfdbfe", fontSize: "0.63rem", lineHeight: 1.45, marginTop: "0.4rem" }}>
                        This scenario already uses historical custom cities, so the new city will join that same authored layer with proper population and prominence metadata.
                    </div>
                    </>
                ) : (
                    <>
                    {isCity && (
                        <div style={{ background: "rgba(245,158,11,0.07)", border: "1px solid rgba(245,158,11,0.18)", borderRadius: 8, color: "rgba(253,230,138,0.82)", fontSize: "0.63rem", lineHeight: 1.45, marginTop: "0.5rem", padding: "0.45rem 0.52rem" }}>
                            This campaign uses immutable stock cities. The new city will therefore be a runtime city marker so the stock database stays intact. Runtime markers do not currently carry city population/prominence fields.
                        </div>
                    )}
                    <label style={labelStyle}>Associated country (optional)</label>
                    <PolitySelect polities={polities} value={fields.ownerCode ?? ""} onChange={(value) => setFields({ ...fields, ownerCode: value })} placeholder="Neutral / no associated country" />
                    <label style={labelStyle}>Lifecycle status</label>
                    <select
                        value={fields.status || "active"}
                        onChange={(event) => setFields({ ...fields, status: event.target.value })}
                        style={{ ...inputStyle, colorScheme: "dark", cursor: "pointer" }}
                    >
                        {MARKER_STATUSES.map((markerStatus) => (
                            <option key={markerStatus} value={markerStatus} style={{ background: "#18181b", color: "var(--oh-ui-text, #fff)" }}>
                                {mapFeatureStatusMeta(markerStatus).label}
                            </option>
                        ))}
                    </select>
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.61rem", lineHeight: 1.4, marginTop: "0.3rem" }}>
                        Planned and under-construction features remain canonical map objects before they become operational; damaged, abandoned, and destroyed features also remain visible historical objects.
                    </div>
                    <label style={labelStyle}>Note (optional)</label>
                    <textarea style={{ ...inputStyle, minHeight: "4.2rem", resize: "vertical" }} value={fields.note ?? ""} onChange={(event) => setFields({ ...fields, note: event.target.value })} placeholder="Purpose, status, or short description…" />
                    <label style={labelStyle}>Founded / established date (optional)</label>
                    <input style={inputStyle} value={fields.foundedAt ?? items.context.writeOptions.expectedActor.gameDate} onChange={(event) => setFields({ ...fields, foundedAt: event.target.value })} placeholder="YYYY-MM-DD" />
                    </>
                )}

                <section className="ef-feature-placement">
                    <div className="ef-feature-hint">{fields.placement ? <><strong>Selected map position</strong> <span data-no-translate="">{fields.placement.lng.toFixed(5)}, {fields.placement.lat.toFixed(5)}</span></> : "No map position selected."}</div>
                    <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                        <button type="button" disabled={busy || !String(fields.name ?? "").trim()} onClick={beginPlacement} style={buttonStyle}>{fields.placement?"Choose another position":"Choose position on map"}</button>
                        {fields.placement && <button type="button" disabled={busy} onClick={()=>setFields(current=>({...current,placement:null}))} style={buttonStyle}>Clear placement draft</button>}
                        <button type="button" disabled={busy || !fields.placement || !String(fields.name??"").trim()} onClick={createFeature} style={{...primaryButtonStyle,flex:1}}>Create feature</button>
                    </div>
                </section>

                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", lineHeight: 1.45, marginTop: "0.38rem" }}>
                    Placement changes the present canonical world only. Normal future simulation remains free to rename or lifecycle-update the same stable feature; historical damage/destruction changes status rather than deleting its identity.
                </div>
                {statusLine}
            </div>
            </>
        );
    }

    if (tool === "clear-features") {
        const data = items && !Array.isArray(items)
            ? items
            : { customCities: false, markers: [], cities: [] };
        const markerCount = data.markers?.length ?? 0;
        const cityCount = data.cities?.length ?? 0;
        return (
            <>
            {header(meta.title, "Destructive cleanup for runtime features and scenario city layers")}
            <div style={{ overflowY: "auto" }}>
                <div style={{ display: "grid", gap: "0.42rem", gridTemplateColumns: "1fr 1fr" }}>
                    <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 9, padding: "0.55rem" }}>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem", fontWeight: 800, textTransform: "uppercase" }}>Runtime features</div>
                        <div style={{ fontSize: "1rem", fontWeight: 850, marginTop: "0.12rem" }}>{markerCount}</div>
                    </div>
                    <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 9, padding: "0.55rem" }}>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.6rem", fontWeight: 800, textTransform: "uppercase" }}>Scenario cities</div>
                        <div style={{ fontSize: "1rem", fontWeight: 850, marginTop: "0.12rem" }}>{data.customCities ? cityCount : "Stock"}</div>
                    </div>
                </div>

                <button
                    type="button"
                    className="oh-tap-row"
                    disabled={busy || markerCount === 0}
                    onClick={() => {
                        if (!window.confirm(`Delete all ${markerCount} runtime world feature${markerCount === 1 ? "" : "s"}?`)) return;
                        runBusy(async () => {
                            await applyAdminMarkerOps(data.markers.map((marker) => ({ op: "remove", markerId: marker.id, name: marker.name, note: "Clear Map Features" })));
                            return "All runtime world features removed.";
                        });
                    }}
                    style={{ ...buttonStyle, color: markerCount ? "#fda4af" : "rgba(255,255,255,0.35)", marginTop: "0.65rem", width: "100%" }}
                >
                    Delete all runtime features
                </button>

                {data.customCities && (
                    <button
                        type="button"
                        className="oh-tap-row"
                        disabled={busy || cityCount === 0}
                        onClick={() => {
                            if (!window.confirm(`Delete all ${cityCount} scenario-authored cities? The historical city layer will become empty.` + " Existing live population, rename and capital references are not rewritten.")) return;
                            runBusy(async () => {
                                await saveScenarioCities(collection=>{if(JSON.stringify(collection)!==JSON.stringify(data.collection))throw new Error("The scenario city registry changed. Reload before clearing it.");return {collection:{...collection,features:[]},summary:"Cleared the scenario city layer by hand."};});
                                return "Scenario city layer cleared.";
                            });
                        }}
                        style={{ ...buttonStyle, color: cityCount ? "#fda4af" : "rgba(255,255,255,0.35)", marginTop: "0.42rem", width: "100%" }}
                    >
                        Delete all scenario cities
                    </button>
                )}

                <details style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.03))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.07))", borderRadius: 9, marginTop: "0.55rem", padding: "0.5rem 0.58rem" }}>
                    <summary style={{ cursor: "pointer", fontSize: "0.68rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>Advanced · city-layer source</summary>
                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.63rem", lineHeight: 1.45, marginTop: "0.45rem" }}>
                        Turning off scenario cities restores the stock PMTiles city database. On historical scenarios this may reintroduce modern/anachronistic cities, so this is intentionally not the default cleanup action.
                    </div>
                    <button
                        type="button"
                        className="oh-tap-row"
                        disabled={busy || !data.customCities}
                        onClick={() => {
                            if (!window.confirm(uiString("Disable the historical city layer and restore stock cities? Authored city rows will be retained."))) return;
                            runBusy(()=>withMapAdminLock(async()=>{
                                const context=data.context, liveGame=await assertMapAdminContext(context);
                                const saved=await mutateWorldState(async world=>{
                                    await assertMapAdminContext(context);
                                    if(!world.customCities)throw new Error("The active scenario city layer changed. Reload the registry.");
                                    return recordGmChange({...world,customCities:false},{kind:"feature",summary:"Restored the standard world city list by hand.",round:liveGame.round,date:liveGame.gameDate});
                                },{strictRead:true,...context.writeOptions});
                                if(!saved)throw new Error("The scenario city source was not saved.");
                                try {await assertMapAdminContext(context);await refresh();await loadMapFeatureData();}
                                catch(error){setItems({loadError:"Reload the registry before continuing."});throw new Error("The city source was saved, but refreshing the registry failed. Reload the registry. " + error.message);}
                                return "Scenario city layer disabled; stock world cities restored.";
                            }));
                        }}
                        style={{ ...buttonStyle, marginTop: "0.45rem", width: "100%" }}
                    >
                        Use standard world cities instead
                    </button>
                </details>
                {statusLine}
            </div>
            </>
        );
    }


    return null;
};

export { CheatsPanel };
