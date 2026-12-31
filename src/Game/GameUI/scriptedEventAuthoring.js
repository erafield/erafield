/*! Open Historia — pure authoring helpers for structured scripted-event predicates © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { getPoliticalProfile, normalizeOfficeholder } from "../../runtime/politicalActors.js";
import { resolveScriptedPolityIdentity } from "../../runtime/polityIdentity.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { resolveRegionName } from "../../runtime/regionNameFixes.js";
import { invalidScriptedRange, normalizeFeatureSettings, normalizeScriptedTrigger } from "../../../server/gameFeatures.js";
import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { isScriptedWarImpact, scriptedWarTransition, impactRowProblems, scriptedImpactProblems, scriptedWarSides, scriptedImpactType, SCRIPTED_WAR_LIMIT, warLayoutProblems } from "../../../server/scriptedImpacts.js";
import { historyEvidencePreview, isPublicHistoryRecord } from "../AI/scriptedHistoryEvidence.js";
import { evaluateScriptedEventConditions } from "../AI/scriptedEventResolution.js";
import { normalizeMilitaryModifiers } from "../../runtime/militaryModifiers.js";

// The scenario form may contain a partially typed event that cannot yet be
// normalized. Preserve it when editing another feature or its enable switch.
// The existing save boundary still normalizes the complete feature settings.
export function patchScenarioFeatureDraft(features,key,patch){
  const effective=normalizeFeatureSettings(features);
  const rawEvents=features?.worldDirection?.scriptedEvents;
  if(Array.isArray(rawEvents))effective.worldDirection={...effective.worldDirection,scriptedEvents:rawEvents};
  // Retain in-progress author text across unrelated feature edits.
  const rawRules=features?.worldDirection?.priorityRules;
  if(typeof rawRules==="string")effective.worldDirection={...effective.worldDirection,priorityRules:rawRules};
  return {...effective,[key]:{...effective[key],...patch}};
}

const text = (value) => String(value ?? "").trim();
const record = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const array = (value) => Array.isArray(value) ? value : [];

const addOption = (map, idInput, labelInput) => {
  const id = text(idInput);
  if (!id) return;
  const label = text(labelInput) || toCountryName(id) || id;
  const existing = map.get(id);
  if (!existing || existing.label === existing.id) map.set(id, { id, label });
};

export const scriptedEventPolityOptions = (worldInput = {}) => {
  const world = record(worldInput);
  const options = new Map();
  const overrides = record(world.polityOverrides);
  const actors = record(record(world.politicalActors).byPolity);
  const stats = record(world.countryStats);
  const power = record(record(world.powerStatus).byPolity);

  for (const id of array(world.ownerCodes)) addOption(options, id, text(overrides[id]?.name) || text(actors[id]?.name));
  for (const [id, polity] of Object.entries(overrides)) addOption(options, id, polity?.name || polity?.code);
  for (const [id, actor] of Object.entries(actors)) addOption(options, id, actor?.name || actor?.polityKey);
  for (const id of Object.keys(stats)) addOption(options, id, overrides[id]?.name || actors[id]?.name);
  for (const id of Object.keys(power)) addOption(options, id, overrides[id]?.name || actors[id]?.name);

  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
};

export const scriptedEventPartyOptions = (world, polity) => {
  const key = resolveScriptedPolityIdentity(world, polity);
  if (!key) return [];
  return array(getPoliticalProfile(world, key)?.parties)
    .filter(party => typeof party.id === "string" && party.id.trim() && party.id.length <= 160)
    .map(party => ({id: party.id, label: text(party.name) || party.id}))
    .sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
};

export const scriptedEventInstitutionOptions = (worldInput = {}) => {
  const world = record(worldInput);
  const source = record(world.institutions);
  const byId = record(source.byId && typeof source.byId === "object" ? source.byId : source);
  return Object.entries(byId)
    .map(([key, institution]) => {
      if (!institution || typeof institution !== "object" || Array.isArray(institution)) return null;
      const id = text(institution.id || key);
      if (!id) return null;
      return { id, label: text(institution.name || institution.shortName) || id };
    })
    .filter(Boolean)
    .sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id));
};

export const scriptedEventPickerLabel = (value, optionsInput = []) => {
  const id = text(value);
  if (!id) return "";
  return optionsInput.find((option) => option.id === id)?.label || id;
};

export const scriptedEventPickerValue = (typed, optionsInput = []) => {
  const value = text(typed);
  if (!value) return "";
  const exactLabel = optionsInput.filter((option) => option.label === value);
  if (exactLabel.length === 1) return exactLabel[0].id;
  const exactId = optionsInput.find((option) => option.id === value);
  return exactId?.id || value;
};

// The region picker's rows: { id, name, owner, baseOwner } for every region the
// map draws, named as the map spells them. `geojson` is the scenario's own
// regions (null for one on the stock world, whose `catalog` rows name them).
export const pickerRegionRows = ({ geojson = null, catalog = [], ownerOverrides = null } = {}) => {
  const overrides = record(ownerOverrides);
  const rows = [];
  const seen = new Set();
  const add = (idInput, rawName, baseOwnerInput) => {
    const id = text(idInput);
    if (!id || seen.has(id)) return;
    const name = resolveRegionName(id, rawName);
    if (!name) return;
    seen.add(id);
    const baseOwner = text(baseOwnerInput);
    const override = Object.prototype.hasOwnProperty.call(overrides, id) ? overrides[id] : undefined;
    const owner = typeof override === "string" ? text(override) : baseOwner;
    rows.push({ id, name, owner, baseOwner });
  };
  if (Array.isArray(geojson?.features) && geojson.features.length) {
    for (const feature of geojson.features) {
      const props = record(feature?.properties);
      const id = props.id ?? props.GID_1 ?? props.gid_1 ?? props.HASC_1 ?? feature?.id;
      add(id, props.name ?? props.NAME_1 ?? props.name_1, props.owner || (props.gid0 ? toCountryName(props.gid0) : "") || props.country);
    }
  } else {
    for (const entry of array(catalog)) add(entry?.id, entry?.name, entry?.country || (entry?.countryCode ? toCountryName(entry.countryCode) : ""));
  }
  return rows.sort((left, right) => left.name.localeCompare(right.name) || left.owner.localeCompare(right.owner));
};

const folded = (value) => text(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Regions whose name holds the query, accents ignored ("chisinau" finds
// "Chişinău"); those that start with it first.
export const searchPickerRegions = (rows, query, limit = 40) => {
  const needle = folded(query);
  if (!needle) return [];
  const starts = [];
  const contains = [];
  for (const row of array(rows)) {
    const name = folded(row?.name);
    if (name.startsWith(needle)) starts.push(row);
    else if (name.includes(needle)) contains.push(row);
    if (starts.length >= limit) break;
  }
  return [...starts, ...contains].slice(0, limit);
};

// The owners on the map, each with how many regions it holds.
export const pickerOwnerOptions = (rows) => {
  const counts = new Map();
  for (const row of array(rows)) {
    const owner = text(row?.owner);
    if (owner) counts.set(owner, (counts.get(owner) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([owner, count]) => ({ owner, count }))
    .sort((left, right) => left.owner.localeCompare(right.owner));
};

const asRegion = (row) => ({ id: text(row?.id), name: text(row?.name) || text(row?.id), ...(text(row?.baseOwner) ? { baseOwner: text(row.baseOwner) } : {}) });

// A region clicked: in when it was out, out when it was in. `single` keeps
// only the region clicked.
export const togglePickerRegion = (selected, row, { single = false } = {}) => {
  const region = asRegion(row);
  if (!region.id) return array(selected);
  const list = array(selected);
  if (list.some((entry) => entry.id === region.id)) return single ? [] : list.filter((entry) => entry.id !== region.id);
  return single ? [region] : [...list, region];
};

// A country chosen: all its regions in, or, when all were in already, out.
export const toggleOwnerRegions = (selected, rows, owner) => {
  const list = array(selected);
  const theirs = array(rows).filter((row) => text(row?.owner) === text(owner)).map(asRegion);
  if (!theirs.length) return list;
  const chosen = new Set(list.map((entry) => entry.id));
  if (theirs.every((region) => chosen.has(region.id))) {
    const drop = new Set(theirs.map((region) => region.id));
    return list.filter((entry) => !drop.has(entry.id));
  }
  return [...list, ...theirs.filter((region) => !chosen.has(region.id))];
};

export const regionNameList = (regions) => array(regions).map((region) => text(region?.name)).filter(Boolean).join(", ");

// The names written into the text where the cursor was, replacing what was
// selected, with a space before them when they would touch a word.
export const insertAtCursor = (value, insertion, start, end = start) => {
  const source = String(value ?? "");
  const words = String(insertion ?? "");
  const from = Number.isInteger(start) ? Math.max(0, Math.min(source.length, start)) : source.length;
  const to = Number.isInteger(end) ? Math.max(from, Math.min(source.length, end)) : from;
  if (!words) return { value: source, cursor: from };
  const before = source.slice(0, from);
  const after = source.slice(to);
  const lead = before && !/[\s([{]$/.test(before) ? " " : "";
  const trail = after && /^[\p{L}\p{N}]/u.test(after) ? " " : "";
  const next = `${before}${lead}${words}${trail}${after}`;
  return { value: next, cursor: before.length + lead.length + words.length };
};

export function removeWarSide(sides, rivalries, index) {
  return {
    sides:sides.filter((_,i)=>i!==index),
    rivalries:rivalries.filter(pair=>!pair.includes(index)).map(pair=>pair.map(i=>i>index ? i-1 : i)),
  };
}

// An explicit editor operation only. A shared enemy alone does not establish
// an alliance, so never infer one on load or when processing a campaign turn.
export function combineWarRows(rows) {
  const wars = rows.filter(row => row.type === "start_war");
  if (wars.length < 2 || wars.some(row => row.sides || row.rivalries || impactRowProblems(row).length)) return null;
  if (new Set(wars.map(row => text(row.warTitle))).size !== 1) return null;
  const ids = [...new Set(wars.flatMap(row=>[row.actor,row.opponent]))];
  const merged = {
    type:"start_war", warTitle:text(wars[0].warTitle), sides:ids.map(id=>[id]),
    rivalries:wars.map(row=>[ids.indexOf(row.actor),ids.indexOf(row.opponent)]),
  };
  if (warLayoutProblems(merged).length) return null;
  return rows.flatMap(row => row === wars[0] ? [merged] : row.type === "start_war" ? [] : [row]);
}

export function warRowIssue(rows, world) {
  const wars = array(rows).filter(row => isScriptedWarImpact(row.type));
  const transition = wars.find(row => scriptedWarTransition(row.type));
  if (transition) {
    if (wars.length > 1) return "Use a separate event for each change to a war.";
    const keys = [transition.actor, transition.opponent].map(id => resolveScriptedPolityIdentity(world, id) || text(id));
    const problems = impactRowProblems(transition);
    if (problems.includes("days")) return "Choose 1 to 36500 whole days or leave the duration blank.";
    return problems.length || new Set(keys).size !== 2 ? "Choose two countries on opposing sides of the same war." : "";
  }
  const joining = wars.find(row => row.type === "join_war");
  if (joining) {
    if (wars.length > 1) return "Use a separate event for each declaration or entry into a war.";
    const keys = [joining.actor, joining.ally, joining.opponent].map(id => resolveScriptedPolityIdentity(world, id) || text(id));
    return impactRowProblems(joining).length || new Set(keys).size !== 3
      ? "Choose three different countries to join, support and oppose." : "";
  }
  if (!wars.length) return "";
  if (wars.length > 1) return "Only one war can start per event. Combine compatible declarations or move each independent war to a separate event.";
  const row = wars[0];
  const sides = scriptedWarSides(row);
  const problems = warLayoutProblems(row);
  if (problems.includes("limit")) return "A scripted war supports up to " + SCRIPTED_WAR_LIMIT + " countries.";
  if (problems.includes("countries")) return "Choose at least one country on each side.";
  const keys = sides.flat().map(id => resolveScriptedPolityIdentity(world, id) || text(id));
  if (new Set(keys).size !== keys.length) return "Each country can appear only once in a war.";
  if (problems.includes("rivalries")) return "Choose at least one rivalry for each side. Each pair can fight once.";
  return "";
}

export function scriptedMilitaryModifier(row, world, definitions) {
  const owner = resolveScriptedPolityIdentity(world, row.polity);
  return definitions.find(item => item.id === row.modifierId && item.owner === owner);
}

function modifierRowIssue(rows, world) {
  const changes = rows.filter(row => row?.type === "military_modifier");
  if (!changes.length) return "";
  const available = normalizeMilitaryModifiers(world?.warSettings?.militaryModifiers);
  const changed = new Set();
  for (const row of changes) {
    if (impactRowProblems(row).length || !scriptedMilitaryModifier(row, world, available)) {
      return "Select a saved military modifier and an action.";
    }
    if (changed.has(row.modifierId)) return "Change a military modifier only once per event and outcome.";
    changed.add(row.modifierId);
  }
  return "";
}

// A saved ID identifies a particular person even if the display name changes.
// Let the author also specify a future incumbent who has not taken office yet.
export function scriptedIncumbent(world, row) {
  const polity = resolveScriptedPolityIdentity(world, row.polity);
  if (!polity || !["headOfGovernment", "headOfState"].includes(row.office)) return "";
  const actor = getPoliticalProfile(world, polity);
  const holder = actor?.government?.[row.office];
  if (![actor, actor?.government, holder].every(isPublicHistoryRecord)) return "";
  const person = normalizeOfficeholder(holder);
  return person?.id || person?.name || person;
}

// Only use the saved scenario timeline. The author marks hypothetical endings
// for comparison here, never in the feature settings or the resolution ledger.
export function previewOutcomeShares(entries, selected = []) {
  const outcomes = array(entries).map(entry => ({
    entry,
    weight: Number.isFinite(Number(entry.weight)) ? Math.max(0, Math.min(1000000, Number(entry.weight))) : 1,
  }));
  const total = outcomes.reduce((sum, row, i) => sum + (selected.includes(i) ? row.weight : 0), 0);
  return outcomes.map((row, i) => ({
    ...row, share: total && selected.includes(i) ? Math.round(row.weight / total * 1000) / 10 : 0,
  }));
}

export function rehearseHistory(event, world, selected = []) {
  if (event?.trigger?.mode !== "history" || gameDateDayNumber(event.date) == null || invalidScriptedRange(event))
    return null;
  const evidence = historyEvidencePreview(event, {
    world, date: event.date, events: array(world?.prehistory?.events),
  });
  return {
    ...evidence,
    conditions: evaluateScriptedEventConditions(event.trigger, world),
    outcomes: previewOutcomeShares(event.outcomes, selected),
  };
}

const vacancyIssue = (event, rows) => event?.trigger?.mode === "history" &&
  rows.some(row => row?.type === "vacate_office" &&
    (!text(row.polity) || !["headOfState", "headOfGovernment"].includes(row.office) ||
     typeof row.expectedIncumbent !== "string" || !text(row.expectedIncumbent) || text(row.expectedIncumbent).length > 160))
    ? "Choose a country, office and expected incumbent for each vacancy." : "";

// An existing rules draft may contain unfinished edits. Change only its mode.
// Older trigger shapes need the same defaults and rejection rules as a save.
export function historyTriggerFor(event) {
  const trigger = event?.trigger;
  if (!event || trigger?.mode === "history") return null;
  if (trigger?.mode === "rules") return { ...trigger, mode: "history" };
  const normalized = normalizeScriptedTrigger(trigger);
  return normalized.mode === "rules" ? { ...normalized, mode: "history" } : null;
}

// Rows refer to the original draft, even when displayed in a different order.
// Reject a stale selection as a unit rather than applying a partial conversion.
export function convertScriptedEventsToHistory(events, rows) {
  if (!rows.length) return events;
  const next = events.slice();
  for (const { index, event } of rows) {
    if (next[index] !== event) return events;
    const trigger = historyTriggerFor(event);
    if (!trigger) return events;
    next[index] = { ...event, trigger };
  }
  return next;
}

export function historyReviewPanel(event) {
  if (vacancyIssue(event, array(event.impactRows))) return "impacts";
  if (array(event.outcomes).some(outcome => vacancyIssue(event, array(outcome.impactRows)))) return "outcomes";
  return "";
}

export function scriptedEventIssues(event, world, blockingOnly = false) {
  const issues = {};
  if (!text(event?.date) || gameDateDayNumber(text(event.date)) == null || invalidScriptedRange(event))
    issues.event = "Enter a valid event date or range.";
  else if (!text(event.text)) issues.event = "Add event text before saving.";
  const base = array(event?.impactRows);
  const impacts = vacancyIssue(event, base) || warRowIssue(base, world) || modifierRowIssue(base, world);
  if (impacts) issues.impacts = impacts;
  else if (!blockingOnly && scriptedImpactProblems(base).some(p => p.missing.length || p.repeated.length))
    issues.impacts = "Review incomplete or conflicting impacts.";
  for (const [i, outcome] of array(event?.outcomes).entries()) {
    const rows = array(outcome.impactRows);
    const issue = !text(outcome.text) ? "Add outcome text before saving."
      : vacancyIssue(event, rows) || warRowIssue([...base.filter(row=>isScriptedWarImpact(row.type)), ...rows], world)
        || modifierRowIssue([...base, ...rows], world)
        || (!blockingOnly && scriptedImpactProblems(rows).some(p => p.missing.length || p.repeated.length)
          ? "Review incomplete or conflicting impacts." : "");
    if (issue) { issues.outcomes = "Outcome " + (i + 1) + " · " + issue; break; }
  }
  return issues;
}

// Empty text and invalid dates are discarded by the store. Catch them while
// authors can still fix them. Unfinished non-war impacts remain editable drafts.
export function scriptedSaveIssue(events, world) {
  for (const [index, event] of array(events).entries()) {
    const [error] = Object.values(scriptedEventIssues(event, world, true));
    if (error) return "Scripted event " + (text(event?.title) || text(event?.text).slice(0,42) || (index+1)) + " · " + error;
  }
  return "";
}

export function matchesScriptedEvent(event, query, labels) {
  const fields = [event.date, event.endDate, event.title, event.text, event.trigger?.criteria, event.trigger?.blocker];
  for (const item of [event, ...array(event.outcomes)]) {
    fields.push(item.title, item.text, item.criteria, item.blocker);
    for (const row of array(item.impactRows)) {
      fields.push(scriptedImpactType(row.type)?.label);
      for (const value of Object.values(row).flat(2)) {
        if (typeof value === "string") fields.push(value, labels.get(value));
        else if (value?.name) fields.push(value.name);
      }
    }
  }
  for (const condition of array(event.trigger?.conditions))
    for (const value of Object.values(condition)) fields.push(value, labels.get(value));
  return folded(fields.join(" ")).includes(folded(query));
}
