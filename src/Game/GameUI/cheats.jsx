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
    mutateWorldState,
    mutateCanonicalTurnState,
    readEventsState,
    readGameData,
    readWorldState,
    mutateRuntimeDocument,
    writeWorldState,
} from "../../runtime/gameState.js";
import COUNTRY_NAMES from "../../runtime/generated/countryNames.js";
import { normalizeGroups } from "../../runtime/groups.js";
import { TerritoryTools, ColourChoice, CountryChoice, NationalIdentity, CountryLinks, RegionSearch, RegionDetails } from "./TerritoryTools.jsx";
import { countryCashPlan, reviewedCashDelta } from "./worldwrightTerritory.js";
import { mapAdminRegion, mapAdminRegionKey, prepareRegionImpact, mapAdminCoordinates, prepareMapMarkerImpact, readScenarioCityCollection, cityPopulationDraft } from "./worldwrightMapAdmin.js";
import MapFeatureTools from "./MapFeatureTools.jsx";
import {armFeaturePick} from "../Map/featurePick.js";
import {matchesTool} from "./worldToolsDirectory.js";
import {WorldNavigation,WorldHome,CampaignLabel,useShortcuts} from "./WorldToolsHome.jsx";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";

import { DifficultyPanel, CountrySwitchPanel } from "./SimulationTools.jsx";
import { DIFFICULTY_LEVELS, normalizeDifficulty } from "../../runtime/difficulty.js";
import { applyGameMasterPreview, previewGameMasterCommand, previewGameMasterRevision, rollBackToSnapshot } from "../AI/gameplayLazy.js";
import { HISTORY_CONSOLIDATION, countWords, describeHistoryConsolidation, seedHistoryDocumentText } from "../AI/historyConsolidation.js";
import { normalizeCanonFacts, hasHistoryTiers } from "../../runtime/historyTiers.js";
import { historyEditBasis, historySections, prepareHistoryEdit, prepareReminderChange, prepareSceneOffer, prepareEventEditorChange } from "./worldwrightHistory.js";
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
import { gmEditTargets, gmReviewedChanges } from "../AI/gameMasterPreviewEdit.js";
import { gmRevisionDiff, gmDiffExcerpt, assertGmReviewBasis } from "../AI/gmReview.js";
import { GmTransactionInspector, GmApplyReceipt } from "./GmTransactionInspector.jsx";
import { useTurnRunning } from "./useTurnRunning.js";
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



const TOOLS = [
    { id: "master-ai", title: PRIVATE_BUILD ? "Game Master" : "GM Console", subtitle: PRIVATE_BUILD ? "Describe what you want to change in the world." : "Master AI · AI-assisted world intervention and canonical changes", icon: "✦", badge: "AI" },
    { id: "reminders", title: "Simulation Reminders", subtitle: "Keep public facts in the AI's memory until you withdraw them.", icon: "❖" },
    { id: "roll-back-turn", title: "Roll Back Turn", subtitle: "Restore the campaign to the start of an earlier round.", icon: "↶" },
    { id: "your-country", title: "Play As Country", subtitle: "Change which country you're currently controlling", icon: "♛" },
    { id: "difficulty", title: "Difficulty", subtitle: "Adjust AI decisions and enemy battlefield advantages", icon: "◈" },
    { id: "annex-country", title: "Annex Country", subtitle: "Transfer an entire country's mapped territory", icon: "⇢" },
    { id: "annex-regions", title: "Annex Regions", subtitle: "Transfer individual map regions to another country", icon: "⌖" },
    { id: "edit-country", title: "Country Editor", subtitle: "Edit a country's identity and properties", icon: "◆" },
    { id: "add-country", title: "Add Country", subtitle: "Create a new polity for custom or fantasy campaigns", icon: "+", badge: "Advanced" },
    { id: "regions", title: "Region Inspector", subtitle: "Inspect control, sovereignty, claims, and region identity", icon: "▦" },
    { id: "groups", title: "Groups", subtitle: "Edit group flags, map colours and areas of control.", icon: "⬡" },
    { id: "puppets", title: "Puppet States", subtitle: "Manage subjects, loyalty and public or covert relationships.", icon: "⛓" },
    { id: "edit-feature", title: "Map Feature Editor", subtitle: "Inspect and edit runtime features and scenario cities", icon: "◉" },
    { id: "add-feature", title: "Add Map Feature", subtitle: "Place cities, HQs, landmarks, ports, and other world features", icon: "+" },
    { id: "events", title: "Event Editor", subtitle: "Edit the timeline. Changes already applied to the world stay in place.", icon: "≡" },
    { id: "interactive-event", title: "Interactive Event", subtitle: "Choose a past event to play out. Opening a scene uses no AI requests.", icon: "⚡" },
    { id: "history-document", title: "Campaign Memory", subtitle: "The AI uses a summary of older events. Your timeline keeps every event in full.", icon: "≣" },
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
        tools: ["edit-feature", "add-feature"],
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

const CheatsPanel = ({ open, onClose, onForceHost, mapRef }) => {
    const prefs=useShortcuts(TOOL_GROUPS.flatMap(g=>g.tools));
    const dirtyRef=useRef(false);
    const leave=()=>!dirtyRef.current||window.confirm(uiString("Discard unsaved feature changes?"));
    const [initialRequest,seedRequest]=useState("");
    const focusSearch=useRef(false);
    useLayoutEffect(()=>{
        if(!focusSearch.current)return;
        focusSearch.current=false;
        document.querySelector(".ef-home .ef-home-search input")?.focus();
    });
    const [tool, setTool] = useState(null);
    const [initialCountry, setInitialCountry] = useState("");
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

        if(clickMode.feature)return armFeaturePick(props=>{
            const handler=clickHandlerRef.current;
            if(handler)enqueueClick(()=>handler(props)).catch(error=>console.warn("[World Tools] Map pick failed",error));
        });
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

    const beginClickMode = (label, handler, feature=false) => {
        clickHandlerRef.current = handler;
        setClickMode({ label,feature });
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

    const chooseTool = (next,contextKey="",request="") => {
        if (busy || next===tool || !leave()) return;
        if(PRIVATE_BUILD)prefs.visit(next);
        seedRequest(next==="master-ai"?request:"");
        setInitialCountry(contextKey);
        setTool(next);
        setStatus("");
        setToolQuery("");
        if (next === "edit-country") setVisitedCountry(true);
        const group = TOOL_GROUPS.find(entry => entry.tools.includes(next));
        if (group) setCategory(group.id);
    };
    const chooseCategory = next => {
        if (busy || !leave()) return;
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
    const forceEntry = {id:"forces", title:"Force Manager", subtitle:"Manage formations, positions and orders", icon:"⚔"};
    const query = toolQuery.trim().toLocaleLowerCase();
    const sections=TOOL_GROUPS.map(group=>({...group,entries:group.tools.map(id=>id==="forces"?forceEntry:TOOLS.find(e=>e.id===id))
        .filter(e=>e&&(e.id!=="groups"||groupsOn)&&(e.id!=="forces"||typeof onForceHost==="function"))})).filter(g=>g.entries.length);
    const directory=sections.filter(g=>query||category==="overview"||g.id===category)
        .map(g=>({...g,entries:g.entries.filter(e=>!query||matchesTool(e,g,query,uiString))})).filter(g=>g.entries.length);
    const home={sections,directory,category,changeCategory:chooseCategory,choose:chooseTool,tool,busy,prefs,
        entries:sections.flatMap(g=>g.entries),startMaster:value=>chooseTool("master-ai","",value),
        search:{value:toolQuery,change:value=>{
            if(busy||!leave())return;
            focusSearch.current=!!tool;setToolQuery(value);setTool(null);setStatus("");
        },open:()=>{const first=directory[0]?.entries[0];if(query&&first)chooseTool(first.id);}}};
    const navigation = PRIVATE_BUILD?<WorldNavigation {...home}/>:(
        <nav className="oh-cheats-nav" aria-label={PRIVATE_BUILD?"World Tools":"Cheats"}>
            <input className="oh-cheats-search" type="search" placeholder="Search tools" aria-label="Search tools" disabled={busy} value={toolQuery}
                onChange={event=>{setToolQuery(event.target.value);setTool(null);setStatus("");}} />
            {[{id:"overview",title:"Overview",icon:"▦"},...TOOL_GROUPS].map(group=>(
                <button key={group.id} type="button" className="oh-cheats-nav-button" aria-current={!query && category===group.id} disabled={busy} onClick={()=>chooseCategory(group.id)}>
                    <span aria-hidden="true">{group.icon}</span><span>{uiString(group.title)}</span>
                </button>
            ))}
        </nav>
    );
    const toolProps = {header,busy,status,statusFailed,game,polities,refresh,runBusy,beginClickMode,endClickMode,setStatus,
        initialCountry,initialRequest,dirtyRef,mapRef,navigateTool:chooseTool,closePanel:onClose};
    return (
        <>
        {clickMode && (
            <div className="oh-hud-popover" style={{ alignItems: "center", display: "flex", gap: "0.6rem", background: "var(--oh-ui-overlay)", border: "1px solid var(--oh-ui-line)", borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,0.35)", color: "var(--oh-ui-text)", fontFamily: "sans-serif", fontSize: "0.85rem", left: "50%", padding: "0.6rem 0.9rem", position: "fixed", top: PANEL_TOP, transform: "translateX(-50%)", zIndex: 10070, ...(isMobile ? { boxSizing: "border-box", maxWidth: "calc(100vw - 1rem)", width: "max-content" } : null) }}>
                <span>{clickMode.label}</span>
                <button type="button" className="oh-tap-row" onClick={endClickMode} style={{ ...primaryButtonStyle, padding: "0.3rem 0.6rem" }}>Done</button>
            </div>
        )}
        <CheatsWorkspace mobile={isMobile} hidden={Boolean(clickMode) || forcePicking} onClose={()=>{if(leave())onClose();}} navigation={navigation}
            campaign={PRIVATE_BUILD?<CampaignLabel {...{game,polities}}/>:null}>
            {!tool&&PRIVATE_BUILD&&<WorldHome {...home}/>}
            {!tool && !PRIVATE_BUILD && <>
                {header(query ? "Search results" : category==="overview" ? "Overview" : TOOL_GROUPS.find(group=>group.id===category)?.title,
                    query ? "" : category==="overview" ? "Game Master, world editing, and simulation administration" : TOOL_GROUPS.find(group=>group.id===category)?.subtitle)}
                <div className="oh-cheats-directory">
                    {category==="overview" && !query && <div className="oh-cheats-info"><strong>Canonical world tools</strong>
                        Edits become the current canonical state, not permanent locks. Normal simulation remains free to evolve them afterward.
                    </div>}
                    {directory.map(group=>(
                        <section key={group.id} className="oh-cheats-directory-group">
                            {(query || category==="overview") && <><h3>{group.title}</h3><p>{group.subtitle}</p></>}
                            <div className="oh-cheats-directory-grid">{group.entries.map(entry=>(
                                <button key={entry.id} type="button" className="oh-cheats-card" disabled={busy} onClick={()=>chooseTool(entry.id)}>
                                    <span className="oh-cheats-card-icon" aria-hidden="true">{entry.icon}</span>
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

const CountryEditorView = ({ meta, header, busy, status, statusFailed, polities, refresh, runBusy, beginClickMode, endClickMode, setStatus, navigateTool }) => {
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
    const [cashInput,setCashInput]=useState("");
    const [linkWorld,setLinkWorld]=useState(null);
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
        setLinkWorld(null);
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

                const account=isSharedMultiplayerSession() ? {status:"unavailable"} : nationalTreasuryView(world, gameData, { target, shared: isSharedGame(gameData) });
                const treasuryCash=countryEditorTreasuryText(account,gameData?.gameDate);
                setCashInput("");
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
                    target, reloadKey, gameUrl, writeOptions, epoch, world,
                    sheet,
                    componentCount: Array.isArray(sheet?.territorialComponents) ? sheet.territorialComponents.length : 0,
                    statsDefinition,
                    statsError: statsRead.error,
                    treasuryCash, canAdjustCash:PRIVATE_BUILD&&account.status==="settled"&&account.owner===target,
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
    const cash=useMemo(()=>{
        if(!ready||!cashInput.trim())return null;
        try{
            const delta=reviewedCashDelta(cashInput);
            const balance=BigInt(baseline.treasuryCash.replace(".",""))+(delta.direction==="credit"?1n:-1n)*BigInt(delta.amountMinor);
            if(balance<0n||balance>=10n**30n)throw Error("This adjustment exceeds the allowed balance.");
            return {after:String(balance/100n)+"."+String(balance%100n).padStart(2,"0")};
        }catch(e){return {error:e.message};}
    },[cashInput,baseline,ready]);
    const reviewRows = useMemo(() => ready ? [...countryDraftReview(draft, baseline),...(cash?[{
        group:"Treasury",id:"gm-cash",label:"Liquid cash (2026 USD)",before:baseline.treasuryCash,after:cash.after||cash.error,
    }]:[])] : [], [draft, baseline, ready,cash]);
    const draftKey = ready ? JSON.stringify([countryReviewInputKey(draft, baseline),cashInput]) : "";
    const reviewCurrent = Boolean(review && draftKey && review.draftKey === draftKey);
    useEffect(()=>{
        let request=0;
        const refreshLinks=async()=>{
            if(!target||applying.current)return;
            setReview(null);
            if(!reviewRows.length){
                reviewEpoch.current+=1;setBaseline(null);setReloadKey(n=>n+1);
                return;
            }
            // Preserve the draft and its original comparison state. Refresh only the linked views.
            const current=++request;
            const valid=()=>current===request&&baseline&&baseline.epoch===reviewEpoch.current&&
                baseline.writeOptions.expectedGameId===getLibraryState()?.activeGameId&&baseline.gameUrl===JSON_URLS.game;
            try{
                const latest=await readWorldState({force:true,strict:true});
                if(valid())setLinkWorld({world:latest});
            }catch{
                if(valid())setLinkWorld({error:true});
            }
        };
        window.addEventListener("ef:territory-edited",refreshLinks);
        return ()=>{request++;window.removeEventListener("ef:territory-edited",refreshLinks);};
    },[target,reviewRows.length,baseline]);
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
        if(cash?.error)throw Error(cash.error);
        if(cash&&!baseline.canAdjustCash)throw Error("A current private treasury is required.");
        const cashPlan=cash?countryCashPlan({world,game:liveGame,target,input:cashInput,loaded:baseline.world.nationalTreasury,
            shared:isSharedGame(liveGame)||isSharedMultiplayerSession()}):null;
        if(cashPlan)world={...world,nationalTreasury:cashPlan.treasury};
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
        let patch = hasCustomStatDefinition ? customEdit.patch : hasComponentBaseline
            ? countryStatPatchFromForm({
                form: changed.has("gdpB") && String(form.gdpB ?? "").trim() !== ""
                    ? { ...form, gdpB: fromDisplayCurrency(Number(form.gdpB) * 1e9, baseline.economicDisplayCurrency) / 1e9 }
                    : form,
                changed, politicalActor: nextPoliticalActor,
            })
            : null;
        if(changed.has("capital")){
            const capital=String(form.capital||"").trim();
            if(!sheetBefore||!capital)throw Error("A capital needs an existing national record and a name.");
            patch={...patch,capital};
        }
        if (patch && JSON.stringify(sheetBefore) !== JSON.stringify(baseline.sheet)) throw new Error("The national statistics changed while this editor was open. Reset and try again.");
        if (patch) {
            nextSheet = applyCountryStatPatchToWorld(world, target, patch);
            if(changed.has("capital")&&nextSheet?.capital!==patch.capital)throw Error("This country cannot accept the proposed capital.");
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
        if (!cashPlan && !identityChanged && !politicsChanged && !patch && customEdit.intelligenceRating == null && !capabilityPatch) throw new Error("No writable changes were found.");
        const colorUrl = JSON_URLS.colors;
        const colors = rgb ? await readJson(colorUrl, { force: true }) : null;
        if (rgb && (!colors || typeof colors !== "object" || Array.isArray(colors))) throw new Error("Could not read the current color registry.");
        if (rgb && (existing.color || (Array.isArray(colors[target]) ? rgbToHex(colors[target]) : "")) !== baseline.form.color) throw new Error("The country color changed while this editor was open. Reset and try again.");
        const effective = { ...(cashPlan?{treasury:cashPlan.entry}:{}), identity: identityChanged ? { name: nextName, ...(rgb ? { color: colorHex } : {}) } : null, politicalWorld: Boolean(nextPoliticalActor), statistics: patch, intelligence: customEdit.intelligenceRating, capabilities: capabilityPatch };
        const afterKey = countryReviewStateKey(world, target, politicsChanged ? nextPoliticalActor : getPoliticalProfile(world, target), countryCapabilityFormFromWorld(world, target));
        const colorBeforeKey = rgb ? JSON.stringify(colors[target] ?? null) : null;
        if (!cashPlan && beforeKey === afterKey && (!rgb || colorBeforeKey === JSON.stringify(rgb))) throw new Error("No writable changes were found.");
        const planKey = JSON.stringify([beforeKey, afterKey, effective, colorBeforeKey]);

        const nativeUpdates = Object.entries(customEdit.patch || {}).filter(([key]) => key !== "customStats").flatMap(([key, value]) =>
            typeof value === "object" ? Object.entries(value).map(([field, reading]) => [key + "." + field, reading]) : [[key, value]]);
        const customUpdates = [...nativeUpdates, ...Object.entries(customEdit.patch?.customStats || {})];
        const customNotes = customUpdates.slice(0, 6).map(([key, value]) => key+": "+(typeof value==="object"?JSON.stringify(value):value));
        if (customUpdates.length > customNotes.length) customNotes.push(`and ${customUpdates.length - customNotes.length} more Stats edits`);
        const edits = [
            cashPlan?"reviewed treasury adjustment":"",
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
        const kind = cashPlan || wroteStats || (!hasCustomStatDefinition && hasComponentBaseline) ? "stats" : "polity";
        const summary = `Edited ${nextName} in the country editor${edits.length ? `: ${edits.join("; ")}` : ""}${politicalSummary ? `${edits.length ? "; " : ": "}Political World ${politicalSummary}` : ""}.`;
        const message = cashPlan ? "Country changes and treasury adjustment saved." : capabilityPatch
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
            {header(meta.title, "Edit the country as it stands today. Future events can still change it.")}
        <div ref={scrollRef} className="oh-cheats-country-scroll" inert={busy || undefined} aria-busy={busy} style={{ overflowY: "auto", paddingRight: "0.12rem" }}>
            <div className="ef-records ef-land-inline">
                <CountryChoice label="Country" value={target} polities={polities} onChange={code=>{if(selectTarget(code))setStatus("");}}
                    onMap={()=>beginClickMode("Pick a country by clicking a region it controls.",async props=>{
                        try{
                            const context=await captureMapAdminContext();
                            const world=await readWorldState({force:true,strict:true});
                            const view=mapAdminRegion(world,await territoryApi.catalog(world),String(props?.GID_1??props?.id??""));
                            await assertMapAdminContext(context);
                            if(!polities.some(p=>p.code===view.controller)||isDissolvedPolity(world,view.controller))throw Error("Choose land held by an active country.");
                            if(selectTarget(view.controller))setStatus("");
                        }catch(e){setStatus(e.message,"error");}finally{endClickMode();}
                    })}/>
            </div>

            {loading && (
                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.75rem", marginTop: "0.75rem" }}>
                    Loading canonical country state…
                </div>
            )}

            {target && !loading && !ready && <div role="status" className="oh-cheats-info">Country state is unavailable. <button type="button" disabled={busy} onClick={resetDraft} style={buttonStyle}>Reload country</button></div>}
            {target && ready && (
                <>
                    <div className="oh-cheats-country-tabs" role="group" aria-label="Country Editor">
                        {[["identity","Identity"],["politics","Politics"],["economy","Economy & Treasury"],["stats","Stats"],["military","Military"],["diplomacy","Diplomacy"],["territory","Territory"]].map(([id,label])=><button type="button" key={id} aria-pressed={page===id} onClick={()=>selectPage(id)}>{uiString(label)}</button>)}
                    </div>
                    {["territory","diplomacy"].includes(page)&&(linkWorld?.error
                        ? <p role="alert">Could not refresh country links. Reload the country to try again.</p>
                        : <CountryLinks api={territoryApi} world={linkWorld?.world??baseline.world} target={target} page={page} navigateTool={navigateTool}/>)}
                    <div hidden={page!=="identity"} data-country-page="identity">
                    <div className="ef-records ef-land-inline"><div className="ef-land-grid">
                    <section className="ef-record-card ef-land-stack">
                        <h3>National identity</h3>
                        <label style={{ ...labelStyle, marginTop: 0 }}>Display name</label>
                        <input
                            style={inputStyle}
                            value={form.name ?? ""}
                            onChange={(event) => change("name", event.target.value)}
                        />
                        {pairedField("Capital","capital",{disabled:!baseline.sheet})}
                        {!baseline.sheet&&<small>Capital editing requires a national statistics record.</small>}
                        <strong>Map colour</strong>
                        <ColourChoice value={form.color??""} onChange={value=>change("color",value)}/>
                    </section>
                    <NationalIdentity key={target} target={target} world={baseline.world} form={form}/>
                    </div></div></div>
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
                    {page==="economy"&&<section className="ef-records ef-land-inline">
                        <div className="ef-record-card ef-land-stack">
                            <h3>Treasury · 2026 USD</h3>
                            <strong>{baseline.treasuryCash?"$"+baseline.treasuryCash:"Balance unavailable"}</strong>
                            {baseline.canAdjustCash?<details>
                                <summary>Adjust treasury</summary>
                                <label>Amount to add or subtract<input aria-label="Treasury adjustment" type="text" maxLength={43} placeholder="+500,000.00" value={cashInput} onChange={e=>setCashInput(e.target.value)}/></label>
                                <small>Enter a negative amount to withdraw cash. The ledger records this separately from taxes and spending.</small>
                            </details>:<small>Only your own active treasury can be adjusted. A current ledger is required.</small>}
                            {cash?.error?<p role="alert">{cash.error}</p>:cash&&<p>Proposed balance · ${cash.after}</p>}
                        </div>
                    </section>}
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


// Simulation Reminders (runtime/gmChanges.js): the Game Master's standing facts,
// given to every AI in the game until they are withdrawn — and beneath them, the
// changes made by hand this round, which is exactly what the next time skip
// will be told. Nothing here costs a request.
const RemindersView = ({ meta, header, busy, status, statusFailed, game, runBusy }) => {
    const [world, setWorld] = useState(null);
    const [draft, setDraft] = useState("");
    const [page,setPage]=useState("active");
    const [composing,setComposing]=useState(false);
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
        const reset=()=>{epoch.current++;setComposing(false);setPage("active");setWorld(null);setContext(null);setDraft("");setEditText("");setEditingId(null);setEditBasis(null);setLoadError("The campaign changed. Reload the inspector.");};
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
        if(change.kind==="issue"){setDraft("");setComposing(false);}
        try{await load();}catch(error){setContext(null);setLoadError(error.message);throw Error("The reminder change was saved, but refreshing failed. "+error.message);}
        return message;
    }));
    const editing=editingId!==null;
    const value=editing?editText:draft;
    const cancel=()=>{
        if(editing){setEditingId(null);setEditBasis(null);}
        else {setDraft("");setComposing(false);}
    };
    const composer=(
        <div className="ef-record-card">
            <label>
                <strong>{editing?"Edit reminder":"What should the AI remember?"}</strong>
                <textarea autoFocus rows={4} maxLength={REMINDER_MAX_CHARS} disabled={blocked}
                    placeholder="The port of Riga is closed by ice. Ships must divert to Liepāja."
                    value={value} onChange={event=>(editing?setEditText:setDraft)(event.target.value)}/>
            </label>
            <div className="ef-record-line">
                <small>{value.length} / {REMINDER_MAX_CHARS}</small>
                <div className="ef-record-actions">
                    <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
                    <button type="button" className="ef-record-primary"
                        disabled={blocked||!value.trim()||(editing?value.trim()===editBasis?.text:reminders.length>=REMINDERS_LIMIT)}
                        onClick={()=>editing?perform({kind:"edit",shown:editBasis,text:value},"Reminder updated."):
                            perform({kind:"issue",text:value},"Reminder added.")}>
                        {editing?"Save changes":"Add reminder"}
                    </button>
                </div>
            </div>
        </div>
    );
    return <>
        {header(meta.title,meta.subtitle)}
        <div className="ef-records">
            <div className="ef-record-line">
                <div className="ef-record-tabs">
                    <button type="button" aria-pressed={page==="active"} onClick={()=>setPage("active")}>Active reminders · {reminders.length}/{REMINDERS_LIMIT}</button>
                    <button type="button" aria-pressed={page==="skip"} onClick={()=>setPage("skip")}>Next time skip</button>
                </div>
                <button type="button" disabled={busy||turnRunning} onClick={()=>runBusy(async()=>{
                    if((editing||composing)&&!window.confirm(uiString("Discard the reminder draft and reload?")))return;
                    await load();cancel();return "Reminders reloaded.";
                })}>Reload</button>
            </div>
            {loadError&&<p role="alert">{loadError}</p>}
            {status&&<p role={statusFailed?"alert":"status"}>{status}</p>}
            {!world&&!loadError&&<p>Loading reminders…</p>}
            {world&&page==="active"&&<>
                <div className="ef-record-line">
                    <small>AI leaders and advisers see these facts. Keep secret plans out.</small>
                    {!editing&&!composing&&reminders.length<REMINDERS_LIMIT&&
                        <button className="ef-record-primary" type="button" disabled={blocked} onClick={()=>setComposing(true)}>+ New reminder</button>}
                </div>
                {reminders.length>=REMINDERS_LIMIT&&<p>Withdraw a reminder to make room for another.</p>}
                {composing&&composer}
                {!reminders.length&&!composing&&<div className="ef-record-empty">
                    <h3>No active reminders</h3>
                    <p>Use a reminder for a fact the AI keeps forgetting, like a frozen port or a bridge under repair.</p>
                </div>}
                {reminders.map(entry=>editingId===entry.id?<div key={entry.id}>{composer}</div>:
                    <article key={entry.id} className="ef-record-card ef-record-line">
                        <div className="ef-record-body">
                            <div className="ef-record-text" data-no-translate>{entry.text}</div>
                            <small>{entry.date&&readable(entry.date)} {entry.round?<> · Round {entry.round}</>:null}</small>
                        </div>
                        <div className="ef-record-actions">
                            <button type="button" disabled={blocked||editing||composing} onClick={()=>{
                                setEditingId(entry.id);setEditBasis(entry);setEditText(entry.text);
                            }}>Edit</button>
                            <button type="button" className="ef-record-danger" disabled={blocked||editing||composing} onClick={()=>{
                                if(window.confirm(uiString("Withdraw this reminder? The next time skip will tell the AI it no longer applies. Earlier events stay in the timeline.")))
                                    perform({kind:"withdraw",shown:entry},"Reminder withdrawn.");
                            }}>Withdraw</button>
                        </div>
                    </article>)}
                <details><summary>How reminders work</summary>
                    <p>Each reminder stays active until withdrawn. Edit it when the facts change. Withdraw it when it ends.</p>
                    <p>Reminders guide the AI. A note about a closed port cannot block ships in the game engine.</p>
                </details>
            </>}
            {world&&page==="skip"&&<>
                <h3>Repeated every turn</h3>
                {!reminders.length&&<p>No active reminders.</p>}
                {reminders.map(entry=><div key={entry.id} data-no-translate className="ef-record-card ef-record-text">{entry.text}</div>)}
                <h3>One-time changes</h3>
                <small>The next time skip hears these changes once, alongside your active reminders.</small>
                {pending.length>GM_CHANGES_NARRATED_MAX&&<p>Only the latest {GM_CHANGES_NARRATED_MAX} changes are described individually. Earlier changes are counted.</p>}
                {!pending.length&&<p className="ef-record-empty">No manual changes this round.</p>}
                {pending.map(entry=><article key={entry.id} className="ef-record-card">
                    <small>{gmChangeKindLabel(entry.kind)}</small>
                    <div data-no-translate>{entry.summary}</div>
                </article>)}
            </>}
        </div>
    </>;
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


    const offeredTitle = offer && cleanEventText((Array.isArray(events) ? events : []).find((event) => cleanEventText(event?.id) === cleanEventText(offer.eventId))?.title);

    return <>
        {header(meta.title,meta.subtitle)}
        <div className="ef-records">
            <div className="ef-record-line">
                <input className="ef-record-body" type="search" aria-label="Search events" value={search}
                    onChange={e=>{setSearch(e.target.value);setLimit(30);}} placeholder="Search events"/>
                <small>{listed.length} {listed.length===1?"event":"events"}</small>
            </div>
            {status&&<p role={statusFailed?"alert":"status"}>{status}</p>}
            {sceneInProgress?<div className="ef-record-card ef-record-line">
                <strong>A scene is in progress</strong>
                <button type="button" className="ef-record-primary" onClick={openScene}>Resume scene</button>
            </div>:offer&&<div className="ef-record-card ef-record-line">
                <div className="ef-record-body"><small>Current offer</small><div data-no-translate>{offeredTitle||offer.eventId}</div></div>
                <div className="ef-record-actions">
                    <button type="button" disabled={busy||turnRunning} onClick={clearOffer}>Let it pass</button>
                    <button type="button" className="ef-record-primary" onClick={openScene}>Open scene</button>
                </div>
            </div>}
            {unseen.size>0&&<p>Finish revealing the last time skip before opening another scene.</p>}
            {world===null?<p>Loading events…</p>:!listed.length&&<p className="ef-record-empty">{query?"No matching events.":"Play a turn to see events here."}</p>}
            {listed.slice(0,limit).map((event,index)=>{
                const id=cleanEventText(event.id);
                const revealing=unseen.has(id);
                const eligible=isOfferableEvent(event);
                const showDate=isGameDate(event.date);
                const sameDate=index>0&&listed[index-1].date===event.date;
                return <div key={id||index}>
                    {!sameDate&&<h3 className="ef-record-date">{showDate?formatGameDateReadable(event.date):"Undated"}</h3>}
                    <article className="ef-record-line ef-record-rule">
                        <div className="ef-record-body">
                            <strong data-no-translate>{cleanEventText(event.title)||"Untitled event"}</strong>
                            <div><small className={eligible?"ef-record-highlight":""}>{eligible?"May appear during a time skip":"Manual only"}</small></div>
                        </div>
                        <button type="button" disabled={busy||turnRunning||unseen.size>0||revealing||sceneInProgress||!id||!showDate||compareGameDates(event.date,game?.gameDate)>0}
                            onClick={()=>offer?.eventId===id?openScene():offerEvent(event)}>{revealing?"Not revealed yet":"Open scene"}</button>
                    </article>
                </div>;
            })}
            {listed.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+30)}>Show {Math.min(30,listed.length-limit)} more</button>}
        </div>
    </>;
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
    const inspector=useRef(null);
    useEffect(()=>{
        if(creating||editingKey){
            inspector.current?.scrollTo(0,0);
            inspector.current?.focus({preventScroll:true});
        }
    },[creating,editingKey]);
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
        player: (events ?? []).filter(event=>event?.playerRelated).length,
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
                Leave blank if the event has no quotation.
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
            <summary style={{ cursor: "pointer", fontSize: "0.68rem", fontWeight: 750, ...(touch ? TOUCH_SUMMARY : null) }}>Event details</summary>
            <div style={{ marginTop: "0.55rem" }}>
                <span style={labelStyle}>Importance</span>
                <div className="ef-record-choices">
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
                <div className="ef-record-choices">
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
                        After a 12-second undo window the AI may send a diplomatic follow-up.
                    </span>
                </span>
            </label>
        </div>
    );

    const renderSelectedEvent=()=>{
        if(!editingKey||!editBasis)return <div className="ef-record-empty"><h3>Select an event to edit</h3>Its date, text and details will appear here.</div>;
        const event=editBasis,impact=eventImpactSummary(event),source=cleanEventText(event.source)||"scenario";
        const pendingReaction=pendingReactionFor(event);
        const candidates=(events??[]).filter(e=>e.id===event.id);
        const stale=candidates.length!==1||JSON.stringify(candidates[0])!==JSON.stringify(editBasis)||JSON.stringify(draftContext)!==JSON.stringify(context);
        return <><h3>Edit event</h3>{stale&&<p role="alert" className="ef-gm-hint">The selected event or campaign context changed. Reload the ledger and reopen the draft.</p>}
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
                                        The pending reaction will use the saved event. Its timer keeps running.
                                        </div>
                                    )}
                                    {impact.count > 0 && (
                                        <div style={{ background: "rgba(127,29,29,0.13)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, color: "rgba(254,202,202,0.78)", fontSize: "0.62rem", lineHeight: 1.4, marginTop: "0.5rem", padding: "0.45rem 0.52rem" }}>
                                        <strong>Applied effects</strong> · {impact.text}. Editing this event leaves these effects unchanged.
                                        </div>
                                    )}
                                    <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.56rem", marginTop: "0.45rem", overflowWrap: "anywhere" }}>
                                        ID {event.id} · source {source}
                                    </div>
                                    <div className="ef-record-actions ef-event-footer">
                                        <button type="button" className="ef-record-danger" disabled={blocked||stale}
                                            onClick={()=>{
                                                const warning=uiString("Delete this event from the timeline? Applied effects stay in the world.");
                                                if(!window.confirm(warning+"\n\n"+event.title+(impact.count?"\n"+impact.text:"")+(pendingReaction?"\n"+uiString("This also cancels the pending diplomatic reaction."):"")))return;
                                                void runBusy(async()=>{
                                                    await persist({shown:event,remove:true,summary:"Deleted the event "+cleanEventText(event.title)+" from the timeline. Applied effects remain."},draftContext);
                                                    setEditingKey(null);
                                                    setEditBasis(null);
                                                    return pendingReaction?"Event deleted and pending reaction cancelled.":"Event deleted.";
                                                });
                                            }}>Delete event</button>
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
                                            Save changes
                                        </button>
                                        <button type="button" className="oh-tap-row" disabled={busy} onClick={() => { setEditingKey(null); setEditForm({}); }} style={buttonStyle}>Cancel</button>
                                    </div>
                                </div></>;
    };



    return (
        <>
        {header(meta.title, meta.subtitle)}
        <div className="ef-records ef-event-board" data-draft={Boolean(creating||editingKey)}>
            <div className="ef-record-line">
                <small>{filtered.length} of {counts.total} events</small>
                <div className="ef-record-actions">
                    <button type="button" disabled={busy||turnRunning} onClick={()=>runBusy(async()=>{if(editingKey||creating){if(!window.confirm(uiString("Discard the event draft and reload?")))return;}await load();setEditingKey(null);setEditBasis(null);setCreating(false);return "Event ledger reloaded.";})}>Reload</button>
                    <button type="button" className="ef-record-primary" disabled={blocked} onClick={beginCreate}>+ Add event</button>
                </div>
            </div>
            {loadError&&<p role="alert" className="ef-gm-hint">{loadError}</p>}
            {status&&<div role={statusFailed?"alert":"status"}>{status}</div>}
            <div className="ef-event-registry">
                <div className="ef-event-browser">
                    <div className="ef-record-line">
                        <input type="search" className="ef-record-body" value={search} aria-label="Search timeline"
                            onChange={event=>{setSearch(event.target.value);setLimit(80);}} placeholder="Search title, description, date or type"/>
                        <select aria-label="Sort events" value={sort} onChange={event=>setSort(event.target.value)}>
                            <option value="newest">Newest first</option>
                            <option value="oldest">Oldest first</option>
                        </select>
                    </div>
                    <div className="ef-record-tabs">
                        {[["all","All"],["campaign","Campaign"],["notable","Notable"],["player","Player"],["manual","Manual"]].map(([value,label])=>(
                            <button key={value} type="button" aria-pressed={filter===value} onClick={()=>{setFilter(value);setLimit(80);}}>
                                {uiString(label)} {value==="all"?counts.total:counts[value]}
                            </button>
                        ))}
                    </div>
                    <div className="ef-event-list" key={JSON.stringify([filter,search,sort])}>
                {events === null && !loadError && <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.74rem", padding: "0.5rem" }}>Loading canonical timeline…</div>}
                {events !== null && filtered.length === 0 && <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.74rem", padding: "0.5rem" }}>No matching events.</div>}

                {filtered.slice(0, limit).map(({ event, editorKey }) => {
                    const isEditing = editingKey!==null && event.id===editBasis?.id && eventReactionIdentity(event)===eventReactionIdentity(editBasis) && events.filter(e=>e.id===event.id).length===1;
                    const impact = eventImpactSummary(event);
                    const major = cleanEventText(event.importance).toLowerCase() === "major";
                    const manual = sourceGroup(event) === "manual";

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
                        <div key={editorKey} className="ef-event-item" data-selected={isEditing}>
                            <button type="button" aria-pressed={isEditing} className="ef-event-select" disabled={blocked}
                                onClick={()=>{if(!isEditing)beginEdit(event,editorKey);else inspector.current?.focus();}}>
                                <small data-no-translate>{isGameDate(event.date)?formatGameDateReadable(event.date):event.date||"Undated"}</small>
                                <strong data-no-translate>{event.title||"Untitled event"}</strong>
                                <span className="ef-record-actions">
                                {major && <span style={eventBadgeStyle("rgba(251,191,36,0.85)")}>Major</span>}
                                {event.notable && <span style={eventBadgeStyle("#e4e4e7")}>Notable</span>}
                                {event.playerRelated && <span style={eventBadgeStyle("rgba(96,165,250,0.85)")}>Player</span>}
                                {manual && <span style={eventBadgeStyle("rgba(52,211,153,0.85)")}>Manual</span>}
                                {event?.quote?.text && <span style={eventBadgeStyle("rgba(148,163,184,0.82)")}>Quote</span>}
                                {pendingReaction && <span style={eventBadgeStyle("rgba(52,211,153,0.9)")}>NPC reaction pending · {pendingReactionSeconds}s</span>}
                                {!pendingReaction && reactionResult === "sent" && <span style={eventBadgeStyle("rgba(96,165,250,0.85)")}>NPC chat sent</span>}
                                {impact.count > 0 && <span title={impact.text} style={eventBadgeStyle("rgba(248,113,113,0.82)")}>State-linked · {impact.count}</span>}
                                <span style={eventBadgeStyle()}>{cleanEventText(event.kind) || "world"}</span>
                                </span>
                                {event.description&&<span className="ef-event-excerpt" data-no-translate>{event.description}</span>}
                            </button>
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



                        </div>
                    );
                })}

                {filtered.length > limit && (
                    <button type="button" className="oh-tap-row" onClick={() => setLimit((value) => value + 80)} style={{ ...buttonStyle, width: "100%" }}>
                        Show 80 more · {filtered.length - limit} remaining
                    </button>
                )}
            </div>
                </div>
                <section ref={inspector} tabIndex={-1} className="ef-event-inspector" aria-label="Event inspector">
                    {creating?<div>
                        <h3>Add event</h3>
                        <small>This adds a timeline entry.</small>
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
                        <textarea rows={4} style={{ ...inputStyle, lineHeight: 1.4, resize: "vertical" }} value={createForm.description ?? ""} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} placeholder="Describe what happened…" />
                    </label>
                    {renderQuoteEditor(createForm, setCreateForm)}
                    {renderMetadataEditor(createForm, setCreateForm)}
                    {renderNpcReactionEditor(createForm, setCreateForm)}
                    <div className="ef-record-actions ef-event-footer">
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
                                setSearch("");
                                setFilter("all");
                                setSort("newest");
                                setLimit(80);
                                return createForm.allowNpcReactions
                                    ? `Exact event added: ${title}. NPC reactions may arrive after the 12-second undo window.`
                                    : `Exact event added to canonical history and linked to the Events panel: ${title}`;
                            })}
                            style={{ ...primaryButtonStyle, flex: 1 }}
                        >
                            Add event
                        </button>
                        <button type="button" className="oh-tap-row" disabled={busy} onClick={() => { setCreating(false); setCreateForm({}); }} style={buttonStyle}>Cancel</button>
                    </div>
                </div>
                    :renderSelectedEvent()}
                </section>
            </div>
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

const territoryApi={
    capture:captureMapAdminContext,assert:assertMapAdminContext,loadPolities,lock:withMapAdminLock,
    async catalog(world){
        const [{filterToRenderedRegions},catalog]=await Promise.all([import("../AI/promptContext.js"),loadRegionCatalog()]);
        return filterToRenderedRegions(catalog,world);
    },
};
const ToolView = ({ tool, header, busy, status, statusFailed, game, polities, refresh, runBusy, beginClickMode, endClickMode, setStatus, navigateTool, initialCountry, initialRequest, dirtyRef, mapRef, closePanel }) => {
    const meta = TOOLS.find((entry) => entry.id === tool);
    const [text, setText] = useState(()=>tool==="master-ai"?initialRequest||"":"");
    const [gmMode, setGmMode] = useState("auto");
    const [gmPreview, setGmPreview] = useState(null);
    const [gmEditOpen, setGmEditOpen] = useState(false);
    const [gmEditText, setGmEditText] = useState("");
    const [gmApplyResult, setGmApplyResult] = useState(null);
    const [gmExpandedSections, setGmExpandedSections] = useState({});
    const [gmRevisionRows,setGmRevisionRows]=useState([]);
    const [gmChat, setGmChat] = useState(false);
    const [gmUndo, setGmUndo] = useState(null);
    const [gmPending, setGmPending] = useState(null);
    const [gmAnswers, setGmAnswers] = useState({});
    const [gmNeedsPreview, setGmNeedsPreview] = useState(false);
    const [gmLocal, setGmLocal] = useState(null);
    const [gmWorking, setGmWorking] = useState("");
    const gmReviewRef = useRef(null);
    const clearGmDraft = () => {
        setGmUndo(null);
        setGmPending(null);
        setGmAnswers({});
        setGmNeedsPreview(false);
        setGmLocal(null);
        setGmEditOpen(false);
        setGmEditText("");
        setGmApplyResult(null);
        setGmExpandedSections({});
        setGmRevisionRows([]);
    };
    const gmEpoch=useRef(0);
    const gmTurnRunning=useTurnRunning(tool==="master-ai"||tool==="history-document"||tool==="roll-back-turn");
    const gmLiveGame=useRuntimeState("game");
    const simulationCampaign=useRef(getLibraryState()?.activeGameId);
    const [fields, setFields] = useState({});
    const [items, setItems] = useState(null);
    const [editingId, setEditingId] = useState(null);
    const [regionReview, setRegionReview] = useState(null);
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
            cityWorld:{cityPopulations:world.cityPopulations,cityRenames:world.cityRenames,countryStats:world.countryStats,markers:world.markers},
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
            // The time skip plans against the round it will produce.
            status:describeHistoryConsolidation({world,events,chats,actions,game:liveGame},{round:(Number(liveGame.round)||0)+1}),
            totalEvents:events.length};
        setItems(data);setFields({});setEditingId(null);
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

    const applyAdminMarkerOps = async (markerOps,removeAll=false) => withMapAdminLock(async () => {
        const context=items?.context;
        const liveGame=await assertMapAdminContext(context);
        const catalog=await loadRegionCatalog();
        const eventId="admin-map-feature-" + Date.now().toString(36);
        let accepted=false;
        try {
            const saved=await mutateWorldState(async world=>{
                await assertMapAdminContext(context);
                if (Boolean(world.customCities)!==items.customCities) throw new Error("The active scenario city layer changed. Reload the registry.");
                const next=prepareMapMarkerImpact({world,catalog,ops:markerOps,expectedMarkers:items.markers,removeAll,game:liveGame,eventId});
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
        if(!["regions","edit-feature","add-feature"].includes(tool))return undefined;
        const changed=()=>{setFields({});setEditingId(null);setRegionReview(null);setItems({loadError:"The campaign changed. Reload the inspector."});};
        window.addEventListener("oh:active-game-changed",changed);
        return ()=>window.removeEventListener("oh:active-game-changed",changed);
    },[tool]);

    useEffect(()=>{
        if(!["master-ai","history-document"].includes(tool))return undefined;
        const changed=()=>{gmEpoch.current++;setGmPreview(null);clearGmDraft();setGmChat(false);setGmMode("auto");setText("");setItems({loadError:"The campaign changed. Reload the inspector."});setFields({});setEditingId(null);};
        window.addEventListener("oh:active-game-changed",changed);
        const invalidate=()=>{gmEpoch.current++;};
        return ()=>{invalidate();window.removeEventListener("oh:active-game-changed",changed);};
    },[tool]);

    // Tools that browse existing data load it on entry.
    useEffect(() => {
        setItems(null);
        setEditingId(null);
        setGmPreview(null);
        clearGmDraft();
        setGmChat(false);
        setGmMode("auto");
        setRegionReview(null);
        setFields({});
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
        if (tool === "edit-feature" || tool === "add-feature") {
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
    if (["edit-feature","add-feature"].includes(tool) && !items?.context) return <>{header(meta.title,meta.subtitle)}<div className="oh-cheats-info" role="status">{items?.loadError ? <><p>Map registry is unavailable.</p><p data-no-translate="">{items.loadError}</p><button type="button" disabled={busy} style={buttonStyle} onClick={()=>runBusy(async()=>{await loadMapFeatureData();return "Registry reloaded.";})}>Reload registry</button></> : "Loading map registry."}{statusLine}</div></>;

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

    if(["groups","puppets","add-country","annex-country","annex-regions"].includes(tool)){
        return <TerritoryTools api={territoryApi} {...{tool,meta,header,busy,status,statusFailed,runBusy,setStatus,beginClickMode,endClickMode,refresh,initialCountry}}/>;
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
                setStatus={setStatus} navigateTool={navigateTool}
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
        const eventRef = (entry) => "event " + (entry._eventIndex + 1);
        const eventNumbers = indexes => Array.isArray(indexes) ? indexes.map(index => Number(index) + 1).join(", ") : "";
        const fieldLabel = path => path.split("/").slice(1).filter(part => part !== "impacts")
            .map(part => {
                if (/^\d+$/.test(part)) return String(Number(part) + 1);
                const words = part.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
                return ({ events: "Event", unitOps: "Unit order", toLat: "Destination latitude",
                    toLng: "Destination longitude", unitId: "Unit", regionId: "Region" })[part] ?? words;
            }).join(" · ");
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

        const visibleDifferences = gmRevisionRows.filter(row => !["/id", "/summary"].includes(row.path)
            && !/^\/events\/\d+\/id$/.test(row.path));
        const gmEvents = gmMode === "exact-event" || gmMode === "world-intervention";
        const gmTargets = gmEditOpen ? gmEditTargets(transaction) : [];
        const gmLocked = gmBlocked || gmEditOpen || gmUncertain;
        const gmCanApply = gmPreview && !gmLocked && !gmNeedsPreview && !gmApplied && !gmStale && !gmPending;
        const gmChoose = (mode, chat = false) => {
            if (gmLocked || (gmMode === mode && gmChat === chat)) return;
            if ((gmPending || (gmPreview && !gmApplied)) && !window.confirm(uiString("Discard this preview and keep the request?"))) return;
            clearGmDraft();
            setGmPreview(null);
            setGmMode(mode);
            setGmChat(chat);
            setStatus("");
        };
        const gmRequest = value => {
            setText(value);
            setGmPending(null);
            setGmAnswers({});
            setGmNeedsPreview(true);
            setStatus("");
        };
        const gmPick = target => {
            const epoch = gmEpoch.current;
            beginClickMode(target ? "Choose a new destination" : "Choose a place for the request", props => {
                try {
                    if (epoch !== gmEpoch.current) return;
                    if (!props?.lngLat) throw new Error("Choose a point on the map.");
                    const point = mapAdminCoordinates(props.lngLat.lng, props.lngLat.lat);
                    if (target) setGmLocal({ ...target, input: point });
                    else {
                        const region = String(props.NAME_1 || props.name || "").trim();
                        gmRequest([text.trimEnd(), region, "(" + point.lat + ", " + point.lng + ")"].filter(Boolean).join(" "));
                    }
                } catch (error) {
                    setStatus(error.message, "error");
                } finally {
                    endClickMode();
                }
            });
        };
        const gmWork = (phase, work) => runBusy(async () => {
            setGmWorking(phase);
            try { return await work(); }
            finally { setGmWorking(""); }
        });
        const gmGenerate = async () => {
            if (gmLocked || !text.trim()) return;
            const epoch = gmEpoch.current;
            setGmNeedsPreview(true);
            const result = gmPending || gmMode === "direct"
                ? await previewGameMasterCommand(text.trim(), {
                    mode: gmMode, correctionOnly: gmMode === "direct", pending: gmPending, answers: gmAnswers,
                })
                : await previewGameMasterCommand(text.trim(), { mode: gmMode });
            assertGmResponse(epoch, result);
            if (result.questions?.length) {
                setGmPending(result);
                setGmAnswers({});
                return "Choose a unit to finish the preview. Nothing has changed.";
            }
            const previous = gmPreview;
            clearGmDraft();
            setGmRevisionRows(previous && !gmApplied ? gmRevisionDiff(previous.transaction, result.transaction) : []);
            setGmPreview(result);
            requestAnimationFrame(() => gmReviewRef.current?.focus());
            return "Preview ready. Nothing has changed.";
        };
        const finishGmEdit = result => {
            setGmUndo(gmPreview);
            setGmRevisionRows(gmRevisionDiff(gmPreview.transaction, result.transaction));
            setGmLocal(null);
            setGmEditOpen(false);
            setGmEditText("");
            setGmExpandedSections({});
        };
        const gmApplyFailed = (epoch, error) => {
            if (epoch === gmEpoch.current) {
                if (error?.code === "GM_STALE_PREVIEW") setGmNeedsPreview(true);
                else setGmApplyResult({ uncertain: true });
            }
            throw error;
        };
        const gmEditLocal = async () => {
            const epoch = gmEpoch.current;
            const result = await previewGameMasterRevision(gmPreview, gmLocal.label, { path: gmLocal.path, value: gmLocal.input });
            assertGmResponse(epoch, result);
            finishGmEdit(result);
            setGmPreview(result);
            return "Preview updated. Nothing has been applied.";
        };


        const countChip = (label, value) => value > 0 && (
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
            {header(meta.title, "Preview changes before applying them. Time stays where it is.")}
            <div className="ef-gm-workspace" data-review={Boolean(gmPreview)} style={{ overflowY: "auto" }}>
                <div className="ef-gm-toolbar">
                    <div className="ef-gm-family-tabs" role="group" aria-label="Game Master mode">
                        <button type="button" disabled={gmLocked} aria-pressed={gmMode === "auto"} onClick={() => gmChoose("auto")}>Freeform</button>
                        <button type="button" disabled={gmLocked} aria-pressed={gmMode === "direct"} onClick={() => gmChoose("direct", PRIVATE_BUILD)}>OOC</button>
                        <button type="button" disabled={gmLocked} aria-pressed={gmEvents} onClick={() => gmChoose("exact-event")}>Add events</button>
                    </div>
                    {PRIVATE_BUILD && gmMode === "direct" &&
                        <button type="button" className="ef-button" disabled={gmLocked} onClick={() => gmChoose("direct", !gmChat)}>
                            {gmChat ? "Make a correction" : "Back to discussion"}
                        </button>}
                </div>
                {gmTurnRunning && <p className="ef-gm-hint ef-gm-full">Finish the current turn before changing the world.</p>}
                <div className="ef-gm-full" hidden={!gmChat}>
                    {PRIVATE_BUILD&&<GmDiscussion gameDate={gmLiveGame?.gameDate} busy={busy} turnRunning={gmTurnRunning} runBusy={runBusy} onDraft={draft=>{
                        if (gmLocked) return;
                        if (text.trim() && !window.confirm(uiString("Replace the current GM request?"))) return;
                        clearGmDraft();
                        setText(draft);setGmPreview(null);
                        setGmChat(false);
                        setGmMode("direct");
                    }}/>}
                </div>
                {!gmChat && <section className="ef-gm-request" aria-label="GM transaction request" inert={busy||undefined}>
                    {gmEvents && <div className="ef-gm-family-tabs" role="group" aria-label="Timeline entries">
                        <button type="button" disabled={gmLocked} aria-pressed={gmMode === "exact-event"} onClick={() => gmChoose("exact-event")}>One event</button>
                        <button type="button" disabled={gmLocked} aria-pressed={gmMode === "world-intervention"} onClick={() => gmChoose("world-intervention")}>One or more events</button>
                    </div>}
                    <label className="ef-gm-question" htmlFor="ef-gm-request">
                        {gmEvents ? "What happened?" : gmMode === "direct" ? "What needs correcting?" : "What should change?"}
                    </label>
                    <textarea id="ef-gm-request" value={text} disabled={gmLocked}
                        onChange={event => gmRequest(event.target.value)} rows={5}
                        placeholder={gmEvents ? "Describe the event, its date and its effects."
                            : gmMode === "direct" ? "Correct Latvia's population without adding an event."
                            : "Latvia and Estonia sign a defence pact. Move the Guard to Riga."}
                        className="ef-gm-discussion-input" />
                    <p className="ef-gm-hint">{gmEvents ? "Review the timeline entries and their effects together."
                        : gmMode === "direct" ? "Corrections leave the timeline alone."
                        : "You can ask for several changes together."}</p>
                    {statusFailed && !gmEditOpen && !gmUncertain && <div role="alert">{statusLine}</div>}
                    {gmPending && <div className="ef-gm-choice">
                        <strong>Which unit did you mean?</strong>
                        <button type="button" className="ef-button" disabled={gmBlocked}
                            onClick={() => {
                                setGmPending(null);
                                setGmAnswers({});
                                setStatus("");
                            }}>Discard draft and keep request</button>
                        {gmPending.questions.map(q => <label key={q.key} className="ef-gm-discussion-label">
                            <span data-no-translate="">{q.title} · {q.action} · {q.name}</span>
                            <select className="ef-gm-discussion-input" value={gmAnswers[q.key] || ""}
                                disabled={gmBlocked} onChange={e => setGmAnswers({ ...gmAnswers, [q.key]: e.target.value })}>
                                <option value="">Choose a unit</option>
                                {q.options.map(u => <option key={u.id} value={u.id} data-no-translate="">
                                    {[u.ownerCode, u.name, u.lat, u.lng, u.id].filter(x => x != null).join(" · ")}
                                </option>)}
                            </select>
                        </label>)}
                        <p className="ef-gm-hint">The other changes are saved in this draft. Choosing a unit uses no extra AI request.</p>
                    </div>}
                    <div className="ef-gm-actions">
                        <button type="button" className="ef-button" disabled={gmLocked || !!gmPending} onClick={() => gmPick(null)}>Choose on map</button>
                        <button type="button" className="ef-button" style={primaryButtonStyle}
                            disabled={gmLocked || !text.trim() || gmPending?.questions.some(q => !gmAnswers[q.key])}
                            onClick={() => gmWork("preview", gmGenerate)}>
                            {gmWorking === "preview" ? "Preparing preview…" : gmPending ? "Finish preview" : gmPreview ? "Rebuild preview" : "Preview changes"}
                        </button>
                    </div>
                </section>}
                {gmPreview && <section className="ef-gm-review" ref={gmReviewRef} tabIndex={-1} aria-label="GM transaction review" inert={busy||undefined}>
                    {gmNeedsPreview && !gmApplied && <p role="alert" className="ef-gm-hint">This is the previous result. Rebuild the preview before applying.</p>}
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
                                <div style={{ color: gmApplied ? "#86efac" : "#93c5fd", fontSize: "0.65rem", fontWeight: 800, letterSpacing: "0.08em" }}>{gmUncertain ? "APPLICATION STATUS UNCERTAIN" : gmStale&&!gmApplied ? "STALE PREVIEW" : gmApplied ? "APPLIED" : "PREVIEW · NOTHING APPLIED"}</div>
                                <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.62rem", marginTop: "0.16rem" }}>
                                    {gmPreview.date || "Current date"}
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
                            <p className="ef-gm-hint">
                                <strong>Auto mode selected:</strong>{" "}{{ direct: "Direct change", "exact-event": "One event", "world-intervention": "World intervention" }[gmPreview.mode]}
                                {gmPreview.modeReason && <span data-no-translate=""> · {gmPreview.modeReason}</span>}
                            </p>
                        )}

                        {gmUncertain && <div className="ef-gm-choice">
                            <p role="alert">Apply was interrupted. Check the saved record before trying again.</p>
                            <button type="button" className="ef-button" disabled={gmBlocked} onClick={() => gmWork("receipt", async () => {
                                const epoch = gmEpoch.current;
                                assertGmResponse(epoch, gmPreview);
                                const world = await readWorldState({ force: true, strict: true });
                                const live = await readGameData({ force: true, strict: true });
                                assertGmResponse(epoch, gmPreview);
                                assertGmReviewBasis(gmPreview.reviewBasis, String(getLibraryState()?.activeGameId ?? ""), String(JSON_URLS.game), live);
                                const receipt = gmReviewedChanges(gmPreview, world.gmAudit);
                                if (!receipt) throw new Error("No matching receipt yet. Check the world and any separate flag changes. Do not repeat this request.");
                                setGmApplyResult(receipt);
                                return "The saved record confirms this change.";
                            })}>Check saved record</button>
                            {statusLine}
                        </div>}
                        {gmStale && !gmApplied && <div role="alert" className="ef-gm-choice">
                            This preview belongs to an earlier campaign context. Generate a fresh preview.
                            {gmEditOpen && <button type="button" className="ef-button" disabled={gmBlocked} onClick={() => {
                                if (!window.confirm(uiString("Discard the unfinished edit and keep the original request?"))) return;
                                clearGmDraft();
                                setGmPreview(null);
                            }}>Discard stale edit</button>}
                        </div>}
                        {!gmNeedsPreview && !gmApplied && !gmUncertain && !gmStale && (
                            <div style={{ marginTop: "0.65rem" }}>
                                <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", justifyContent: "space-between" }}>
                                    <button
                                        type="button"
                                        className="oh-tap-row"
                                        disabled={gmBlocked}
                                        onClick={() => {
                                            if (gmEditOpen && (gmEditText.trim() || gmLocal?.input !== gmLocal?.original)
                                                && !window.confirm(uiString("Discard this edit and return to the last preview?"))) return;
                                            setGmEditOpen(!gmEditOpen);
                                            setGmEditText("");
                                            setGmLocal(null);
                                            setStatus("");
                                        }}
                                        style={{ ...buttonStyle, fontSize: "0.68rem", padding: "0.38rem 0.65rem" }}
                                    >
                                        {gmEditOpen ? "Cancel Edit" : "Edit Preview"}
                                    </button>
                                    {gmUndo && !gmEditOpen && <button type="button" className="ef-button" disabled={gmBlocked}
                                        onClick={() => {
                                            setGmRevisionRows(gmRevisionDiff(gmPreview.transaction, gmUndo.transaction));
                                            setGmPreview(gmUndo);
                                            setGmUndo(null);
                                            setStatus("Last edit undone.");
                                        }}>Undo last edit</button>}
                                    {gmPreview.revisionCount > 0 && (
                                        <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.64rem" }}>
                                            {`Revision ${gmPreview.revisionCount}`}
                                        </span>
                                    )}
                                </div>
                                {gmEditOpen && <div className="ef-gm-choice">
                                    {statusFailed && <div role="alert">{statusLine}</div>}
                                    {gmTargets.length > 0 && <label className="ef-gm-discussion-label">How do you want to edit?
                                        <select className="ef-gm-discussion-input" value={gmLocal?.path || ""} disabled={gmBlocked}
                                            onChange={event => {
                                                const field = gmTargets.find(target => target.path === event.target.value);
                                                if (gmLocal && gmLocal.input !== gmLocal.original && !window.confirm(uiString("Discard this field edit?"))) return;
                                                const original = field?.kind === "move" ? null : field?.value;
                                                setGmLocal(field ? { ...field, input: original, original } : null);
                                            }}>
                                            <option value="">Describe the change</option>
                                            {gmTargets.map(target => <option key={target.path} value={target.path}>{target.label}</option>)}
                                        </select>
                                    </label>}
                                    {gmLocal ? <>
                                        {gmLocal.kind === "move" ? <>
                                            <div data-no-translate="">{[gmLocal.value.toLat, gmLocal.value.toLng].join(", ")} → {gmLocal.input ? [gmLocal.input.lat, gmLocal.input.lng].join(", ") : "…"}</div>
                                            <button type="button" className="ef-button" disabled={gmBlocked} onClick={() => gmPick(gmLocal)}>Choose destination on map</button>
                                            <p className="ef-gm-hint">Only the destination changes. Check whether the event text also needs editing.</p>
                                        </> : <label className="ef-gm-discussion-label">{gmLocal.label}
                                            <textarea className="ef-gm-discussion-input" rows={3} value={gmLocal.input} disabled={gmBlocked}
                                                onChange={event => setGmLocal({ ...gmLocal, input: event.target.value })} />
                                        </label>}
                                        <button type="button" className="ef-button" disabled={gmBlocked || !gmLocal.input || gmLocal.input === gmLocal.original}
                                            onClick={() => gmWork("edit", gmEditLocal)}>Update preview without AI</button>
                                    </> : <>
                                        <label className="ef-gm-discussion-label" htmlFor="gm-preview-revision">What should change?</label>
                                        <textarea id="gm-preview-revision" className="ef-gm-discussion-input"
                                            aria-label="GM preview revision instructions" value={gmEditText} disabled={gmBlocked}
                                            onChange={event => setGmEditText(event.target.value)} rows={3}
                                            placeholder="Keep the pact, but change the signing date." />
                                        <button type="button" className="ef-button" disabled={gmBlocked || !gmEditText.trim()}
                                            onClick={() => gmWork("edit", async () => {
                                                const epoch = gmEpoch.current;
                                                const result = await previewGameMasterRevision(gmPreview, gmEditText.trim());
                                                assertGmResponse(epoch, result);
                                                finishGmEdit(result);
                                                setGmPreview(result);
                                                return "Revised preview ready. Nothing has been applied.";
                                            })}>{gmWorking === "edit" ? "Revising…" : "Revise with AI"}</button>
                                    </>}
                                    <p className="ef-gm-hint">Apply is paused until you finish or cancel this edit.</p>
                                </div>}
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

                        {visibleDifferences.length > 0 && <div className="ef-gm-choice">
                            <strong>What changed in this preview</strong>
                            {visibleDifferences.slice(0, 6).map(row => (
                                <div key={row.path}>
                                    <small data-no-translate="">{fieldLabel(row.path)}</small>
                                    <div className="ef-gm-diff-values">
                                        <div><small>Before</small><div data-no-translate="">{gmDiffExcerpt(row.before, row.after)}</div></div>
                                        <div><small>After</small><div data-no-translate="">{gmDiffExcerpt(row.after, row.before)}</div></div>
                                    </div>
                                </div>
                            ))}
                        </div>}
                        {visibleDifferences.length > 6 && <p className="ef-gm-hint">Showing the first six changes. Expand the details for the full comparison.</p>}
                        <details key={gmPreview.id + ":" + String(gmPreview.revisionCount ?? 0)}>
                            <summary>{gmRevisionRows.length ? "Review differences and exact changes" : "Inspect exact changes"}</summary>
                            <GmTransactionInspector key={gmPreview.id+":"+String(gmPreview.revisionCount??0)} preview={gmPreview} revisionDiff={gmRevisionRows}/>
                        </details>
                        {events.length > 0 && (
                            <div style={{ marginTop: "0.7rem" }}>
                                <div style={{ ...labelStyle, marginBottom: "0.3rem", marginTop: 0 }}>Authored events</div>
                                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                                    {events.map((event, index) => (
                                        <div key={event.id || `${event.date}-${index}`} style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))", borderRadius: 8, padding: "0.5rem 0.55rem" }}>
                                            <div style={{ color: "rgba(147,197,253,0.82)", fontSize: "0.61rem" }}>EVENT {index + 1} · {event.date || "undated"}</div>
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
                                            {Array.isArray(entry.eventIndexes) && entry.eventIndexes.length > 0 ? <span style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}> · events {eventNumbers(entry.eventIndexes)}</span> : null}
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
                                                Participants: {entry.participants?.join(", ") || "—"} · Events: {eventNumbers(entry.eventIndexes) || "—"}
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
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {eventNumbers(entry.eventIndexes) || "—"}{entry.note ? ` · ${entry.note}` : ""}</div>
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
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {eventNumbers(entry.eventIndexes) || "—"}{entry.summary ? ` · ${entry.summary}` : ""}</div>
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
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {eventNumbers(entry.eventIndexes) || "—"}{entry.terms ? ` · ${entry.terms}` : ""}</div>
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
                                            <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "0.1rem" }}>Events: {eventNumbers(entry.eventIndexes) || "—"}{entry.note ? ` · ${entry.note}` : ""}</div>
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
                            disabled={!gmCanApply}
                            title={gmApplied ? "This exact transaction has already been applied." : "Apply exactly the validated preview above. No second AI call."}
                            onClick={() => runBusy(async () => {
                                if (!gmCanApply) return "Finish reviewing this preview first.";
                                // Native validation of the retained operations is not
                                // proof that every requested change survived. Require
                                // explicit acceptance of any omissions before Apply.
                                if (gmNotes.length > 0 && !window.confirm("Some requested operations were left out of this preview. Apply the partial transaction anyway?")) {
                                    return "Partial transaction not applied.";
                                }
                                const epoch=gmEpoch.current;
                                assertGmResponse(epoch,gmPreview);
                                const result = await applyGameMasterPreview(gmPreview).catch(error=>{
                                    return gmApplyFailed(epoch, error);
                                });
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
                                position: "sticky",
                                bottom: "0.45rem",
                                boxShadow: "0 -6px 12px rgba(8,12,20,0.45)",
                            display: gmEditOpen || gmUncertain || gmNeedsPreview ? "none" : undefined,
                                marginTop: "0.75rem",
                                opacity: busy || gmApplied ? 0.52 : 1,
                                width: "100%",
                                zIndex: 4,
                            }}
                        >
                            {busy && !gmWorking ? "Applying…" : gmApplied ? "Applied ✓" : gmEditOpen ? "Finish editing to apply" : "Apply changes"}
                        </button>
                        <div style={{ color: gmApplied ? "rgba(134,239,172,0.72)" : "rgba(255,255,255,0.4)", fontSize: "0.64rem", lineHeight: 1.35, marginTop: "0.35rem", textAlign: "center" }}>
                            {gmApplied
                                ? `Applied as ${gmApplyResult.transactionId}. Date and round were not advanced.`
                                : "Only the reviewed changes will be applied."}
                        </div>
                        <GmApplyReceipt receipt={gmApplyResult}/>
                    </div>
                )}
              </section>}
                {!statusFailed && !gmUncertain && status && <div className="ef-gm-status" role="status">{statusLine}</div>}
            </div>
            </>
        );
    }

    if (tool === "history-document") {
        const data = items;
        const doc = data?.document ?? null;
        const passes = data?.passes ?? [];
        const sections=historySections(doc);
        const selected=sections.find(s=>s.key===fields.section);
        const savedText=selected?.text??data?.seeded??"";
        const draft=fields.document??savedText;
        const dirty=draft!==savedText;
        const confirmingReset=editingId==="reset-history";
        const locked=busy||gmTurnRunning||!data?.context;
        const writing=editingId==="write-history";
        const forecast=data?.status;
        const writeHistory=(reset=false,flatten=false)=>withMapAdminLock(async()=>{
            const epoch=gmEpoch.current,liveGame=await assertMapAdminContext(data.context);
            const saved=await mutateWorldState(async world=>{
                await assertMapAdminContext(data.context);
                if(epoch!==gmEpoch.current)throw new Error("The campaign changed. Reload the inspector.");
                return prepareHistoryEdit(world,data.basis,draft,liveGame,{reset,flatten,section:reset?null:fields.section??null});
            },{strictRead:true,...data.context.writeOptions});
            if(!saved)throw new Error("The history change was not saved.");
            if(epoch!==gmEpoch.current)return "History change saved in the previous campaign.";
            try{await loadHistoryDocument();}
            catch(error){setItems({loadError:"Reload the inspector before continuing."});throw new Error("History change saved, but the inspector could not be refreshed. "+error.message);}
            if(reset)return "Summary history reset. Timeline events and standing facts are preserved.";
            return saved.historyDocument?"Campaign summary saved.":"Summary cleared. Earlier summaries remain available.";
        });
        const saveDocument=()=>{
            const flatten=!selected&&hasHistoryTiers(doc);
            if(!draft.trim()){
                if(selected||!window.confirm(uiString("Clear the summary? Timeline events, standing facts and earlier updates will remain.")))return;
            }else if(flatten&&!window.confirm(uiString("Save as one text? This replaces the separate year and era sections. Standing facts and earlier updates will remain.")))return;
            runBusy(()=>writeHistory(false,flatten));
        };
        const discard=()=>!dirty||window.confirm(uiString("Discard unsaved summary edits?"));
        const reload=()=>{if(discard())runBusy(async()=>{await loadHistoryDocument();return "Campaign memory reloaded.";});};
        const edit=section=>{setFields({section:section?.key,document:section?.text??data.seeded});setEditingId("write-history");};
        return <>
            {header(meta.title,meta.subtitle)}
            <div className="ef-records">
                {statusLine}
                <div className="ef-record-line">
                    <small>{data?.context&&<>{data.totalEvents} timeline events · {forecast.eventsSinceLastPass} since the last summary</>}</small>
                    <button type="button" disabled={busy||gmTurnRunning} onClick={reload}>Reload</button>
                </div>
                {data?.loadError&&<p role="alert">{data.loadError}</p>}
                {!data&&<p>Reading the campaign…</p>}
                {data?.context&&<>
                    <div className="ef-record-card">
                        <h3>{forecast.dueNow?(doc||passes.length?"Next automatic summary":"Your first summary is due"):"Automatic summaries"}</h3>
                        {forecast.dueNow?<p>On the next time skip the game will try to summarize{" "}
                            {forecast.scheduledEvents>0&&<>{forecast.scheduledEvents} {forecast.scheduledEvents===1?"older event":"older events"}</>}
                            {forecast.scheduledChats>0&&<>{forecast.scheduledEvents>0&&" and "}{forecast.scheduledChats} {forecast.scheduledChats===1?"closed chat":"closed chats"}</>}.</p>
                            :<p>No summary is due on the next time skip.</p>}
                        <small>The latest {HISTORY_CONSOLIDATION.retainEvents} events stay in full. You can keep playing without writing anything.</small>
                    </div>
                    {writing?<div className="ef-record-card">
                        <label><strong>{selected?selected.label:"Campaign summary"}</strong>
                            <textarea autoFocus aria-label="History document draft" disabled={locked} rows={10} value={draft}
                                onChange={event=>setFields({...fields,document:event.target.value})}/>
                        </label>
                        <div className="ef-record-line">
                            <small>{dirty&&<>Unsaved draft · </>}{countWords(draft)} words{!selected&&<> · Target {HISTORY_CONSOLIDATION.documentWordBudget}</>}</small>
                            <div className="ef-record-actions">
                                {!doc&&data.passSeed&&<button type="button" disabled={locked} onClick={()=>{if(discard())setFields({document:data.passSeed});}}>Use earlier summaries</button>}
                                <button type="button" disabled={busy} onClick={()=>{if(discard()){setFields({});setEditingId(null);}}}>Cancel</button>
                                <button type="button" className="ef-record-primary" disabled={locked||!dirty||Boolean(selected&&!draft.trim())}
                                    onClick={saveDocument}>Save changes</button>
                            </div>
                        </div>
                        {!selected&&sections.length>0&&<p role="alert">Saving as one text replaces the separate years and eras.</p>}
                    </div>:<>
                        <div className="ef-record-line">
                            <h3>Campaign summary</h3>
                            <button type="button" className={sections.length?"":"ef-record-primary"} disabled={locked||confirmingReset}
                                onClick={()=>edit(null)}>{sections.length?"Edit as one text":doc?"Edit summary":"Write a summary"}</button>
                        </div>
                        {doc&&<small>{doc.source==="manual"?"Manual edit":"Automatic summary"} · Revision {doc.revision}
                            {doc.throughDate&&<> · Through {doc.throughDate}</>} · {forecast.documentWords} words</small>}
                        {sections.map(section=><article key={section.key} className="ef-record-card">
                            <div className="ef-record-line"><strong>{section.label}</strong>
                                <button type="button" disabled={locked||confirmingReset} onClick={()=>edit(section)}>Edit section</button>
                            </div>
                            <div className="ef-record-text" data-no-translate>{section.text}</div>
                        </article>)}
                        {!sections.length&&(doc||data.passSeed)&&<div className="ef-record-card ef-record-text" data-no-translate>{data.seeded||data.passSeed}</div>}
                        {!doc&&!data.passSeed&&<p>No summary yet. The first automatic update will appear here.</p>}
                    </>}
                    <details>
                        <summary>Summary details · {passes.length} updates · {data.canon.length} standing facts</summary>
                        <p>The game checks for more than {HISTORY_CONSOLIDATION.sizeThreshold} new events, or more than {HISTORY_CONSOLIDATION.retainEvents} going into every fifth round. Closed chats can also trigger a summary. If no usable summary comes back, a later skip can try again.</p>
                        {data.canon.length>0&&<details><summary>Standing facts</summary>
                            {data.canon.map((fact,i)=><p key={i} data-no-translate>{fact.date} · {fact.kind} · {fact.text}</p>)}
                        </details>}
                        {passes.length>0&&<details><summary>Earlier updates</summary>
                {passes.map((entry, index) => {
                    const summary = String(entry?.summary ?? "");
                    const metaLine = [
                        `Update ${index + 1}`,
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
                        </details>}
                        {confirmingReset?<div className="ef-record-card">
                            <strong>Reset summary history?</strong>
                            <p>This clears the summary and its update history. All timeline events and standing facts will remain.</p>
                            <div className="ef-record-actions">
                                <button type="button" disabled={busy} onClick={()=>setEditingId(null)}>Cancel</button>
                                <button type="button" className="ef-record-danger" disabled={locked} onClick={()=>runBusy(()=>writeHistory(true))}>Reset history</button>
                            </div>
                        </div>:<button className="ef-record-danger" type="button" disabled={locked||writing||(!doc&&!passes.length)}
                            onClick={()=>setEditingId("reset-history")}>Reset summary history…</button>}
                    </details>
                </>}
            </div>
        </>;
    }

    if (tool === "roll-back-turn") {
        const snapshots = items ?? [];
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div className="ef-records">
                {statusLine}
                <div className="ef-record-line">
                    <h3>Current round · {game?.round}</h3>
                    <small>{game?.gameDate&&formatGameDateReadable(game.gameDate)}</small>
                </div>
                {items===null?<p>Loading restore points…</p>:!snapshots.length&&<p className="ef-record-empty">No restore points yet. Play a turn to create one.</p>}
                {snapshots.map((snap,index)=>{
                    const confirming=editingId===snap.id;
                    const dateLabel=snap.fromDate?String(snap.fromDate):"";
                    const count=index+1;
                    return <article className="ef-record-card" key={snap.id}>
                        <div className="ef-record-line">
                            <div className="ef-record-body">
                                <strong>Round {snap.round}</strong>{dateLabel&&<> · {isGameDate(dateLabel)?formatGameDateReadable(dateLabel):dateLabel}</>}
                                <div><small>Undoes {count} {count===1?"turn":"turns"}</small></div>
                            </div>
                            {!confirming&&<button type="button" disabled={busy||gmTurnRunning} onClick={()=>setEditingId(snap.id)}>Roll back</button>}
                        </div>
                        {confirming&&<div className="ef-record-line ef-record-rule">
                            <span role="alert" className="ef-record-body">{count===1?"This permanently undoes the last turn.":<>This permanently undoes the last {count} turns.</>}</span>
                            <div className="ef-record-actions">
                                <button type="button" disabled={busy} onClick={()=>setEditingId(null)}>Cancel</button>
                                <button type="button" disabled={busy||gmTurnRunning} className="ef-record-danger"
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
                                >Restore Round {snap.round}</button>
                            </div>
                        </div>}
                    </article>;
                })}
                {snapshots.length>0&&<small>You can review your choice before restoring. A confirmed rollback is permanent.</small>}
            </div>
            </>
        );
    }

    if(tool==="difficulty"||tool==="your-country"){
        const campaign=simulationCampaign.current;
        const assertCampaign=()=>{
            if(!campaign||campaign!==getLibraryState()?.activeGameId)throw Error("The campaign changed. Reopen World Tools.");
        };
        const setDifficulty=id=>runBusy(async()=>{
            assertCampaign();
            if(!DIFFICULTY_LEVELS.some(l=>l.id===id))throw Error("Unknown difficulty.");
            const options=playerWriteOptions(game,campaign);
            await withMapAdminLock(async()=>{
                const result=await mutateRuntimeDocument("game",async()=>{
                    assertCampaign();
                    const current=await readGameData({force:true,strict:true});
                    assertCampaign();
                    assertActorStamp(options.expectedActor,current);
                    if(normalizeDifficulty(current.difficulty)!==normalizeDifficulty(game.difficulty))
                        throw Error("The difficulty changed. Reopen World Tools.");
                    return {...current,difficulty:id};
                });
                if(!result||result.difficulty!==id)throw Error("Difficulty change unconfirmed. Reopen World Tools.");
            });
            await refresh();
            return "Difficulty saved.";
        });
        const switchTo=target=>runBusy(async()=>{
            assertCampaign();
            const world=await readWorldState({force:true,strict:true});
            const current=await loadPolities(world);
            assertCampaign();
            const eligibleCountries=current.polities.filter(p=>!isDissolvedPolity(world,p.code)).map(p=>p.code);
            const legacyOwner=game?.playerControl===undefined?game?.country:undefined;
            await switchPlayerControl({game,target,eligibleCountries,legacyOwner});
            window.location.reload();
            return uiString("Country changed. Reopen the campaign.");
        });
        return <>{header(meta.title,meta.subtitle)}{statusLine}
            {tool==="difficulty"?<DifficultyPanel game={game} busy={busy} save={setDifficulty}/>:
                <CountrySwitchPanel key={JSON.stringify([campaign,game?.country,game?.round,game?.playerControl?.revision])}
                    game={game} polities={polities} busy={busy} apply={switchTo}/>}
        </>;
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
            const row=catalog.find(r=>String(r.id)===resolvedId);
            const neighbours=new Set((row?.adjacencies||[]).map(String));
            setFields({
                panel:"Controller",
                neighbours:catalog.filter(r=>neighbours.has(String(r.id))).map(r=>({name:r.name,id:String(r.id)})),
                places:(world.markers||[]).filter(m=>String(m.regionId??"")===resolvedId).map(m=>m.name),
                cityUrl:world.customCities?JSON_URLS.citiesGeojson:null,
                location:Number.isFinite(row?.lng)&&Number.isFinite(row?.lat)?[row.lat.toFixed(3),row.lng.toFixed(3)].join(", "):"",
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
                window.dispatchEvent(new CustomEvent("ef:territory-edited"));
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

        const chooseRegion=id=>runBusy(async()=>{await readRegionState({id});return "Region selected.";});
        return (
            <>
            {header(meta.title, meta.subtitle)}
            <div inert={busy || undefined} aria-busy={busy} style={{ overflowY: "auto", paddingRight: "0.08rem" }}>
                <div className="ef-records ef-land-inline">
                    <div className="ef-record-line">
                    <div className="ef-record-body"><RegionSearch api={territoryApi} onChoose={chooseRegion}/></div>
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
                >Pick on map</button></div>
                <RegionDetails key={regionId} fields={fields} choose={chooseRegion} initial={initialCountry}/>
                </div>
                {regionId && (
                    <>
                    <div className="ef-records ef-land-inline">
                        <div className="ef-record-line"><h3>{fields.name||regionId} · {regionId}</h3><strong style={{color:stateTone}}>{stateLabel}</strong></div>
                        <div className="ef-land-fields">
                            {[["Controller",controller?nameOf(controller):"Unclaimed"],["Sovereign",sovereign?nameOf(sovereign):"None"],
                              ["Claims",claimants.map(nameOf).join(", ")||"None"],...(groupsOn?[["Group",fields.group||"None"]]:[])].map(([label,value])=>
                                <button type="button" className="ef-land-tile" key={label} aria-pressed={fields.panel===label} onClick={()=>{setRegionReview(null);setFields({...fields,panel:label});}}>
                                    <small>{uiString(label)}</small><strong>{value}</strong>
                                </button>)}
                        </div>
                        <details><summary>Geography and starting owner</summary>
                            {infoRow("Base geography", fields.baseGeography || countryNameFromBaseCode(fields.baseGid0))}
                            {infoRow("Starting owner", fields.baseOwner ? nameOf(fields.baseOwner) : "Unclaimed")}
                            {fields.baseGid0 && infoRow("Base GID₀", fields.baseGid0, "rgba(255,255,255,0.58)")}
                        </details>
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
                    <div hidden={fields.panel!=="Controller"} style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>De-facto control</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Change who administers this region. The legal owner stays the same.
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

                    <div hidden={fields.panel!=="Sovereign"} style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Legal sovereignty</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Transfer legal title. Administration follows unless a third country occupies this region.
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


                    <div hidden={fields.panel!=="Claims"} style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Claims & disputed state</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Claims add stripes to the map without moving the border. Occupation keeps the legal owner's stripe.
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
                    <div hidden={fields.panel!=="Group"} style={{ ...editorFieldStyle, marginTop: "0.55rem" }}>
                        <div style={editorSectionLabelStyle}>Group control</div>
                        <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", fontSize: "0.65rem", lineHeight: 1.4, marginBottom: "0.45rem" }}>
                            Change group control without moving the border. Manage flags and colours in Groups.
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
                        <summary style={{ cursor: "pointer", fontSize: "0.69rem", fontWeight: 800, ...(touch ? TOUCH_SUMMARY : null) }}>Region name and ID</summary>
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
                                        window.dispatchEvent(new CustomEvent("ef:territory-edited"));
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

    if (tool === "edit-feature" || tool === "add-feature") {
        const data=items;
        const restoreCities=()=>withMapAdminLock(async()=>{
            const context=data.context, liveGame=await assertMapAdminContext(context);
            if(data.cityUrl!==JSON_URLS.citiesGeojson||JSON.stringify(readScenarioCityCollection(await readJson(data.cityUrl,{force:true})))!==JSON.stringify(data.collection))
                throw Error("The scenario city registry changed. Reload before switching sources.");
            const saved=await mutateWorldState(async world=>{
                await assertMapAdminContext(context);
                if(!world.customCities)throw new Error("The active scenario city layer changed. Reload the registry.");
                return recordGmChange({...world,customCities:false},{kind:"feature",summary:"Restored the standard world city list by hand.",round:liveGame.round,date:liveGame.gameDate});
            },{strictRead:true,...context.writeOptions});
            if(!saved)throw new Error("The scenario city source was not saved.");
            try {await assertMapAdminContext(context);await refresh();await loadMapFeatureData();}
            catch(error){setItems({loadError:"Reload the registry before continuing."});throw new Error("The city source was saved, but refreshing the registry failed. Reload the registry. " + error.message);}
        });
        return <>{header(meta.title)}
            <MapFeatureTools add={tool==="add-feature"} assertContext={assertMapAdminContext}
                {...{data,polities,busy,statusLine,runBusy,setStatus,beginClickMode,endClickMode,saveScenarioCities,
                    applyAdminMarkerOps,restoreCities,dirtyRef,mapRef}}/>
        </>;
    }

    return null;
};

export { CheatsPanel };
