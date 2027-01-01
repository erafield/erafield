/*! erafield - scenario-defined routes to office. AGPL-3.0-or-later. */
import { POLITICAL_SYSTEM_TYPES, politicalSystemTypeOf, sameOfficeholder } from "./politicalActors.js";
import { politicalOfficeholder } from "./politicalIdentity.js";
import { listBuiltInFlags } from "./countryFlags.js";
import { validateFlagDataUrl } from "../../server/flagValidation.js";
import { electionSettingsError } from "./electionSettings.js";
import { electionObligationOf } from "./electionSchedule.js";

const offices = ["headOfState", "headOfGovernment"];
const text = value => typeof value === "string" ? value.trim() : "";
const record = value => value && typeof value === "object" && !Array.isArray(value);
const list = value => Array.isArray(value) ? value : [];
const positive = value => Number.isSafeInteger(value) && value > 0;
const actors = actor => [...list(actor?.parties), ...list(actor?.powerBlocs)];

// Templates are starting points chosen by the author. Never infer a voting
// formula, an heir, a legal electorate or a calendar from a translated title.
export const POLITICAL_TEMPLATES = [
  ["parliamentary", "Parliamentary democracy", "parliamentary_republic", "electoral", "elected", "unknown", "Parties,Parliament,Electorate", "Parliament,Cabinet"],
  ["presidential", "Presidential republic", "presidential_republic", "electoral", "elected", "election", "Presidency,Legislature,Electorate", "Presidency,Legislature"],
  ["absolute", "Absolute monarchy", "absolute_monarchy", "court_factions", "none", "hereditary", "Crown,Nobility,Military,Clergy", "Crown,Royal court"],
  ["constitutional", "Constitutional monarchy", "constitutional_monarchy", "electoral", "elected", "hereditary", "Crown,Parliament,Government", "Crown,Parliament,Cabinet"],
  ["feudal", "Feudal realm", "other", "court_factions", "appointed", "hereditary", "Vassals,Estates,Dynasties", "Court,Estates"],
  ["military", "Military dictatorship", "military_regime", "military_factions", "none", "council", "Officers,Security services", "Military council"],
  ["party", "One-party state", "one_party_state", "party_state", "unknown", "appointment", "Party factions,Bureaucracy,Military", "Central committee"],
  ["tribal", "Tribal confederation", "other", "elite_factions", "none", "council", "Chiefs,Clans,Councils", "Council of chiefs"],
  ["theocracy", "Theocracy", "theocracy", "elite_factions", "unknown", "council", "Religious authorities,Clergy", "Religious council"],
  ["revolution", "Revolutionary government", "revolutionary_government", "revolutionary_factions", "unknown", "appointment", "Revolutionary factions,Army,Popular movements", "Revolutionary council"],
].map(([template, label, type, representation, legislature, succession, sources, institutions]) => ({
  template, label, type, representation,
  constitution: { template, legislature, succession, office: "headOfState", authoritySources: sources.split(","), institutions: institutions.split(",") },
}));

export function politicalConstitution(actor) {
  const saved = actor?.government?.constitution;
  if (record(saved)) return saved;
  const type = politicalSystemTypeOf(actor?.politicalSystem);
  const monarchy = ["constitutional_monarchy", "absolute_monarchy"].includes(type);
  return { office: "headOfState", succession: monarchy ? "hereditary" : "unknown",
    legislature: "unknown", authoritySources: [], institutions: [] };
}

export function electionAuthorityError(actor, kind, scope = "national") {
  if (scope !== "national") return "";
  const law = politicalConstitution(actor);
  if (kind === "legislative") return ["appointed", "none"].includes(law.legislature)
    ? "This legislature is not elected." : "";
  const office = kind === "head-of-state" ? "headOfState" : kind === "head-of-government" ? "headOfGovernment" : "";
  if (office && law.office === office && !["election", "unknown"].includes(law.succession)) {
    return "This office passes by succession rather than a national ballot.";
  }
  return "";
}

export function successionError(actor, proposal) {
  const law = politicalConstitution(actor);
  if (law.office !== proposal.office) return "The succession rule governs another office.";
  const route = { hereditary: "accession", designation: "designation", council: "council", appointment: "appointment" }[law.succession];
  if (!route || proposal.act !== route) return "The proposed succession conflicts with the established route to office.";
  const holder = politicalOfficeholder(actor, proposal.leader);
  if (!holder || sameOfficeholder(holder, actor.government[law.office])) return "Identify a distinct successor.";
  if (route === "designation" || route === "accession") {
    if (law.heir && (!sameOfficeholder(law.heir, holder) || text(law.heir.id) && text(proposal.leader?.id) !== law.heir.id)) return "The established successor does not match.";
    if (route === "designation" && !law.heir) return "No successor has been designated.";
    if (!law.heir && actor.government.constitution && proposal.successful !== true) return "Confirm the hereditary accession.";
  } else {
    const id = law.appointingActorId;
    if (!id || id !== proposal.authorityId || actors(actor).filter(row => row.id === id && !row.residual).length !== 1
      || proposal.successful !== true) return "The competent authority must approve this succession.";
  }
  return "";
}

// Stock rules keep their original code. The flag editor supplies a portable
// PNG for Community artwork, uploads and designs. Never follow a saved URL.
const stockFlags = listBuiltInFlags();
export function politicalFlagUrl(rule) {
  if (!record(rule) || !POLITICAL_SYSTEM_TYPES.includes(rule.systemType)) return null;
  if (rule.code != null) {
    return rule.dataUrl == null ? stockFlags.find(flag => flag.code === rule.code)?.imageUrl ?? null : null;
  }
  const { dataUrl } = rule;
  const prefix = "data:image/png;base64,";
  // A PNG starts with the signature and its 13-byte IHDR chunk.
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(prefix + "iVBORw0KGgoAAAANSUhEU")
    || dataUrl.length < prefix.length + 44 || (dataUrl.length - prefix.length) % 4 !== 0) return null;
  try { validateFlagDataUrl(dataUrl); } catch { return null; }
  return dataUrl;
}

export function politicalFlagRule(systemType, imageUrl) {
  const stock = stockFlags.find(flag => flag.imageUrl === imageUrl);
  const rule = stock ? { systemType, code:stock.code } : { systemType, dataUrl:imageUrl };
  return politicalFlagUrl(rule) ? rule : null;
}

function validateConstitution(actor, law) {
  if (!record(law) || !offices.includes(law.office)
    || !["hereditary", "election", "appointment", "council", "designation", "unknown"].includes(law.succession)
    || !["unknown", "none", "appointed", "elected"].includes(law.legislature)) return "Choose a legislature, office and succession rule.";
  if (law.flagRule != null && !politicalFlagUrl(law.flagRule)) return "Choose a political system and a flag.";
  for (const field of ["authoritySources", "institutions"]) {
    if (!Array.isArray(law[field]) || law[field].length > 32 || law[field].some(value => !text(value) || value.length > 120)) {
      return "Enter up to 32 short names per list.";
    }
  }
  if (["appointment", "council"].includes(law.succession)) {
    if (!text(law.appointingActorId) || actors(actor).filter(row => row.id === law.appointingActorId && !row.residual).length !== 1) {
      return "Select a unique appointing party or power bloc.";
    }
  } else if (law.appointingActorId) return "This succession rule does not use an appointing body.";
  if (law.succession === "designation" && !law.heir) return "Name the designated successor.";
  if (law.heir && (!["designation","hereditary"].includes(law.succession) || !politicalOfficeholder(actor, law.heir)
    || sameOfficeholder(law.heir, actor.government[law.office]))) return "Choose a valid successor distinct from the current holder.";
  return "";
}

function ruleError(rules, kind, seats) {
  if (rules == null) return "";
  if (!record(rules)) return "Invalid electoral rules.";
  if (kind === "legislative") {
    if (!["mixed", "pr", "fptp", "district-runoff"].includes(rules.system)) return "Choose a legislative voting system.";
    if (!["fptp","district-runoff"].includes(rules.system) && (!["largest-remainder", "dhondt", "sainte-lague"].includes(rules.method)
      || !Number.isFinite(rules.thresholdPercent) || rules.thresholdPercent < 0 || rules.thresholdPercent > 100
      || Math.round(rules.thresholdPercent * 100) / 100 !== rules.thresholdPercent)) return "Select an allocation method and a threshold from 0 to 100.";
    if (rules.system === "mixed" && (!positive(rules.districtCount) || seats && rules.districtCount >= seats
      || !["parallel", "compensatory"].includes(rules.mixedMode))) return "A mixed election needs a district count below the seat total and an allocation model.";
    if (["fptp","district-runoff"].includes(rules.system) && rules.districtCount != null && (!positive(rules.districtCount)
      || seats && rules.districtCount !== seats)) return "Single-member districts must match the seat total.";
  } else {
    if (!["head-of-state", "head-of-government"].includes(kind)
      || !["indirect", "plurality", "runoff"].includes(rules.system)) return "Choose an executive office and voting system.";
    if (rules.system === "indirect" && (!positive(rules.electorCount) || !["majority", "plurality"].includes(rules.method))) {
      return "Specify the number of electors and their decision rule.";
    }
  }
  return "";
}

// The editor validates the final aggregate, including cross-field conflicts.
// Existing saves are not silently reclassified when opened.
export function politicalRulesError(actor) {
  const g = actor.government;
  if (g.constitution != null) {
    const error = validateConstitution(actor, g.constitution);
    if (error) return error;
  }
  const chamber = politicalConstitution(actor).legislature;
  if (g.confidenceRules != null) {
    const { method, quorum } = g.confidenceRules;
    if (chamber === "none" || !["absolute", "simple"].includes(method)
      || quorum != null && (!positive(quorum) || g.legislatureSeats && quorum > g.legislatureSeats)) return "Check the chamber, confidence rule and quorum.";
  }
  const settingsError = electionSettingsError(actor);
  if (settingsError) return settingsError;
  // Voting rules apply to the elected seats of the next legislature. The
  // current confidence quorum above still applies to the outgoing chamber.
  const contestedSeats = id => {
    const capacity = g.electionSettings?.find(row=>row.electionId === id)?.legislatureSeats ?? g.legislatureSeats;
    return capacity && capacity - (g.legislatureVacancies ?? 0) - (g.legislatureIndependentSeats ?? 0);
  };
  const primary = electionObligationOf(g);
  const seen = new Set();
  if (primary) {
    const error = electionAuthorityError(actor, primary.kind) || ruleError(g.electionRules, primary.kind, contestedSeats(primary.id));
    if (error) return error;
    seen.add(primary.id);
  } else if (g.electionRules) {
    const kind = g.nextElection?.kind ?? g.nextElectionKind;
    const error = ruleError(g.electionRules, kind, g.legislatureSeats) || electionAuthorityError(actor, kind);
    if (error) return error;
  }
  if (g.electionCalendar == null) return "";
  if (!Array.isArray(g.electionCalendar) || g.electionCalendar.length > 64) return "Use up to 64 additional contests.";
  for (const row of g.electionCalendar) {
    const scope = row?.scope ?? "national";
    const key = text(row?.contestId);
    if (!record(row) || !["national", "local", "regional"].includes(scope)
      || !["legislative", "head-of-government", "head-of-state"].includes(row.kind)
      || row.status !== undefined && row.status !== "scheduled"
      || row.contestId !== undefined && (!key || key.length > 120)
      || scope !== "national" && !key) return "Specify the office, scope and a local contest name.";
    const election = electionObligationOf({ nextElection: { status: "scheduled", kind: row.kind,
      earliestDate: row.earliestDate, latestDate: row.latestDate } });
    if (!election) return "Each contest needs an ordered pair of valid dates.";
    const id = election.id + (scope === "national" && !key ? "" : ":" + JSON.stringify([scope,key]));
    if (seen.has(id) || row.id !== undefined && row.id !== id) return "Each election window needs a distinct contest identity.";
    seen.add(id);
    const error = electionAuthorityError(actor, row.kind, scope) || ruleError(row.rules, row.kind, scope === "national" ? contestedSeats(id) : null);
    if (error) return error;
  }
  return "";
}
