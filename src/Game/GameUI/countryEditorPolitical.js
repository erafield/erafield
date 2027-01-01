/*! Open Historia — Country Editor Political World v2 bridge */
import {
  derivePoliticalDecisionAuthority,
  getPoliticalProfile,
  getPoliticalProfileKey,
  normalizePoliticalActorRecord,
  normalizePoliticalGovernment,
  normalizePoliticalActors,
} from "../../runtime/politicalActors.js";
import { normalizeArtwork } from "../../runtime/politicalArchitecture.js";
import { derivePoliticalDispositionForActor } from "../../runtime/politicalDisposition.js";
import { activeElectionOptions, archivedElectionOptions } from "../../runtime/electionSettings.js";
import { officeDraftError, officeReferences } from "./politicalAuthorityUI.js";
import { politicalRulesError } from "../../runtime/politicalConstitution.js";
import { electionScheduleLabel, normalizeElectionSchedule } from "../../runtime/electionSchedule.js";
import { reconcilePoliticalAuthoringProvenance, samePoliticalAuthoringValue } from "../../runtime/politicalAuthoringReview.js";
import {
  POLITICAL_TRAIT_REGISTRY,
  canonicalPoliticalTraitKey,
  politicalTraitCatalogForActor,
  normalizePoliticalTraitValue,
} from "../../runtime/politicalTraitRegistry.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clone = (value) => {
  if (!value || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const prettyJson = (value) => JSON.stringify(value && typeof value === "object" ? value : {}, null, 2);

const parseObjectJson = (value, label) => {
  const text = String(value ?? "").trim();
  if (!text) return {};
  let parsed;
  try { parsed = JSON.parse(text); } catch (error) {
    throw new Error(`${label} must be valid JSON: ${error?.message || error}.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed;
};

export const listToEditorText = (value) => (Array.isArray(value) ? value.map(clean).filter(Boolean).join("\n") : clean(value));
export const editorTextToList = (value, limit = 32) => {
  const seen = new Set();
  const out = [];
  for (const line of String(value ?? "").split(/\r?\n/)) {
    const text = clean(line);
    const key = text.toLocaleLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
};

const officeholderName = (value) => {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return clean(value.name || value.id);
};

const percentText = (value) => {
  if (value === null || value === undefined || value === "") return "";
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : "";
};

const partyId = (party, index) => clean(party?.id) || `party-${index + 1}`;
const partyToEditor = (party, index, cabinet) => {
  const sourceId = partyId(party, index);
  const ruling = cabinet.rulingPartyIds.includes(sourceId);
  const coalition = cabinet.coalitionPartyIds.includes(sourceId);
  const priorRole = clean(party?.role);
  return {
    _editorKey: `party-editor:${sourceId}:${index}`,
    _sourceId: sourceId,
    id: sourceId,
    name: clean(party?.name),
    shortName: clean(party?.shortName),
    nameNative: clean(party?.nameNative),
    shortNameNative: clean(party?.shortNameNative),
    leader: officeholderName(party?.leader),
    ideology: clean(party?.ideology),
    ideologyFamily: clean(party?.ideologyFamily),
    subideology: clean(party?.subideology),
    politicalPosition: clean(party?.politicalPosition),
    role: ruling ? "governing" : coalition ? "coalition" :
      (["governing","coalition"].includes(priorRole) ? (party?.seats === 0 ? "extraParliamentary" : "opposition") : priorRole || "opposition"),
    seats: party?.seats == null || party?.seats === "" ? "" : String(party.seats),
    founded: clean(party?.founded),
    color: clean(party?.color),
    publicDescription: clean(party?.publicDescription),
    publicPrioritiesText: listToEditorText(party?.publicPriorities?.length ? party.publicPriorities : party?.goals),
    priorityField: Array.isArray(party?.publicPriorities) && party.publicPriorities.length ? "publicPriorities" : (Array.isArray(party?.goals) && party.goals.length ? "goals" : "publicPriorities"),
    publicForeignPolicyText: listToEditorText(party?.publicForeignPolicy),
    supportPercent: percentText(party?.support?.percent),
    influencePercent: percentText(party?.influence?.percent),
    influenceLabel: clean(party?.influence?.label),
    ruling,
    coalition,
  };
};

const blocToEditor = (bloc, index) => {
  const sourceId = clean(bloc?.id) || `bloc-${index + 1}`;
  return {
    _editorKey: `bloc-editor:${sourceId}:${index}`,
    _sourceId: sourceId,
    id: sourceId,
    name: clean(bloc?.name),
    shortName: clean(bloc?.shortName),
    kind: clean(bloc?.kind),
    status: clean(bloc?.status),
    leader: officeholderName(bloc?.leader),
    ideology: clean(bloc?.ideology),
    publicDescription: clean(bloc?.publicDescription),
    publicPrioritiesText: listToEditorText(bloc?.publicPriorities?.length ? bloc.publicPriorities : bloc?.goals),
    priorityField: Array.isArray(bloc?.publicPriorities) && bloc.publicPriorities.length ? "publicPriorities" : (Array.isArray(bloc?.goals) && bloc.goals.length ? "goals" : "publicPriorities"),
    publicForeignPolicyText: listToEditorText(bloc?.publicForeignPolicy),
    influencePercent: percentText(bloc?.influence?.percent),
    influenceLabel: clean(bloc?.influence?.label),
  };
};

export const politicalActorToEditorState = (actor) => {
  const source = actor && typeof actor === "object" && !Array.isArray(actor) ? actor : {};
  const government = source.government && typeof source.government === "object" ? source.government : {};
  const system = source.politicalSystem && typeof source.politicalSystem === "object" ? source.politicalSystem : {};
  // World Designer opens raw scenario records. Resolve their cabinet IDs and
  // legacy names before exposing membership checkboxes or saving other edits.
  const parties = Array.isArray(source.parties) ? source.parties : [];
  const cabinet = normalizePoliticalGovernment(government, parties.map((party,index)=>({
    ...party, id:partyId(party,index),
  })));
  return {
    exists: Boolean(actor),
    politicalArtwork: normalizeArtwork(source.politicalArtwork),
    governmentForm: clean(government.form),
    governmentIdeology: clean(government.ideology),
    governmentStatus: clean(government.status),
    coalitionName: clean(government.coalitionName),
    legislature: clean(government.legislature),
    legislatureSeats: government.legislatureSeats == null || government.legislatureSeats === "" ? "" : String(government.legislatureSeats),
    legislatureVacancies: government.legislatureVacancies == null ? "" : String(government.legislatureVacancies),
    legislatureIndependentSeats: government.legislatureIndependentSeats == null ? "" : String(government.legislatureIndependentSeats),
    nextElection: electionScheduleLabel(government.nextElection),
    nextElectionSchedule: typeof government.nextElection === "object" && government.nextElection !== null ? clone(government.nextElection) : null,
    nextElectionKind: clean(government.nextElectionKind),
    constitution: clone(government.constitution ?? null),
    officeSchedule: clone(government.officeSchedule ?? []),
    officeRules: clone(government.officeRules ?? []),
    officePeople: clone(government.officePeople ?? []),
    officePersonIds: clone(government.officePersonIds ?? null),
    officeDefinitions: clone(government.officeDefinitions ?? null),
    autonomyRules: clone(government.autonomyRules ?? null),
    _officeReferences: officeReferences(source),
    electionRules: clone(government.electionRules ?? null),
    electionCalendar: clone(government.electionCalendar ?? []),
    electionSettings: clone((Array.isArray(government.electionSettings) ? government.electionSettings : [])
      .filter(item=>!archivedElectionOptions(item)).map(activeElectionOptions)),
    confidenceRules: clone(government.confidenceRules ?? null),
    headOfState: officeholderName(government.headOfState),
    headOfGovernment: officeholderName(government.headOfGovernment),
    politicalLeader: officeholderName(source.leader),
    approval: percentText(government.approval),
    politicalStability: percentText(government.stability),
    politicalSystemType: clean(system.type),
    politicalRepresentation: clean(system.representation),
    regimeCharacter: clean(system.regimeCharacter),
    politicalSystemLabel: clean(system.label),
    politicalSystemNotes: clean(system.notes),
    goalsText: listToEditorText(source.goals),
    fearsText: listToEditorText(source.fears),
    ambitionsText: listToEditorText(source.ambitions),
    domesticPressuresText: listToEditorText(source.domesticPressures),
    traitValues: Object.fromEntries(
      politicalTraitCatalogForActor(source).traits.map((entry) => [entry.key, entry.value == null ? "" : String(entry.value)]),
    ),
    traitsJson: prettyJson(source.traits),
    perceptionsJson: prettyJson(source.perceptions),
    parties: parties.map((party,index)=>partyToEditor(party,index,cabinet)),
    powerBlocs: (Array.isArray(source.powerBlocs) ? source.powerBlocs : []).map(blocToEditor),
  };
};

// The in-campaign country editor cannot inspect or insert scheduled facts.
// Only World Designer opens those through politicalActorToEditorState.
export const politicalEditorStateFromWorld = (world, polityKey) => {
  const state = politicalActorToEditorState(getPoliticalProfile(world, polityKey));
  delete state.officeSchedule;
  return state;
};

const optionalNumber = (value, { min = 0, max = 100 } = {}) => {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(min, Math.min(max, Math.round(number * 10) / 10));
};

const optionalSeatCount = (value, label) => {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 100000) {
    throw new Error(`${label} must be a whole number from 0 to 100,000.`);
  }
  return number;
};

const optionalSupportShare = (value, label) => {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100) {
    throw new Error(`${label} must be between 0 and 100 percent.`);
  }
  return Math.round(number * 10) / 10;
};

// The totals an editor state adds up to. A legislature of 0 seats is no total: saving deletes it
// (applyPoliticalEditorStateToWorld), so the counter must not report parties "exceeding 0 seats".
const compositionTotals = (editor) => {
  const statedSeats = optionalSeatCount(editor?.legislatureSeats, "Legislature seats");
  const totalSeats = statedSeats === 0 ? null : statedSeats;
  const parties = (Array.isArray(editor?.parties) ? editor.parties : []).filter((party) => clean(party?.name));
  let assignedSeats = 0;
  let mappedSupport = 0;
  const seenIds = new Set();

  for (const party of parties) {
    const id = clean(party.id);
    if (!id) throw new Error(`Political entity "${clean(party.name)}" needs a stable party ID.`);
    const idKey = id.toLocaleLowerCase();
    if (seenIds.has(idKey)) throw new Error(`Duplicate party ID "${id}".`);
    seenIds.add(idKey);
    assignedSeats += optionalSeatCount(party.seats, `Seats held by ${clean(party.name)}`) ?? 0;
    mappedSupport += optionalSupportShare(party.supportPercent, `Support for ${clean(party.name)}`) ?? 0;
  }
  const vacantSeats = optionalSeatCount(editor?.legislatureVacancies, "Vacant seats");
  const independentSeats = optionalSeatCount(editor?.legislatureIndependentSeats, "Independent seats not represented by parties");
  return { totalSeats, assignedSeats, mappedSupport, vacantSeats, independentSeats, recordedSeats: assignedSeats + (vacantSeats ?? 0) + (independentSeats ?? 0) };
};

// Validates author-entered electoral data without guessing missing parties,
// distributing seats, or rewriting a political result to make it add up.
// `asRecorded`: the record as it stood before this edit, in the editor's form. A record that already held more seats
// or support than its totals (an older AI compile, a turn's edits) does not stop every other edit to the country
// from saving; only an edit that makes it worse, or changes the legislature's size, is refused.
export const politicalEditorComposition = (editor, { asRecorded = null } = {}) => {
  // Older editor callers can omit the newly exposed fields; those fields are
  // preserved on save, so they must also participate in the capacity check.
  const draft = { ...editor };
  for (const key of ["legislatureVacancies","legislatureIndependentSeats"]) if (!Object.hasOwn(draft,key) && asRecorded && Object.hasOwn(asRecorded,key)) draft[key]=asRecorded[key];
  const { totalSeats, assignedSeats, mappedSupport, vacantSeats, independentSeats, recordedSeats } = compositionTotals(draft);
  let before = null;
  try { before = asRecorded ? compositionTotals(asRecorded) : null; } catch { before = null; }
  const seatsAsRecorded = Boolean(before) && before.totalSeats === totalSeats && recordedSeats <= before.recordedSeats;
  const supportAsRecorded = Boolean(before) && mappedSupport <= before.mappedSupport + 0.000001;

  if (totalSeats !== null && recordedSeats > totalSeats && !seatsAsRecorded) {
    throw new Error(`Recorded allocations total ${recordedSeats} seats, exceeding the legislature's ${totalSeats} seats.`);
  }
  const representation = clean(editor?.politicalRepresentation);
  if ((!representation || representation === "electoral") && mappedSupport > 100.000001 && !supportAsRecorded) {
    throw new Error(`Named party support totals ${mappedSupport.toFixed(1)}%, exceeding 100%.`);
  }

  return {
    totalSeats,
    assignedSeats,
    unlistedSeats: totalSeats === null ? null : totalSeats - recordedSeats,
    ...(vacantSeats !== null || independentSeats !== null ? { vacantSeats, independentSeats, recordedSeats } : {}),
    mappedSupport: Math.round(mappedSupport * 10) / 10,
    otherSupport: Math.max(0, Math.round((100 - mappedSupport) * 10) / 10),
  };
};

const replaceText = (target, key, value) => {
  const text = clean(value);
  if (text) target[key] = text;
  else delete target[key];
};

const replaceList = (target, key, value, limit = 32) => {
  const list = editorTextToList(value, limit);
  if (list.length) target[key] = list;
  else delete target[key];
};

const preserveOfficeholder = (base, value) => {
  const name = clean(value);
  if (!name) return "";
  if (base && typeof base === "object" && !Array.isArray(base) && officeholderName(base) === name) return clone(base);
  return name;
};

// Use the same election identities and seat counts in the preview and on save.
export function electionEditorActor(draft) {
  const parties = (draft.parties || []).filter(p=>clean(p?.name)).map(p=>({id:clean(p.id),name:clean(p.name)}));
  return {parties,powerBlocs:draft.powerBlocs,politicalSystem:{type:draft.politicalSystemType},government:{
    constitution:draft.constitution, headOfState:draft.headOfState, headOfGovernment:draft.headOfGovernment,
    confidenceRules:draft.confidenceRules, legislatureSeats:Number(draft.legislatureSeats),
    legislatureVacancies:Number(draft.legislatureVacancies || 0),
    legislatureIndependentSeats:Number(draft.legislatureIndependentSeats || 0),
    nextElection:draft.nextElectionSchedule || draft.nextElection, nextElectionKind:draft.nextElectionKind,
    electionCalendar:draft.electionCalendar, electionRules:draft.electionRules, electionSettings:draft.electionSettings,
  }};
}

// Old scenario evidence stays on its original ID, outside the editable
// draft. A reset removes active options without losing saved legacy data.
function mergeElectionOptions(value, previous) {
  const options = value ?? [];
  if (!Array.isArray(options) || options.some(item=>!item || item.mode==="historical" || Object.hasOwn(item,"reference"))) {
    throw new Error("Choose valid options for an existing national election.");
  }
  for (const prior of Array.isArray(previous) ? previous : []) {
    if (!prior || !Object.hasOwn(prior,"reference")) continue;
    const updated = options.find(item=>item.electionId===prior.electionId);
    if (updated) updated.reference = clone(prior.reference);
    else options.push({electionId:prior.electionId,mode:"dynamic",reference:clone(prior.reference)});
  }
  return options;
}

const applyPartyEditor = (draft, base = {}) => {
  const next = clone(base) || {};
  replaceText(next, "id", draft.id);
  replaceText(next, "name", draft.name);
  replaceText(next, "shortName", draft.shortName);
  if (Object.prototype.hasOwnProperty.call(draft, "nameNative")) replaceText(next, "nameNative", draft.nameNative);
  if (Object.prototype.hasOwnProperty.call(draft, "shortNameNative")) replaceText(next, "shortNameNative", draft.shortNameNative);
  const leader = preserveOfficeholder(base?.leader, draft.leader);
  if (leader) next.leader = leader; else delete next.leader;
  replaceText(next, "ideology", draft.ideology);
  if (Object.prototype.hasOwnProperty.call(draft, "ideologyFamily")) replaceText(next, "ideologyFamily", draft.ideologyFamily);
  if (Object.prototype.hasOwnProperty.call(draft, "subideology")) replaceText(next, "subideology", draft.subideology);
  if (Object.prototype.hasOwnProperty.call(draft, "politicalPosition")) replaceText(next, "politicalPosition", draft.politicalPosition);
  if (Object.prototype.hasOwnProperty.call(draft, "role")) {
    const role = draft.ruling === true ? "governing" : draft.coalition === true ? "coalition"
      : (draft.role === "governing" || draft.role === "coalition" ? "opposition" : draft.role);
    const priorRole = base?.ruling === true ? "governing" : base?.coalition === true ? "coalition" : clean(base?.role) || "opposition";
    // The editor displays a derived role for old records. Do not materialize
    // that display default on an unrelated edit or retire its provenance.
    if (!base?.id || role !== priorRole) replaceText(next, "role", role);
  }
  if (Object.prototype.hasOwnProperty.call(draft, "seats")) {
    const seats = optionalSeatCount(draft.seats, `Seats held by ${clean(draft.name)}`);
    if (seats === null) delete next.seats;
    else next.seats = seats;
  }
  if (Object.prototype.hasOwnProperty.call(draft, "founded")) replaceText(next, "founded", draft.founded);
  if (Object.prototype.hasOwnProperty.call(draft, "color")) {
    const color = clean(draft.color);
    if (color && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) {
      throw new Error(`The colour of ${clean(draft.name)} must be a hex colour such as #2bc1f3.`);
    }
    replaceText(next, "color", color);
  }
  replaceText(next, "publicDescription", draft.publicDescription);
  const priorityField = draft.priorityField === "goals" ? "goals" : "publicPriorities";
  replaceList(next, priorityField, draft.publicPrioritiesText, 16);
  // The other list can contain independent authored strategy. Editing the
  // displayed list must not delete its hidden sibling.
  replaceList(next, "publicForeignPolicy", draft.publicForeignPolicyText, 16);

  const support = optionalNumber(draft.supportPercent);
  if (support == null) delete next.support;
  else next.support = { ...(next.support && typeof next.support === "object" ? next.support : {}), percent: support };
  if (next.support && support !== base?.support?.percent && ["generated-estimate", "native-fallback-estimate"].includes(next.support.basis)) next.support.basis = "authored";

  const influence = optionalNumber(draft.influencePercent);
  const influenceLabel = clean(draft.influenceLabel);
  if (influence == null && !influenceLabel) delete next.influence;
  else {
    next.influence = { ...(next.influence && typeof next.influence === "object" ? next.influence : {}) };
    if (influence == null) delete next.influence.percent;
    else next.influence.percent = influence;
    if (!influenceLabel) delete next.influence.label;
    else next.influence.label = influenceLabel;
    if (influence !== (base?.influence?.percent ?? null) && ["generated-estimate", "native-fallback-estimate"].includes(next.influence.basis)) next.influence.basis = "authored";
  }

  // Government membership is canonical on government.rulingPartyIds /
  // coalitionPartyIds. Flags are re-derived by normalizePoliticalActorRecord.
  delete next.ruling;
  delete next.coalition;
  return next;
};

const applyBlocEditor = (draft, base = {}) => {
  const next = clone(base) || {};
  for (const key of ["id", "name", "shortName", "kind", "status", "ideology", "publicDescription"]) {
    replaceText(next, key, draft[key]);
  }
  const leader = preserveOfficeholder(base?.leader, draft.leader);
  if (leader) next.leader = leader; else delete next.leader;
  const priorityField = draft.priorityField === "goals" ? "goals" : "publicPriorities";
  replaceList(next, priorityField, draft.publicPrioritiesText, 16);
  // Preserve any separate authored strategy or public-priority list.
  replaceList(next, "publicForeignPolicy", draft.publicForeignPolicyText, 16);

  const influence = optionalNumber(draft.influencePercent);
  const influenceLabel = clean(draft.influenceLabel);
  if (influence == null && !influenceLabel) delete next.influence;
  else {
    next.influence = { ...(next.influence && typeof next.influence === "object" ? next.influence : {}) };
    if (influence == null) delete next.influence.percent;
    else next.influence.percent = influence;
    if (!influenceLabel) delete next.influence.label;
    else next.influence.label = influenceLabel;
    if (influence !== (base?.influence?.percent ?? null) && ["generated-estimate", "native-fallback-estimate"].includes(next.influence.basis)) next.influence.basis = "authored";
  }
  return next;
};

export const applyPoliticalEditorStateToWorld = (world, polityKey, editor) => {
  if (!world || typeof world !== "object") throw new Error("World state is required.");
  const key = clean(polityKey);
  if (!key) throw new Error("Political World edit requires a polity key.");
  politicalEditorComposition(editor, { asRecorded: politicalEditorStateFromWorld(world, key) });

  const existingActor = getPoliticalProfile(world, key);
  const existingKey = getPoliticalProfileKey(world, key) || key;
  const existing = clone(existingActor) || { polityKey: key, government: {}, parties: [], powerBlocs: [] };
  const existingParties = new Map((Array.isArray(existing.parties) ? existing.parties : []).map((party) => [clean(party?.id), party]));
  const existingBlocs = new Map((Array.isArray(existing.powerBlocs) ? existing.powerBlocs : []).map((bloc) => [clean(bloc?.id), bloc]));

  // Keep the draft with its normalized party while filtering blank rows.
  // Filtering first and then indexing editor.parties assigns coalition/ruling
  // flags to the wrong party whenever an earlier empty row is discarded.
  const partyRows = (Array.isArray(editor?.parties) ? editor.parties : [])
    .map((draft) => ({ draft, party: applyPartyEditor(draft, existingParties.get(clean(draft?._sourceId || draft?.id))) }))
    .filter(({ party }) => clean(party?.name));
  const parties = partyRows.map(({ party }) => party);
  const powerBlocs = (Array.isArray(editor?.powerBlocs) ? editor.powerBlocs : [])
    .map((draft) => applyBlocEditor(draft, existingBlocs.get(clean(draft?._sourceId || draft?.id))))
    .filter((bloc) => clean(bloc?.name));

  const rulingPartyIds = partyRows
    .filter(({ draft }) => draft?.ruling === true)
    .map(({ party }) => clean(party.id))
    .filter(Boolean);
  const coalitionPartyIds = partyRows
    .filter(({ draft }) => draft?.coalition === true && draft?.ruling !== true)
    .map(({ party }) => clean(party.id))
    .filter(Boolean);

  const government = clone(existing.government) || {};
  replaceText(government, "form", editor?.governmentForm);
  replaceText(government, "ideology", editor?.governmentIdeology);
  replaceText(government, "status", editor?.governmentStatus);
  replaceText(government, "coalitionName", editor?.coalitionName);
  if (Object.prototype.hasOwnProperty.call(editor || {}, "legislature")) replaceText(government, "legislature", editor.legislature);
  const oldTypedSchedule = government.nextElection && typeof government.nextElection === "object" ? government.nextElection : null;
  if (Object.hasOwn(editor || {}, "nextElectionSchedule") && !samePoliticalAuthoringValue(editor.nextElectionSchedule, oldTypedSchedule)) {
    if (editor.nextElectionSchedule !== null) {
      const schedule = normalizeElectionSchedule(editor.nextElectionSchedule);
      if (!schedule || typeof schedule !== "object") throw new Error("Election schedule requires a valid date window or a reason for its status.");
      government.nextElection = schedule;
    } else replaceText(government, "nextElection", editor.nextElection);
    delete government.nextElectionKind;
  } else if (Object.prototype.hasOwnProperty.call(editor || {}, "nextElection") && clean(editor.nextElection) !== electionScheduleLabel(government.nextElection)) {
    replaceText(government, "nextElection", editor.nextElection);
    delete government.nextElectionKind;
  }
  if (Object.prototype.hasOwnProperty.call(editor || {}, "legislatureSeats")) {
    const seats = optionalSeatCount(editor.legislatureSeats, "Legislature seats");
    if (seats === null || seats === 0) delete government.legislatureSeats;
    else government.legislatureSeats = seats;
  }
  for (const [key,label] of [["legislatureVacancies","Vacant seats"],["legislatureIndependentSeats","Independent seats not represented by parties"]]) {
    if (!Object.hasOwn(editor || {}, key)) continue;
    const count = optionalSeatCount(editor[key], label);
    if (count === null) delete government[key]; else government[key] = count;
  }
  const hos = preserveOfficeholder(existing?.government?.headOfState, editor?.headOfState);
  const hog = preserveOfficeholder(existing?.government?.headOfGovernment, editor?.headOfGovernment);
  if (hos) government.headOfState = hos; else delete government.headOfState;
  if (hog) government.headOfGovernment = hog; else delete government.headOfGovernment;
  const approval = optionalNumber(editor?.approval);
  const stability = optionalNumber(editor?.politicalStability);
  if (approval == null) delete government.approval; else government.approval = approval;
  if (stability == null) delete government.stability; else government.stability = stability;
  // Keep the original order of cabinet references and unresolved legacy
  // names when neither membership nor party identity has changed.
  const previous = normalizePoliticalGovernment(existing.government, [...existingParties.values()]);
  const sameRoster = parties.length === existingParties.size &&
    parties.every(party=>existingParties.get(party.id)?.name === party.name);
  const unchanged = (prior, ids) => sameRoster && prior.length === ids.length && prior.every(id=>ids.includes(id));
  const keepRuling = unchanged(previous.rulingPartyIds, rulingPartyIds);
  const keepCoalition = unchanged(previous.coalitionPartyIds, coalitionPartyIds);
  government.rulingPartyIds = keepRuling ? previous.rulingPartyIds : rulingPartyIds;
  government.coalitionPartyIds = keepCoalition ? previous.coalitionPartyIds : coalitionPartyIds;
  if (!keepRuling) {
    delete government.rulingParties;
    delete government.rulingParty;
  }
  if (!keepCoalition) delete government.coalition;

  const politicalSystem = clone(existing.politicalSystem) || {};
  replaceText(politicalSystem, "type", editor?.politicalSystemType);
  replaceText(politicalSystem, "representation", editor?.politicalRepresentation);
  replaceText(politicalSystem, "regimeCharacter", editor?.regimeCharacter);
  replaceText(politicalSystem, "label", editor?.politicalSystemLabel);
  replaceText(politicalSystem, "notes", editor?.politicalSystemNotes);

  const draftActor = {
    ...existing,
    polityKey: existing.polityKey || key,
    government,
    politicalSystem,
    parties,
    powerBlocs,
  };
  if (Object.hasOwn(editor ?? {}, "politicalArtwork")) {
    const art = normalizeArtwork(editor.politicalArtwork);
    if (art) draftActor.politicalArtwork = art;
    else delete draftActor.politicalArtwork;
  }
  // The standard panel and the full scenario designer share this transaction.
  // Leave previously stored rule extensions alone on unrelated legacy edits.
  const baseline = politicalActorToEditorState(existingActor);
  for (const field of ["officeSchedule","officeRules","officePeople","officePersonIds","officeDefinitions","autonomyRules"]) {
    if (!Object.hasOwn(editor ?? {},field) || samePoliticalAuthoringValue(editor[field],baseline[field])) continue;
    const value = editor[field];
    const error = officeDraftError(field,value,editor);
    if (error) throw new Error(error);
    if (value == null || !Object.keys(value).length) delete government[field];
    else government[field] = clone(value);
  }
  // A changed identity or role must not orphan a previously valid scheduled
  // fact. Legacy country-editor drafts intentionally omit the schedule.
  if (Object.hasOwn(editor ?? {},"officeSchedule") && editor.officeSchedule?.length &&
    samePoliticalAuthoringValue(editor.officeSchedule,baseline.officeSchedule)) {
    const error = officeDraftError("officeSchedule",editor.officeSchedule,editor);
    if (error && !officeDraftError("officeSchedule",baseline.officeSchedule,baseline)) throw new Error(error);
  }
  let changed = false;
  for (const field of ["constitution", "electionRules", "confidenceRules", "electionCalendar", "electionSettings"]) {
    if (!Object.hasOwn(editor ?? {}, field) || samePoliticalAuthoringValue(editor[field], baseline[field])) continue;
    changed = true;
    const value = field === "electionSettings"
      ? mergeElectionOptions(clone(editor[field]),existing.government?.electionSettings) : clone(editor[field]);
    if (value == null || ["electionCalendar","electionSettings"].includes(field) && Array.isArray(value) && !value.length) delete government[field];
    else government[field] = value;
  }
  const dependencies = ["nextElection", "nextElectionSchedule", "legislatureSeats", "legislatureVacancies", "legislatureIndependentSeats", "politicalSystemType", "headOfState", "headOfGovernment", "parties", "powerBlocs"];
  if (changed || dependencies.some(field => Object.hasOwn(editor ?? {}, field)
    && !samePoliticalAuthoringValue(editor[field], baseline[field]))) {
    const error = politicalRulesError(draftActor);
    if (error && (changed || error !== politicalRulesError(existing))) throw new Error(error);
  }
  const politicalLeader = preserveOfficeholder(existing?.leader, editor?.politicalLeader);
  if (politicalLeader) draftActor.leader = politicalLeader; else delete draftActor.leader;
  replaceList(draftActor, "goals", editor?.goalsText);
  replaceList(draftActor, "fears", editor?.fearsText);
  replaceList(draftActor, "ambitions", editor?.ambitionsText);
  replaceList(draftActor, "domesticPressures", editor?.domesticPressuresText);

  // The friendly trait controls expose the entire canonical registry. Raw JSON
  // remains available for legacy/extension traits, but canonical keys are owned
  // by the explicit controls so "unset" stays distinct from numeric zero.
  const rawTraits = parseObjectJson(editor?.traitsJson, "Traits JSON");
  const extensionTraits = {};
  for (const [rawKey, rawValue] of Object.entries(rawTraits)) {
    if (!canonicalPoliticalTraitKey(rawKey)) extensionTraits[rawKey] = rawValue;
  }
  const traits = { ...extensionTraits };
  for (const definition of POLITICAL_TRAIT_REGISTRY) {
    const raw = editor?.traitValues?.[definition.key];
    if (raw === "" || raw === null || raw === undefined) continue;
    const value = normalizePoliticalTraitValue(raw);
    if (value == null) throw new Error(`${definition.label} must be a number from 0 to 100.`);
    traits[definition.key] = value;
  }
  if (Object.keys(traits).length) draftActor.traits = traits;
  else delete draftActor.traits;

  const perceptions = parseObjectJson(editor?.perceptionsJson, "Perceptions JSON");
  if (Object.keys(perceptions).length) draftActor.perceptions = perceptions;
  else delete draftActor.perceptions;

  const normalized = reconcilePoliticalAuthoringProvenance(normalizePoliticalActorRecord(existingActor, existingKey), normalizePoliticalActorRecord(draftActor, existingKey));
  const actors = normalizePoliticalActors(world.politicalActors);
  actors.byPolity[existingKey] = normalized;
  world.politicalActors = actors;
  return normalized;
};


export const politicalDebugSnapshotFromWorld = (world, polityKey) => {
  const actor = getPoliticalProfile(world, polityKey);
  if (!actor) return {
    polityKey: clean(polityKey),
    actor: null,
    traitCatalog: politicalTraitCatalogForActor(null),
    decisionAuthority: null,
    storedDisposition: null,
    derivedDisposition: null,
  };
  const copy = clone(actor);
  if (copy.government) delete copy.government.officeSchedule;
  return {
    polityKey: clean(polityKey),
    actor: copy,
    traitCatalog: politicalTraitCatalogForActor(actor),
    decisionAuthority: derivePoliticalDecisionAuthority(actor),
    storedDisposition: clone(actor.behavioralDisposition || null),
    derivedDisposition: derivePoliticalDispositionForActor(actor, { polityKey }),
  };
};
