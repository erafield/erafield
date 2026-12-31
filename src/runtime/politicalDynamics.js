/*! erafield - public political objectives and dated actor pressure. AGPL-3.0-or-later. */
import {visiblePoliticalObservation as publicAt} from "./politicalVisibility.js";
import { validateEventPressure } from "./politicalEventPressure.js";
import { compareGameDates, isCanonicalGameDate, diffGameDays } from "./gameDates.js";

const rows = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const actors = profile => [...rows(profile?.parties), ...rows(profile?.powerBlocs)];
const subject = row => JSON.stringify([row.polityKey,row.result.actorId,row.result.issue,row.result.objective]);

// A dated reaction is distinct from a change in party policy, vote share,
// coalition membership or the engine's existing monthly pressure simulation.
export function activeDemands(world, date) {
  const active = new Map();
  for (const row of rows(world?.politicalRecords)) {
    if (row?.kind !== "reaction" || row.status !== "confirmed" || !publicAt(row,date) || !publicAt(row.result,date) ||
        !isCanonicalGameDate(row.date) || compareGameDates(row.date,date) > 0) continue;
    const key = subject(row);
    const previous = active.get(key);
    if (!previous || compareGameDates(previous.date,row.date) <= 0) active.set(key,row);
  }
  return [...active.values()].filter(row => row.result.stance !== "resolved");
}

export function resolvePublicReaction(world, proposal, event) {
  const { polityKey, actorId, issue, stance } = proposal;
  const objective = text(proposal.objective);
  const pending = reason => ({status:"pending",operations:[],result:{},reason});
  const profile = world?.politicalActors?.byPolity?.[polityKey];
  const matches = actors(profile).filter(row => row.id === actorId && !row.residual);
  if (!actorId || matches.length !== 1 || !objective || objective.length > 180 ||
      !["support","oppose","resolved"].includes(stance)) return pending("Missing public actor or objective.");
  const evidence = validateEventPressure(event,world).rows.find(row =>
    row.polityKey === polityKey && row.issue === issue);
  if (!evidence) return pending("Missing public constituency reaction.");
  const result = {actorId, issue, stance, objective, intensity:evidence.intensity};
  const key = subject({polityKey,result});
  const existing = activeDemands(world,event.date).find(row => subject(row) === key);
  if (stance === "resolved" && !existing) return pending("No matching outstanding objective.");
  if (existing) result.previous = existing.id;
  return {status:"confirmed",result,operations:[],reason:""};
}

// Derive attention from the retained evidence as of the requested date. No
// per-skip increments, secret actor goals, automatic defections or polling.
export function politicalDynamics(world, date, focus = []) {
  if (!isCanonicalGameDate(date)) return [];
  const visible = [];
  for (const row of activeDemands(world,date)) {
    const {polityKey,result} = row;
    const profile = world?.politicalActors?.byPolity?.[polityKey];
    const actor = actors(profile).find(item => item.id === result.actorId);
    if (!publicAt(actor,date) || !publicAt(profile,date) || actor.residual || actor.role === "banned") continue;
    const government = profile.government || {};
    const partner = actor.coalition || actor.ruling ||
      [...rows(government.rulingPartyIds), ...rows(government.coalitionPartyIds)].includes(actor.id);
    const strain = profile.politicalPressures?.issues?.[result.issue]?.strain || 0;
    const age = diffGameDays(row.date,date);
    const leverage = partner || actor.seats > 0 || actor.influence?.percent >= 10;
    const acute = strain >= 50 || (age <= 30 && result.intensity === "major");
    const relevance = leverage && (acute || age <= 30) ? "active" :
      (age <= 90 || strain >= 25) ? "watch" : "background";
    if (relevance === "background") continue;
    visible.push({polityKey,actorId:actor.id,issue:result.issue,stance:result.stance,
      objective:result.objective,since:row.date,relevance,
      condition:partner && result.stance === "oppose" ? "coalition friction" :
        acute ? "public pressure" : "constituency interest",
      priority:(focus.includes(polityKey)?4:0)+(relevance==="active"?2:0)+(acute?1:0)});
  }
  return visible.sort((a,b) => b.priority-a.priority || compareGameDates(b.since,a.since))
    .slice(0,6).map(({priority,...entry}) => entry);
}
