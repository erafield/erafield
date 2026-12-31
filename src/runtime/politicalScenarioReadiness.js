/*! erafield - non-destructive scenario preparation, AGPL-3.0-or-later. */
import { normalizePoliticalActorRecord } from "./politicalActors.js";
import { accountabilityRoster, DEFAULT_ACCOUNTABILITY } from "./politicalAccountability.js";

// Opt-in authoring transform. Only patch existing, stable IDs on the original
// data. Normalization is used for eligibility, never to rewrite the world.
export function preparePoliticalScenario(world, date) {
  const byPolity = {...world?.politicalActors?.byPolity};
  let profiles = 0, parties = 0;
  for (const [key,raw] of Object.entries(byPolity)) {
    if (!Array.isArray(raw?.parties)) continue;
    const actor = normalizePoliticalActorRecord(raw,key);
    if (!actor || actor.parties.length !== raw.parties.length) continue;
    const roster = accountabilityRoster(actor,date);
    const ids = new Set(roster.map(row=>row.id));
    if (!ids.size || raw.parties.some((p,i)=>!p?.id || p.id !== actor.parties[i].id)) continue;
    const before = parties;
    const next = raw.parties.map(p=>{
      if (!ids.has(p.id) || p.politicalResponse != null || p.responseProfile != null) return p;
      parties++;
      return {...p,politicalResponse:{accountability:DEFAULT_ACCOUNTABILITY}};
    });
    if (before===parties) continue;
    profiles++;
    byPolity[key] = {...raw,parties:next};
  }
  return {profiles,parties,world:profiles ? {...world,politicalActors:{...world.politicalActors,byPolity}} : world};
}
