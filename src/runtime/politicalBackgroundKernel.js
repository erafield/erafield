/*! Open Historia — pure worker kernel for political background simulation (Continuum) */

import { normalizePoliticalActors } from "./politicalActors.js";
import { advancePoliticalPressureBatch, advancePoliticalPressureState, politicalPressureStepper } from "./politicalPressure.js";
import { eventPressureSignalsAt } from "./politicalEventPressure.js";
import { addGameDays, isCanonicalGameDate } from "./gameDates.js";
import { advancePoliticalResponseBatch } from "./politicalResponse.js";
import { advancePoliticalDispositionBatch } from "./politicalDisposition.js";
import { POLITICAL_ACTOR_OPS } from "./politicalActorOps.js";

const clean = (value) => String(value ?? "").trim();
const cloneValue = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const applyEphemeralResponseOperation = (actorsByPolity, operation) => {
  const actor = actorsByPolity?.[operation?.polityKey];
  if (!actor) return false;

  if (operation.op === POLITICAL_ACTOR_OPS.SET_GOVERNMENT) {
    if (typeof actor.government?.approval !== "number" || Object.keys(operation.patch || {}).length !== 1 || !Number.isFinite(operation.patch?.approval)) return false;
    actor.government.approval = operation.patch.approval;
    return true;
  }
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_SUPPORT) {
    const party = (actor.parties || []).find((entry) => entry.id === operation.partyId);
    if (!party) return false;
    party.support = { ...party.support, percent: operation.percent };
    return true;
  }

  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_INFLUENCE) {
    const party = (actor.parties || []).find((entry) => entry.id === operation.partyId);
    if (!party) return false;
    party.influence = { ...(party.influence || {}), percent: operation.percent };
    return true;
  }

  if (operation.op === POLITICAL_ACTOR_OPS.SET_POWER_BLOC_INFLUENCE) {
    const bloc = (actor.powerBlocs || []).find((entry) => entry.id === operation.blocId);
    if (!bloc) return false;
    bloc.influence = { ...(bloc.influence || {}), percent: operation.percent };
    return true;
  }

  return false;
};

// Undo the geometric exposure for the still-future part of the skip.
const structuralAt = (signals,age) => (signals || []).flatMap(signal => {
  const duration = signal.exposureMonths;
  if (!Number.isFinite(duration) || age <= 0) return [signal];
  if (age >= duration) return [];
  const p = Math.min(0.9999,Math.max(0,Number(signal.persistence)||0));
  const fraction = (1-p**(duration-age))/(1-p**duration);
  return [{...signal,salience:signal.salience*fraction,strain:signal.strain*fraction}];
});

// Repeated partial months otherwise decay lean a different number of times
// and produce different momentum at the same tick. The daily trajectory is
// detached, retaining only its current pressure and the final monthly ops.
const MONTH_DAYS = 365.2425 / 12;
function pressurePath(layer, days, updatedAt, dates) {
  // Apply the native per-issue addition cap once for all events on the
  // same game day. Events on separate days continue to decay separately.
  const pulses = new Map();
  for (const pulse of layer.pulses || []) {
    if (!Number.isFinite(pulse.ageMonths) || pulse.ageMonths < 0) continue;
    const day = Math.max(0,days.count-Math.round(pulse.ageMonths*MONTH_DAYS));
    if (!pulses.has(day)) pulses.set(day,[]);
    pulses.get(day).push(pulse);
  }
  const dated = day => eventPressureSignalsAt(pulses.get(day), (days.count-day) / MONTH_DAYS);
  let current = layer.opening, cursor = 0;
  if (days.prefix || pulses.has(0)) current = advancePoliticalPressureState(current,{
    months: days.prefix / MONTH_DAYS,
    signals: [...(days.earlier?.[layer.key] || []),...dated(0)],
    updatedAt: addGameDays(updatedAt,-days.count),
  });
  const step = politicalPressureStepper(current,days.opening[layer.key]);
  return stop => {
    while (cursor < stop) {
      cursor++;
      current = step(dates[cursor],pulses.has(cursor) ? dated(cursor) : [],
        cursor === days.count ? layer.structural || [] : null);
    }
    return current;
  };
}

const responseOperationKey = (operation) => {
  if (operation.op === POLITICAL_ACTOR_OPS.SET_GOVERNMENT) return `${operation.polityKey}|government-approval`;
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_SUPPORT) return `${operation.polityKey}|party-support|${operation.partyId}`;
  if (operation.op === POLITICAL_ACTOR_OPS.SET_PARTY_INFLUENCE) return `${operation.polityKey}|party-influence|${operation.partyId}`;
  return `${operation.polityKey}|bloc|${operation.blocId}`;
};

// Pure compute kernel. Intermediate monthly support/influence updates exist only
// inside the worker's detached copy. The caller still commits the FINAL values
// through politicalActorOps on the canonical world, so this is not a second state
// mutation path.
export const advancePoliticalBackgroundKernel = ({
  actorsByPolity = {},
  signalsByPolity = {},
  eventPulsesByPolity = {},
  approvalWindowByPolity = null,
  responseRemainderMonths = 0,
  months = 0,
  updatedAt = "",
  round = 0,
  responseTicks = 0,
  days = null,
} = {}) => {
  const actors = normalizePoliticalActors({ byPolity: cloneValue(actorsByPolity) });
  const openingStates = new Map(Object.entries(actors.byPolity).map(([key, actor]) => [key, actor.politicalPressures]));
  const finalSignals = { ...signalsByPolity };
  for (const [key, pulses] of Object.entries(days ? {} : eventPulsesByPolity)) {
    if (!Object.hasOwn(actors.byPolity, key)) continue;
    finalSignals[key] = [...(Array.isArray(finalSignals[key]) ? finalSignals[key] : []), ...eventPressureSignalsAt(pulses)];
  }
  const pressure = days ? {patchesByPolity:{},changedPolities:0} : advancePoliticalPressureBatch({
    actorsByPolity: actors.byPolity,
    signalsByPolity: finalSignals,
    months,
    updatedAt,
  });

  for (const [polityKey, state] of Object.entries(pressure.patchesByPolity || {})) {
    const actor = actors.byPolity[polityKey];
    if (actor) actor.politicalPressures = cloneValue(state);
  }

  // Evaluate the pressure visible at each tick. The saved pressure is
  // still the value at the stop, never an intermediate approximation.
  const layers = [];
  const dates = days && Array.from({length:days.count+1},(_,i)=>addGameDays(updatedAt,i-days.count));
  for (const [key, actor] of Object.entries(actors.byPolity)) {
    const opening = openingStates.get(key);
    const pulses = eventPulsesByPolity[key];
    const structural = signalsByPolity[key];
    if (!opening && !pulses?.length && !structural?.length && !days?.opening[key]?.length && !days?.earlier?.[key]?.length) continue;
    const layer = {key,actor,opening,pulses,structural,final:actor.politicalPressures};
    if (days) layer.at = pressurePath(layer,days,updatedAt,dates);
    layers.push(layer);
  }
  const finalResponseOps = new Map();
  let responseChangedEntities = 0;
  let responseChangedPolities = 0;
  const ticks = Math.max(0, Math.trunc(Number(responseTicks) || 0));
  for (let tick = 0; tick < ticks; tick += 1) {
    // The clock caps long skips to their retained monthly ticks. The last
    // tick precedes the stop by the carried fractional month.
    const age = Math.max(0, Number(responseRemainderMonths) || 0) + ticks - 1 - tick;
    for (const layer of layers) {
      layer.actor.politicalPressures = days
        ? layer.at(Math.max(0,days.count-Math.floor(age*MONTH_DAYS)))
        : advancePoliticalPressureState(layer.opening, {
        months: Math.max(0, months - age),
        signals: [...structuralAt(layer.structural,age), ...eventPressureSignalsAt(layer.pulses, age)],
        updatedAt,
      });
    }
    const response = advancePoliticalResponseBatch({
      actorsByPolity: actors.byPolity,
      approvalEligiblePolities: approvalWindowByPolity === null ? null : new Set(Object.entries(approvalWindowByPolity).filter(([, duration]) => age + 0.0001 < duration).map(([key]) => key)),
      updatedAt: isCanonicalGameDate(updatedAt) ? addGameDays(updatedAt,-Math.floor(age*365.2425/12))
        : `${clean(updatedAt)}|r${Math.max(0, Math.trunc(Number(round) || 0))}|t${tick + 1}`,
    });
    if (!response.operations.length) continue;
    responseChangedEntities += response.changedEntities;
    responseChangedPolities += response.changedPolities;
    for (const operation of response.operations) {
      if (!applyEphemeralResponseOperation(actors.byPolity, operation)) continue;
      finalResponseOps.set(responseOperationKey(operation), cloneValue(operation));
    }
  }

  for (const layer of layers) {
    if (days) {
      layer.final = layer.at(days.count);
      if (layer.final && JSON.stringify(layer.final) !== JSON.stringify(layer.opening)) {
        pressure.patchesByPolity[layer.key] = layer.final;
        pressure.changedPolities++;
      }
    }
    if (layer.final) layer.actor.politicalPressures = layer.final;
    else delete layer.actor.politicalPressures;
  }

  const disposition = advancePoliticalDispositionBatch({
    actorsByPolity: actors.byPolity,
    updatedAt,
  });

  return {
    pressurePatchesByPolity: pressure.patchesByPolity || {},
    pressureChangedPolities: Number(pressure.changedPolities) || 0,
    responseOperations: [...finalResponseOps.values()],
    responseChangedEntities,
    responseChangedPolities,
    dispositionOperations: disposition.operations || [],
    dispositionChangedPolities: Number(disposition.changedPolities) || 0,
  };
};
