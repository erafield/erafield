/*! Open Historia - authoritative authored native ledger outcomes. AGPL-3.0-or-later. */
// Authored rows are scenario data, not additional writable event-impact families.
// Receipts are ephemeral until the ordinary atomic turn commit succeeds.
import { isScriptedWarImpact, scriptedWarTransition, scriptedWarRivalries, scriptedWarSides, impactRowProblems, isScriptedOfficeImpact, isScriptedPartyImpact, isScriptedPoliticalImpact, nativeScriptedImpactRows, scriptedPoliticalRowsConflict } from "../../../server/scriptedImpacts.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "../../runtime/politicalActorOps.js";
import { getPoliticalProfile, resolvePoliticalParty } from "../../runtime/politicalActors.js";
import { advancePoliticalActorPreview, previewPoliticalRenames } from "../../runtime/politicalEventPreview.js";
import { settleGeneratedPoliticalEvent } from "./politicalClaimRepair.js";
import { scriptedIncumbentMatches, exactScriptedParty, scriptedPoliticalOperation, verifyScriptedPoliticalRecord, verifyScriptedPoliticalState, sameScriptedPoliticalReceipt } from "../../runtime/scriptedPoliticalOutcomes.js";
import { requiresPlayerConsent, resolveScriptedPolityIdentity, scriptedWarTargets } from "./scriptedEventResolution.js";
import { resolvePolityIdentity } from "../../runtime/polityIdentity.js";
import { beatIsWritten, firstSkipIncludesScriptedOrigin } from "./worldDirection.js";
import { applyWarUpdates, decodeWarUpdates } from "./nativeWarLedger.js";
import { applyPuppetUpdates, decodePuppetUpdates, landedPolityCheck } from "./nativeDiplomaticDirector.js";
import { contentWarId, warPolityName } from "../../runtime/warRecord.js";
import {
  prepareCapitalRelocation,
  bindCapitalRelocation,
  verifyCapitalRelocationRecord,
  applyNativeCapitalOutcomes,
  verifyCapitalRelocation,
} from "./scriptedCapitalRelocation.js";
import { activeMilitaryModifiers, normalizeMilitaryModifierChanges, normalizeMilitaryModifiers, withMilitaryModifier } from "../../runtime/militaryModifiers.js";
import { addGameDays, compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { sortTimelineEventsChronologically } from "../../runtime/timelineOrder.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").trim();
const fail = (beat, reason) => {
  throw new Error(`Scripted event "${beat.title || beat.beatId || beat.id}" (${beat.date}): ${reason}`);
};
const identity = (world, key) => resolveScriptedPolityIdentity(world, key);
const samePolity = (world, left, right) => Boolean(identity(world, left)) && identity(world, left) === identity(world, right);
// Every cross-coalition pairing matters, even when neither lead is involved.
const opposingInWar = (world, war, [declaring, defending]) => {
  const a = new Set(list(war.sideA ?? war.actors).map(name => identity(world, name)));
  const b = new Set(list(war.sideB ?? war.opponents).map(name => identity(world, name)));
  return (declaring.some(key => a.has(key)) && defending.some(key => b.has(key)))
    || (declaring.some(key => b.has(key)) && defending.some(key => a.has(key)));
};
const containsSide = (world, actual, keys) => {
  const ids = new Set(list(actual).map(name => identity(world, name)));
  return keys.every(key => ids.has(key));
};
const warNameFor = (world, key) => warPolityName(world?.polityOverrides?.[key]?.name || key);

// Territory and polity impacts are committed before the war ledger. Mirror
// that order for an explicit founding on this event only. A war row alone,
// an alias, an inactive identity and an unselected outcome grant no identity.
const warIdentityPreview = (world, changes, sides) => {
  if (!list(changes).length) return world;
  let preview = world;
  for (const token of sides) {
    const code = clean(token);
    if (!code || Object.hasOwn(Object.prototype, code) || code === "prototype"
        || identity(world, code) || Object.hasOwn(world?.polityOverrides ?? {}, code)) continue;
    const matching = list(changes).filter(change => clean(change?.code).toLowerCase() === code.toLowerCase());
    if (matching.length !== 1 || matching[0].operation !== "create" || matching[0].code !== code) continue;
    const known = resolvePolityIdentity(code, world, {allowUnknown:false, allowStockBase:!world?.customRegions});
    if (known.status !== "unresolved" || known.candidates.length) continue;
    preview = {...preview, polityOverrides: {...preview.polityOverrides,
      [code]: {code, name:code, status:"active", aliases:[]},
    }};
  }
  return preview;
};
const hasSourceEvent = (row, eventId) => list(row?.sourceEventIds).includes(eventId);
const activePuppets = (world) => list(world?.puppets).filter((row) => row.status === "active");

// Coverage is checked against the actual committed date window, including
// fallback/non-validator paths. A missing or duplicated requirement is fatal.
const sameLayout = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function coversWar(row, req) {
  const edges = scriptedWarRivalries(row);
  const pairs = list(req.conflicts);
  return sameLayout(req.authoredSides,scriptedWarSides(row)) && sameLayout(req.rivalries,edges)
    && pairs.length === edges.length && req.warId === pairs[0]?.warId
    && new Set(pairs.map(pair=>pair.warId)).size === pairs.length
    && pairs.every((pair,i)=>{
      const [a,b] = edges[i];
      return pair.warId && sameLayout(pair.sides,[req.sides[a],req.sides[b]]);
    });
}

// Historical outcomes always need an identity. A rules-based vacancy
// can explicitly bind one. Old unconditional beats had no such condition.
const guardedVacancy = (beat,row) => row.type === "vacate_office" &&
  (beat.trigger?.mode === "history" || beat.trigger?.mode === "rules" && Boolean(row.expectedIncumbent));

export const verifyNativeScriptedCoverage = (beats, requirements) => {
  const expected = list(beats).flatMap((beat) => nativeScriptedImpactRows(beat).map(({ row, key }) => ({ beat, key, type: row.type, row })));
  const actual = list(requirements);
  for (const { beat, key, type, row } of expected) {
    if (actual.filter((req) => req.beatId === beat.id && req.key === key && req.type === type && req.date === beat.date
      && (type !== "start_war" || coversWar(row,req))
      && (!scriptedWarTransition(type) || (req.warId && req.op === scriptedWarTransition(type)
        && req.truceDays === row.days && sameLayout(req.authoredMembers, [row.actor, row.opponent])))
      && (type !== "join_war" || (req.warId && ["join-a", "join-b"].includes(req.op)
        && sameLayout(req.authoredMembers, [row.actor, row.ally, row.opponent])))
      && (type !== "military_modifier" || (req.authoredPolity === row.polity && req.modifierId === row.modifierId && req.operation === row.operation))
      && (!isScriptedPoliticalImpact(type) || (req.office === row.office && req.authoredPolity === row.polity
        && req.leader === (type === "appoint_officeholder" ? row.leader : undefined)
        && req.expectedIncumbent === (guardedVacancy(beat,row) ? row.expectedIncumbent : undefined)
        && req.partyId === row.partyId
        && req.seats === (type === "set_party_seats" ? Number(row.seats) : undefined)
        && req.percent === (type === "set_party_support" ? Number(row.percent) : undefined)))).length !== 1) {
      fail(beat, "The accepted segment is missing an exact native outcome receipt.");
    }
  }
  if (actual.length !== expected.length) {
    throw new Error("The accepted segment contains unexpected native scripted outcome receipts.");
  }
};

export const hasNativeCapitalOutcomes = (beats) => list(beats).some(
  (beat) => nativeScriptedImpactRows(beat).some(({ row }) => row.type === "relocate_capital"),
);

export const hasNativeScriptedOutcomes = (beats) => list(beats).some(
  (beat) => nativeScriptedImpactRows(beat).length > 0,
);

// Description from authored rows only. No request spent to interpret a row.
export const describeNativeScriptedOutcomes = (beat, world) => nativeScriptedImpactRows(beat).map(({ row }) => {
  if (isScriptedPartyImpact(row.type)) {
    const subject = `${row.polity}'s party (ID: ${row.partyId})`;
    if (row.type === "set_party_seats") return `${subject} receives ${row.seats} legislative seats`;
    if (row.type === "set_party_support") return `${subject} has ${row.percent}% popular support`;
    return `${subject} is dissolved`;
  }
  if (isScriptedOfficeImpact(row.type)) {
    const office = row.office === "headOfState" ? "head of state" : "head of government";
    return row.type === "appoint_officeholder" ? `${row.leader} becomes ${row.polity}'s ${office}` : `${row.polity}'s ${office} office becomes vacant`;
  }
  if (row.type === "join_war") return `${row.actor} joins ${row.ally} in the war against ${row.opponent}`;
  if (row.type === "ceasefire_war") return `${row.actor} and ${row.opponent} agree to a ceasefire${row.days ? " for " + row.days + " days" : ""}`;
  if (row.type === "resume_war") return `${row.actor} breaks the ceasefire against ${row.opponent}`;
  if (row.type === "end_war") return `${row.actor} and ${row.opponent} make peace`;
  if (row.type === "start_war") {
    if (impactRowProblems(row).length) return "Incomplete war declaration";
    const sides = scriptedWarSides(row);
    return scriptedWarRivalries(row).map(([a,b]) => sides[a].join(", ")
      + (sides[a].length > 1 ? " declare war on " : " declares war on ") + sides[b].join(", ")).join("; ");
  }
  if (row.type === "military_modifier") {
    const owner = (world && identity(world, row.polity)) || row.polity;
    const definition = normalizeMilitaryModifiers(world?.warSettings?.militaryModifiers)
      .find(item => item.owner === owner && item.id === row.modifierId);
    return owner + (row.operation === "remove" ? " loses " : " gains ")
      + (definition ? 'the military modifier "' + definition.name + '"' : "a military modifier");
  }
  if (row.type === "relocate_capital") {
    return `${row.polity || "(missing country)"} moves its capital to ${row.cityName || row.cityId}`;
  }
  return `${row.polity || "(missing country)"} becomes the ${row.kind} of ${row.overlord || "(missing overlord)"} (loyalty ${row.loyalty}, ${row.secrecy})`;
}).join("; ");

const warRecord = (req, eventId) => ({
  id: req.warId,
  op: "start",
  actors: [...req.actors],
  opponents: [...req.opponents],
  eventIds: [eventId],
  eventIndexes: [],
  note: req.warTitle ? `Title: ${req.warTitle}; Authored scenario declaration.` : "Authored scenario declaration.",
});

// Match a live conflict by two opposing participants. Names in the story and
// editable war titles are never instructions to choose or merge a conflict.
function prepareWarEntry(req, row, world, beat) {
  req.authoredMembers = [row.actor, row.ally, row.opponent];
  req.ally = identity(world, row.ally);
  const matches = list(world.wars).filter(war => war.status === "active"
    && compareGameDates(war.startedDate, req.date) <= 0
    && opposingInWar(world, war, [[req.ally], [req.b]]));
  if (matches.length !== 1) fail(beat, "The selected countries must oppose each other in exactly one active war.");
  const war = matches[0];
  const joinsA = containsSide(world, war.sideA, [req.ally]);
  if (containsSide(world, [...war.sideA, ...war.sideB], [req.a])) fail(beat, "The joining country is already in this war.");
  req.warId = war.id;
  req.op = joinsA ? "join-a" : "join-b";
  req.actors = [warNameFor(world, req.a)];
  req.opponents = [...(joinsA ? war.sideB : war.sideA)];
  req.sides = [[req.a], req.opponents.map(name => identity(world, name))];
  if (!samePolity(world, req.actors[0], req.a) || req.sides[1].some(key => !key)) {
    fail(beat, "The participants in this war could not be identified.");
  }
  if (list(world.wars).some(other => other.status !== "ended" && opposingInWar(world, other, req.sides))) {
    fail(beat, "The joining country is already fighting one of these opponents.");
  }
}

function prepareWarTransition(req, row, world, beat, playerPolities) {
  const matches = scriptedWarTargets(row, world, req.date);
  if (matches.length !== 1) fail(beat, "The selected countries must oppose each other in exactly one ongoing war.");
  const [{ war, actors, opponents }] = matches;
  const op = scriptedWarTransition(row.type);
  const frozen = war.status === "ceasefire" && (!war.truceUntil || compareGameDates(req.date, war.truceUntil) < 0);
  if (op === "resume" && !frozen) fail(beat, "There is no ceasefire to break.");
  if (op === "ceasefire" && frozen) fail(beat, "A ceasefire is already in place.");
  if (requiresPlayerConsent({ impactRows: [row] }, world, req.date, playerPolities)) {
    fail(beat, "The decision belongs to a player.");
  }
  const sides = [actors, opponents].map(side => side.map(member => identity(world, member)));
  const ids = sides.flat();
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) fail(beat, "The sides of this war could not be identified.");
  Object.assign(req, {
    authoredMembers: [row.actor, row.opponent], warId: war.id, op, sides,
    actors: [...actors], opponents: [...opponents], ...(row.days ? { truceDays: row.days } : {}),
  });
}

const entryRecord = (req, eventId) => ({
  id: req.warId, op: req.op, opponents: [...req.opponents],
  // Attribute a broken truce to the actual instigator, even in a coalition.
  actors: req.op === "resume" ? [req.actors[req.sides[0].indexOf(req.a)]] : [...req.actors],
  ...(scriptedWarTransition(req.type) ? { scriptedTransition: true } : {}),
  ...(req.truceDays ? { truceDays: req.truceDays } : {}),
  eventIds: [eventId], eventIndexes: [], note: "",
});

// A generated join can put a country at war on the wrong day even after
// duplicate declarations have been removed. Compare actual opponents, including
// coalition partners. Keep unrelated wars and unrelated actors on mixed rows.
function reconcileWarEntries(world, bound, generated, events) {
  const starts = bound.filter(req => req.type === "start_war").flatMap(req =>
    req.conflicts.map(pair => ({ ...pair, eventId: req.eventId })));
  const entries = bound.filter(req => req.type === "join_war");
  const reserved = [...starts, ...entries];
  const rosters = new Map(list(world.wars).map(war => [war.id, [war.sideA, war.sideB]]));
  for (const start of [...generated.filter(row => row.op === "start"), ...starts]) {
    rosters.set(start.warId || start.id, [start.actors, start.opponents]);
  }
  const cards = new Map(events.map(event => [event.id, event.warId]));
  return generated.flatMap(row => {
    if (!["join-a", "join-b", "join"].includes(row.op)) return [row];
    const linked = row.eventIds.map(id => cards.get(id)).find(id => rosters.has(id));
    const id = rosters.has(row.id) ? row.id : linked;
    // Even when the next event is in another turn, the declaration itself
    // can enlist only its authored sides. A separate report can still add an
    // ally. A second war sharing the same date retains its own participants.
    const opening = starts.find(start => start.warId === id);
    if (opening && row.eventIds.every(eventId => eventId === opening.eventId)) return [];
    const [a, b] = (rosters.get(id) || [[], []]).map(side => list(side).map(name => identity(world, name)).filter(Boolean));
    const named = row.opponents.map(name => identity(world, name)).filter(Boolean);
    // Mirror the native ledger. Named opponents on just one side take
    // precedence over the letter, even when the answer got it backwards.
    const againstA = named.some(key => a.includes(key));
    const againstB = named.some(key => b.includes(key));
    const enemy = againstA !== againstB ? (againstA ? a : b)
      : row.op === "join-a" ? b : row.op === "join-b" ? a : [];
    const actors = row.actors.filter(name => {
      const key = identity(world, name);
      if (!key) return true;
      if (entries.some(req => req.warId === id && req.a === key)) return false;
      const targets = enemy.length ? enemy : named;
      return !reserved.some(({ sides: [left, right] }) =>
        (left.includes(key) && right.some(target => targets.includes(target)))
        || (right.includes(key) && left.some(target => targets.includes(target))));
    });
    return actors.length ? [{ ...row, actors }] : [];
  });
}

const puppetRecord = (req, eventId) => ({
  id: `scripted-puppet:${req.beatId}:${req.key}`,
  op: "install",
  overlord: req.a,
  puppet: req.b,
  kind: req.kind,
  loyalty: req.loyalty,
  secrecy: req.secrecy,
  eventIds: [eventId],
  eventIndexes: [],
  note: "Authored scenario subordination.",
});

const holdPoliticalOutcome = (beat, reason) => {
  const error = new Error(`Scripted event "${beat.title || beat.id}" (${beat.date}): ${reason}`);
  error.holdPoliticalOutcome = true;
  throw error;
};

// Authoring errors must hold, not be mistaken for a campaign drifting away
// from a valid scenario. Conflicting writes on one event are ambiguous.
const validateAuthoredPoliticalRows = (beat, rows, world, priorLifecycle = []) => {
  const occupied = [];
  const selected = list(beat.outcomes).find(outcome => outcome.id === beat.selectedOutcomeId);
  const changes = [...list(beat.impacts?.polityChanges), ...list(selected?.impacts?.polityChanges)];
  const legacyLeadership = changes.filter(change => clean(change.stats?.leader));
  for (const {row} of rows.filter(entry => isScriptedPoliticalImpact(entry.row.type))) {
    const missing = impactRowProblems(row);
    if (missing.length) holdPoliticalOutcome(beat, `Incomplete or invalid political fields: ${missing.join(", ")}.`);
    if (isScriptedOfficeImpact(row.type) && legacyLeadership.some(change => samePolity(world, change.code, row.polity) || clean(change.code) === row.polity)) {
      holdPoliticalOutcome(beat, "An exact office outcome cannot be combined with a legacy generic leader change for the same polity.");
    }
    const polity = identity(world, row.polity) || row.polity;
    if ([...priorLifecycle, ...changes].some(change =>
      ["create", "restore", "dissolve"].includes(clean(change.operation).toLowerCase())
      && (samePolity(world, change.code, row.polity) || clean(change.code) === row.polity))) {
      holdPoliticalOutcome(beat, "An authored political outcome requires an already-established active polity; same-turn founding, restoration or dissolution must be settled first.");
    }
    if (occupied.some(other => other.polity === polity && scriptedPoliticalRowsConflict(other.row, row))) {
      holdPoliticalOutcome(beat, "Conflicting authored office or party outcomes on one event.");
    }
    occupied.push({polity, row});
  }
};

const militaryRef = req => "scripted:" + req.beatId + ":" + req.key + ":" + req.date;

// Bind the authored operation to its dated beat, not to the generated title
// or a temporary event ID that will be remapped at the end of the turn.
export function applyScriptedMilitaryModifiers(requirements, world, startDate, renames = []) {
  let next = world;
  for (const req of list(requirements)) {
    if (req.type !== "military_modifier") continue;
    const owner = list(renames).reduce((key, rename) => rename.from === key ? rename.to : key, req.a);
    const changed = withMilitaryModifier(next, {
      owner, id: req.modifierId, op: req.operation, date: req.date,
      startDate: startDate || req.startDate, ref: militaryRef(req), instance: req.instance,
    });
    if (changed === next) fail(req, "The military modifier is missing, already in that state or has changed.");
    next = changed;
  }
  return next;
}

// Final combat runs before event impacts settle. Use only the exact scripted
// carriers retained in this turn, including a start-day event on the first
// skip. A rehearsal, a dropped segment or a different stop date cannot supply
// a receipt. The committed world is still rebuilt independently after renames.
export function scriptedMilitaryBattleWorld(requirements, world, events, game, throughDate) {
  const changes = list(requirements).filter(req => req.type === "military_modifier");
  if (!changes.length) return world;
  const from = game.gameDate;
  const includeStart = firstSkipIncludesScriptedOrigin({ game, originDate: from });
  for (const change of changes) {
    const matches = list(events).filter(event => event.id === change.eventId);
    if (!clean(change.eventId) || matches.length !== 1 || matches[0].date !== change.date
        || (matches[0].scriptedBeat && !beatIsWritten({ id: change.beatId }, matches))
        || ![from, throughDate, change.date].every(date => isCanonicalGameDate(date))
        || compareGameDates(change.date, from) < 0 || (!includeStart && change.date === from)
        || compareGameDates(change.date, throughDate) > 0) {
      fail(change, "The military modifier has no matching event in this turn.");
    }
  }
  return applyScriptedMilitaryModifiers(changes, world, game.startDate);
}

const prepareSingleBeatOutcomes = (beat, startPreview, priorRequirements, { regionCatalog = [], cityContext = null, priorLifecycle = [], startDate, playerPolities } = {}) => {
  const rows = nativeScriptedImpactRows(beat);
  validateAuthoredPoliticalRows(beat, rows, startPreview, priorLifecycle);
  if (rows.filter(({ row }) => isScriptedWarImpact(row.type)).length > 1) {
    fail(beat, "Only one war impact may be attached to one event.");
  }
  const beatRequirements = [];
  let preview = startPreview;
  for (const { row, key } of rows) {
    const missing = impactRowProblems(row);
    if (missing.length) fail(beat, `Incomplete or invalid ${row.type} fields: ${missing.join(", ")}.`);

    if (isScriptedPoliticalImpact(row.type)) {
      const a = identity(preview, row.polity);
      if (!a) fail(beat, "The selected polity is not active in this campaign.");
      if (isScriptedPartyImpact(row.type) && !exactScriptedParty(preview, a, row.partyId)) {
        holdPoliticalOutcome(beat, `No exact party ID "${row.partyId}" exists in ${a}.`);
      }
      const guarded = guardedVacancy(beat,row);
      if (guarded && !row.expectedIncumbent) holdPoliticalOutcome(beat, "The expected officeholder is missing.");
      if (guarded && !scriptedIncumbentMatches(preview, a, row.office, row.expectedIncumbent)) {
        fail(beat, "The expected officeholder is no longer in office.");
      }
      const req = {type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key, a,
        ...(guarded ? {expectedIncumbent: row.expectedIncumbent} : {}),
        authoredPolity: row.polity,
        ...(isScriptedOfficeImpact(row.type) ? {office: row.office} : {partyId: row.partyId}),
        ...(row.type === "appoint_officeholder" ? {leader: row.leader} : {}),
        ...(row.type === "set_party_seats" ? {seats: Number(row.seats)} : {}),
        ...(row.type === "set_party_support" ? {percent: Number(row.percent)} : {})};
      const packed = scriptedPoliticalOperation(req);
      const next = {...preview, politicalActors: structuredClone(preview.politicalActors)};
      const result = applyPoliticalActorOperation(next, {...JSON.parse(packed.argsJson), op: packed.op, polityKey: packed.polityKey});
      if (!result.applied) holdPoliticalOutcome(beat, result.error || "Native political mutation refused the outcome.");
      try { verifyScriptedPoliticalState(req, next); }
      catch (error) { holdPoliticalOutcome(beat, error.message); }
      preview = next;
      beatRequirements.push(req);
      continue;
    }

    if (row.type === "military_modifier") {
      const a = identity(preview, row.polity);
      if (!a || !normalizeMilitaryModifiers(preview.warSettings?.militaryModifiers)
        .some(item => item.owner === a && item.id === row.modifierId)) {
        fail(beat, "The selected military modifier does not belong to an active country.");
      }
      if (beatRequirements.some(req => req.type === row.type && req.modifierId === row.modifierId)) {
        fail(beat, "Only one change per military modifier is allowed in an event.");
      }
      const req = { type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key, a, startDate,
        authoredPolity: row.polity, modifierId: row.modifierId, operation: row.operation };
      if (row.operation === "remove") {
        req.instance = activeMilitaryModifiers(preview, a, beat.date, startDate).find(item => item.id === row.modifierId)?.instance;
      }
      preview = applyScriptedMilitaryModifiers([req], preview, startDate);
      beatRequirements.push(req);
      continue;
    }

    if (row.type === "relocate_capital") {
      const req = prepareCapitalRelocation(
        { type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key },
        row,
        preview,
        cityContext,
      );
      if ([...priorRequirements, ...beatRequirements].some((existing) => existing.type === "relocate_capital" && existing.a === req.a)) {
        fail(beat, "Only one capital relocation per polity in a turn is supported.");
      }
      preview = applyNativeCapitalOutcomes([{ ...req, eventId: `scripted-preview:${beat.id}:${key}` }], preview, { preview: true });
      beatRequirements.push(req);
      continue;
    }

    const declaring = row.type === "start_war";
    const authoredSides = declaring || scriptedWarTransition(row.type) ? scriptedWarSides(row)
      : row.type === "join_war" ? [[row.actor, row.ally], [row.opponent]] : [[row.overlord], [row.polity]];
    const parties = declaring ? warIdentityPreview(preview, authoredLifecycle(beat), authoredSides.flat()) : preview;
    const sides = authoredSides.map(side => side.map(member => identity(parties, member)));
    const members = sides.flat();
    const [[actorKey], [targetKey]] = sides;
    if (members.some(key => !key) || new Set(members).size !== members.length) {
      fail(beat, "Both sides must name different active polities known to the campaign.");
    }
    if ((declaring || row.type === "join_war") && playerPolities != null &&
        requiresPlayerConsent({ impactRows:[row] }, parties, beat.date, playerPolities)) {
      fail(beat, "The decision belongs to a player.");
    }
    const landed = landedPolityCheck(preview, regionCatalog);
    const exists = (polityKey) => Boolean(
      parties?.polityOverrides?.[polityKey]
      || list(preview?.ownerCodes).some((id) => samePolity(preview, id, polityKey))
      || landed?.(polityKey),
    );
    if (members.some(key => !exists(key))) {
      fail(beat, "The selected polities are not present in the current campaign.");
    }

    const req = { type: row.type, beatId: beat.id, title: beat.title, date: beat.date, key, a: actorKey, b: targetKey };
    const eventId = `scripted-preview:${beat.id}:${key}`;
    const event = { id: eventId, date: beat.date, title: beat.title, description: beat.text };

    if (row.type === "join_war" || scriptedWarTransition(row.type)) {
      if (row.type === "join_war") prepareWarEntry(req, row, preview, beat);
      else prepareWarTransition(req, row, preview, beat, playerPolities);
      const merge = applyWarUpdates({ world: preview, updates: [entryRecord(req, eventId)], events: [event], stopDate: beat.date });
      if (merge.appliedIds[0] !== req.warId) fail(beat, "The authored change to this war was refused.");
      verifyNativeScriptedOutcomes([{ ...req, eventId }], merge.world, [event], { checkEventWar: false });
      preview = merge.world;
    } else if (row.type === "start_war") {
      req.authoredSides = authoredSides;
      req.sides = sides;
      req.rivalries = scriptedWarRivalries(row);
      const names = sides.map(side => side.map(key => {
        const name = warNameFor(parties, key);
        if (!samePolity(parties, name, key)) fail(beat, "War names cannot be resolved to the selected stable identities.");
        return name;
      }));
      const used = new Set(list(preview?.wars).map(war => war.id));
      const warTitle = clean(row.warTitle).replace(/[;~|]/g, "-");
      // One native war per explicit rivalry. All start on the same timeline
      // event or the entire beat fails before the real world is changed.
      req.conflicts = req.rivalries.map(([a,b]) => {
        const pair = [sides[a], sides[b]];
        if (list(preview?.wars).some(war => war.status !== "ended" && opposingInWar(parties, war, pair))) {
          fail(beat, "These countries are already opposing sides of a live war.");
        }
        const actors = names[a], opponents = names[b];
        const warId = contentWarId({ sideA: actors, sideB: opponents, startedDate: beat.date });
        if (used.has(warId)) fail(beat, "The authored war identity is already in use.");
        used.add(warId);
        return {warId, actors, opponents, sides:pair, warTitle};
      });
      req.warId = req.conflicts[0].warId;
      const merge = applyWarUpdates({ world: parties, updates: req.conflicts.map(pair => warRecord(pair, eventId)), events: [event], stopDate: beat.date });
      if (merge.appliedIds.length !== req.conflicts.length) fail(beat, "Native war creation refused the declaration.");
      verifyNativeScriptedOutcomes([{ ...req, eventId }], merge.world, [event], { checkEventWar: false });
      // Do not leak projected identities to other rows or later beats.
      preview = parties === preview ? merge.world : {...preview, wars: merge.world.wars};
    } else {
      if (!landed || !landed(targetKey)) {
        fail(beat, "The subordinate must retain territory; the map must be available.");
      }
      if (activePuppets(preview).some((rowEntry) => samePolity(preview, rowEntry.puppet, targetKey) || samePolity(preview, rowEntry.puppet, actorKey))) {
        fail(beat, "A selected country already has an overlord; release the existing arrangement first.");
      }
      req.kind = row.kind;
      req.loyalty = Number(row.loyalty);
      req.secrecy = row.secrecy;
      const merge = applyPuppetUpdates({
        world: preview,
        updates: [puppetRecord(req, eventId)],
        events: [event],
        stopDate: beat.date,
        regionCatalog,
      });
      if (merge.dropped.length || merge.appliedIds.length !== 1) {
        fail(beat, merge.dropped[0]?.reason || "Native subordination refused the arrangement.");
      }
      preview = merge.world;
      verifyNativeScriptedOutcomes([{ ...req, eventId }], preview, [event], { checkEventWar: false });
    }
    beatRequirements.push(req);
  }
  return { preview, requirements: beatRequirements };
};

const authoredLifecycle = beat => {
  const branch = list(beat?.outcomes).find(outcome => outcome.id === beat.selectedOutcomeId);
  return [...list(beat?.impacts?.polityChanges), ...list(branch?.impacts?.polityChanges)]
    .filter(change => ["create", "restore", "dissolve"].includes(clean(change.operation).toLowerCase()));
};

// The editor may retain incomplete rows while an author is working. An eligible
// beat with such a row must never silently turn into prose-only history.
export const prepareNativeScriptedOutcomes = (beats, world, options = {}) => {
  const priorRequirements = list(options.priorRequirements);
  const requirements = [];
  const priorLifecycle = [];
  let preview = world;
  for (const beat of [...list(beats)].sort((left, right) => compareGameDates(left.date, right.date))) {
    const result = prepareSingleBeatOutcomes(beat, preview, [...priorRequirements, ...requirements], {...options, priorLifecycle});
    preview = result.preview;
    requirements.push(...result.requirements);
    priorLifecycle.push(...authoredLifecycle(beat));
  }
  return requirements;
};

// Partition beats for live turn execution so world-state drift (e.g. a country
// was already conquered, already at war, or already a puppet) skips that beat
// cleanly instead of permanently soft-locking the campaign on every time skip.
export const partitionPreparedNativeScriptedOutcomes = (beats, world, options = {}) => {
  const priorRequirements = list(options.priorRequirements);
  const requirements = [];
  const eligibleBeats = [];
  const skippedBeats = [];
  const priorLifecycle = [];
  let preview = world;

  for (const beat of [...list(beats)].sort((left, right) => compareGameDates(left.date, right.date))) {
    const rows = nativeScriptedImpactRows(beat);
    if (!rows.length) {
      eligibleBeats.push(beat);
      priorLifecycle.push(...authoredLifecycle(beat));
      continue;
    }
    try {
      const result = prepareSingleBeatOutcomes(beat, preview, [...priorRequirements, ...requirements], {...options, priorLifecycle});
      preview = result.preview;
      requirements.push(...result.requirements);
      eligibleBeats.push(beat);
      priorLifecycle.push(...authoredLifecycle(beat));
    } catch (error) {
      if (error?.holdPoliticalOutcome) throw error;
      skippedBeats.push({ beat, reason: error?.message || "Native scripted outcome preconditions were not met." });
    }
  }
  return { requirements, eligibleBeats, skippedBeats };
};

// The author owns only the named office on the bound event. Preserve all
// unrelated model effects, including other fields of a mixed government patch.
const bindPoliticalOffice = (event, req, world) => {
  const a = identity(world, req.a);
  if (!a) fail(req, "The authored office polity cannot be resolved at its event.");
  const bound = {...req, a, eventId: event.id};
  const impacts = event.impacts || (event.impacts = {});
  const kept = [];
  for (const entry of list(impacts.politicalActorOps)) {
    if (identity(world, entry?.polityKey) !== a || !["replace-leader", "set-government"].includes(entry.op)) {
      kept.push(entry);
      continue;
    }
    let args;
    try { args = JSON.parse(entry.argsJson); } catch { fail(req, "A competing office operation contains invalid JSON."); }
    if (!args || typeof args !== "object" || Array.isArray(args)) fail(req, "A competing office operation has invalid arguments.");
    const error = validatePoliticalActorOperationShape({...args, op: entry.op, polityKey: entry.polityKey}, {allowNativeDerived: false});
    if (error) fail(req, error);
    if (entry.op === "replace-leader") {
      if (args.office !== req.office) kept.push(entry);
      continue;
    }
    const patch = {...args.patch};
    delete patch[req.office];
    delete patch[req.office + "Id"];
    if (Object.keys(patch).length) kept.push({...entry, argsJson: JSON.stringify({...args, patch})});
  }
  impacts.politicalActorOps = [...kept, scriptedPoliticalOperation(bound)];
  return bound;
};

// Party field ownership is independent of government membership and of other
// party fields. Destruction/recreation conflicts require a coherent new answer.
const bindPoliticalParty = (event, req, world) => {
  const a = identity(world, req.a);
  if (!a || !exactScriptedParty(world, a, req.partyId)) fail(req, "The authored exact party ID is missing at its event.");
  const bound = {...req, a, eventId: event.id};
  const actor = getPoliticalProfile(world, a);
  const impacts = event.impacts || (event.impacts = {});
  const kept = [];
  for (const entry of list(impacts.politicalActorOps)) {
    if (identity(world, entry?.polityKey) !== a || !["update-party", "set-party-support", "dissolve-party", "create-party"].includes(entry.op)) {
      kept.push(entry);
      continue;
    }
    let args;
    try { args = JSON.parse(entry.argsJson); } catch { fail(req, "A competing party operation contains invalid JSON."); }
    if (!args || typeof args !== "object" || Array.isArray(args)) fail(req, "A competing party operation has invalid arguments.");
    const error = validatePoliticalActorOperationShape({...args, op: entry.op, polityKey: entry.polityKey}, {allowNativeDerived: false});
    if (error) fail(req, error);
    if (entry.op === "create-party") {
      if ([args.party?.id, args.party?.name].some(token => resolvePoliticalParty(actor, token)?.id === req.partyId)) {
        fail(req, "A generated party creation conflicts with the authored existing party outcome.");
      }
      kept.push(entry);
      continue;
    }
    if (resolvePoliticalParty(actor, args.partyId || args.party)?.id !== req.partyId) {
      kept.push(entry);
      continue;
    }
    if (entry.op === "dissolve-party") {
      if (req.type !== "dissolve_party") fail(req, "A generated dissolution conflicts with the authored party reading.");
      continue;
    }
    if (entry.op === "set-party-support" && req.type === "set_party_support") continue;
    if (entry.op === "update-party" && req.type !== "dissolve_party") {
      const patch = {...args.patch};
      delete patch[req.type === "set_party_seats" ? "seats" : "support"];
      if (Object.keys(patch).length) kept.push({...entry, argsJson: JSON.stringify({...args, patch})});
      continue;
    }
    kept.push(entry);
  }
  impacts.politicalActorOps = [...kept, scriptedPoliticalOperation(bound)];
  return bound;
};

// The candidate already has its model ledger links pinned by ID. Author rows
// replace duplicate model starts, not independent declarations elsewhere.
export const bindNativeScriptedOutcomes = (candidate, beats, requirements, world, { onPoliticalRefused = null, playerPolities = null } = {}) => {
  const events = list(candidate.events);
  const bound = [];
  const authoredWars = [];
  const authoredPuppets = [];
  let wars = decodeWarUpdates(candidate.warUpdates, { limit: Infinity });
  let puppets = decodePuppetUpdates(candidate.puppetUpdates, { limit: Infinity });

  for (const req of list(requirements)) {
    const beat = list(beats).find((entry) => entry.id === req.beatId);
    const matches = events.filter((event) => beatIsWritten(beat, [event]));
    if (matches.length !== 1 || !clean(matches[0].id)) {
      fail(req, "The authored outcome needs exactly one event with a stable ID.");
    }
    const event = matches[0];
    const eventId = event.id;
    // Date is a native authoring contract for this outcome, even in generated text mode.
    event.date = req.date;

    if (isScriptedPoliticalImpact(req.type) || req.type === "military_modifier") {
      bound.push({...req, eventId});
      continue;
    }
    if (scriptedWarTransition(req.type)) {
      const row = { type: req.type, actor: req.a, opponent: req.b };
      if (requiresPlayerConsent({ impactRows: [row] }, world, req.date, playerPolities)) {
        fail(req, "The decision belongs to a player.");
      }
      // The script owns this rivalry's transition and its source card. A
      // generated duplicate must never apply first or change another pair.
      wars = wars.filter(update => {
        if (list(update.eventIds).includes(eventId)) return false;
        if (!["start", "ceasefire", "resume", "end"].includes(update.op)) return true;
        return update.id !== req.warId && !opposingInWar(world, update, req.sides);
      });
      event.warId = req.warId;
      event.combatants = [...req.actors, ...req.opponents];
      authoredWars.push(entryRecord(req, eventId));
    } else if (isScriptedWarImpact(req.type)) {
      const joining = req.type === "join_war";
      const conflicts = joining ? [req] : req.conflicts;
      const parties = warIdentityPreview(world, authoredLifecycle(beat), req.sides.flat());
      const decision = joining ? {type:req.type, actor:req.a} :
        {type:req.type, sides:req.authoredSides, rivalries:req.rivalries};
      if (playerPolities != null && requiresPlayerConsent({ impactRows:[decision] }, parties, req.date, playerPolities)) {
        fail(req, "The decision belongs to a player.");
      }
      const replaced = new Map();
      wars = wars.filter(war => {
        if (war.op !== "start") return true;
        const matches = conflicts.filter(pair => opposingInWar(parties, war, pair.sides));
        if (matches.length === 1) replaced.set(war.id, matches[0].warId);
        return !matches.length && !list(war.eventIds).includes(eventId);
      }).map(war => replaced.has(war.id) ? {...war,id:replaced.get(war.id)} : war);
      for (const other of events) {
        if (other !== event && replaced.has(other.warId)) {
          if (!joining && compareGameDates(other.date, req.date) < 0) fail(req, "A generated war event precedes the authored declaration.");
          other.warId = replaced.get(other.warId);
        }
      }
      // A timeline card has one primary tag. Every rivalry keeps the same
      // source event ID in the ledger, without cloning the event or its impacts.
      event.warId = req.warId;
      const first = conflicts[0];
      event.combatants = joining ? [...first.actors, warNameFor(world, req.ally), ...first.opponents] : [...first.actors, ...first.opponents];
      if (joining) authoredWars.push(entryRecord(req, eventId));
      else authoredWars.push(...conflicts.map(pair => warRecord(pair, eventId)));
    } else if (req.type === "relocate_capital") {
      bindCapitalRelocation(event, req, world);
    } else {
      // Remove the model's duplicate install and competing operation attached
      // to the authored event. Native checks still handle other dated operations.
      puppets = puppets.filter(
        (row) => !samePolity(world, row.puppet, req.b) || (!list(row.eventIds).includes(eventId) && row.op !== "install"),
      );
      authoredPuppets.push(puppetRecord(req, eventId));
    }
    bound.push({ ...req, eventId });
  }

  // Bind political outcomes against the same chronological identity view as
  // segment validation. All authored dates are pinned before this pass.
  if (bound.some(req => isScriptedPoliticalImpact(req.type))) {
    const ordered = {events: [...events]};
    sortTimelineEventsChronologically(ordered);
    let politicalWorld = world;
    const partyEventIds = new Set(bound.filter(req => isScriptedPartyImpact(req.type)).map(req => req.eventId));
    const lastPartyIndex = ordered.events.findLastIndex(event => partyEventIds.has(event.id));
    for (const [index, event] of ordered.events.entries()) {
      politicalWorld = previewPoliticalRenames(politicalWorld, event);
      for (let i = 0; i < bound.length; i++) {
        const req = bound[i];
        if (isScriptedPoliticalImpact(req.type) && req.eventId === event.id) {
          bound[i] = isScriptedPartyImpact(req.type) ? bindPoliticalParty(event, req, politicalWorld) : bindPoliticalOffice(event, req, politicalWorld);
        }
      }
      // Only earlier operations are needed to resolve later party references.
      // Renames for this event were already applied above.
        if (index < lastPartyIndex) {
          if (typeof onPoliticalRefused === "function") {
            const settled=settleGeneratedPoliticalEvent(politicalWorld,event,{scriptedNativeOutcomes:bound});
            politicalWorld=settled.world;
            if(event.impacts&&(Array.isArray(event.impacts.politicalActorOps)||settled.operations.length))event.impacts.politicalActorOps=settled.operations;
            for(const refusal of settled.refused)onPoliticalRefused(event,refusal);
          } else politicalWorld = advancePoliticalActorPreview(politicalWorld, [
            {...event, impacts: {...event.impacts, polityChanges: []}},
          ]);
        }
    }
  }

  if (authoredWars.length) candidate.warUpdates = [...authoredWars, ...reconcileWarEntries(world, bound, wars, events)];
  if (bound.some((req) => req.type === "install_puppet")) candidate.puppetUpdates = [...authoredPuppets, ...puppets];
  return bound;
};

// Prove the author row survived the ordinary ledger settlement/limits, before
// segment acceptance. Do not trust a count of applied records alone.
export const verifyNativeScriptedRecords = (requirements, candidate, world) => {
  applyScriptedMilitaryModifiers(requirements, world);
  if (list(requirements).some(req => isScriptedPoliticalImpact(req.type))) {
    advancePoliticalActorPreview(world, candidate.events, {scriptedNativeOutcomes: requirements});
  }
  for (const req of list(requirements)) {
    const events = list(candidate.events).filter((event) => event.id === req.eventId && event.date === req.date);
    if (events.length !== 1) fail(req, "The authored source event was removed or changed.");
    if (req.type === "military_modifier") continue;
    if (isScriptedPoliticalImpact(req.type)) {
      verifyScriptedPoliticalRecord(req, events[0]);
    } else if (scriptedWarTransition(req.type)) {
      const records = list(candidate.warUpdates).filter(row => list(row.eventIds).includes(req.eventId));
      const [row] = records;
      const initiators = req.op === "resume" ? [req.a] : req.sides[0];
      if (records.length !== 1 || events[0].warId !== req.warId || row.id !== req.warId || row.eventIds.length !== 1
        || row.op !== req.op || !row.scriptedTransition || row.truceDays !== req.truceDays
        || row.actors.length !== initiators.length || !containsSide(world, row.actors, initiators)
        || row.opponents.length !== req.sides[1].length || !containsSide(world, row.opponents, req.sides[1])) {
        fail(req, "The authored change to the war was removed or altered.");
      }
    } else if (req.type === "join_war") {
      const records = list(candidate.warUpdates).filter(row => row.id === req.warId && list(row.eventIds).includes(req.eventId)
        && ["join-a", "join-b"].includes(row.op) && containsSide(world, row.actors, [req.a]));
      const [record] = records;
      if (records.length !== 1 || events[0].warId !== req.warId || record.op !== req.op || record.eventIds.length !== 1
        || record.actors.length !== 1 || record.opponents.length !== req.sides[1].length
        || !containsSide(world, record.opponents, req.sides[1])) fail(req, "The authored entry into the war was changed.");
    } else if (req.type === "start_war") {
      // Re-read the actual event. A discarded or changed founding must not
      // pass settlement based on the earlier scenario preview.
      const parties = warIdentityPreview(world, events[0].impacts?.polityChanges, req.sides.flat());
      const records = list(candidate.warUpdates).filter(war => war.op === "start" && list(war.eventIds).includes(req.eventId));
      if (records.length !== req.conflicts.length || events[0].warId !== req.warId || req.conflicts.some(pair => {
        const record = records.find(war=>war.id === pair.warId);
        return !record || list(record.actors).length !== pair.sides[0].length || list(record.opponents).length !== pair.sides[1].length
          || !containsSide(parties, record.actors, pair.sides[0]) || !containsSide(parties, record.opponents, pair.sides[1]);
      })) fail(req, "Native war settlement did not retain the exact authored declaration.");
    } else if (req.type === "relocate_capital") {
      verifyCapitalRelocationRecord(req, events[0], world);
    } else {
      const records = list(candidate.puppetUpdates).filter(
        (row) => row.op === "install" && list(row.eventIds).includes(req.eventId) && samePolity(world, row.puppet, req.b),
      );
      if (
        records.length !== 1
        || !samePolity(world, records[0].overlord, req.a)
        || records[0].kind !== req.kind
        || records[0].loyalty !== req.loyalty
        || records[0].secrecy !== req.secrecy
      ) {
        fail(req, "Native diplomatic settlement did not retain the exact authored installation.");
      }
    }
  }
};

export const remapNativeScriptedOutcomes = (requirements, idMap) => list(requirements).map((req) => {
  const eventId = idMap.get(req.eventId);
  if (!eventId) fail(req, "The authored outcome event was discarded before the canonical commit.");
  return { ...req, eventId };
});

// The last gate is on actual canonical ledgers and timeline, not the proposal.
// An author may not receive a successful one-time receipt for an absent effect.
export const verifyNativeScriptedOutcomes = (requirements, world, events, { checkEventWar = true, appliedPoliticalOutcomes = [] } = {}) => {
  for (const req of list(requirements)) {
    const matching = list(events).filter((event) => event.id === req.eventId && event.date === req.date);
    if (matching.length !== 1) fail(req, "The authored event is missing from the canonical timeline.");
    if (req.type === "military_modifier") {
      const definition = normalizeMilitaryModifiers(world.warSettings?.militaryModifiers).find(item => item.id === req.modifierId);
      const receipts = normalizeMilitaryModifierChanges(world.militaryModifierChanges);
      if (!definition || !receipts.some(change => change.owner === definition.owner && change.id === req.modifierId
          && change.date === req.date && change.op === req.operation && change.ref === militaryRef(req))) {
        fail(req, "The authored military modifier has no matching change in the campaign.");
      }
      continue;
    }
    if (isScriptedPoliticalImpact(req.type)) {
      verifyScriptedPoliticalRecord(req, matching[0]);
      if (list(appliedPoliticalOutcomes).filter(receipt => sameScriptedPoliticalReceipt(receipt, req)).length !== 1) {
        fail(req, "The authored political outcome lacks an exact applied receipt.");
      }
    } else if (scriptedWarTransition(req.type)) {
      const war = list(world.wars).find(entry => entry.id === req.warId);
      if (!war || (checkEventWar && matching[0].warId !== req.warId) || !hasSourceEvent(war, req.eventId)
        || !opposingInWar(world, war, [[req.a], [req.b]])) fail(req, "The authored change affected the wrong war.");
      // A later operation can supersede a ceasefire in the same jump. Each
      // earlier operation still needs its own bound row and canonical source.
      if (war.sourceEventIds.at(-1) !== req.eventId) continue;
      const until = req.truceDays ? addGameDays(req.date, req.truceDays) : "";
      const expired = until && compareGameDates(war.lastUpdatedDate, until) >= 0;
      const status = req.op === "end" ? "ended" : req.op === "ceasefire" && !expired ? "ceasefire" : "active";
      if (war.status !== status || (status === "ended" && war.endedDate !== req.date)
        || (status === "ceasefire" && (war.truceUntil || "") !== until)) fail(req, "The authored war status was not applied.");
    } else if (req.type === "join_war") {
      const war = list(world.wars).find(entry => entry.id === req.warId);
      const own = req.op === "join-a" ? war?.sideA : war?.sideB;
      const other = req.op === "join-a" ? war?.sideB : war?.sideA;
      if (!war || (checkEventWar && matching[0].warId !== req.warId) || !hasSourceEvent(war, req.eventId)
        || !containsSide(world, own, [req.a, req.ally]) || !containsSide(world, other, [req.b])) {
        fail(req, "The country did not join the selected side of the war.");
      }
    } else if (req.type === "start_war") {
      if ((checkEventWar && matching[0].warId !== req.warId) || req.conflicts.some(pair => {
        const war = list(world.wars).find(entry => entry.id === pair.warId);
        return !war || war.startedDate !== req.date || !hasSourceEvent(war, req.eventId)
          || !containsSide(world, war.sideA, pair.sides[0]) || !containsSide(world, war.sideB, pair.sides[1]);
      })) fail(req, "The canonical war declaration was not applied as authored.");
    } else if (req.type === "relocate_capital") {
      verifyCapitalRelocation(req, world);
    } else {
      const puppet = list(world.puppets).find(
        (row) => row.startedDate === req.date
          && hasSourceEvent(row, req.eventId)
          && samePolity(world, row.overlord, req.a)
          && samePolity(world, row.puppet, req.b)
          && row.kind === req.kind
          && row.secrecy === req.secrecy
          && row.status === "active",
      );
      if (!puppet) fail(req, "The canonical subordination arrangement was not applied as authored.");
    }
  }
};
