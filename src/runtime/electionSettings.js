/*! erafield - optional controls bound to one national election. AGPL-3.0-or-later. */
import { candidateBallot } from "./electionBallots.js";
import { electionObligationOf } from "./electionSchedule.js";
import { supplementalElectionWindows } from "./politicalElectionCalendar.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { nameKey } from "../../server/nameKey.js";
import { politicalOfficeholder } from "./politicalIdentity.js";
import { visiblePoliticalObservation } from "./politicalVisibility.js";
import { electionDistrictsError, runoffSizeError } from "./electionDistricts.js";

const list = value => Array.isArray(value) ? value : [];
const token = value => typeof value === "string" && value.trim() && value.length <= 240;
const only = (row, keys) => row && typeof row === "object" && !Array.isArray(row)
  && Object.keys(row).every(key => keys.includes(key));
const count = x => Number.isSafeInteger(x) && x >= 0;

export function nationalElectionWindows(government) {
  const primary = electionObligationOf(government);
  const windows = supplementalElectionWindows(government,"scenario").filter(row => row.scope === "national")
    .map(({polityKey,...window}) => window);
  if (primary) windows.unshift({...primary,scope:"national",primary:true,rules:government.electionRules});
  return windows;
}

// Previous scenarios may store a result alongside valid election rules.
// Neither the editor nor settlement receives that payload. Both treat the
// retired mode as the ordinary dynamic simulation.
export function activeElectionOptions(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  const options = {...entry};
  delete options.reference;
  if (options.mode === "historical" || options.mode === undefined) options.mode = "dynamic";
  return options;
}

export function archivedElectionOptions(entry) {
  return entry && (entry.reference !== undefined || entry.mode === "historical")
    && entry.mode !== "simulated" && entry.districts === undefined && entry.legislatureSeats === undefined
    && token(entry.electionId) && only(entry,["electionId","mode","reference"])
    && [undefined,"historical","dynamic"].includes(entry.mode);
}

export function electionSettingError(actor,row,settings) {
  if (!only(settings,["electionId","mode","legislatureSeats","districts","nominees","runoffDate","openingApproval","unopposedSeats","estimateDistricts","runoffTransfers","useRunoffAllies"]) || !row?.id
      || row.id !== settings.electionId || row.scope !== "national"
      || !["dynamic","simulated"].includes(settings.mode)) return "Choose valid options for an existing national election.";
  const {legislatureSeats,districts} = settings;
  const g = actor.government;
  if (settings.unopposedSeats !== undefined) {
    if (row.kind!=="legislative" || row.rules || settings.mode!=="dynamic" ||
        !only(settings,["electionId","mode","unopposedSeats"]) ||
        !count(settings.unopposedSeats) || !settings.unopposedSeats || settings.unopposedSeats>100000 ||
        settings.unopposedSeats!==g.legislatureSeats || g.legislatureIndependentSeats || g.legislatureVacancies ||
        list(actor.parties).some(p=>p.seats!=null))
      return "An unopposed slate needs one nominee per seat and no party allocation or competing rules.";
    return "";
  }
  if (settings.openingApproval!==undefined && (!Number.isFinite(settings.openingApproval) ||
      settings.openingApproval<0 || settings.openingApproval>100))
    return "Starting approval must be between 0 and 100.";

  if (legislatureSeats !== undefined && (row.kind !== "legislative" || !count(legislatureSeats) || !legislatureSeats || legislatureSeats > 100000)) {
    return "Choose between 1 and 100,000 incoming seats for a legislative election only.";
  }
  const seats = (legislatureSeats ?? g.legislatureSeats) - (g.legislatureIndependentSeats ?? 0) - (g.legislatureVacancies ?? 0);
  if (legislatureSeats !== undefined && (seats <= 0 || g.confidenceRules?.quorum > legislatureSeats)) {
    return "The incoming chamber must have contested seats and accommodate the quorum.";
  }
  // The number of districts must match the law even when the scenario
  // omits district data and leaves the count open.
  const law = row.rules;
  if (row.kind === "legislative" && ["fptp","district-runoff"].includes(law?.system) && law.districtCount != null
      && (!count(law.districtCount) || !law.districtCount || law.districtCount !== seats)) {
    return "Single-member districts must match the seat total.";
  }
  if (row.kind === "legislative" && law?.system === "mixed"
      && (!count(law.districtCount) || !law.districtCount || !(law.districtCount < seats))) {
    return "A mixed election needs a district count below the seat total and an allocation model.";
  }
  const twoRound=row.kind==="legislative" && law?.system==="district-runoff";
  if (twoRound) {
    const ids=new Set(list(actor.parties).map(p=>p.id));
    const error=runoffSizeError(seats,ids.size);
    if(error)return error;
    if(!isCanonicalGameDate(settings.runoffDate) || compareGameDates(settings.runoffDate,row.latestDate)<=0)
      return "Choose a district runoff date after the first round.";
    if(settings.estimateDistricts!==undefined && (settings.estimateDistricts!==true || districts!==undefined))
      return "Use either estimated districts or previous district votes.";
    if(settings.useRunoffAllies!==undefined && typeof settings.useRunoffAllies!=="boolean")
      return "Choose whether to use party ties for district runoffs.";
    if(settings.runoffTransfers!==undefined){
      const seen=new Set();
      if(!Array.isArray(settings.runoffTransfers) || settings.runoffTransfers.length>ids.size)
        return "Choose at most one second preference per party.";
      for(const rule of settings.runoffTransfers){
        if(!only(rule,["from","to","percent"]) || !ids.has(rule.from) || !ids.has(rule.to) ||
          rule.from===rule.to || seen.has(rule.from) || !Number.isInteger(rule.percent) ||
          rule.percent<1 || rule.percent>100)return "Choose distinct parties and a transfer from 1 to 100 percent.";
        seen.add(rule.from);
      }
    }
  } else if(settings.estimateDistricts!==undefined || settings.runoffTransfers!==undefined || settings.useRunoffAllies!==undefined){
    return "Estimated districts and second preferences require a two-round legislative ballot.";
  }
  if (!twoRound && settings.runoffDate !== undefined && (!isCanonicalGameDate(settings.runoffDate)
    || compareGameDates(settings.runoffDate,row.latestDate)<=0 || law?.system!=="runoff"
    || law.finalists != null || !settings.nominees))
    return "A runoff date requires a nominated first round and must follow its closing date.";
  if (settings.nominees !== undefined) {
    const nominees = settings.nominees;
    const parties = list(actor.parties);
    const valid = value => token(value) && value === value.trim() && value.length <= 120;
    const ids = new Set(), names = new Set(), sponsors = new Set();
    if (!["head-of-state","head-of-government"].includes(row.kind) || !["runoff","plurality","indirect"].includes(law?.system)
      || !Array.isArray(nominees) || nominees.length < 2 || nominees.length > 96)
      return "Specify a voting system and at least two nominees for this executive election.";
    const individual=candidateBallot(settings);
    if (individual && (settings.mode!=="dynamic" || !["plurality","runoff"].includes(law.system)))
      return "Candidate estimates require a direct election without random swing.";
    for (const nominee of nominees) {
      if (individual) {
        if (!only(nominee,["id","name","weight"]) || !valid(nominee.id) || !valid(nominee.name) ||
            !Number.isFinite(nominee.weight) || nominee.weight<0 || nominee.weight>100 ||
            ids.has(nominee.id) || names.has(nameKey(nominee.name)) ||
            !politicalOfficeholder(actor,{id:nominee.id,name:nominee.name}) ||
            parties.some(p=>p.id===nominee.id))
          return "Give each candidate a distinct ID, name and relative weight between 0 and 100.";
        names.add(nameKey(nominee.name));
        ids.add(nominee.id);
        continue;
      }
      if (!only(nominee,["partyId","id","name"]) || !valid(nominee.id) || !valid(nominee.partyId) || !valid(nominee.name))
        return "Each nomination needs only a party ID, candidate ID and name.";
      const {id,partyId,name} = nominee;
      const matches = parties.filter(p=>p?.id===partyId);
      const party = matches[0];
      if (matches.length!==1 || party.residual || party.role==="banned" || !visiblePoliticalObservation(party,row.latestDate)
        || names.has(nameKey(name)) || ids.has(id) || sponsors.has(partyId) || !politicalOfficeholder(actor,{id,name}))
        return "Each nominee must identify a distinct person and an eligible sponsoring party.";
      names.add(nameKey(name));
      ids.add(id);
      sponsors.add(partyId);
    }
    if (individual && !nominees.some(person=>person.weight>0))
      return "At least one candidate must have positive support.";
    if (law.finalists != null && (law.system!=="runoff" || !Array.isArray(law.finalists) || law.finalists.length!==2
      || new Set(law.finalists).size!==2 || law.finalists.some(id=>!ids.has(id))))
      return "Finalists must identify two distinct nominees.";
  }
  if (districts === undefined) return "";
  if (row.kind !== "legislative" || !["mixed","fptp","district-runoff"].includes(law?.system)) {
    return "District counts require a district or mixed electoral system.";
  }
  const parties = list(actor.parties);
  if (!parties.length || parties.some(p=>!token(p?.id)) || new Set(parties.map(p=>p.id)).size !== parties.length) {
    return "Assign each participating party a distinct ID.";
  }
  const error = electionDistrictsError(districts,parties.map(p=>p.id),law.system === "mixed" ? law.districtCount : seats);
  if (error) return error;
  if (districts.some(item=>!only(item,["id","results","totalVotes"]) || !token(item.id)
      || item.results.some(result=>!only(result,["partyId","votes"])))) return "Use district IDs, party IDs and vote counts only.";
  return "";
}

// Validate the whole draft on save. A changed schedule never silently moves
// a reform or district data to another office, successor or election date.
export function electionSettingsError(actor) {
  const rows = actor?.government?.electionSettings;
  if (!actor?.government) return "";
  const windows = nationalElectionWindows(actor.government);
  if(windows.some(row=>row.rules?.system==="district-runoff" &&
    !list(rows).some(item=>item?.electionId===row.id && item.runoffDate)))
    return "Choose a district runoff date after the first round.";
  if (rows === undefined) return "";
  if (!Array.isArray(rows) || rows.length>65 || new Set(rows.map(item=>item?.electionId)).size !== rows.length) {
    return "Use one set of options per national election.";
  }
  for (const entry of rows) {
    if (archivedElectionOptions(entry)) continue;
    const settings = activeElectionOptions(entry);
    const matches = windows.filter(row=>row.id === settings?.electionId);
    if (matches.length !== 1) return "An election window changed. Remove the detached settings or restore the original dates and office.";
    const error = electionSettingError(actor,matches[0],settings);
    if (error) return error;
  }
  return "";
}

// During play, closed windows elsewhere in the calendar do not invalidate
// the one being resolved. Never borrow another election’s settings.
export function electionSettingsFor(actor,row) {
  const matches = list(actor?.government?.electionSettings).filter(item=>item?.electionId === row?.id);
  if (matches.length !== 1 || !matches[0]) return null;
  const settings = activeElectionOptions(matches[0]);
  return electionSettingError(actor,row,settings) ? null : settings;
}

// A nomination borrows the party's electoral strength, never its office.
// Project only for this contest. Non-sponsors have no candidate.
export function ballotRoster(parties, settings) {
  if (candidateBallot(settings)) return settings.nominees.map(({id,name})=>({id,leader:{id,name}}));
  if (!settings?.nominees) return parties;
  const nominees = new Map(settings.nominees.map(({partyId,id,name})=>[partyId,{id,name}]));
  return parties.map(p=>({...p,leader:nominees.get(p.id)}));
}
