/*! erafield - detached political response through the eve of a ballot. AGPL-3.0-or-later. */
import { addGameDays, compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { allocateCanonicalTurnEventIds, canonicalTurnEventRound, duplicateEventIds } from "./eventIdentity.js";
import { publicDatedEvent } from "./politicalEventPressure.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";
import { advancePoliticalBackgroundSimulation } from "./politicalBackground.js";
import { buildPoliticalClockPlan } from "./politicalClock.js";
import { politicalPressureDays } from "./politicalStructuralPressure.js";
import { governmentApprovalInvalidated } from "./governmentApproval.js";

const list = rows => Array.isArray(rows) ? rows : [];

// The turn has not yet allocated ids to this segment. Give the public prefix
// temporary canonical ids on a copy, preserving the committed event cursor.
function through(events, from, until, round) {
  const relevant = events.filter(e=>publicDatedEvent(e) && compareGameDates(e.date,from)>=0 &&
    compareGameDates(e.date,until)<=0 &&
    (e.impacts?.politicalPressureSignals?.length || e.impacts?.politicalActorOps?.length));
  const duplicates = new Set(duplicateEventIds(relevant));
  const accepted = [], current = [];
  for (const e of relevant) {
    if (duplicates.has(e.id)) continue;
    if (canonicalTurnEventRound(e) !== null) accepted.push(e);
    else current.push(e);
  }
  return accepted.concat(allocateCanonicalTurnEventIds({existingEvents:accepted,newEvents:current,round}).events);
}

// Forecast one electorate, never a second world commit. Current officeholders,
// campaign readings and laws still come from the dated political preview.
// The structural baseline is shared across ballots. No closing statistics,
// post-ballot consequences or future segment events may enter the worker.
export function electionBackground(background, priorEvents, signal) {
  const {world,fromDate,host,groups,regionCatalog,round} = background || {};
  if (!world?.politicalActors?.byPolity || !isCanonicalGameDate(fromDate)) return null;
  const cache = {};
  return async (at,row,date,events) => {
    const key = row.polityKey, toDate = addGameDays(date,-1);
    const opening = world.politicalActors.byPolity[key];
    const current = at.politicalActors?.byPolity?.[key];
    if (!isCanonicalGameDate(toDate) || compareGameDates(toDate,fromDate)<=0 || row.status==="overdue" ||
        !visible(opening,fromDate) || !visible(opening.government,fromDate) || !visible(current,date) ||
        !visible(current.government,date) || governmentApprovalInvalidated(opening,current)) return at;
    const plan = buildPoliticalClockPlan({clock:world.politicalSimulation,fromDate,toDate,round});
    if (plan.effectiveFromDate !== fromDate || !plan.responseTicks) return at;
    signal?.throwIfAborted?.();
    const days = politicalPressureDays(world,plan,{regionCatalog,groups,cache});
    const projection = {...days,opening:{[key]:days.opening[key] || []}};
    if (days.earlier) projection.earlier = {[key]:days.earlier[key] || []};
    const snapshot = {
      customRegions:true,ownerCodes:[key],polityOverrides:{[key]:world.polityOverrides?.[key]},
      politicalActors:{byPolity:{[key]:opening}},politicalSimulation:world.politicalSimulation,
      projects:world.projects,seatBoards:world.seatBoards,institutions:world.institutions,
      politicalRecords:list(at.politicalRecords).filter(item=>item.polityKey===key && visible(item,toDate)),
    };
    const response = await advancePoliticalBackgroundSimulation({
      world:snapshot,previousWorld:snapshot,fromDate,toDate,round,host,signal,projection,
      events:through([...list(priorEvents),...list(events)],fromDate,toDate,round),
    });
    if (response.skipped) return at;
    const forecast = response.world.politicalActors.byPolity[key];
    if (!Array.isArray(current.parties)) return at;
    const parties = current.parties.map(party=>{
      const before = list(opening.parties).find(p=>p.id===party.id);
      if (!before || !visible(before,fromDate) || !visible(before.support,fromDate) ||
          before.role!==party.role || JSON.stringify(party.support)!==JSON.stringify(before.support)) return party;
      const after = forecast.parties.find(p=>p.id===party.id);
      return after?.support ? {...party,support:after.support} : party;
    });
    const government = current.government;
    const projected = {...current,parties};
    if (Number.isFinite(government.approval) && government.approval===opening.government.approval &&
        government.status===opening.government.status && Number.isFinite(forecast.government.approval))
      projected.government = {...government,approval:forecast.government.approval};
    return {...at,politicalActors:{...at.politicalActors,byPolity:{...at.politicalActors.byPolity,[key]:projected}}};
  };
}
