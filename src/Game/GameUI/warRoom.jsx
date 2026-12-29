/*! Open Historia — the war room © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The war room opens from the crossed swords that appears while the player's
// troops are on a battlefield (main.jsx). While it is open it is the whole of
// the screen: every other control is put out of sight, the map is fitted to the
// battlefield with a command dock below it, and the front panel
// stands on the right (warRoomTheme.js). In the panel are
//
//   - a tab a battlefield, when the player is fighting on more than one;
//   - the KEY: the player's generals, each with the body of troops he commands
//     (runtime/fronts/command.js). Pointing at a general lights his troops on
//     the map; "Pick" picks them out;
//   - the TOOLS for the troops picked out: a box dragged on the map picks
//     them, and they are sent along a route drawn for them, or told to dig in,
//     hold or fall back, or given back to their stretch of line;
//   - the PLANS: every movement the player's side means to make, drawn on the
//     map as an arrow before it is made (runtime/fronts/plans.js): his routes,
//     his generals' orders, the Board's operations (each can be redrawn, or
//     told to move nothing), and diversions; and under them what his agents
//     and his Board have of the other side's;
//   - the TROOP TOOLS, which are not in the drawer: they are on a rail that
//     comes out of the left edge of the screen, beside the map they are used
//     on (warRoomRail.jsx). At its foot, Fortify draws a fortified line to be
//     built (warRoomFortify.jsx) and Fleets commands the player's fleets
//     (warRoomFleets.jsx), each on a plate beside the rail; the drawer lists
//     the player's lines and fleets as they stand. Air operations shows
//     daily results and sets a standing priority for this front.
//   - the TALK with the generals: one request a message (AI/gameplay.js
//     generateWarRoomReply). They answer, push back, and take orders.
//
// Nothing moves while the war room is open. What is ordered here is put to
// the troops when time next passes (runtime/fronts/engine.js). Every change
// goes through runtime/warRoomWrites.js.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { generateWarRoomReply, warRoomChart, warRoomRouteAttacks, warRoomTransportWays } from "../AI/gameplayLazy.js";
import { normalizeAirStrikeOrders, normalizeAirStrikes } from "../../runtime/fronts/airStrike.js";
import { airReachOf } from "../../runtime/fronts/airStrikeOps.js";
import { warRoomIntel, warRoomPlans } from "../AI/frontPlans.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { closeWarRoom, getWarRoom, mayLeaveWarRoom, onWarRoomWay, openWarRoom, setWarRoom, showBattlefield, takeTool, useWarRoom } from "../Map/warRoomStore.js";
import { canDraftRoute, editingText } from "../Map/warRoomInput.js";
import { dayStrength } from "./warReport.js";
import WarInventory from "./WarInventory.jsx";
import { ArmyWorkspace, startArmyLine, planHint, planKind } from "./ArmyWorkspace.jsx";
import { armyStrokeResult, checkArmyStroke } from "../Map/armySketch.js";
import { previewArmyPlan, armyPlansOf } from "../../runtime/fronts/armyPlans.js";
import { personalTroopsOf } from "../../runtime/fronts/warHandover.js";
import { trainedForDuty } from "../../runtime/fronts/recruitment.js";
import { reserveOf } from "../../runtime/fronts/armyRoster.js";
import { requestsProposal, shortcutPlanChoice, staffPlan } from "./staffPlan.js";
import { WarLanding } from "./WarLanding.jsx";
import { DraftList, FrontHeader, WarChrome } from "./WarAtlas.jsx";
import { WarBadge, WarFlags } from "./WarAtlasKit.jsx";
import { AssaultReturn } from "./warReportPanel.jsx";
import WarReview from "./WarReview.jsx";
import { MilitaryAid } from "./MilitaryAid.jsx";
import { WarOverview } from "./WarOverview.jsx";
import { playerWars } from "./warHistory.js";
import { GeneralsChat } from "./GeneralsChat.jsx";
import UnassignedForces from "./UnassignedForces.jsx";
import { HomeRecruitment } from "./WarHome.jsx";
import { WarCommand } from "./WarCommand.jsx";
import { fallbackListAnswersGameCalls } from "../AI/providerConfig.js";
import { formationCount, planRoute } from "./warRoomOrders.js";
import { requestDiplomaticChat } from "./chat.jsx";
import { PLAN_COLOURS, planTone } from "../Map/warRoomGeometry.js";
import { readFrontCities } from "../../runtime/frontCities.js";
import { chosenOrdersOf, commandTitle, generalsOf, ownTroopsOf, talkOf } from "../../runtime/fronts/command.js";
import { THRUST_TROOPS } from "../../runtime/fronts/constants.js";
import { handicapOf } from "../../runtime/fronts/handicap.js";
import { deployLinesOf } from "../../runtime/fronts/deploy.js";
import { foldBattlefieldName, normalizeBattlefield } from "../../runtime/fronts/record.js";
import { deployBattlefieldOf } from "../../runtime/fronts/warRoomOps.js";
import { TRANSPORT_MEDIA, carrierFor, isUnderWay, loadOf, normalizeTransports, transportBar, transportLoadMost } from "../../runtime/fronts/transports.js";
import { transportFiguresOf } from "../../runtime/militaryStats.js";
import { addGameDays, diffGameDays, formatGameDateReadable, gameDateYear } from "../../runtime/gameDates.js";
import { isActiveFeatureEnabled, useActiveFeatures } from "../../runtime/gameFeatures.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { useLibraryState } from "../../runtime/library.js";
import { SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { kmOnMap, yearInEra } from "../../runtime/unitMotion.js";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";
import { convoysOf, enemiesOf, fleetsOf } from "../../runtime/naval/fleetOps.js";
import { actorStamp } from "../../../server/runtimeActorTransition.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { sendAirbaseOp, sendHomeAirOp, sendAirPriorityOp, sendAirStrikeOp, sendFleetOp, sendFortifyOp, sendWarRoomOp, sendRouteDrafts, sendImmediateRoute } from "../../runtime/warRoomWrites.js";
import { eraSettingOf, warSettingsOf, warfareOf, warCapabilitiesOf } from "../../runtime/warSettings.js";
import { ADVISOR_SLIDE } from "./advisorSlide.js";
import { placeName, playerFronts } from "./warRoomData.js";
import { FleetsList, FleetsPlate } from "./warRoomFleets.jsx";
import { airObservedMovement } from "./warAirMission.js";
import { Branches } from "./warDock.jsx";
import { HomeAircraftPlate } from "./HomeAircraftPlate.jsx";
import { AircraftPlate } from "./warRoomAircraft.jsx";
import { FortifyPlate, LinesList } from "./warRoomFortify.jsx";
import { DraftActions, DraftCount, OrderReceipt, WarRoomControlSummary, WarRoomRail } from "./warRoomRail.jsx";
import { frontReserveWarning, summarizeWarRoomControl } from "./warRoomControl.js";
import { WeatherAhead } from "./warRoomWeather.jsx";
import { ordersKeyOf, RehearsalTray } from "./warRoomRehearsal.jsx";
import { airShading, supplyShading } from "../Map/warRoomCells.js";
import { airOn, naviesOn, strategyNetOn, transportMediaOn } from "../AI/frontsGate.js";
import { scheduleFrontsPrethink } from "../AI/frontPrethink.js";
import { commanderOf } from "../../runtime/fronts/mind/commanders.js";
import {
  AMBER,
  BONE,
  BONE_FAINT,
  BONE_SOFT,
  BRASS,
  STEEL,
  STENCIL,
  keyStyle,
  linkStyle,
  plateStyle,
  rivetStyle,
  stencilStyle,
  trayStyle,
} from "./warRoomTheme.js";
import { useTurnRunning } from "./useTurnRunning.js";

const WAR_ROOM_WIDTH = "min(26rem, calc(100vw - 1rem))";
// The frame of plate round the map: a bar across the top with the
// battlefield's name on it, and a strip down the left and along the bottom.
const FRAME_BAR = "2.2rem";
const FRAME_STRIP = "0.55rem";

const selectWorld = (world) => world ?? null;
const selectGame = (game) => ({
  country: game?.country || "",
  round: game?.round,
  playerControl: game?.playerControl,
  gameDate: String(game?.gameDate || game?.startDate || ""),
  startDate: String(game?.startDate || ""),
  humanCountries: Array.isArray(game?.humanCountries) ? game.humanCountries : null,
  // (What the level gives the other side on a battlefield is said in the room.)
  difficulty: String(game?.difficulty || ""),
});

// What an order is called on the panel.
const OrderWord = ({ order }) => {
  if (order === "advance") return <>Advance</>;
  if (order === "blitz") return <>Blitz</>;
  if (order === "spearhead") return <>Spearhead</>;
  if (order === "flank") return <>Flank</>;
  if (order === "encircle") return <>Encircle</>;
  if (order === "hold") return <>Hold</>;
  if (order === "dig in") return <>Dig in</>;
  if (order === "fall back") return <>Fall back</>;
  if (order === "withdraw") return <>Withdraw</>;
  return <>Order</>;
};

// What a general's troops are at, as the engine's brief has it.
const DoingWord = ({ doing }) => {
  if (doing === "advancing" || doing === "advance") return <>advancing</>;
  if (doing === "dug-in") return <>dug in</>;
  if (doing === "cut-off") return <>cut off</>;
  if (doing === "on-route") return <>following a route</>;
  if (doing === "closing") return <>closing on a pocket</>;
  if (doing === "assaulting") return <>assaulting</>;
  if (doing === "falling-back") return <>falling back</>;
  if (doing === "withdrawing") return <>withdrawing</>;
  if (doing === "breaking-out") return <>breaking out</>;
  if (doing === "pursuing") return <>pursuing</>;
  if (doing === "spearhead") return <>driving a spearhead</>;
  if (doing === "encircle") return <>encircling</>;
  if (doing === "flank") return <>turning a flank</>;
  if (doing === "blitz") return <>massing to attack</>;
  return <>holding the line</>;
};

// Why a transporter did not set out, or no way was found for it.
const WayRefusal = ({ code }) => {
  if (code === "no-coast") return <>no sea is near where it would set out</>;
  if (code === "no-shore") return <>no shore is near that place</>;
  if (code === "no-sea-way") return <>no sea leads there</>;
  if (code === "no-ground") return <>it has no land of your side's to start on</>;
  if (code === "no-troops") return <>its troops were gone</>;
  if (code === "no-war") return <>you are fighting no war</>;
  if (code === "no-navy") return <>your country has no navy to carry them</>;
  if (code === "no-air-force") return <>your country has no air arm to carry them</>;
  if (code === "switched-off") return <>this game carries no troops that way</>;
  if (code === "railhead") return <>its line ends before that place</>;
  if (code === "too-far" || code === "off-map") return <>that place cannot be reached</>;
  return <>no way was found</>;
};
// What a carrier goes by.
const MediumWord = ({ medium }) => {
  if (medium === "sea") return <>by sea</>;
  if (medium === "land") return <>by rail</>;
  return <>by air</>;
};

const ProjectStatus = ({ status }) => {
  if (status === "active") return <>under way</>;
  if (status === "proposed") return <>proposed</>;
  if (status === "paused") return <>paused</>;
  if (status === "stalled") return <>stalled</>;
  return null;
};

// What the other side's staff's plan is called (runtime/fronts/mind/planner.js PLAN_NAMES), as an agent reports it.
const StaffPlanWord = ({ plan }) => {
  if (plan === "push") return <>an attack along the whole line</>;
  if (plan === "dig in") return <>to dig in along the whole line</>;
  if (plan === "the weakest place") return <>a blow at the weakest point of your line</>;
  if (plan === "the second weakest place" || plan === "the third weakest place") return <>a blow at a weak point of your line</>;
  if (plan === "everyone on the weakest place") return <>everything at the weakest point of your line</>;
  if (plan === "a pincer") return <>a pincer</>;
  if (plan === "the towns") return <>to take the towns</>;
  if (plan === "the walls") return <>to break through the walls</>;
  if (plan === "net, digging in") return <>its own judgement troop by troop, digging in where it holds</>;
  if (plan === "net, resting the worn") return <>its own judgement troop by troop, resting its worn troops</>;
  return <>its own judgement, troop by troop</>;
};

// A heading stencilled on the plate, ruled off to the right.
const Heading = ({ children, action = null, style = null }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", ...style }}>
    <div className="ewa-section-title" style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "rgba(201,165,76,0.3)", flex: 1, height: "1px" }} />
    {action}
  </div>
);

// A general's number, as it is stamped on his tag.
const Tag = ({ number, lit }) => (
  <span aria-hidden="true" style={{
    alignItems: "center", background: lit ? BRASS : "rgba(0,0,0,0.45)", border: `1px solid ${BRASS}`, borderRadius: "2px", color: lit ? "#1c1608" : BRASS,
    display: "inline-flex", flex: "0 0 auto", fontFamily: STENCIL, fontSize: "0.86rem", fontWeight: 700, height: "1.5rem", justifyContent: "center", width: "1.5rem",
  }}>{number}</span>
);

const softText = { color: BONE_SOFT, fontSize: "var(--war-caption-size, 0.72rem)", lineHeight: 1.4 };

const WarRoomPanel = ({ open, dispatchReport, dispatchUnit, onClose, onAdvance, width, onResize, onResizeEnd }) => {
  const isMobile = useIsMobile();
  // (Read through the hook so that a switch thrown in the game's settings is seen.)
  useActiveFeatures();
  const espionage = isActiveFeatureEnabled("espionage");
  const world = useRuntimeState("world", selectWorld);
  const game = useRuntimeState("game", selectGame);
  const { activeGame } = useLibraryState();
  const turnRunning = useTurnRunning(open);
  const musterPoint = useWarRoom(state=>state.musterPoint);
  const planTool = useWarRoom(state=>state.planTool);
  const reviewPlan = useWarRoom(state=>state.planPreview);
  const shown = useWarRoom((state) => state.battlefield);
  const tool = useWarRoom((state) => state.tool);
  const atlas = !isMobile;
  const [view, choose] = useState("orders");
  const [layersOpen, onLayers] = useState(false);
  const [overview, setOverview] = useState(false);
  useEffect(() => { setOverview(false); }, [open, activeGame?.id, game.country]);
  const [conversation, showTalk] = useState(false);
  const showReports = useCallback(() => choose("reports"), []);
  const backToOrders = useCallback(() => choose("orders"), []);
  const reviewDay = useWarRoom((state) => state.reviewDay);
  const reviewing = reviewDay != null;
  const tab = reviewing ? "reports" : view;
  useEffect(() => { choose("orders"); onLayers(false); showTalk(false); }, [open, shown, activeGame?.id, game.country]);
  useEffect(() => { if (reviewing) showReports(); }, [reviewing, showReports]);
  const routeWarning = useWarRoom((state) => state.routeWarning);
  const replan = useWarRoom((state) => state.replan);
  const selected = useWarRoom((state) => state.selected);
  const highlight = useWarRoom((state) => state.highlight);
  const pointed = useWarRoom((state) => state.pointed);
  // The fortified line drawn and waiting for its level, and the fleets' plate.
  const draft = useWarRoom((state) => state.draft);
  const level = useWarRoom((state) => state.level);
  const fleetsOut = useWarRoom((state) => state.fleets);
  // The supply map, shaded while the rail's Supply key is down.
  const supplyOn = useWarRoom((state) => state.supply);
  const pickedFleet = useWarRoom((state) => state.fleet);
  const station = useWarRoom((state) => state.station);
  // What the troops picked out are to be carried by, while the transport tool is in hand.
  const carrying = useWarRoom((state) => state.medium);
  const deployForm = useWarRoom((state) => state.deployForm);
  // The selected front's air operations panel.
  const aircraftOut = useWarRoom((state) => state.aircraft);

  // ---- which battlefield ---------------------------------------------------------------
  const fronts = useMemo(() => playerFronts(world?.battlefields, game.country, world?.wars), [world?.battlefields, game.country, world?.wars]);
  const histories = useMemo(() => playerWars(world?.wars, game.country), [world?.wars, game.country]);
  const request = open && !shown ? dispatchReport?.current : null;
  const requested = request && request.gameId === activeGame?.id && request.country === game.country
    && request.date === game.gameDate && request.epoch === (game.playerControl?.revision ?? 0) ? request.name : "";
  const front = fronts.find((entry) => foldBattlefieldName(entry.name) === foldBattlefieldName(shown || requested)) ?? fronts[0] ?? null;
  const record = useMemo(() => {
    if (!front) return null;
    const row = world.battlefields.find((entry) => foldBattlefieldName(entry?.name) === foldBattlefieldName(front.name));
    return row ? normalizeBattlefield(row) : null;
  }, [world?.battlefields, front]);
  const side = front?.side ?? -1;
  const reserves = frontReserveWarning(record, side, game.country);

  // The store follows the panel: open on the battlefield shown, shut with it.
  useEffect(() => {
    if (!open) return undefined;
    openWarRoom(front?.name ?? "", front?.side ?? -1);
    return () => closeWarRoom();
    // Opened once per opening: a change of battlefield goes through showBattlefield.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, Boolean(front)]);
  useLayoutEffect(() => {
    if (open && front) showBattlefield(front.name, front.side);
  }, [open, front]);
  // How much of the map the panel covers, for fitting a battlefield beside it.
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open || !rootRef.current || isMobile) {
      setWarRoom({ cover: 0 });
      return undefined;
    }
    const measure = () => setWarRoom({ cover: Math.round(rootRef.current?.getBoundingClientRect().width ?? 0) });
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [open, isMobile]);

  // ---- what is on it -------------------------------------------------------------------
  const [cities, setCities] = useState([]);
  useEffect(() => {
    if (open && atlas) setWarRoom({ atlasCities: reviewing ? [] : cities });
    if (open && !atlas && getWarRoom().atlasCities.length) setWarRoom({ atlasCities: [] });
  }, [open, atlas, cities, reviewing]);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setCities([]);
    readFrontCities(world, game).then((list) => { if (live) setCities(list); }).catch(() => {});
    return () => { live = false; };
    // The cities are the map's: read once an opening, and again when the date moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, game.gameDate, activeGame?.id]);

  // (On a side of several countries each commands its own: these are the player's generals, with the player's troops.)
  const generals = useMemo(() => (record ? generalsOf(record, side, { member: game.country }) : []), [record, side, game.country]);
  const assignedPlans = useMemo(() => record ? armyPlansOf(record, side, game.country) : [], [record,side,game.country]);
  const trainees = useMemo(() => {
    const recruits=record?.brief?.carry?.recruits?.[side] ?? [];
    return new Set(generals.flatMap(g=>g.troops.filter(index=>recruits[index] &&
      !trainedForDuty({recruit:recruits[index]},game.gameDate))));
  },[record,side,game.gameDate,generals]);
  // Who fights beside the player here, with how many formations and under what orders of its own.
  const allies = useMemo(() => {
    if (!record || (side !== 0 && side !== 1)) return [];
    const mine = String(game.country ?? "").trim().toLowerCase();
    const counted = new Map((record.brief?.strength?.[side]?.members ?? []).map((entry) => [String(entry.name).toLowerCase(), entry.n]));
    return record.sides[side].filter((member) => member.toLowerCase() !== mine).map((member) => ({
      name: member,
      n: counted.get(member.toLowerCase()) ?? 0,
      orders: record.orders.filter((order) => order.s === side && !order.chosen && String(order.by ?? "").toLowerCase() === member.toLowerCase()),
    }));
  }, [record, side, game.country]);
  // What the game's difficulty gives the other side on this battlefield (runtime/fronts/handicap.js),
  // as percentages: the room says it, so that the handicap is never a hidden one. Null on even terms.
  const theirEdge = useMemo(() => {
    if (!record || (side !== 0 && side !== 1)) return null;
    // (Everybody a person plays, in a shared game too: nobody is handicapped against another player.)
    const people = [...humanCountriesOf(game), ...(Array.isArray(game.humanCountries) ? game.humanCountries : [])];
    const given = handicapOf({ difficulty: game.difficulty, sides: record.sides, players: people });
    return given.side === 1 - side ? { power: Math.round(given.edge.power * 100), pace: Math.round(given.edge.pace * 100), reserves: Math.round(given.edge.reserves * 100) } : null;
  }, [record, side, game]);
  // Strategy with an ally is agreed with its leader: the room shuts and the conversation opens.
  const talkTo = (ally) => {
    onClose?.();
    requestDiplomaticChat({ name: ally });
  };
  const orders = useMemo(() => (record ? chosenOrdersOf(record, side) : []), [record, side]);
  const talk = useMemo(() => (record ? talkOf(record, side) : []), [record, side]);
  const plans = useMemo(
    () => (record ? warRoomPlans({ world, game, record, side, cities }) : []),
    [world, game, record, side, cities],
  );
  const intel = useMemo(
    () => (record ? warRoomIntel({ world, game, record, side, cities, espionage }) : { plans: [], sources: [], lines: [], double: false }),
    [world, game, record, side, cities, espionage],
  );
  // The other side's staff's plan, where it is found out (the record keeps it: runtime/fronts/engine.js
  // noteStaffPlan): "Spies or air reconnaissance could reveal it" (the owner's list, 2026-10-16). An agent in one
  // of their countries sends the plan itself; the player's aircraft over the front see the troops it sends.
  const theirPlan = useMemo(() => {
    const plan = side === 0 || side === 1 ? record?.brief?.carry?.staff?.[1 - side] : null;
    if (!plan || typeof plan.plan !== "string") return null;
    if (intel.sources.length > 0) return { ...plan, by: "agent" };
    return plan.at && plan.n > 0 && airObservedMovement(world?.airCampaign, record, side, game.country, game.gameDate)
      ? { at: plan.at, n: plan.n, by: "air" } : null;
  }, [record, side, intel, world?.airCampaign, game.country, game.gameDate]);
  // Who leads them, where the game's difficulty says otherwise than the best there is (runtime/fronts/mind/trained.js).
  const theirCommander = useMemo(() => {
    if (!record || (side !== 0 && side !== 1) || !strategyNetOn()) return null;
    const people = [...humanCountriesOf(game), ...(Array.isArray(game.humanCountries) ? game.humanCountries : [])];
    const who = commanderOf({ sides: record.sides, side: 1 - side, difficulty: game.difficulty || "medium", players: people });
    return who === "trained" ? null : who;
  }, [record, side, game]);
  // Compute once per report, not per wing, camera movement or order.
  const fieldShade = useMemo(() => {
    if (!open || reviewing || !record) return null;
    if (supplyOn) return supplyShading(record, side);
    if (aircraftOut && !draft) return { data: airShading(record, side, game.gameDate) };
    return null;
  }, [open, reviewing, record, side, supplyOn, aircraftOut, draft, game.gameDate]);
  useLayoutEffect(() => {
    if (open) setWarRoom({ fieldShade: fieldShade?.data ?? null });
  }, [open, fieldShade]);
  // Where the player's new troops on this battlefield come in, where a line was drawn for them (runtime/fronts/deploy.js):
  // drawn on the map with the plans.
  const deployLine = useMemo(() => {
    const country = String(game?.country ?? "").trim().toLowerCase();
    return record && country ? deployLinesOf(record, side).find((line) => line.country.toLowerCase() === country) ?? null : null;
  }, [record, side, game]);
  // What the deployment calls up when time next passes, and what came of the last it called up (deploy.js).
  const calling = deployLine?.call;
  const called = deployLine?.last?.n ?? 0;
  const calledWhy = deployLine?.last?.why ?? "";
  const calledOn = deployLine?.last ? formatGameDateReadable(deployLine.last.d) || deployLine.last.d : "";
  useEffect(() => {
    if (open) setWarRoom({ plans: deployLine ? [...plans, { id: "deploy", kind: "deploy", form: deployLine.form ?? "front", ways: [deployLine.way], picked: [], troops: 0 }] : plans, known: intel.plans });
  }, [open, plans, intel, deployLine]);
  // What the Deploy tool deploys when the room opens on a battlefield: as the player deployed there last, else as the
  // scenario's wars are fought (runtime/warSettings.js warfareOf): along a front, or as a swarm.
  const deployLineRef = useRef(deployLine);
  deployLineRef.current = deployLine;
  useEffect(() => {
    if (!open || !record?.name) return;
    const last = deployLineRef.current;
    setWarRoom({ deployForm: last ? (last.form === "swarm" ? "swarm" : "front") : warfareOf(world, game.gameDate) });
    // (Only as the room opens or turns to another battlefield: a choice made since stands.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, record?.name]);

  // A route drawn into a country that is not in this war is an attack on it
  // (runtime/fronts/invade.js). The engine reads that when time passes; the
  // room reads it from the same ground as soon as the route is drawn, so that
  // it is said before anything moves: by plan, the names it goes into.
  const [intoOthers, setIntoOthers] = useState(null);
  useEffect(() => {
    if (!open || !record) {
      setIntoOthers(null);
      return undefined;
    }
    let live = true;
    warRoomRouteAttacks({ world, game, record })
      .then((found) => { if (live) setIntoOthers(found); })
      .catch(() => { if (live) setIntoOthers(null); });
    return () => { live = false; };
    // The routes are the record's: read again when it changes, and for another game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, record, activeGame?.id]);
  const attackedBy = (plan) => {
    if (plan.kind !== "route") return [];
    if (plan.attacks?.length > 0) return plan.attacks;
    return intoOthers?.get(Number(String(plan.id).replace("order:", ""))) ?? [];
  };

  // ---- transporters ------------------------------------------------------------------------
  // The world's transporters that are this side's or the other's on the battlefield shown.
  const transports = useMemo(() => normalizeTransports(world?.transports), [world?.transports]);
  const sameName = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
  const ownTransports = transports.filter((entry) => sameName(entry.owner, game.country));
  const theirTransports = record ? transports.filter((entry) => entry.status === "moving" && (record.sides[1 - side] ?? []).some((member) => sameName(member, entry.owner))) : [];
  // What carries troops this year. (Nothing by sea in a scenario without navies, nor by air in one without air units: the Wars feature.)
  const navies = naviesOn();
  const aircraft = airOn();
  // ... nor by a transport the Wars feature switched off. One the player's country has no navy or air force for is
  // shown, and cannot be chosen (`bar`); an airlift carries `most` of the troops picked out (runtime/fronts/transports.js).
  const media = transportMediaOn();
  const mediaKey = media.join(",");
  const figures = useMemo(() => transportFiguresOf(world, game.country), [world?.warSettings, world?.polityOverrides, world?.groups, world?.countryStats, game.country]);
  const carriers = useMemo(() => {
    const year = yearInEra(gameDateYear(game.gameDate), eraSettingOf(world));
    return TRANSPORT_MEDIA.filter((medium) => mediaKey.split(",").includes(medium))
      .map((medium) => ({ medium, ...carrierFor(medium, year), most: transportLoadMost(medium, year, figures), bar: transportBar(medium, { military: figures }) }))
      .filter((carrier) => carrier.kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.gameDate, world?.warSettings, mediaKey, figures]);
  // The way found for each of the player's own that has not set out, so that it
  // is seen on the map before time passes (no request: read from the map).
  const waiting = ownTransports.filter((entry) => entry.status === "ordered").map((entry) => `${entry.id}:${entry.medium}:${entry.to.lng},${entry.to.lat}:${entry.embark?.troops.join(".") ?? ""}`).join("|");
  const [transportWays, setTransportWays] = useState(null);
  useEffect(() => {
    if (!open || !waiting) {
      setTransportWays(null);
      return undefined;
    }
    let live = true;
    warRoomTransportWays({ world, game })
      .then((found) => { if (live) setTransportWays(found); })
      .catch(() => { if (live) setTransportWays(null); });
    return () => { live = false; };
    // Found again only when what is waiting changes, or the game does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, waiting, activeGame?.id]);
  useEffect(() => {
    if (open) setWarRoom({ transportWays });
  }, [open, transportWays]);

  // ---- fortified lines and fleets ------------------------------------------------------------
  // A line can be drawn where the scenario's wars have them (runtime/warSettings.js "walls").
  const canFortify = useMemo(() => warSettingsOf({ warSettings: world?.warSettings }).mechanics.walls === true, [world?.warSettings]);
  // The player's fleets, the countries they may blockade, and the convoys they may cover (runtime/naval/fleetOps.js).
  // None in a scenario without navies.
  const fleets = useMemo(() => (navies ? fleetsOf({ units: world?.units, pendingUnitOrders: world?.pendingUnitOrders }, game.country, game.gameDate) : []), [navies, world?.units, world?.pendingUnitOrders, game.country, game.gameDate]);
  const sea = navies ? {
    units: world?.units, wars: world?.wars, warId: record?.warId, seas: world?.seas,
    maritimeOrders:world?.maritimeOrders, maritimeTraffic:world?.maritimeTraffic,tradeEnabled:!inSharedGame() && world?.warSettings?.maritime?.trade!==false,
    country: game.country, date: game.gameDate, battles: world?.seaBattles,
    blockades: world?.blockades, refits: world?.navalRefits,
  } : {};
  const enemies = useMemo(() => enemiesOf({ wars: world?.wars }, game.country), [world?.wars, game.country]);
  // Read the player’s queued missions and latest reports only while Air is open.
  const legacyAir = useMemo(() => {
    if (!aircraft || !aircraftOut || !game.country) return null;
    const mine = (entry) => entry.owner.trim().toLowerCase() === game.country.trim().toLowerCase();
    const orders = normalizeAirStrikeOrders(world?.airStrikeOrders).filter(mine);
    const flown = normalizeAirStrikes(world?.airStrikes).filter(mine);
    const last = flown.reduce((n, strike) => Math.max(n, strike.round), 0);
    return { orders, flown: flown.filter((strike) => strike.round === last) };
  }, [aircraft, aircraftOut, game.country, world?.airStrikeOrders, world?.airStrikes]);
  const convoys = useMemo(() => convoysOf({ transports: world?.transports }, game.country), [world?.transports, game.country]);
  // What the nearest town to a place on the map is called, if one is near: a
  // transporter is told where it is bound in words as well.
  const placeNear = (lng, lat) => {
    let best = null;
    // (By the map's own measure where it is not plain Mercator: server/mapDistance.js.)
    const measure = currentMapMeasure();
    for (const city of cities) {
      const across = (Number(city.lng) - lng) * Math.cos((lat * Math.PI) / 180) * 111;
      const down = (Number(city.lat) - lat) * 111;
      const far = measure.plain ? Math.sqrt(across * across + down * down) : kmOnMap(lat, lng, Number(city.lat), Number(city.lng), measure);
      if (far <= 70 && (!best || far < best.far)) best = { far, name: city.name };
    }
    // (The place with its kind, as the engine names places: put together here, it is no words of the interface.)
    return best ? ["city", best.name].join(": ") : "";
  };

  // ---- doing things --------------------------------------------------------------------
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState(null);
  useEffect(() => {
    if (planTool) { setNotice(""); setReceipt(null); }
  }, [planTool]);
  const [sending, setSending] = useState(null);
  const history = useRef([]);
  useEffect(() => {
    if (!receipt) return undefined;
    const timeout = setTimeout(() => setReceipt(null), 5500);
    return () => clearTimeout(timeout);
  }, [receipt]);
  useEffect(() => {
    setNotice("");
    setReceipt(null);
  }, [open, shown, activeGame?.id, game.country, game.round, game.gameDate, game.playerControl?.revision, reviewing]);
  const [releaseReceipt, setReleaseReceipt] = useState(null);
  const act = useCallback(async (op) => {
    if (getWarRoom().reviewDay != null || !mayLeaveWarRoom()) return false;
    setReceipt(null);
    setBusy(true);
    setNotice("");
    setReleaseReceipt(null);
    try {
      await sendWarRoomOp(op, { turnRunning: isSimulationBusy, expectedActor: actorStamp(game), expectedGameId: activeGame?.id, expectedRecord: record });
      // (New orders: the next period is thought through again with them, AI/frontPrethink.js.)
      scheduleFrontsPrethink();
      if (["route", "order"].includes(op.op) && getWarRoom().battlefield === op.battlefield) {
        setReceipt({ kind: op.order || "route", count: op.troops.length });
      }
      return true;
    } catch (error) {
      setNotice(String(error?.message || error));
      return false;
    } finally {
      setBusy(false);
    }
  }, [game, activeGame?.id, record]);
  // The fortified lines and the fleets have seams of their own (runtime/
  // warRoomWrites.js sendFortifyOp, sendFleetOp): they are held to the map,
  // which is read for them (AI/gameplay.js warRoomChart) only where this page
  // writes the world itself.
  const orderWith = useCallback(async (send, op) => {
    if (getWarRoom().reviewDay != null || !mayLeaveWarRoom()) return false;
    setReceipt(null);
    setBusy(true);
    setNotice("");
    try {
      await send(op, { turnRunning: isSimulationBusy, readChart: (basis) => warRoomChart(basis), expectedActor: actorStamp(game), expectedGameId: activeGame?.id });
      return true;
    } catch (error) {
      setNotice(String(error?.message || error));
      return false;
    } finally {
      setBusy(false);
    }
  }, [game, activeGame?.id]);
  const name = record?.name ?? "";
  const routes = useWarRoom((state) => state.routeDrafts);
  const shared = inSharedGame();
  const localPlanning = Boolean(open && activeGame?.id && record?.status === "active" && record.warId
    && world?.wars?.some((war) => war.id === record.warId && war.status === "active") && !shared);
  const commandsLocked = turnRunning || busy || reviewing || Boolean(sending) || record?.status === "frozen";
  const canPlanRoutes = localPlanning && !commandsLocked;
  // Pin the owner at pointer-down. Identical front names or selected
  // indexes do not identify a campaign, actor revision or simulation day.
  const routeBinding = useMemo(() => open && record ? {
    record, shared, gameId: activeGame?.id, game,
  } : null, [open, record, shared, activeGame?.id, game.country, game.round, game.gameDate, game.playerControl?.revision]);
  useEffect(() => {
    setWarRoom({ canPlanRoutes, routeBinding, commandsLocked });
    return () => setWarRoom({ routeBinding: null });
  }, [canPlanRoutes, routeBinding, commandsLocked]);
  // Troop indexes only identify the troops on this exact battlefield.
  const snapshot = useMemo(() => JSON.stringify(record), [record]);
  useEffect(() => {
    history.current = [];
    if (!open) return;
    const current = getWarRoom();
    if (current.routeDrafts.length && !current.issuingRoutes) {
      setNotice("The front or turn changed. Previous drafts no longer apply.");
    }
    setWarRoom({ routeDrafts: [], selected: current.planPreview?.basis === record ? current.selected : [], routeWarning: "",
      ...(current.tool === "armyPlan" ? { tool:"pan" } : {}) });
  }, [open, snapshot, activeGame?.id, game.country, game.round, game.gameDate, game.playerControl?.revision, turnRunning, localPlanning]);
  const issuingRoutes = useWarRoom((state) => state.issuingRoutes);
  useEffect(() => { if (routes.length) choose("orders"); }, [routes]);
  const editDrafts = (undo, remove, group = false) => {
    const room = getWarRoom();
    if (room.reviewDay != null || room.issuingRoutes || room.routeDrafts !== routes) return;
    if (remove) {
      if (!routes.includes(remove) || room.commandsLocked) return;
      history.current = [...history.current.slice(-23), routes];
      setNotice("");
      setWarRoom({ routeDrafts: routes.filter(r => group && remove.assault ? r.assault !== remove.assault : r !== remove), routeWarning: "" });
      return;
    }
    const previous = undo ? history.current.pop() : [];
    if (!previous) return;
    if (!undo) history.current = [];
    setNotice("");
    setWarRoom({ routeDrafts: previous, routeWarning: "" });
  };
  const issueRoutes = async () => {
    const room = getWarRoom();
    if (room.issuingRoutes || !canPlanRoutes || !routes.length || routes !== room.routeDrafts
      || room.reviewDay != null || room.routeBinding !== routeBinding || !room.canPlanRoutes || inSharedGame()) return;
    // Lock synchronously, including a second activation before React repaints.
    setWarRoom({ issuingRoutes: true, routeWarning: "" });
    setBusy(true);
    setNotice("");
    try {
      await sendRouteDrafts({ record, drafts: routes, expectedActor: actorStamp(game),
        expectedGameId: activeGame.id, turnRunning: isSimulationBusy });
      if (routes === getWarRoom().routeDrafts) setWarRoom({ routeDrafts: [], selected: [] });
      history.current = [];
      if (getWarRoom().battlefield === name) setReceipt({ kind: "route", count: formationCount(routes), routes: routes.length });
      scheduleFrontsPrethink();
    } catch (error) {
      setNotice(String(error?.message || error));
    } finally {
      setWarRoom({ issuingRoutes: false });
      setBusy(false);
    }
  };

  // A way drawn on the map (Map/WarRoomTools.jsx) comes here.
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  const placeNearRef = useRef(placeNear);
  useEffect(() => {
    placeNearRef.current = placeNear;
  });
  // What a deployment drawn over another battlefield of the war needs to find it (deployBattlefieldOf).
  const deployContextRef = useRef({ battlefields: [], country: "", fronts: [] });
  useEffect(() => {
    deployContextRef.current = { battlefields: world?.battlefields ?? [], country: game.country, fronts };
  });
  useEffect(() => {
    if (!open || (!name && !navies)) return undefined;
    return onWarRoomWay(async (drawn, way, extra) => {
      if (!name && drawn !== "fleet") return;
      if (drawn === "fleet" && (!navies || !getWarRoom().fleets)) return;
      const current = getWarRoom();
      if (current.reviewDay != null || current.commandsLocked || current.issuingRoutes) return;
      if (drawn !== "draftRoute" && !mayLeaveWarRoom()) return;
      if (drawn === "armyPlan") {
        if (!routeBinding || routeBinding !== extra.binding || routeBinding !== current.routeBinding || inSharedGame()) return;
        if (current.tool !== "armyPlan" || !current.planTool || current.planTool !== extra.planTool) return;
        const stroke=checkArmyStroke(record,side,game.country,current.planTool,way);
        setNotice("");
        setWarRoom(armyStrokeResult(stroke));
        if (stroke.plan) choose("orders");
        return;
      }
      if (drawn === "draftRoute") {
        if (!canDraftRoute(current) || current.selected !== extra.troops || current.routeBinding !== extra.binding
          || extra.binding !== routeBinding || inSharedGame()) return;
        const preview = planRoute({ record, routes: current.routeDrafts, troops: extra.troops, way, direct: extra.direct, assault: extra.assault,
          options: { player: game.country, date: game.gameDate, wars: world.wars } });
        setNotice(preview.error || "");
        setReceipt(null);
        if (!preview.error) {
          history.current = [...history.current.slice(-23), current.routeDrafts];
          setWarRoom({ routeDrafts: preview.drafts, routeWarning: "", rehearsalShade: null });
        }
      } else if (drawn === "route") {
        const room = getWarRoom();
        const bound = extra?.binding;
        if (!bound || bound !== routeBinding || bound !== room.routeBinding || bound.shared !== inSharedGame()
          || room.selected !== extra.selection || room.issuingRoutes) return;
        const troops = extra.selection;
        if (bound.shared || !bound.record.warId) {
          if (await act({ op: "route", battlefield: name, troops, way })) setWarRoom({ selected: [] });
          return;
        }
        if (!room.canPlanRoutes || !bound.gameId) return;
        setWarRoom({ issuingRoutes: true });
        setReceipt(null);
        setBusy(true);
        setNotice("");
        try {
          await sendImmediateRoute({ record: bound.record, stroke: { troops, way },
            expectedActor: actorStamp(bound.game), expectedGameId: bound.gameId, turnRunning: isSimulationBusy });
          if (getWarRoom().selected === troops) setWarRoom({ selected: [] });
          if (getWarRoom().battlefield === name) setReceipt({ kind: "route", count: troops.length });
          scheduleFrontsPrethink();
        } catch (error) {
          setNotice(String(error?.message || error));
        } finally {
          setWarRoom({ issuingRoutes: false });
          setBusy(false);
        }
      } else if (drawn === "diversion") {
        await act({ op: "diversion", battlefield: name, way, troops: selectedRef.current.length || THRUST_TROOPS.spearhead });
      } else if (drawn === "deploy") {
        // Where the player's new troops here come in: one line, drawn again over the last; or a swarm's place. And the
        // fresh formations it calls up there when time next passes, as many as the country can (runtime/fronts/engine.js callUpSize).
        // Drawn over another battlefield of the same war, it is that battlefield's, and the room turns to it (warRoomOps.js deployBattlefieldOf).
        const op = { op: "deploy", battlefield: name, way, ...(extra?.form === "swarm" ? { form: "swarm" } : {}) };
        const { battlefields: rows, country, fronts: mine } = deployContextRef.current;
        const target = deployBattlefieldOf(rows, op, country);
        if (await act(op)) {
          setWarRoom({ tool: "pan" });
          const turned = foldBattlefieldName(target) !== foldBattlefieldName(name) ? mine.find((entry) => foldBattlefieldName(entry.name) === foldBattlefieldName(target)) : null;
          if (turned) showBattlefield(turned.name, turned.side);
        }
      } else if (drawn === "replan" && extra?.replan) {
        await act({ op: "plan", battlefield: name, project: extra.replan, way });
      } else if (drawn === "transport" && extra?.medium && way[0]) {
        // The place that was clicked: the troops picked out are carried there, by what was chosen.
        const [lng, lat] = way[0];
        if (await act({ op: "transport", battlefield: name, troops: selectedRef.current, medium: extra.medium, to: [lng, lat], name: placeNearRef.current(lng, lat) })) setWarRoom({ selected: [] });
      } else if (drawn === "fortify") {
        // A fortified line: it waits beside the rail for the level it is to be built to (warRoomFortify.jsx).
        setWarRoom({ draft: way });
      } else if (drawn === "fleet" && extra?.fleet && way[0]) {
        // The place clicked at sea: the fleet picked out sails there, or patrols it.
        await orderWith(sendFleetOp, { op: "station", unit: extra.fleet, to: way[0], order: String(extra.station||"move").split("|")[0], warId:String(extra.station||"").split("|").slice(1).join("|") });
      }
    });
  }, [open, name, act, orderWith, record, game.country, game.gameDate, world?.wars, routeBinding, navies]);

  // A line drawn is built at the level picked for it, under the name given it, once confirmed.
  const buildLine = async (title) => {
    const { draft: points, level: height } = getWarRoom();
    if (!points) return;
    if (await orderWith(sendFortifyOp, { op: "fortify", points, level: height, name: title })) setWarRoom({ draft: null });
  };

  const orderPicked = async (order) => {
    if (await act({ op: "order", battlefield: name, troops: selected, order })) setWarRoom({ selected: [] });
  };
  const releasePicked = async () => {
    if (await act({ op: "release", battlefield: name, troops: selected })) {
      const room = getWarRoom();
      if (room.battlefield !== name || room.side !== side || room.selected !== selected) return;
      setWarRoom({ selected: [] });
      setReleaseReceipt({ name, side, troops: selected, cleared: getWarRoom().selected, gameId: activeGame?.id, round: game.round });
    }
  };
  const released = releaseReceipt && releaseReceipt.name === name && releaseReceipt.side === side
    && releaseReceipt.gameId === activeGame?.id && releaseReceipt.round === game.round
    && releaseReceipt.cleared === selected;
  // The troops picked out leave the battlefield; with none picked, every troop of the player's own does.
  const ownTroops = useMemo(() => (record && side >= 0 ? ownTroopsOf(record, side, game.country) : []), [record, side, game.country]);
  const inspected = released ? releaseReceipt.troops : selected;
  const issued = useMemo(() => {
    const own = new Set(ownTroops);
    return orders.filter((order) => !order.mark?.startsWith("army:") && order.way?.length && order.troops.some((id) => own.has(id)));
  }, [orders, ownTroops]);
  const manual = record?.brief?.carry?.manual?.[side];
  const control = useMemo(() => {
    const ready = inspected.filter(index=>!trainees.has(index));
    return {...summarizeWarRoomControl({selected:ready,ownTroops,manual,orders,generals,player:game.country}),
      training:inspected.length-ready.length};
  }, [inspected, ownTroops, manual, orders, generals, game.country,trainees]);
  const away = record?.brief?.carry?.away?.[side] === true;
  const withdrawPicked = async () => {
    const troops = selected.length > 0 ? selected : ownTroops;
    if (troops.length > 0 && await act({ op: "order", battlefield: name, troops, order: "withdraw" })) setWarRoom({ selected: [] });
  };
  const sendBack = () => act({ op: "return", battlefield: name });

  // The drawing sheet consumes Escape in capture while a drag is held.
  // After that, unwind exactly one level per keypress.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat || editingText(event.target)) return;
      event.preventDefault();
      const room = getWarRoom();
      if (room.issuingRoutes) return;
      if (layersOpen) { onLayers(false); return; }
      if (conversation) { showTalk(false); return; }
      if (room.reviewDay != null) setWarRoom({ reviewDay: null });
      else if (room.tool !== "pan") takeTool("pan");
      else if (room.planPreview) setWarRoom({planPreview:null});
      else if (room.selected.length) setWarRoom({ selected: [] });
      else if (mayLeaveWarRoom()) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, layersOpen, conversation]);

  // ---- the talk ------------------------------------------------------------------------
  const [input, setInput] = useState("");
  const [failure, setFailure] = useState(null);
  const [took, setTook] = useState([]);
  const abortRef = useRef(null);
  const gameIdRef = useRef(activeGame?.id);
  // The saved transcript follows the battlefield. Transient replies, input
  // and pending requests cannot cross a front, seat or campaign change.
  const threadKey = JSON.stringify([activeGame?.id, game.country, game.playerControl?.revision, name, side, record?.warId]);
  useLayoutEffect(() => {
    gameIdRef.current = activeGame?.id;
    setSending(null);
    setFailure(null);
    setInput("");
    setTook([]);
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [open, threadKey, activeGame?.id, game.round, game.gameDate, reviewing]);

  const [proposal,setProposal]=useState(null);
  useLayoutEffect(()=>{
    setProposal(null);
    const tool=getWarRoom().tool;
    setWarRoom({planCommand:null,planSlot:null,planPreview:null,planTool:null,landingPick:null,landingPreview:null,musterPoint:null,
      ...(["invasion","muster","armyPlan"].includes(tool)?{tool:"pan"}:{})});
  },[threadKey,game.gameDate,game.round,reviewing]);
  useLayoutEffect(()=>{
    const draft=getWarRoom().planPreview;
    if (draft && draft.basis!==record) setWarRoom({planPreview:null});
    if (!proposal || proposal.thread!==threadKey || proposal.date!==game.gameDate || !open || reviewing || shared || !record || sending) return;
    const {plan,error}=previewArmyPlan(record,side,game.country,proposal.op);
    const army=generals.find(g=>g.command===proposal.op.command);
    if(plan && army) {
      setWarRoom({planPreview:{...proposal,plan,basis:record},tool:"pan",selected:proposal.op.troops ?? army.troops,showOrders:true,aircraft:false,supply:false,fleets:false,rehearsalShade:null});
      showTalk(false);
      rootRef.current?.querySelector(".ewa-scroll[data-view=orders]")?.scrollTo(0,0);
    } else setNotice(error || "Select an army again.");
    setProposal(null);
  },[proposal,record,generals,threadKey,game.gameDate,open,reviewing,shared,side,game.country,sending]);
  const say = async (text, proposalOnly=false) => {
    const said = String(text ?? "").trim();
    if (!said || !name || !open || locked || abortRef.current || record?.status === "frozen"
        || getWarRoom().reviewDay != null || !mayLeaveWarRoom()) return;
    const planOnly=proposalOnly || requestsProposal(said);
    const {planCommand,planSlot,planTool,planPreview}=getWarRoom();
    if (planOnly && (planTool || planPreview)) {
      setNotice("Finish or cancel the current plan first.");
      return;
    }
    showTalk(true);
    const controller = new AbortController();
    abortRef.current = controller;
    setSending({ battlefield: name, text: said });
    setFailure(null);
    setReleaseReceipt(null);
    setTook([]);
    setInput("");
    try {
      if (isSimulationBusy()) throw new Error("A turn is being resolved: the generals answer once it has landed.");
      const answer = await generateWarRoomReply({ battlefield: name, message: said, signal: controller.signal, planOnly });
      // The game was changed while they were answering: it is not this game's answer.
      if (controller.signal.aborted || (answer.campaignId && gameIdRef.current && answer.campaignId !== gameIdRef.current)) return;
      if (getWarRoom().reviewDay != null || !mayLeaveWarRoom()) throw new Error("Return to current orders before sending a message.");
      const suggested=planOnly && !shared && atlas && staffPlan({record,side,player:game.country,generals,selected,planCommand,planSlot,said,cities,orders:answer.orders});
      const lines=planOnly && !fallbackListAnswersGameCalls() ? [{who:suggested?.who ?? generals[0].command,
        text:suggested?.plan ? "I have prepared a proposal for "+suggested.location+". Awaiting your approval." : suggested?.error || "No orders issued."}] : answer.lines;
      const orders=planOnly || record.home ? [] : answer.orders;
      const taken = await sendWarRoomOp({ op: "talk", battlefield: answer.battlefield, said, lines, orders, names: answer.names, armies: answer.armies }, { turnRunning: isSimulationBusy, expectedActor: actorStamp(game), expectedGameId: activeGame?.id, expectedRecord: record });
      if (!controller.signal.aborted) {
        setTook(taken ?? orders);
        if(suggested?.plan) setProposal({...suggested,thread:threadKey,date:game.gameDate});
        else if(planOnly) setNotice(suggested?.error || "A proposal requires a local army. No orders issued.");
        showTalk(true);
      }
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError") return;
      setFailure({ battlefield: name, text: said, reason: String(error?.message || error) });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setSending(null);
      }
    }
  };

  const [resizing, setResizing] = useState(false);
  const startResize = useCallback((event) => {
    if (typeof onResize !== "function") return;
    event.preventDefault();
    const target = event.currentTarget;
    try { target.setPointerCapture(event.pointerId); } catch { /* optional */ }
    setResizing(true);
    const onMove = (moveEvent) => onResize(window.innerWidth - moveEvent.clientX);
    const onUp = () => {
      setResizing(false);
      onResizeEnd?.();
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  }, [onResize, onResizeEnd]);

  // On a phone the panel is the whole screen, so the map is looked at by
  // folding the panel down to its tools.
  const [folded, setFolded] = useState(false);
  const foldedNow = isMobile && folded;
  useEffect(() => {
    if (isMobile && reviewing) setFolded(true);
  }, [isMobile, reviewing]);
  // On a phone with the drawer folded down to show the map, how much of the screen's foot it still covers, in px:
  // the rail ends above it (warRoomRail.jsx). Its lower keys were under the drawer, out of reach (found at 375 px,
  // 2026-10-16).
  const [foot, setFoot] = useState(0);
  useEffect(() => {
    if (!open || !foldedNow || !rootRef.current) return undefined;
    const measure = () => setFoot(Math.max(0, Math.round(window.innerHeight - (rootRef.current?.getBoundingClientRect().top ?? window.innerHeight))));
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(rootRef.current);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, foldedNow]);
  // A fleet picked out, in the drawer or on its plate: the plate comes out beside
  // the rail, and on a phone the drawer folds down to the map it is beside.
  const pickFleet = useCallback((id) => {
    if (getWarRoom().reviewDay != null) return;
    setWarRoom({ fleet: id, fleets: true, aircraft: false });
    if (isMobile) setFolded(true);
  }, [isMobile]);
  const independent = useWarRoom(state => state.independent);
  // A map card opens the owning service once. Verify the actor again after
  // lazy loading, without retaining any private details in the navigation event.
  useEffect(() => {
    const target=open && dispatchUnit?.current;
    if (!target || !world) return;
    dispatchUnit.current=null;
    if (target.gameId !== activeGame?.id || target.country !== game.country || target.date !== game.gameDate ||
      target.epoch !== (game.playerControl?.revision ?? 0)) return;
    const unit=world.units?.find(u => u.id===target.id);
    if (!unit || unit.covert || unit.status==="defeated") return;
    if (unit.type==="naval") {
      if (navies && fleets.some(f=>f.id===unit.id)) pickFleet(unit.id);
    } else if (unit.type==="air") {
      if (aircraft) { setWarRoom({ aircraft:true, wing:unit.id, fleets:false }); if (isMobile) setFolded(true); }
    } else {
      const own=fronts.find(f=>f.name===unit.committedTo);
      if (own) showBattlefield(own.name,own.side);
      else setWarRoom({ independent:unit.id });
      if (isMobile) setFolded(false);
    }
  },[open,dispatchUnit,world,activeGame?.id,game.country,game.gameDate,game.playerControl?.revision,navies,fleets,pickFleet,aircraft,isMobile,fronts]);
  const nameOf =(command) => generals.find((general) => general.command === command)?.name || "";
  const locked = turnRunning || busy || reviewing || Boolean(sending) || routes.length > 0 || issuingRoutes;
  const inventory = open && !turnRunning && !reviewing && <WarInventory world={world} game={game} />;
  const homePanel = open && !reviewing && world && <>
    <UnassignedForces {...{world,game,locked,activeGame,setBusy,shared,independent}}/>
    <HomeRecruitment
    key={JSON.stringify([activeGame?.id, game.country, game.playerControl?.revision, name])}
    musterPoint={musterPoint} pickingMuster={tool==="muster"} onMusterPick={()=>takeTool("muster")}
    onMusterClear={()=>setWarRoom({musterPoint:null,tool:"pan"})}
    {...{ world, record, side, locked, shared, selected, setBusy }} game={{ ...game, id: activeGame?.id }}
    aid={(!record || record.home) && <MilitaryAid world={world} game={{ ...game, id: activeGame?.id }} locked={locked}/>}/></>;
  const draftActions = {
    routes, issuingRoutes, canIssue: canPlanRoutes && !issuingRoutes,
    onIssueRoutes: issueRoutes, onDiscardRoutes: () => editDrafts(false),
    onUndoRoute: history.current.length ? () => editDrafts(true) : null,
  };
  const rehearsalKey = useMemo(() => JSON.stringify([activeGame?.id, game.country, game.round, game.playerControl?.revision, side, record?.name, ordersKeyOf(record, game.gameDate)]),
    [activeGame?.id, game.country, game.round, game.playerControl?.revision, side, record, game.gameDate]);
  const forecast = useMemo(() => Array.isArray(record?.brief?.forecast)
    ? record.brief.forecast.filter((day) => diffGameDays(game.gameDate, day?.d) > 0) : [], [record, game.gameDate]);
  const other = record && !record.home ? record.sides[1 - side] ?? [] : [];
  const mine = record ? record.sides[side] ?? [] : [game.country];
  const ownPlans = plans.filter((plan) => !plan.mark?.startsWith("army:") && !(plan.kind === "order" && !plan.chosen && plan.ways.length === 0));
  // A movement still to be made has its arrow on the map. One that time has
  // passed over is being carried out, or has been: it is listed apart, and its
  // arrow is off the map unless it is pointed at.
  const planned = ownPlans.filter((plan) => !plan.begun && !plan.done);
  const underWay = ownPlans.filter((plan) => plan.begun || plan.done);
  const planRow = (plan) => {
    const past = plan.begun || plan.done;
    const attacked = attackedBy(plan);
    const tone = planTone(plan);
    const redrawing = tool === "replan" && replan === plan.project;
    const destination = atlas && plan.kind === "route" && !plan.objective && plan.ways?.[0]?.length
      ? placeName(placeNear(...plan.ways[0].at(-1))) : "";
    return (
      <div
        key={plan.id}
        className={atlas ? "ewa-unit" : undefined}
        onPointerEnter={() => setWarRoom({ pointed: plan.id })}
        onFocus={() => setWarRoom({ pointed: plan.id })}
        onBlur={() => { if (getWarRoom().pointed === plan.id) setWarRoom({ pointed: "" }); }}
        style={{ ...trayStyle(pointed === plan.id), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}
      >
        <span aria-hidden="true" style={{ background: past ? PLAN_COLOURS.idle : PLAN_COLOURS[tone], flex: "0 0 auto", height: "0.22rem", marginTop: "0.45rem", width: "0.95rem" }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "var(--war-main-size, 0.8rem)", fontWeight: 700 }}>
            {plan.kind === "diversion" && <>Diversion</>}
            {plan.kind === "route" && <>Route{destination && <> towards <span data-no-translate>{destination}</span></>}</>}
            {plan.kind === "project" && <span data-no-translate>{plan.name}</span>}
            {plan.kind === "order" && (plan.name ? <span data-no-translate>{plan.name}</span> : <OrderWord order={plan.order} />)}
            {plan.objective && plan.kind !== "project" && <> toward <span data-no-translate>{placeName(plan.objective)}</span></>}
          </div>
          <div style={softText}>
            {plan.kind === "project" && <><OrderWord order={plan.order} />{plan.objective && <> toward <span data-no-translate>{placeName(plan.objective)}</span></>} · </>}
            {plan.kind === "diversion" && <>made to look like {plan.troops} formations</>}
            {plan.kind !== "diversion" && !plan.done && <>{plan.troops} {plan.troops === 1 ? "formation" : "formations"}</>}
            {plan.done && <>carried out</>}
            {plan.kind === "project" && !plan.done && <> · <ProjectStatus status={plan.status} /></>}
            {plan.kind === "project" && plan.off && <> · held back</>}
            {plan.kind === "project" && plan.edited && <> · redrawn</>}
            {plan.kind === "order" && !plan.chosen && plan.sector && plan.sector !== "all" && <> · <span data-no-translate>{plan.sector}</span></>}
          </div>
          {attacked.length > 0 && (
            <div style={{ color: AMBER, fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.12rem" }}>
              This route goes into <span data-no-translate>{attacked.join(", ")}</span>, which is not in this war. Sending troops along it is an attack: when they reach its border it is at war with you, and its land is fought over.
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginTop: "0.1rem" }}>
            {plan.kind === "project" && plan.own && !plan.done && (
              <>
                <button type="button" disabled={locked} onClick={() => takeTool("replan", { replan: plan.project })} style={linkStyle}>{redrawing ? <>Cancel</> : <>Redraw</>}</button>
                {plan.edited && <button type="button" disabled={locked} onClick={() => act({ op: "plan", battlefield: name, project: plan.project, way: [] })} style={linkStyle}>Suggested way</button>}
                <button type="button" disabled={locked} onClick={() => act({ op: "plan", battlefield: name, project: plan.project, off: !plan.off })} style={linkStyle}>{plan.off ? <>Let it go ahead</> : <>Hold it back</>}</button>
              </>
            )}
            {plan.kind === "project" && plan.own && plan.done && (
              <button type="button" disabled={locked} onClick={() => act({ op: "plan", battlefield: name, project: plan.project, again: true })} style={linkStyle}>Send it again</button>
            )}
            {plan.kind === "diversion" && <button type="button" disabled={locked} onClick={() => act({ op: "unplan", battlefield: name, id: plan.id })} style={linkStyle}>Remove</button>}
            {(plan.kind === "route" || (plan.kind === "order" && plan.chosen)) && plan.picked.length > 0 && (
              <>
                <button type="button" disabled={commandsLocked} onClick={() => setWarRoom({ selected: plan.picked })} style={linkStyle}>Pick its troops</button>
                <button type="button" disabled={locked || record?.status === "frozen"} onClick={() => act({ op: "release", battlefield: name, troops: plan.picked })} style={linkStyle}>Call it off</button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };
  const commandPanel = record?.warId && <WarCommand key={threadKey + game.round} {...{ record, side, ownTroops, selected, shared }}
    player={game.country} locked={commandsLocked || shared || issuingRoutes || !localPlanning}
    drafting={routes.length > 0}
    onDelegate={mode => act({ op: "delegate", battlefield: name, mode })}
    onRelease={troops => act({ op: "release", battlefield: name, troops })}/>;
  const panelWidth = "clamp(min(330px, 42vw), calc(" + (width || WAR_ROOM_WIDTH) + " + " + SAFE_RIGHT + "), 45vw)";
  const selectedArmy = selected.length ? generals.find(g => selected.every(id => g.troops.includes(id))) : null;
  const armyNumber = selectedArmy ? selectedArmy.command + 1 : null;
  const rehearsal = (issue) => open && !reviewing && record?.status === "active" && (
    <RehearsalTray key={rehearsalKey + JSON.stringify(routes)} {...{ record, side, atlas, issue }} gameDate={game.gameDate}
      locked={commandsLocked || issuingRoutes}
      preview={routes.length ? { routes, record, gameId: activeGame?.id, stamp: actorStamp(game) } : null}/>
  );
  const plate = atlas ? {} : plateStyle();
  // The tools are out while the map is in sight: always beside the drawer, and
  // on a phone once the drawer is folded down to show the map.
  const railShown = open && !reviewing && Boolean(record) && (!isMobile || foldedNow);
  const atHome = !record || record.home;
  const homeAir = open && !reviewing && atHome && aircraft && !shared && world && activeGame?.id;
  const homeNavy = open && !reviewing && !record && navies && world && activeGame?.id;
  const toggleHomeNavy = () => {
    if (getWarRoom().tool !== "pan") takeTool("pan");
    setWarRoom({ fleets: !getWarRoom().fleets, aircraft: false });
  };
  const toggleHomeAir = () => {
    if (getWarRoom().tool !== "pan") takeTool("pan");
    setWarRoom({ aircraft: !getWarRoom().aircraft, fleets: false });
  };
  const railTop = isMobile ? `calc(${SAFE_TOP} + 0.6rem)` : `calc(${FRAME_BAR} + ${SAFE_TOP} + 0.7rem)`;

  return (
    <WarFlags world={world} front={open ? activeGame?.id : null}>
      {open && histories.length > 0 && overview && (
        <WarOverview key={activeGame?.id} wars={histories} world={world} country={game.country}
          selectedWar={record?.warId} date={game.gameDate}
          onClose={() => setOverview(false)}/>
      )}
      <WarRoomRail
        shown={railShown}
        top={railTop}
        armyName={selectedArmy?.army}
        {...{ atlas, panelWidth, record, side, game, armyNumber, layersOpen, onLayers }}
        isMobile={isMobile}
        tool={tool}
        selected={selected}
        control={control}
        released={released}
        locked={locked || record?.status === "frozen"}
        turnRunning={turnRunning}
        notice={notice}
        routePlanning={localPlanning}
        reviewing={reviewing}
        routeWarning={routeWarning}
        receipt={receipt}
        draftActions={draftActions}
        planHint={planHint(planTool?.kind)}
        planLabel={planKind(planTool?.kind)}
        reviewPlan={reviewPlan}
        onReviewPlan={()=>{choose("orders");rootRef.current?.querySelector(".ewa-preview")?.scrollIntoView?.({block:"nearest"});}}
        onFrontline={!shared && atlas && record && generals.length ? ()=>{
          if(tool==="armyPlan"){takeTool("pan");return;}
          const available=generals.filter(g=>g.command!==reserveOf(record,side));
          const {planPreview,planCommand,planSlot}=getWarRoom();
          const g=selected.length ? available.find(a=>selected.every(id=>a.troops.includes(id)))
            : available.length===1 ? available[0] : available.find(a=>a.command===planCommand);
          choose("orders");
          setNotice(g?"":"Select one army in Your armies, then choose Frontline.");
          if (!g) return;
          if (planPreview) { setNotice("Approve or cancel the current plan first."); return; }
          const personal=new Set(personalTroopsOf(record,side,game.country));
          const choice=shortcutPlanChoice(assignedPlans,g,selected,personal,planCommand===g.command ? planSlot : null);
          if (choice.error) { setNotice(choice.error); return; }
          startArmyLine(g,"front",choice.options);
        } : null}
        onTool={takeTool}
        onOrder={orderPicked}
        onRelease={releasePicked}
        own={ownTroops.length}
        away={away}
        onWithdraw={withdrawPicked}
        onReturn={sendBack}
        onClear={() => {
          if (tool === "route" || tool === "transport" || tool === "armyPlan") takeTool("pan");
          setWarRoom({ selected: [] });
        }}
        carriers={carriers}
        onCarrier={(medium) => takeTool("transport", { medium })}
        carrying={carrying}
        canFortify={canFortify}
        drafted={Boolean(draft)}
        navies={navies}
        fleets={fleets.length}
        fleetsOut={fleetsOut}
        onFleets={() => setWarRoom({ fleets: !getWarRoom().fleets, aircraft: false })}
        station={station}
        deployForm={deployForm}
        onDeployForm={(form) => setWarRoom({ deployForm: form === "swarm" ? "swarm" : "front" })}
        aircraft={aircraft && (!atHome || !shared)}
        aircraftOut={aircraftOut}
        onAircraft={() => {
          if (getWarRoom().reviewDay != null || draft) return;
          if (!getWarRoom().aircraft && getWarRoom().tool !== "pan") takeTool("pan");
          setWarRoom({ aircraft: !getWarRoom().aircraft, fleets: false });
        }}
        peace={record?.status === "standing"}
        home={record?.home === true}
        supply={supplyOn}
        onSupply={() => {
          if (getWarRoom().reviewDay != null) return;
          if (!getWarRoom().supply && getWarRoom().tool === "fleet") takeTool("pan");
          setWarRoom({ supply: !getWarRoom().supply });
        }}
        supplyAreas={fieldShade?.areas ?? null}
        foot={open && foldedNow ? foot : 0}
      />

      {/* A fortified line drawn, waiting for its level and the word to build it; or else the fleets' plate. Both beside the rail. */}
      {railShown && draft && (
        <FortifyPlate
          isMobile={isMobile}
          draft={draft}
          level={level}
          world={world}
          country={game.country}
          gameDate={game.gameDate}
          locked={locked}
          onLevel={(value) => setWarRoom({ level: value })}
          onConfirm={buildLine}
          onRedraw={() => takeTool("fortify")}
          onCancel={() => setWarRoom({ draft: null })}
        />
      )}
      {(railShown || (homeNavy && (!isMobile || foldedNow))) && !draft && fleetsOut && navies && (
        <FleetsPlate
          notice={notice}
          {...sea}
          isMobile={isMobile}
          fleets={fleets}
          picked={pickedFleet}
          enemies={enemies}
          convoys={convoys}
          locked={locked}
          tool={tool}
          station={station}
          onPick={pickFleet}
          onOrder={(op) => orderWith(sendFleetOp, op)}
          onPlace={(kind) => takeTool("fleet", { station: kind })}
          onClose={() => setWarRoom({ fleets: false })}
        />
      )}
      {(homeAir || homeNavy) && !record && atlas && (
        <div className="ef-war-dock" data-oh-no-motion="" style={{ right: panelWidth }}>
          <Branches {...{ tool, aircraftOut, layersOpen, onLayers }} drafted={Boolean(draft)}
            navies={navies} fleets={fleets.length} fleetsOut={fleetsOut} onFleets={toggleHomeNavy}
            aircraft={Boolean(homeAir)} onTool={takeTool} onAircraft={toggleHomeAir} />
        </div>
      )}
      {homeAir && aircraftOut && !draft && !fleetsOut && (!isMobile || foldedNow) && (
        <HomeAircraftPlate key={JSON.stringify([activeGame.id, game.country, name])}
          {...{ isMobile, world, game, notice, locked, name }}
          onBasing={op => orderWith(sendAirbaseOp, op)}
          legacy={legacyAir} navies={navies}
          onRaid={op => orderWith(sendAirStrikeOp, op)}
          onPatrol={(patrol) => orderWith(sendHomeAirOp, { op: "homeair", patrol })}
          onClose={() => setWarRoom({ aircraft: false })} />
      )}
      {railShown && !atHome && !draft && !fleetsOut && aircraft && aircraftOut && (
        <AircraftPlate
          key={JSON.stringify([activeGame?.id, game.country, name])}
          {...{ isMobile, record, side, shared, notice, world, game }}
          onBasing={op => orderWith(sendAirbaseOp, op)}
          country={game.country}
          navies={navies}
          onRaid={shared ? undefined : op => orderWith(sendAirStrikeOp, op)}
          campaign={world?.airCampaign}
          capabilities={warCapabilitiesOf(world, game.gameDate, game.country)}
          onDelegation={(priority, changes) => orderWith(sendAirPriorityOp, { op: "airpriority", battlefield: record.name, priority, ...changes })}
          units={world?.units}
          reach={airReachOf(world, game.gameDate).reach}
          legacy={legacyAir}
          locked={locked || issuingRoutes || !localPlanning}
          onPriority={(priority) => orderWith(sendAirPriorityOp, { op: "airpriority", battlefield: record.name, priority })}
          onCallOff={(unit) => orderWith(sendAirStrikeOp, { op: "unairstrike", unit })}
          onClose={() => setWarRoom({ aircraft: false })}
        />
      )}

      {open && atlas && (
        <WarChrome onOverview={histories.length ? () => setOverview(true) : null} country={game.country} gameDate={game.gameDate} {...{ mine, other, record, panelWidth, reviewing, onAdvance, layersOpen, onLayers }}
          locked={reviewing || turnRunning || busy || Boolean(sending)}
          date={formatGameDateReadable(game.gameDate) || game.gameDate}
          close={() => { if (mayLeaveWarRoom()) onClose?.(); }}/>
      )}

      <div
        ref={rootRef}
        data-oh-war-room=""
        className={atlas ? "ewa ewa-panel" : undefined}
        inert={!open || undefined}
        style={{
          ...(atlas ? null : plate),
          position: "fixed",
          top: atlas ? "var(--ef-war-top)" : foldedNow ? "auto" : 0,
          bottom: 0,
          right: 0,
          transform: open ? "translateX(0)" : "translateX(100%)",
          ...(isMobile
            ? { left: 0, paddingTop: foldedNow ? 0 : SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT, boxSizing: "border-box" }
            : { width: panelWidth, paddingTop: SAFE_TOP, paddingBottom: SAFE_BOTTOM, paddingRight: SAFE_RIGHT, boxSizing: "border-box", borderLeft: `3px solid ${STEEL.seam}` }),
          zIndex: isMobile ? 10040 : 9997,
          boxShadow: open ? `inset 1px 0 0 ${STEEL.lip}, -6px 0 26px rgba(0,0,0,0.55)` : "none",
          transition: `transform ${ADVISOR_SLIDE}, box-shadow ${ADVISOR_SLIDE}`,
          display: "flex",
          flexDirection: "column",
          color: BONE,
          fontFamily: STENCIL,
          overflow: "hidden",
        }}
      >
        {typeof onResize === "function" && !isMobile && (
          <div
            onPointerDown={startResize}
            title="Drag to resize"
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "10px", cursor: "ew-resize", zIndex: 30, touchAction: "none", display: "flex", alignItems: "center", justifyContent: "center" }}
          >
            <div style={{ width: "3px", height: "42px", borderRadius: "1px", backgroundColor: resizing ? AMBER : "rgba(236,231,218,0.24)" }} />
          </div>
        )}

        {atlas && record && <FrontHeader key={name} {...{ record, fronts, tab, choose, reviewing }} count={reviewing ? dayStrength(record, side, reviewDay).count : ownTroops.length}/>}
        {isMobile && <>
        {/* The head: what this is, and the way out. A band of red across the top of it. */}
        <div style={{ alignItems: "center", background: "rgba(0,0,0,0.4)", borderBottom: `2px solid ${STEEL.seam}`, borderTop: "2px solid " + BRASS, boxShadow: `0 1px 0 ${STEEL.lip}`, display: "flex", gap: "0.55rem", padding: "0.62rem 1.25rem 0.62rem 1.3rem", position: "relative" }}>
          <span aria-hidden="true" style={rivetStyle({ left: "0.4rem", top: "0.4rem" }, "0.5rem")} />
          <span aria-hidden="true" style={rivetStyle({ left: "0.4rem", bottom: "0.4rem" }, "0.5rem")} />
          <span aria-hidden="true" style={rivetStyle({ right: "0.4rem", top: "0.4rem" }, "0.5rem")} />
          <span aria-hidden="true" style={rivetStyle({ right: "0.4rem", bottom: "0.4rem" }, "0.5rem")} />
          <div style={{ minWidth: 0 }}>
            <div style={{ ...stencilStyle, color: BONE, fontSize: "1.5rem", letterSpacing: "normal", lineHeight: 1 }}>War Room</div>
            {record && isMobile && (
              <div style={{ ...softText, fontSize: "0.66rem", marginTop: "0.2rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {record.home ? <><span data-no-translate>{mine.join(", ")}</span> · forces at home</> : <><span data-no-translate>{mine.join(", ")}</span> against <span data-no-translate>{other.join(", ")}</span></>}
                {record.status === "frozen" && <> · ceasefire</>}
                {record.status === "standing" && !record.home && <> · built up in peace</>}
              </div>
            )}
          </div>
          <div style={{ flex: 1 }} />
          {histories.length > 0 && <button type="button" aria-label="War overview" className="oh-tap" onClick={() => setOverview(true)} style={keyStyle(false, false)}>Overview</button>}
          {homeAir && !record && <button type="button" style={keyStyle(aircraftOut, false)}
            aria-pressed={aircraftOut} onClick={() => { toggleHomeAir(); setFolded(!aircraftOut); }}>Air</button>}
          {homeNavy && <button type="button" style={keyStyle(fleetsOut, false)}
            aria-pressed={fleetsOut} onClick={() => { toggleHomeNavy(); setFolded(!fleetsOut); }}>Naval</button>}
          {isMobile && (record || homeAir || homeNavy) && (
            <button type="button" className="oh-tap" onClick={() => setFolded((value) => !value)} style={keyStyle(false, false)}>
              {foldedNow ? <>Generals</> : <>Map</>}
            </button>
          )}
          <button type="button" className="oh-tap" onClick={() => setWarRoom({ fit: getWarRoom().fit + 1 })} title="Show the whole battlefield" aria-label="Show the whole battlefield" style={{ ...keyStyle(false, false), padding: "0.42rem 0.5rem" }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </button>
          <button type="button" className="oh-tap" onClick={() => { if (mayLeaveWarRoom()) onClose?.(); }} title="Close the war room" aria-label="Close the war room" style={{ ...keyStyle(false, false), padding: "0.42rem 0.55rem" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>

        {/* A tab a battlefield, when there is more than one. */}
        {fronts.length > 1 && !reviewing && (
          <div role="tablist" aria-label="Battlefields" style={{ background: "rgba(0,0,0,0.26)", borderBottom: `1px solid ${STEEL.seam}`, display: "flex", gap: "0.3rem", overflowX: "auto", padding: "0.45rem 0.7rem" }}>
            {fronts.map((entry) => {
              const on = front && entry.name === front.name;
              return (
                <button
                  key={entry.name}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  className="oh-tap"
                  data-no-translate
                  onClick={() => { if (!on && mayLeaveWarRoom()) showBattlefield(entry.name, entry.side); }}
                  style={{ ...keyStyle(on, false), display: "block", flex: "0 0 auto", maxWidth: "14rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >{entry.name}</button>
              );
            })}
          </div>
        )}

        </>}
        {!record && !foldedNow && (
          <div style={{ padding: "1rem", overflowY: "auto" }}>
            <Heading>Forces at home</Heading>
            {inventory}
            {homeNavy && <FleetsList {...sea} fleets={fleets} picked={pickedFleet} onPick={pickFleet} />}
            {homePanel}
          </div>
        )}

        {record && (
          <div style={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0 }}>
            {isMobile && <>
            {/* The folded drawer leaves the map and replay controls in view. */}
            <div style={{ display: reviewing && foldedNow ? "none" : "block", borderBottom: `1px solid ${STEEL.seam}`, boxShadow: `0 1px 0 ${STEEL.lip}`, flex: "0 0 auto", padding: "0.5rem 0.8rem 0.5rem" }}>
              {isMobile && fronts.length === 1 && <div data-no-translate style={{ ...stencilStyle, color: BONE, marginBottom: "0.35rem" }}>{record.name}</div>}
              <div style={softText}>
                {reviewing ? <>Reviewing the battle. Return to the present to give orders.</>
                  : record?.status === "frozen" ? <>Troop orders are paused during the ceasefire.</>
                    : turnRunning ? <>A turn is being resolved. Orders are taken once it has landed.</>
                      : routes.length > 0 ? (
                        <>
                          <DraftCount routes={routes} />
                          {isMobile && !foldedNow && <DraftActions {...draftActions} />}
                          {routeWarning && <div role="alert" style={{ color: AMBER }}>{routeWarning}</div>}
                        </>
                      ) : receipt ? <OrderReceipt receipt={receipt} />
                        : isMobile ? (foldedNow ? <>Tap a formation or use Select to draw a box.</> : <>Open Map to select formations and give orders.</>)
                          : <>Click formations or drag a box. Hold Shift to change the selection. Pan with the middle button or Space and drag.</>}
                {!reviewing && !turnRunning && record.status !== "frozen" && (
                  <div style={{ color: BRASS, marginTop: "0.15rem" }}>
                    {issued.length > 0 && <strong data-oh-issued-count={issued.length}>{issued.length === 1 ? <>1 issued route</> : <>{issued.length} issued routes</>} · </strong>}
                    Orders take effect when time advances.
                  </div>
                )}
                {isMobile && !foldedNow && notice && <div role="alert" style={{ color: "#ffb4a8" }}>{notice}</div>}
              </div>
            </div>
            </>}
            {atlas && (record.status === "frozen" || turnRunning) && <div role="status" className="ewa-note">
              {turnRunning ? "Resolving the turn. Orders are paused." : "Ceasefire in effect. Orders are paused."}
            </div>}
            {atlas && !record.home && record.status === "standing" && <div role="status" className="ewa-note">Forces stationed in peacetime</div>}
            <div style={atlas ? { display: "contents" } : { borderBottom: foldedNow ? "none" : `2px solid ${STEEL.seam}`, display: foldedNow ? "none" : "block", flex: reviewing ? "1 1 auto" : "0 1 auto", maxHeight: reviewing ? "100%" : "44%", overflowY: "auto", padding: "0.7rem 0.8rem 0.8rem" }}>

              <div className={atlas ? "ewa-reports" : undefined} hidden={atlas && tab !== "reports"}>
                <WarReview {...{ open, dispatchReport, record, side, game, world, isMobile, railShown, foldedNow, panelWidth, locked, turnRunning, activeGame, atlas, showReports, backToOrders }}
                  reportsVisible={tab === "reports"}/>
              </div>
              <div key={tab} hidden={atlas && tab === "reports"} className={atlas ? "ewa-scroll" : undefined} data-view={tab}>
              {atlas && tab === "orders" && <>
                {commandPanel}
                <ArmyWorkspace key={threadKey} {...{generals, selected, commandsLocked, ownTroops, locked, shared, act, record, side, game, activeGame}}/>
                {!shared && <WarLanding {...{world,game,record,side,selected,locked,act}}/>}
                {homePanel}
                {!record.home && <MilitaryAid {...{world,game,locked}}/>}
                {!routes.length && !turnRunning && !reviewing && <AssaultReturn record={record} country={game.country} date={game.gameDate} />}
                {reserves && <div className="ewa-note" data-oh-front-reserves={reserves}>{reserves === "none" ? "Reserves exhausted" : "Reserves running low"}</div>}
                {routes.length > 0 ? <DraftList actions={draftActions} {...{ placeNear, rehearsal, selected }} locked={commandsLocked}
                  warning={routeWarning} remove={(r, group) => editDrafts(false, r, group)}/> : <>
                  <div className="ewa-title"><h2>Planned movements</h2>
                    {history.current.length > 0 && <button type="button" onClick={draftActions.onUndoRoute} disabled={commandsLocked}>Undo</button>}
                  </div>
                  {issued.length > 0 && <p data-oh-issued-count={issued.length}>{issued.length === 1 ? "1 issued route" : <>{issued.length} issued routes</>} &middot; Orders take effect when time advances.</p>}
                  {!planned.length && !underWay.length && !deployLine && !issued.length && tool!=="armyPlan" && !reviewPlan && <p>{localPlanning
                    ? "Select troops, then right-click to plan a route. Ctrl-drag to spread them across an objective."
                    : "Select troops and use Route for individual orders. Choose an army to assign a line."}</p>}
                  {rehearsal()}
                </>}
              </>}
              {(!atlas || tab === "intelligence") && <>
              {!foldedNow && inventory}
              {atlas && <h2>Command status</h2>}
              {/* The key: who commands which troops. */}
              {!foldedNow && !reviewing && (
                <div onPointerLeave={() => setWarRoom({ highlight: -1 })} style={{ marginBottom: "0.8rem" }}>
                  {isMobile && commandPanel}
                  {isMobile && homePanel}
                  {isMobile && !record.home && <MilitaryAid {...{world,game,locked}}/>}
                  {isMobile && <Heading>Your generals</Heading>}
                  {reserves && (
                    <div role="status" data-oh-front-reserves={reserves} style={{ ...softText, color: AMBER, marginTop: "0.35rem" }}>
                      {reserves === "none"
                        ? "Our side has depleted its reserves on this front. Current orders still stand."
                        : "Our side is running low on reserves on this front."}
                    </div>
                  )}
                  {isMobile && (selected.length > 0 || released) && (
                    <div role="status" style={{ ...softText, margin: "0.35rem 0" }}>
                      <WarRoomControlSummary control={control} released={released} />
                    </div>
                  )}
                  {generals.length === 0 && (
                    <div style={{ ...softText, marginTop: "0.4rem" }}>No general has a command here yet. They are given their commands when time next passes.</div>
                  )}
                  {generals.map((general) => {
                    const lit = highlight === general.command;
                    const inTraining = general.troops.filter(index=>trainees.has(index)).length;
                    const assigned = assignedPlans.some(plan=>plan.command===general.command && !plan.suspended);
                    // What he has been told, with how many of his own troops each order is for.
                    const own = new Set(general.troops);
                    const told = orders
                      .map((order) => ({ ...order, mine: order.troops.filter((troop) => own.has(troop)).length }))
                      .filter((order) => order.mine > 0);
                    return (
                      <div
                        key={general.command}
                        className={atlas ? "ewa-unit" : undefined}
                        data-oh-war-room-general={isMobile ? general.command : undefined}
                        onPointerEnter={() => setWarRoom({ highlight: general.command })}
                        onClick={() => setWarRoom({ highlight: lit && isMobile ? -1 : general.command })}
                        style={{ ...trayStyle(lit), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.34rem 0.5rem" }}
                      >
                        {atlas ? <WarBadge number={general.command+1} size="2em"/> : <Tag number={general.command + 1} lit={lit} />}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div data-no-translate style={{ display: "grid", gap: "0.12rem", overflowWrap: "anywhere", whiteSpace: "normal" }}>
                            <strong style={{ fontSize: "var(--war-main-size, 0.84rem)" }}>{general.army || commandTitle(general.command)}</strong>
                            {general.name && <span style={{ color: BONE, fontSize: "0.78rem" }}>{general.name}</span>}
                          </div>
                          <div style={{ ...softText, marginTop: "0.1rem" }}>
                            {general.n} formations at {general.pct}% · {inTraining>0 ? <>{inTraining} in training{assigned && <> · Line assigned</>}</> :
                              told.some((entry) => entry.way) && general.doing === "holding"
                              ? <>{told.reduce((sum, entry) => sum + (entry.way ? entry.mine : 0), 0)} assigned to routes</> : <DoingWord doing={general.doing} />}
                            {general.at && <> near <span data-no-translate>{placeName(general.at)}</span></>}
                            {general.cut > 0 && <> · {general.cut} cut off</>}
                          </div>
                          {told.map((order) => (
                            <div key={order.index} style={{ color: AMBER, fontSize: "0.72rem", marginTop: "0.12rem" }}>
                              Ordered: {order.way ? <>a route drawn for {order.mine}</> : <><OrderWord order={order.order} />{order.objective && <> toward <span data-no-translate>{placeName(order.objective)}</span></>}{order.mine < general.n && <> ({order.mine})</>}</>}
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="oh-tap"
                          onClick={(event) => { event.stopPropagation(); setWarRoom({ selected: general.troops, highlight: general.command }); }}
                          disabled={commandsLocked}
                          title="Pick out this general's troops"
                          style={{ ...linkStyle, alignSelf: "center", flex: "0 0 auto" }}
                        >Pick</button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* The weather of the days ahead (warRoomWeather.jsx): what will come, to time an offensive by. */}
              {!foldedNow && !reviewing && forecast.length > 0 && (
                <div style={{ marginTop: "0.85rem" }}>
                  <Heading>Weather ahead</Heading>
                  <WeatherAhead forecast={forecast} />
                </div>
              )}

              </>}
              {/* Every movement meant and not yet made. */}
              {!foldedNow && !reviewing && (
                <div className={atlas ? "ewa-plans" : undefined} onPointerLeave={() => setWarRoom({ pointed: "" })} style={{ marginTop: "0.85rem" }}>
                  {isMobile && <>
                  <Heading>Planned movements</Heading>
                  {/* The week ahead, fought ahead of time with these orders (warRoomRehearsal.jsx). */}
                  {routes.length > 0 && (
                    <div data-oh-draft-list="" style={{ ...trayStyle(false), ...softText, marginTop: "0.4rem", padding: "0.45rem 0.5rem" }}>
                      <DraftCount routes={routes} />
                      <div>Issue or discard these routes before rehearsing.</div>
                      {routes.map((route, index) => (
                        <div key={route.troops[0]} style={{ display: "flex", gap: "0.45rem", alignItems: "center", marginTop: "0.25rem" }}>
                          <span>{index + 1} · {route.direct ? <>Direct march</> : <>Drawn route</>} · {route.troops.length}</span>
                          <button type="button" style={linkStyle} disabled={commandsLocked} onClick={() => setWarRoom({ selected: route.troops })}>Pick its troops</button>
                        </div>
                      ))}
                      {planned.length > 0 && <div style={{ ...stencilStyle, marginTop: "0.35rem" }}>Current orders</div>}
                    </div>
                  )}
                  {open && !reviewing && !routes.length && <RehearsalTray key={rehearsalKey} record={record} side={side} gameDate={game.gameDate} locked={locked} />}
                  {planned.length === 0 && !underWay.length && !routes.length && !deployLine && (
                    <div style={{ ...softText, marginTop: "0.4rem" }}>No movements ordered. Select your formations on the map to plan a route.</div>
                  )}
                  </>}
                  {(!atlas || tab === "orders") && <>
                  {planned.map(planRow)}
                  {deployLine && (
                    <div
                      onPointerEnter={() => setWarRoom({ pointed: "deploy" })}
                      style={{ ...trayStyle(pointed === "deploy"), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}
                    >
                      {deployLine.form === "swarm"
                        ? <span aria-hidden="true" style={{ border: `2px solid ${PLAN_COLOURS.deploy}`, borderRadius: "50%", boxSizing: "border-box", flex: "0 0 auto", height: "0.8rem", marginTop: "0.2rem", width: "0.8rem" }} />
                        : <span aria-hidden="true" style={{ background: PLAN_COLOURS.deploy, flex: "0 0 auto", height: "0.22rem", marginTop: "0.45rem", width: "0.95rem" }} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {deployLine.form === "swarm"
                          ? <>
                            <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>Swarm deployment</div>
                            <div style={softText}>Your new troops here gather at this place as a swarm, under one general of their own: levies, drafts and reinforcements.</div>
                          </>
                          : <>
                            <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>Deployment line</div>
                            <div style={softText}>Your new troops here come in along it: levies, drafts and reinforcements.</div>
                          </>}
                        {/* The formations it calls up when time next passes, or what came of the last it called up. */}
                        {calling !== undefined && (
                          <div data-oh-war-room-deploy-call="" style={{ ...softText, color: BONE, marginTop: "0.15rem" }}>
                            {calling === "usual"
                              ? <>Fresh formations come in here when time next passes: as many as a draft usually brings.</>
                              : calling === 1
                                ? <>1 fresh formation comes in here when time next passes.</>
                                : <>{calling} fresh formations come in here when time next passes.</>}
                          </div>
                        )}
                        {calling === undefined && deployLine.last && (
                          <div data-oh-war-room-deploy-call="" style={{ ...softText, color: called > 0 ? BONE_SOFT : AMBER, marginTop: "0.15rem" }}>
                            {called === 1
                              ? <>1 fresh formation came in here on {calledOn}.</>
                              : called > 0
                                ? <>{called} fresh formations came in here on {calledOn}.</>
                                : calledWhy === "men"
                                  ? <>None could be called up on {calledOn}: your country has no more men fit to serve.</>
                                  : calledWhy === "full"
                                    ? <>None could be called up on {calledOn}: this battlefield holds as many of your troops as it can.</>
                                    : calledWhy === "ground"
                                      ? <>None could be called up on {calledOn}: your side holds no ground along it.</>
                                      : calledWhy === "halted"
                                        ? <>None could be called up on {calledOn}: the fighting here has halted.</>
                                        : <>None could be called up on {calledOn}.</>}
                          </div>
                        )}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginTop: "0.1rem" }}>
                          <button type="button" disabled={locked} onClick={() => takeTool("deploy")} style={linkStyle}>{tool === "deploy" ? <>Cancel</> : <>Redraw</>}</button>
                          <button type="button" disabled={locked} onClick={() => act({ op: "deploy", battlefield: name, way: [] })} style={linkStyle}>Remove</button>
                        </div>
                      </div>
                    </div>
                  )}
                  {ownPlans.some((plan) => plan.kind === "diversion") && (
                    <div style={{ ...softText, color: intel.double ? AMBER : BONE_SOFT, marginTop: "0.35rem" }}>
                      {intel.double
                        ? <>The agent of theirs you turned will send them your diversions in place of your plans.</>
                        : <>You have turned no agent of theirs, so there is nobody to show a diversion to. An agent of theirs you have not caught sends them your real plans.</>}
                    </div>
                  )}

                  {underWay.length > 0 && (
                    <>
                      <Heading style={{ marginTop: "0.8rem" }}>Under way</Heading>
                      <div style={{ ...softText, marginTop: "0.3rem" }}>Point to an order to highlight its remaining route.</div>
                      {underWay.map(planRow)}
                    </>
                  )}

                  </>}
                  {(!atlas || tab === "intelligence") && <>
                  {/* Who fights beside the player: each commands its own troops, and its leader is who a plan is agreed with. */}
                  {allies.length > 0 && (
                    <>
                      <Heading style={{ marginTop: "0.8rem" }}>Allies</Heading>
                      <div style={{ ...softText, marginTop: "0.3rem" }}>Each ally commands its own troops here. Agree a plan with its leader, and its troops carry it out when time passes.</div>
                      {allies.map((ally) => (
                        <div key={ally.name} data-oh-war-room-ally="" style={{ ...trayStyle(false), marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
                          <div data-no-translate style={{ fontSize: "0.8rem", fontWeight: 700 }}>{ally.name}</div>
                          <div style={softText}>
                            {ally.n} formations
                            {ally.orders.length === 0
                              ? <> · no orders of its own yet</>
                              : ally.orders.map((order, index) => <React.Fragment key={index}> · <OrderWord order={order.order} /></React.Fragment>)}
                          </div>
                          {!locked && <button type="button" onClick={() => talkTo(ally.name)} style={linkStyle}>Talk strategy with its leader</button>}
                        </div>
                      ))}
                    </>
                  )}

                  {/* The transporters: this side's, and the other side's that are on their way. */}
                  {(ownTransports.length > 0 || theirTransports.length > 0) && (
                    <>
                      <Heading style={{ marginTop: "0.8rem" }}>Transporters</Heading>
                      {ownTransports.map((entry) => {
                        const found = transportWays?.[entry.id] ?? null;
                        return (
                          <div key={entry.id} data-oh-war-room-transport={entry.status} style={{ ...trayStyle(false), marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
                            <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>
                              <span data-no-translate>{entry.kind}</span>{entry.to.name ? <> bound for <span data-no-translate>{placeName(entry.to.name)}</span></> : <> bound for a place on the map</>}
                            </div>
                            <div style={softText}>
                              {loadOf(entry)} formations <MediumWord medium={entry.medium} />
                              {entry.status === "ordered" && <> · sets out when time next passes</>}
                              {entry.status === "moving" && <> · on its way, due {formatGameDateReadable(entry.due) || entry.due}</>}
                              {entry.status === "landed" && <> · put its troops down on {formatGameDateReadable(entry.ended) || entry.ended}</>}
                              {entry.status === "lost" && <> · lost on the way on {formatGameDateReadable(entry.ended) || entry.ended}</>}
                              {entry.status === "returned" && <> · turned back: <WayRefusal code={entry.note} /></>}
                              {entry.status === "refused" && <> · did not set out: <WayRefusal code={entry.note} /></>}
                              {entry.sunk > 0 && entry.status !== "lost" && <> · {entry.sunk} lost on the way</>}
                            </div>
                            {entry.status === "ordered" && found && !found.error && (
                              <div style={softText}>{found.days === 1 ? <>About a day</> : <>About {found.days} days</>} {found.arrived === false ? <>to where its line ends</> : <>on the way found for it</>} ({found.km} km).</div>
                            )}
                            {entry.status === "ordered" && found?.error && (
                              <div style={{ color: AMBER, fontSize: "0.72rem", lineHeight: 1.4 }}>It cannot set out as things stand: <WayRefusal code={found.error} />.</div>
                            )}
                            {entry.status === "ordered" && (
                              <button type="button" disabled={locked} onClick={() => act({ op: "untransport", battlefield: name, id: entry.id })} style={linkStyle}>Call it off</button>
                            )}
                          </div>
                        );
                      })}
                      {theirTransports.map((entry) => {
                        const hunted = entry.hunters.some((hunter) => sameName(hunter, game.country));
                        return (
                          <div key={entry.id} data-oh-war-room-transport="theirs" style={{ ...trayStyle(false), marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
                            <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>
                              <span data-no-translate>{entry.owner}</span>: <span data-no-translate>{entry.kind}</span>{entry.to.name && <> bound for <span data-no-translate>{placeName(entry.to.name)}</span></>}
                            </div>
                            <div style={softText}>
                              About {loadOf(entry)} formations <MediumWord medium={entry.medium} /> · due {formatGameDateReadable(entry.due) || entry.due}
                              {hunted && <> · your forces are after it</>}
                            </div>
                            <button type="button" disabled={locked || !isUnderWay(entry)} onClick={() => act({ op: "hunt", battlefield: name, id: entry.id, off: hunted })} style={linkStyle}>{hunted ? <>Call off the hunt</> : <>Go after it</>}</button>
                          </div>
                        );
                      })}
                    </>
                  )}

                  </>}
                  {(!atlas || tab === "orders") && <>
                  {/* The player's fleets, commanded from the plate beside the rail, and its fortified lines (warRoomFleets.jsx, warRoomFortify.jsx). */}
                  <FleetsList {...sea} fleets={fleets} picked={pickedFleet} onPick={pickFleet} />
                  <LinesList world={world} country={game.country} gameDate={game.gameDate} locked={locked} onStop={(id) => orderWith(sendFortifyOp, { op: "unfortify", id })} />

                  </>}
                  {(!atlas || tab === "intelligence") && <>
                  <Heading style={{ marginTop: "0.8rem" }}>Enemy plans</Heading>
                  {theirEdge && (
                    <div data-oh-war-room-edge="" style={{ ...softText, marginTop: "0.4rem" }}>
                      At this difficulty their troops here fight at {theirEdge.power}% of their strength and advance at {theirEdge.pace}% of their pace, with {theirEdge.reserves}% of the usual reserves.
                    </div>
                  )}
                  {theirCommander && (
                    <div data-oh-war-room-commander={theirCommander} style={{ ...softText, marginTop: "0.4rem" }}>
                      {theirCommander === "plainer"
                        ? <>At this difficulty their staff is a plainer one: it looks less far ahead and weighs fewer plans.</>
                        : <>At this difficulty their staff weighs each of its plans against how you are likely to answer it.</>}
                    </div>
                  )}
                  {theirPlan?.by === "agent" && (
                    <div data-oh-war-room-their-plan="agent" style={{ ...trayStyle(false), marginTop: "0.4rem", padding: "0.4rem 0.5rem" }}>
                      <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>Their staff's plan: <StaffPlanWord plan={theirPlan.plan} /></div>
                      <div style={softText}>
                        {theirPlan.at && <>Aimed at <span data-no-translate>{placeName(theirPlan.at)}</span>{theirPlan.n > 0 && <>, with about {theirPlan.n} formations sent forward</>}. </>}
                        Decided on {formatGameDateReadable(theirPlan.since) || theirPlan.since}.
                      </div>
                    </div>
                  )}
                  {theirPlan?.by === "air" && (
                    <div data-oh-war-room-their-plan="air" style={{ ...trayStyle(false), marginTop: "0.4rem", padding: "0.4rem 0.5rem" }}>
                      <div style={softText}>Your aircraft over the front see about {theirPlan.n} of their formations on the move toward <span data-no-translate>{placeName(theirPlan.at)}</span>. An agent in one of their countries would tell you what their staff means by it.</div>
                    </div>
                  )}
                  {intel.plans.length === 0 && !theirPlan && (
                    <div style={{ ...softText, marginTop: "0.4rem" }}>
                      {espionage
                        ? <>No intercepted orders. An agent can report enemy plans.</>
                        : <>Nothing.</>}
                    </div>
                  )}
                  {intel.plans.map((plan) => (
                    <div
                      key={plan.id}
                      onPointerEnter={() => setWarRoom({ pointed: plan.id })}
                      style={{ ...trayStyle(pointed === plan.id), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}
                    >
                      <span aria-hidden="true" style={{ background: PLAN_COLOURS.known, flex: "0 0 auto", height: "0.22rem", marginTop: "0.45rem", width: "0.95rem" }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: "0.8rem", fontWeight: 700 }}>
                          {plan.name ? <span data-no-translate>{plan.name}</span> : <OrderWord order={plan.order} />}
                          {plan.objective && <> toward <span data-no-translate>{placeName(plan.objective)}</span></>}
                        </div>
                        <div style={softText}>
                          {plan.troops > 0 && <>about {plan.troops} formations</>}
                          {plan.doubted && <> · doubted</>}
                        </div>
                      </div>
                    </div>
                  ))}
                  {intel.sources.length > 0 && (
                    <div style={{ color: BONE_FAINT, fontSize: "0.68rem", marginTop: "0.3rem" }}>
                      From your agent in <span data-no-translate>{[...new Set(intel.sources.map((source) => source.inside))].join(", ")}</span>.
                    </div>
                  )}
                  </>}
                </div>
              )}
              </div>
            </div>

            {!foldedNow && !reviewing && (
              <GeneralsChat key={threadKey} allowProposal={atlas && !shared} {...{ atlas, tab, conversation, showTalk, talk, sending, took,
                failure, name, nameOf, input, setInput, say, locked, generals, OrderWord, placeName }}
                offline={!fallbackListAnswersGameCalls()} drafts={routes.length > 0} frozen={record.status === "frozen"}/>
            )}
          </div>
        )}
      </div>
    </WarFlags>
  );
};

export { WarRoomPanel };
