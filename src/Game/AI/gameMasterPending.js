/*! erafield | Preparation of pending Game Master changes. AGPL-3.0-or-later. */
import { findUnitByRef } from "./nameRefs.js";

const rows = value => Array.isArray(value) ? value : [];
const families = ["events", "countryStatPatches", "storylineUpdates", "warUpdates",
  "relationUpdates", "agreementUpdates", "puppetUpdates", "diplomaticOutreach"];

export function gmContentError(candidate, correctionOnly = false) {
  if (correctionOnly && rows(candidate.events).length) {
    return "An OOC correction cannot add timeline events. Use only changes that work without an event, or switch to Freeform.";
  }
  return families.some(key => rows(candidate[key]).length) ? ""
    : "The Game Master returned an explanation without any changes. Nothing was applied.";
}

// Resolve only a player's explicit choice. In particular a removal must never
// fall back to the newest of two identically named formations.
export function gmUnitQuestions(candidate, world) {
  const units = rows(world?.units);
  const questions = [];
  rows(candidate.events).forEach((event, eventIndex) => {
    rows(event?.impacts?.unitOps).forEach((op, opIndex) => {
      if (!op?.unitId || op.op === "spawn") return;
      const owner = op.ownerCode ?? op.owner ?? "";
      if (findUnitByRef(op.unitId, units, { owner })) return;
      const matches = units.filter(unit => unit?.id && findUnitByRef(op.unitId, [unit]));
      if (matches.length < 2) return;
      questions.push({
        key: eventIndex + "/" + opIndex, eventIndex, opIndex, action: op.op, name: op.unitId,
        title: event.title,
        options: matches.map(({ id, name, ownerCode, lng, lat }) => ({ id, name, ownerCode, lng, lat })),
      });
    });
  });
  return questions;
}

export function gmResolveUnits(candidate, world, answers) {
  const result = structuredClone(candidate);
  for (const q of gmUnitQuestions(result, world)) {
    const id = answers?.[q.key];
    if (!q.options.some(option => option.id === id)) throw new Error("Choose a listed unit for each order.");
    result.events[q.eventIndex].impacts.unitOps[q.opIndex].unitId = id;
  }
  return result;
}

// The chooser carries no transaction or authority to write. The original
// schema-checked response stays in memory only while this question is open.
const drafts = new WeakMap();
export function gmAskUnits(questions, previewBasis, response) {
  const handle = { questions, reviewBasis: previewBasis.reviewBasis };
  drafts.set(handle, { ...previewBasis, response });
  return handle;
}

export function gmResumeUnits(handle, basis, answers, world) {
  const prior = drafts.get(handle);
  if (!prior || ["request", "selectedMode", "baseFingerprint", "correctionOnly"].some(key => basis[key] !== prior[key])) {
    throw new Error("The request or campaign changed. Generate a fresh preview.");
  }
  return { ...prior.response, payload: gmResolveUnits(prior.response.payload, world, answers) };
}
