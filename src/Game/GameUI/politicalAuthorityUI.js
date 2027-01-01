/*! erafield - World Designer and political dossier projections. AGPL-3.0-or-later. */
import { validateSuccessionRule } from "../../runtime/politicalSuccession.js";
import { politicalAutonomyRulesError } from "../../runtime/politicalAutonomy.js";
import { politicalOfficePersonId, validKey } from "../../runtime/politicalAuthority.js";
import { isCanonicalGameDate } from "../../runtime/gameDates.js";
import { uiString } from "../../runtime/translator.js";

export const ruleChoices = {
  triggers:{
    "":"Choose a trigger", death:"Death", resignation:"Resignation", abdication:"Abdication",
    deposition:"Deposition", incapacity:"Incapacity", detention:"Detention",
    expiry:"End of term", appointment:"Appointment", delegation:"Delegation",
  },
  facts:{ "":"Choose a fact", death:"Death", detention:"Detention", incapacity:"Incapacity", recovery:"Recovery",
    release:"Release from custody", resignation:"Resignation", abdication:"Abdication", deposition:"Deposition" },
  modes:{
    "":"Choose an outcome", automatic:"Permanent succession", acting:"Acting authority", regent:"Regency",
    election:"Election", council:"Council decision", vacant:"Leave vacant", retain:"Retain the incumbent",
  },
  deadlines:{
    "":"Unspecified", none:"No automatic vote", withdrawal:"A partner withdraws",
    minority:"Government loses its majority", motion:"A motion is introduced",
  },
  loss:{ "":"Unspecified", review:"Review the outcome", caretaker:"Caretaker government" },
  independence:{ "":"Unspecified", abstain:"Abstain", absent:"Absent", review:"Review each vote" },
  powers:{ speech:"Public statements", diplomacy:"Diplomacy", orders:"Orders", appointment:"Appointments",
    command:"Military command", vote:"Voting", bargain:"Negotiations" },
};

export function officeSlotLabels(draft) {
  const labels = new Map([
    ["headOfState",uiString("Head of state")],
    ["headOfGovernment",uiString("Head of government")],
  ]);
  for (const [prefix,groups] of [["party",draft.parties],["bloc",draft.powerBlocs]]) {
    for (const row of groups || []) if (row?.id && row.name && !row.residual) {
      labels.set(prefix + ":" + row.id,uiString("Leader of {{group}}",{group:row.name}));
    }
  }
  return labels;
}

export function newOfficeRule() {
  return { id:"office-" + globalThis.crypto.randomUUID(), slot:"headOfState", trigger:"", mode:"", source:"authored" };
}

export function officePowers(slot,definitions) {
  const values = definitions?.[slot]?.powers;
  if (Array.isArray(values)) return values.filter(power=>Object.hasOwn(ruleChoices.powers,power));
  return String(slot).includes(":") ? ["speech","vote","bargain"] :
    ["speech","diplomacy","orders","appointment","command","vote"];
}

export function officeRuleError(rules,definitions) {
  if (rules == null) return "";
  if (!Array.isArray(rules)) return "Office rules must be a list.";
  const ids = new Set();
  for (const rule of rules) {
    const error = validateSuccessionRule(rule);
    if (error) return error;
    if (!validKey(rule.slot)) return "Choose an office for this rule.";
    if (rule.powers?.some(power=>!officePowers(rule.slot,definitions).includes(power)))
      return "The rule names a power outside this office.";
    if (rule.chain?.some(node=>node.slot===rule.slot)) return "An office cannot succeed itself.";
    if (ids.has(rule.id)) return "Office rules must have distinct identifiers.";
    ids.add(rule.id);
  }
  return "";
}

// Changing the arrangement must not carry a previous mode's delegation or vote forward.
export function amendRule(rule, patch) {
  const next = { ...rule,...patch };
  if (patch.mode != null && patch.mode !== rule.mode) {
    if (!["acting","regent"].includes(next.mode)) {
      delete next.durationDays;
      delete next.reviewDays;
      delete next.powers;
    }
    if (!["automatic","acting","regent"].includes(next.mode)) {
      delete next.chain;
      delete next.onExhausted;
      delete next.minAge;
      delete next.maxTerms;
      delete next.excludedIds;
      delete next.incompatibleSlots;
      delete next.requiresConsent;
    }
  }
  if (Object.hasOwn(patch,"mode") || Object.hasOwn(patch,"onExhausted") || Object.hasOwn(patch,"trigger")) {
    if (next.mode !== "council" && next.onExhausted !== "council") {
      if (!["appointment","delegation"].includes(next.trigger)) delete next.authorityId;
      delete next.memberIds;
      delete next.threshold;
      delete next.quorum;
    }
    if (!["acting","regent","election","council"].includes(next.mode) && !["election","council"].includes(next.onExhausted))
      delete next.electionDays;
  }
  for (const [field,value] of Object.entries(patch))
    if (value === undefined || value === "" || Array.isArray(value) && !value.length) delete next[field];
  return next;
}

// Keep immutable IDs out of the editable display names. An explicit link is
// the only way a designer can assign one identity to two unrelated tenures.
export function officeReferences(actor) {
  const identities = {};
  const add = (slot,holder) => {
    const name = typeof holder === "string" ? holder : holder?.name;
    if (name && actor?.polityKey) identities[slot] = {
      name, id:politicalOfficePersonId(actor.polityKey,slot,holder),
    };
  };
  add("headOfState",actor?.government?.headOfState);
  add("headOfGovernment",actor?.government?.headOfGovernment);
  for (const [prefix,groups] of [["party",actor?.parties],["bloc",actor?.powerBlocs]]) {
    for (const row of Array.isArray(groups) ? groups : []) if (row?.id) add(prefix + ":" + row.id,row.leader);
  }
  return identities;
}

export function officeCandidates(draft, slots) {
  const names = new Map([["headOfState",draft.headOfState],["headOfGovernment",draft.headOfGovernment]]);
  for (const [prefix,groups] of [["party",draft.parties],["bloc",draft.powerBlocs]])
    for (const row of groups || []) if (row?.id) names.set(prefix + ":" + row.id,row.leader);
  const people = new Map();
  for (const [slot,label] of slots) {
    const name = names.get(slot);
    const previous = draft._officeReferences?.[slot];
    const id = draft.officePersonIds?.[slot] || (previous?.name===name ? previous?.id : "");
    if (id && name) people.set(id,name + " · " + label);
  }
  for (const person of Array.isArray(draft.officePeople) ? draft.officePeople : [])
    if (person?.id && person.name) people.set(person.id,person.name + " · " + person.id);
  return { names, people };
}

export const scopedFact = kind => ["resignation","abdication","deposition"].includes(kind);
export function officeDraftError(field,value,draft) {
  if (value == null) return "";
  if (field === "officeRules") return officeRuleError(value,draft?.officeDefinitions);
  if (field === "autonomyRules") return politicalAutonomyRulesError(value);
  if (field === "officeSchedule") {
    if (!Array.isArray(value)) return "Scheduled facts must be a list.";
    const ids = new Set();
    const seen = new Set();
    const slots = officeSlotLabels(draft);
    const {people} = officeCandidates(draft,slots);
    const custom = new Set((Array.isArray(draft.officeRules) ? draft.officeRules : []).map(rule=>rule?.slot));
    for (const fact of value) {
      if (!validKey(fact?.id) || ids.has(fact.id) || !fact.kind || !Object.hasOwn(ruleChoices.facts,fact.kind) ||
          Object.keys(fact).some(key=>!["id","date","kind","personId","slot"].includes(key)))
        return "Choose a valid fact with a unique identifier.";
      if (!isCanonicalGameDate(fact.date)) return "Enter the date of the scheduled fact.";
      if (!validKey(fact.personId) || !people.has(fact.personId)) return "Choose a known person for each scheduled fact.";
      if (scopedFact(fact.kind) ? !validKey(fact.slot) || !(slots.has(fact.slot) || custom.has(fact.slot)) : fact.slot != null)
        return "Use an office only for a resignation, abdication or deposition.";
      const fingerprint = JSON.stringify([fact.date,fact.kind,fact.personId,fact.slot]);
      if (seen.has(fingerprint)) return "This fact is already scheduled.";
      ids.add(fact.id);
      seen.add(fingerprint);
    }
  }
  if (field === "officeDefinitions") {
    if (typeof value !== "object" || Array.isArray(value) || Object.entries(value).some(([slot,spec])=>
      !validKey(slot) || !spec || typeof spec !== "object" || Array.isArray(spec) ||
      Object.keys(spec).some(key=>!["collective","powers"].includes(key)) ||
      (Object.hasOwn(spec,"collective") && typeof spec.collective !== "boolean") ||
      (Object.hasOwn(spec,"powers") && (!Array.isArray(spec.powers) ||
        spec.powers.some(power=>!Object.hasOwn(ruleChoices.powers,power))))))
      return "Check office membership and powers.";
  }
  if (field === "officePersonIds") {
    if (typeof value !== "object" || Array.isArray(value) ||
      Object.entries(value).some(([slot,id])=>!validKey(slot) || !validKey(id)))
      return "Every identity link needs an office and a person identifier.";
  }
  if (field === "officePeople") {
    if (!Array.isArray(value)) return "Additional candidates must be a list.";
    const ids = new Set();
    for (const person of value) {
      if (!validKey(person?.id) || !validKey(person?.name)) return "Enter a name and identifier for each candidate.";
      if (ids.has(person.id)) return "Each candidate needs a distinct person identifier.";
      if (person.birthDate != null && !isCanonicalGameDate(person.birthDate)) return "Enter a valid birth date or leave it blank.";
      ids.add(person.id);
    }
  }
  return "";
}
