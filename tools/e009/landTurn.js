// erafield E009/1, trusted offline land exercise only. No public game or AI caller.
// The private continuation is an immutable opening position and the decisions
// actually consumed. A replay verifies the stored projection before any new day.
// Never accept a forecast cursor, a patch to the opening, or a cumulative debit.
import { isDeepStrictEqual as equal } from "node:util";
import { restorePointProblem } from "../../src/runtime/turnCommit.js";
import { sectorOrders } from "./landCommand.js";
import { prepareStroke, giveStroke } from "./landDrawing.js";
import { bindSelection, selectedOrders, selectionRetry } from "./landSelection.js";
import { itemsOf, preparePlan, planReceipt } from "./landPlan.js";
import { correspondence } from "./landExchange.js";
import { buildAtlas } from "../../src/runtime/forces/atlas.js";
import { createForcesRun } from "../../src/runtime/forces/run.js";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { addGameDays, diffGameDays } from "../../src/runtime/gameDates.js";
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";
import { CANONICAL_TURN_ASSETS } from "../../server/canonicalTurnSourceIfMatch.js";
import { storedCanonicalCommitRevision } from "../../server/canonicalCommitRevision.js";
import { archiveSourceTag } from "../../server/turnRestoreTransaction.js";

const wire = x => JSON.parse(JSON.stringify(x));
const check = (ok, why) => { if (!ok) throw new Error("Land proof: " + why); };
const tags = state => Object.fromEntries(CANONICAL_TURN_ASSETS.map(k => [k, runtimeAssetEtag(state[k])]));
const dayLimit = 7;

function decision(run, item, date) {
  const war = run.wars.find(w => w.id === item.warId);
  check(war?.status === "active" && item.date === date, "inactive war or wrong date");
  if (item.kind === "halt") {
    const { armyId, formationIds } = item.payload;
    const live = run.troops.filter(t => !t.gone && t.army === armyId);
    check(war.sideA.includes(item.actor) && run.armies.some(a => a.id === armyId && a.owner === item.actor)
      && live.length && live.every(t => t.owner === item.actor)
      && equal(live.map(t => t.id).sort(), [...formationIds].sort()), "invalid formation or army");
    // Give only the named units. run.give otherwise unions the army and unit selectors.
    const order = run.give({ owner: item.actor, units: formationIds, kind: "hold", issued: date });
    check(order?.troops.length === live.length, "incomplete halt");
  } else {
    // Supplied by the trusted fixture independently of the player's command.
    check(item.kind === "agreement" && equal(item.consents, [...war.sideA, ...war.sideB]),
      "missing bilateral consent");
    run.setWars(run.wars.map(w => w.id === war.id ? { ...w, status: "ceasefire" } : w));
  }
}

function projection(run, opening) {
  const { forces, battles, losses, drawn, flips, log } = run.result();
  const control = { ...opening.control };
  for (const flip of flips) {
    check(flip.kind === "control" && control[flip.regionId] === flip.from, "unsupported territory effect");
    control[flip.regionId] = flip.to;
  }
  const manpower = { ...opening.manpower };
  for (const { owner, men } of drawn) {
    check(Number.isSafeInteger(men) && men >= 0 && manpower[owner] >= men, "invalid reserve debit");
    manpower[owner] -= men;
  }
  return wire({ forces, wars: run.wars, control, sovereignty: opening.sovereignty, manpower,
    losses, drawn, battles, flips, log });
}

export function startLandProof(opening) {
  const { forces, wars, regions, control, sovereignty, manpower } = opening;
  const atlas = buildAtlas(regions);
  check(wars.length === 1 && wars[0].status === "active" && atlas.regions.length === regions.length
    && regions.every(r => control[r.id] && sovereignty[r.id])
    && equal(wire(normalizeForces(forces)), forces), "invalid opening");
  return wire({ ownerSchema: 4, customRegions: true, forces, wars, control, sovereignty, manpower,
    losses: [], drawn: [], battles: [], flips: [], log: [],
    landProof: { version: 1, opening, decisions: [], receipts: [] } });
}

function verifyProjection(world) {
  const { positionTag, ...position } = world.landProof;
  const { landProof: _proof, ...surface } = world;
  if (position.receipts.length) check(positionTag === runtimeAssetEtag([position, surface]), "position changed outside the military writer");
}

function rehydrate(world, date, decisions, selections, strokes) {
  const { version, opening, receipts } = world.landProof;
  const { start, seed, era, regions, control, sovereignty, manpower, forces, wars } = opening;
  const elapsed = diffGameDays(start, date);
  check(version === 1 && Number.isInteger(elapsed) && elapsed >= 0 && elapsed < dayLimit
    && world.forces.clock === forces.clock + elapsed && !world.battlefields?.length, "wrong clock or mixed authority");
  const input = {
    seed, era, forces: wire(forces), wars: wire(wars), atlas: buildAtlas(wire(regions)),
    controllerOf: id => control[id], sovereignOf: id => sovereignty[id], menLeft: owner => manpower[owner],
    dateOf: d => addGameDays(start, d), daysSince: when => diffGameDays(when, start),
    onDay(run, d) {
      const morning = addGameDays(start, d);
      // Dated maneuvers belong to this isolated opening. The simulator alone
      // determines whether they succeed. No event supplies a new controller.
      for (const move of opening.maneuvers ?? []) {
        if (move.date !== morning) continue;
        const { owner, kind, units, regions, to } = move;
        check(["take", "move"].includes(kind) && units.length && units.every(id =>
          run.troops.some(t => !t.gone && t.id === id && t.owner === owner))
          && regions.every(id => run.atlas.indexOf.has(id)), "invalid exercise maneuver");
        check(run.give({ owner, kind, units, regions, to, issued: morning })?.troops.length === units.length,
          "incomplete exercise maneuver");
      }
      for (const item of decisions) {
        if (item.date !== morning) continue;
        if (item.kind === "stroke") {
          strokes.set(item, giveStroke(run, item));
          selections.afterStroke(run, item);
        } else if (item.priorOrders) selections.apply(run, item);
        else decision(run, item, morning);
      }
    },
  };
  const replay = createForcesRun(input);
  for (let i = 0; i < elapsed; i++) replay.step();
  const prior = elapsed ? projection(replay, opening) : startLandProof(opening);
  check(Object.keys(prior).every(k => equal(prior[k], world[k])), "position changed outside the military writer");
  check(!elapsed || receipts.at(-1)?.through === date, "missing continuation receipt");
  return elapsed ? createForcesRun(input, replay.checkpoint()) : replay;
}

// A deterministic substitute for the dated correspondence/effect feed. No
// acceptance, settlement or legacy expiry policy is implemented here.
export function planLandTurn(state, command, session, feed, selection = null, drawing = null, batch = null, action = null) {
  const { game, world } = state;
  const { opening, receipts, decisions } = world.landProof;
  const { commandId, campaignId, actor, date, expectedRevision, warId, payload } = command;
  const who = actorStamp(game);
  check(command.contract === "E009/1" && campaignId === session.campaignId && campaignId === opening.campaignId
    && session.country === who.country && session.revision === who.revision && actor === who.country
    && typeof commandId === "string" && commandId.trim() && warId === opening.wars[0].id,
    "unauthorized command");
  verifyProjection(world);
  check([selection, drawing, batch].filter(item => item !== null).length <= 1, "conflicting decisions");
  const sector = Boolean(opening.sector);
  check(sector ? action && !selection && !drawing && !batch : action === null, "wrong command path");
  const actionTag = sector ? runtimeAssetEtag(action) : null;
  const strokeTag = drawing === null ? null : runtimeAssetEtag(drawing);
  let planTag = batch === null ? null : runtimeAssetEtag(batch);
  check(!receipts.some(r => r.selection?.commandId === commandId ||
    itemsOf(r).some(i => i.commandId === commandId)), "command ID reused");
  if (selection !== null) {
    check(!receipts.some(r => itemsOf(r).some(i => i.commandId === selection.commandId)), "command ID reused");
    const retry = selectionRetry(receipts, command, selection);
    if (retry) return retry;
  }
  const prior = receipts.find(r => r.commandId === commandId);
  if (prior) {
    check(!prior.selection && selection === null && prior.tag === runtimeAssetEtag(command)
      && (prior.stroke?.tag ?? null) === strokeTag && (sector ? prior.actionTag === actionTag : (prior.plan?.tag ?? null) === planTag), "command ID reused");
    return { status: "duplicate", commandId, revision: prior.revision, effects: [] };
  }
  check(date === game.gameDate && storedCanonicalCommitRevision(game) === expectedRevision, "stale command");
  const days = payload?.days;
  check(command.kind === "advance" && equal(Object.keys(payload), ["days"]) && Number.isInteger(days)
    && days > 0 && days <= dayLimit, "invalid advance");
  const through = addGameDays(date, days);
  check(diffGameDays(opening.start, through) <= dayLimit, "exercise horizon exceeded");
  const accepted = wire(decisions);
  const selections = selectedOrders();
  const strokes = new Map();
  const run = rehydrate(world, date, accepted, selections, strokes);
  const stroke = drawing === null ? null : wire(prepareStroke(world, command, drawing));
  if (stroke) accepted.push(selections.bindAdvance(stroke));
  const sectorPlan = sector ? sectorOrders(state, command, session, action) : null;
  if (sectorPlan) {
    batch = sectorPlan.batch;
    planTag = batch ? runtimeAssetEtag(batch) : null;
  }
  const prepared = batch === null ? null : preparePlan(world, command, batch);
  for (const item of prepared ?? []) {
    if (sectorPlan) {
      const byGeneral = sectorPlan.record.dispatch.some(d => d.id === item.decision.before[0].unit);
      item.decision.op.by = byGeneral ? "general" : "player";
    }
    item.decision = wire(item.decision);
    accepted.push(selections.bindAdvance(item.decision));
  }
  if (selection !== null) accepted.push(bindSelection(selection, command, world));
  const office = correspondence(world, session, expectedRevision);
  const chat = [...state.chat];
  for (let i = 0; i < days; i++) {
    const morning = addGameDays(date, i);
    const { message, proposal, reply, halt, agreement } = feed(morning);
    if (message) chat.push(message);
    office.expire(run, morning);
    check(!(proposal && reply), "ambiguous diplomatic instant");
    if (proposal) office.propose(run, morning, proposal);
    const review = reply ? office.receive(run, morning, reply) : null;
    check(!(halt && agreement) && !(i === 0 && (selection || stroke || prepared) && (halt || agreement)), "conflicting decisions");
    check(!sector || !halt, "unbound sector halt");
    if (halt) {
      check(halt.actor === who.country && halt.warId === warId && halt.kind === "halt"
        && !Object.hasOwn(halt, "priorOrders") && halt.date === morning, "unauthorized halt");
      accepted.push(wire(halt));
    }
    if (agreement) {
      check(agreement.warId === warId && agreement.kind === "agreement" && agreement.date === morning,
        "invalid agreement");
      accepted.push(wire(agreement));
    }
    run.step();
    review?.();
    office.expire(run, addGameDays(morning, 1));
  }
  const result = projection(run, opening);
  check(result.forces.clock === world.forces.clock + days, "inconsistent clock");
  const receipt = { commandId, tag: runtimeAssetEtag(command), revision: expectedRevision + 1, through };
  if (sectorPlan) Object.assign(receipt, { actionTag, command: sectorPlan.record });
  if (prepared) receipt.plan = { planId: batch.planId, tag: planTag, items: planReceipt(prepared, selections, strokes) };
  if (selection) receipt.selection = selections.receipt(selection);
  if (stroke) {
    check(strokes.has(stroke), "missing drawing result");
    receipt.stroke = { tag: strokeTag, tool: stroke.tool, orderId: strokes.get(stroke), units: stroke.op.units };
  }
  const { landProof: _previous, ...surface } = world;
  const next = { ...surface, ...result, pendingOffer: office.pending() };
  const position = { version: 1, opening, exchange: office.book, decisions: accepted, receipts: [...receipts, receipt] };
  const positionTag = runtimeAssetEtag([position, next]);
  return wire({ ...state, chat, game: { ...game, round: game.round + 1, gameDate: through },
    world: { ...next, landProof: { ...position, positionTag } },
    expectedGameId: campaignId, expectedTurnActor: who, baseRevision: expectedRevision, ifMatch: tags(state),
    restorePoint: { kind: "append", snapshot: { id: commandId, campaignId, round: game.round,
      fromDate: date, toDate: through, capturedAt: new Date().toISOString(), state } } });
}

export function planLandUndo(state, campaignId, archive, index, auxiliary) {
  const problem = restorePointProblem(archive, { game: state.game, round: state.game.round, campaignId, index });
  check(!problem, problem);
  const snap = archive[index];
  return { ...snap.state, expectedGameId: campaignId, expectedRestoreActor: actorStamp(state.game),
    baseRevision: storedCanonicalCommitRevision(state.game), ifMatch: tags(state),
    restorePoint: { kind: "undo", snapshotId: snap.id, index, ifMatch: archiveSourceTag(archive) },
    auxiliary: Object.fromEntries(["advisor", "flags", "intercepts"].map(k => [k, { ifMatch: runtimeAssetEtag(auxiliary[k]) }])) };
}
