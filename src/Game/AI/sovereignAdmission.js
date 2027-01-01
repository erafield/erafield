/*! erafield - generated timeline choices and their dependent records. AGPL-3.0-or-later. */
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { createWorldActorResolver, screenPlayerRelationEvidence, screenSovereignLedgerUpdates } from "./nativeWorldIntegrity.js";
import { filterBoundLedgerUpdatesToKeptEvents, keepWarRecordsBeyondEvents } from "./ledgerEventBinding.js";
import { publicPoliticalSummary } from "./politicalReportRecovery.js";

const rows = value => Array.isArray(value) ? value : [];
const key = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const dependentFields = ["relationUpdates", "puppetUpdates", "storylineUpdates", "frontOrders"];

// Ordinary skips may name the same two governments on a news card and
// on a war row when only an irregular force is fighting. Require a directed
// attack with matching combatants, or separately named decision-makers.
// An authored declaration is already attested by its bound requirement.
// A player's cited order is checked independently by the sovereign screen.
function screenInterstateStarts(screened, submitted, world, game, scripted) {
  if (!screened.warUpdates.some(row => row.op === "start")) return;
  const humans = humanCountriesOf(game);
  const resolver = createWorldActorResolver(world, game.country, { humans });
  const same = resolver.equivalent;
  // A named faction can have an active map colour and aliases without
  // governing a territory or having national institutions of its own.
  // Include landless governments with a political or national record.
  const states = new Set([
    ...rows(world?.ownerCodes), ...Object.values(world?.regionOwnershipOverrides || {}),
    ...Object.keys(world?.politicalActors?.byPolity || {}), ...Object.keys(world?.countryStats || {}), ...humans,
  ].filter(id => typeof id === "string" && world?.polityOverrides?.[id]?.status !== "dissolved")
    .map(resolver.knownCanonical).filter(Boolean));
  const established = name => states.has(resolver.knownCanonical(name));
  const covered = (names, parties) => names.every(name => rows(parties).some(p => same(p, name)));
  const byId = new Map();
  for (const event of submitted) if (event?.id) byId.set(event.id, byId.has(event.id) ? null : event);
  screened.warUpdates = screened.warUpdates.filter(row => {
    if (row.op !== "start" || !rows(row.opponents).some(established)) return true;
    const actors = rows(row.actors).filter(actor => established(actor) && !humans.some(p => same(p, actor)));
    if (!actors.length) return true;
    if (rows(scripted).some(req => req.type === "start_war" && rows(row.eventIds).includes(req.eventId) &&
        rows(req.conflicts).some(pair => pair.warId === row.id))) return true;
    const corroborated = rows(row.eventIds).some(id => {
      const source = byId.get(id);
      return source && key(source.warId) === key(row.id) &&
        covered([...actors, ...row.opponents], source.combatants) &&
        (row.directAttack === true || covered(actors, source.actors));
    });
    if (corroborated) return true;
    screened.dropped.push({ family:"warUpdates", id:row.id, op:row.op, eventIds:row.eventIds,
      reason:"No direct interstate attack established by the founding event for " + row.id });
    return false;
  });
}

// The event screen and the ledger have different lifetimes. Curation may
// legitimately remove a story without ending a war. Missing authority to
// *start* it must instead remove the decision, even for an undated record.
// Validate before a segment is previewed and again when the round is applied.
export function admitSovereignUpdates(payload, { world, game, actions, events, removed = [], generatedSegment = false, scripted = [] }) {
  const submitted = rows(payload.events);
  const before = rows(payload.agreementUpdates), wars = rows(payload.warUpdates);
  const screened = !before.length && !wars.length ? { agreementUpdates:before,warUpdates:wars,dropped:[] }
    : screenSovereignLedgerUpdates({ world, game, actions, events,
    agreementUpdates: before, warUpdates:wars });
  if (generatedSegment) screenInterstateStarts(screened, submitted, world, game, scripted);
  const denied = new Set(removed);
  const refusedStarts = new Set();
  for (const rejection of screened.dropped) {
    for (const id of rows(rejection.eventIds)) if (id) denied.add(id);
    if (rejection.family === "warUpdates" && rejection.op === "start" && key(rejection.id))
      refusedStarts.add(key(rejection.id));
  }
  // An old war must never disappear because of an invalid duplicate start.
  for (const war of rows(world?.wars)) refusedStarts.delete(key(war.id));
  const warRefused = id => refusedStarts.has(key(id));
  for (const event of events) if (warRefused(event.warId)) denied.add(event.id);
  const kept = denied.size ? events.filter(event => !denied.has(event.id)) : events;
  const surviving = entries => kept === submitted ? entries : filterBoundLedgerUpdatesToKeptEvents(entries,submitted,kept);
  const relations = rows(payload.relationUpdates);
  const evidence = relations.length && screenPlayerRelationEvidence({
    world, game, actions, events:kept, relationUpdates:surviving(relations),
  });
  if (evidence) screened.dropped.push(...evidence.dropped);
  const changed = denied.size > 0 || screened.dropped.length > 0;
  if (!changed && kept === submitted) return { payload, dropped:[],changed };
  const result = {
    ...payload, events:kept,
    agreementUpdates:surviving(screened.agreementUpdates),
    warUpdates:keepWarRecordsBeyondEvents(screened.warUpdates.filter(update => !warRefused(update.id)), submitted, kept),
  };
  if (changed) {
    // Drop dependent writes with their refused source. Independent observations
    // and unrelated foreign decisions are still admitted.
    for (const field of dependentFields) if (Array.isArray(payload[field]))
      result[field] = surviving(payload[field]).filter(row => !warRefused(row.warId));
    if (evidence) result.relationUpdates = evidence.relationUpdates.filter(row => !warRefused(row.warId));
    result.summary = publicPoliticalSummary(kept,payload.summary,{rebuild:true});
  }
  return { payload:result, dropped:screened.dropped, changed };
}
