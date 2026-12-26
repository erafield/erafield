/*! erafield — non-binding Council consultations. AGPL-3.0-or-later. */
import { eventNamedPolities, polityNameKey } from "./eventConcerns.js";

import { modernDayDiscussionInterest } from "./modernDayInstitutionInterests.js";

export function discussionInterest(world, institution) {
  const rules = institution?.charter?.lifecycle;
  if (rules?.discussionInterest) return rules.discussionInterest === "none" ? "" : rules.discussionInterest;
  if (rules?.purpose?.length || rules?.agendaTopics?.length) return "";
  return modernDayDiscussionInterest(world, institution);
}

export function concernsDelegations(event, institution, interest) {
  if (!interest) return false;
  const tags = new Set(Array.isArray(event.tags) ? event.tags : []);
  const fighting = new Set((Array.isArray(event.combatants) ? event.combatants : []).map(polityNameKey).filter(Boolean));
  const affected = new Set(eventNamedPolities(event).map(polityNameKey).filter(Boolean));
  if (!affected.size) return false;
  const members = new Set((institution.members || []).filter(m => m?.status === "member").map(m => polityNameKey(m.polity)));
  const memberCount = [...affected].filter(name => members.has(name)).length;
  const conflict = fighting.size >= 2 && [...fighting].some(name => members.has(name));
  if (interest === "security") return conflict || (memberCount >= 2 && tags.has("Military"));
  if (interest === "union") return conflict || (memberCount >= 2 &&
    ["Economy", "Diplomacy", "Disaster", "Military"].some(tag => tags.has(tag)));
  if (interest === "peace-and-relief") return conflict || (memberCount >= 2 && tags.has("Disaster"));
  return false;
}
