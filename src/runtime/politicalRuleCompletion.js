/*! erafield - missing-only scenario rules. AGPL-3.0-or-later. */
import { politicalRulesError, POLITICAL_TEMPLATES } from "./politicalConstitution.js";
import { electionObligationOf } from "./electionSchedule.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { isParliamentarySystem } from "./politicalActors.js";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value,key) => Object.hasOwn(value ?? {},key);
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const officeKind = {headOfState:"head-of-state",headOfGovernment:"head-of-government"};
const formulas = {
  pr:["method","thresholdPercent"], mixed:["method","thresholdPercent","districtCount","mixedMode"],
  fptp:["districtCount"], "district-runoff":["districtCount"], indirect:["method","electorCount"],
  plurality:[], runoff:[],
};

// Neither a reviewed JSON patch nor a generated constitution may smuggle
// in flags, nominations, an election result, or a new calendar.
export const generatedRuleFields = {
  constitution:["office","legislature","succession","authoritySources","institutions","appointingActorId"],
  electionRules:["system","method","thresholdPercent","districtCount","mixedMode","electorCount"],
  confidenceRules:["method","quorum"],
};

export function generatedRuleError(patch,actor) {
  let proposed = false;
  for (const [field,allowed] of Object.entries(generatedRuleFields)) {
    if (!own(patch,field)) continue;
    proposed = true;
    const value = patch[field];
    if (!record(value) || !Object.keys(value).length ||
        Object.keys(value).some(key => !allowed.includes(key) || value[key] == null))
      return "Unsupported political rule field in " + field;
    if (field === "electionRules") {
      const system = actor.government.electionRules?.system;
      if (!own(formulas,system) || Object.keys(value).some(key => key !== "system" && !formulas[system].includes(key)))
        return "Voting rules conflict with the selected system.";
    }
  }
  if (!proposed) return "";
  const g = actor.government;
  if (own(patch,"electionRules") && !electionObligationOf(g)) return "Specify a scheduled election before generating voting rules.";
  if (g.constitution?.legislature === "none" && (g.legislatureSeats > 0 || text(g.legislature)))
    return "An existing legislative chamber cannot be removed by generation.";
  return politicalRulesError(actor);
}

const current = (row,date) => row && isCanonicalGameDate(row.latestDate) &&
  compareGameDates(row.latestDate,date) >= 0;
const executive = ["indirect","runoff","plurality"];

// Work against the raw saved record. A missing property is writable. Even
// empty arrays, zero, false, null and explicit unknowns belong to the author.
// Never classify a country from its name, a translated office or a date alone.
function completeActor(actor,date,estimates) {
  const g = actor?.government;
  if (!record(g) || (own(g,"constitution") && !record(g.constitution))) return null;
  const law = g.constitution ?? {};
  const type = actor.politicalSystem?.type;
  const electoral = actor.politicalSystem?.representation === "electoral";
  const parliamentary = isParliamentarySystem(actor.politicalSystem);
  const monarchy = ["constitutional_monarchy","absolute_monarchy"].includes(type);
  const presidential = ["presidential_republic","semi_presidential_republic"].includes(type);
  const template = POLITICAL_TEMPLATES.find(row => row.template === law.template && row.type === type)?.constitution;
  const seats = Number.isSafeInteger(g.legislatureSeats) && g.legislatureSeats > 0;
  const chamber = seats || Boolean(text(g.legislature));
  const primary = electionObligationOf(g);
  const windows = [primary,...list(g.electionCalendar)].filter(row => current(row,date) &&
    (row.scope ?? "national") === "national" && (!row.status || row.status === "scheduled"));
  const ballot = kind => windows.some(row => row.kind === kind);
  const paths = [];
  let next = g;
  function put(section,key,value) {
    if (value === undefined || (own(next,section) && !record(next[section])) || own(next[section],key)) return;
    next = {...next,[section]:{...next[section],[key]:value}};
    paths.push(section+"."+key);
  }
  const elected = ballot("legislative") || (electoral && seats && list(actor.parties).some(p => p?.seats > 0));
  const office = law.office ?? (ballot("head-of-government") && !ballot("head-of-state") && !monarchy
    ? "headOfGovernment" : "headOfState");
  const executiveVote = ballot(officeKind[office]);
  const crown = monarchy && office === "headOfState";
  const legislature = elected ? "elected" : template?.legislature === "none" && chamber
    ? undefined : template?.legislature ?? (estimates && electoral && chamber ? "elected" : undefined);
  const succession = executiveVote ? "election" : crown ? "hereditary"
    : template?.succession === "election" || (estimates && presidential && electoral && office === "headOfState")
      ? "election" : undefined;
  if (legislature || succession || law.template || (own(g,"constitution") && (chamber || law.legislature || law.succession))) {
    put("constitution","office",office);
    put("constitution","legislature",legislature ?? "unknown");
    put("constitution","succession",succession ?? "unknown");
    const name = text(g.legislature);
    put("constitution","institutions",next.constitution.legislature !== "none" && name && name.length <= 120
      ? [name] : template?.institutions?.slice() ?? []);
    put("constitution","authoritySources",template?.authoritySources?.slice() ?? []);
  }

  // Simulation defaults are opt-in. No new election or date, no invented
  // district map, ruler, appointing body, quorum, threshold barrier or heir.
  const hasElection = current(primary,date);
  let kind = primary?.kind;
  const knownFormula = ["pr","mixed","fptp","district-runoff"].includes(g.electionRules?.system);
  if (hasElection && typeof g.nextElection === "string" && !own(g,"nextElectionKind") &&
      !own(g,"electionSettings") && !own(g,"electionCalendar") && (knownFormula ||
        (estimates && electoral && parliamentary && elected && !executive.includes(g.electionRules?.system))) &&
      next.constitution?.legislature === "elected") {
    kind = "legislative";
    next = {...next,nextElectionKind:kind};
    paths.push("nextElectionKind");
  }
  if (estimates && parliamentary && electoral && seats && next.constitution?.legislature === "elected")
    put("confidenceRules","method","absolute");
  if (estimates && hasElection && electoral) {
    const rules = g.electionRules;
    if (kind === "legislative" && next.constitution?.legislature === "elected" && seats) {
      if (!own(rules,"districtCount") && !own(rules,"mixedMode") && !own(rules,"electorCount"))
        put("electionRules","system","pr");
      if (["pr","mixed"].includes(next.electionRules?.system)) {
        put("electionRules","method","largest-remainder");
        put("electionRules","thresholdPercent",0);
      }
    } else if (["head-of-state","head-of-government"].includes(kind) && !Object.keys(rules ?? {}).length) {
      put("electionRules","system","plurality");
    }
  }
  if (!paths.length) return null;
  const candidate = {...actor,government:next};
  if (politicalRulesError(candidate)) return {conflict:true};
  return {candidate,paths};
}

export function completePoliticalRules(politicalActors,scenarioDate,{estimates=false,keys}={}) {
  const byPolity = politicalActors?.byPolity;
  const result = {politicalActors,changes:[],conflicts:[]};
  if (!record(byPolity) || !isCanonicalGameDate(scenarioDate)) return result;
  const updates = [];
  for (const key of new Set(keys ?? Object.keys(byPolity))) {
    if (!own(byPolity,key)) continue;
    const proposal = completeActor(byPolity[key],scenarioDate,estimates === true);
    if (!proposal) continue;
    if (proposal.conflict) { result.conflicts.push(key); continue; }
    updates.push([key,proposal.candidate]);
    result.changes.push({key,paths:proposal.paths});
  }
  if (updates.length) result.politicalActors = {...politicalActors,byPolity:{...byPolity,...Object.fromEntries(updates)}};
  return result;
}

// Applying a checkpoint must not silently opt unchanged legacy profiles
// into an upgrade. Only actors created or enriched by this run participate.
export function completeGeneratedRules(before,after,scenarioDate,policy,selection) {
  const keys = (selection ?? Object.keys(after?.byPolity || {})).filter(key =>
    JSON.stringify(before?.byPolity?.[key]) !== JSON.stringify(after?.byPolity?.[key]));
  return completePoliticalRules(after,scenarioDate,{keys,estimates:policy === "simulation"}).politicalActors;
}
