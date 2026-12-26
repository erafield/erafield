/*! erafield — non-binding Council consultations. AGPL-3.0-or-later. */
// Supplemental scenario data for existing saves. These are discussion interests,
// never rights to enforce a decision, bind a state or administer an agreement.
// Match the scenario and its stable records, never the translated display name.
const MODERN_DAY = new Map([
  ["un", ["international_organization", "peace-and-relief"]],
  ["nato", ["security_alliance", "security"]],
  ["european-union", ["political_union", "union"]],
]);

export function modernDayDiscussionInterest(world, institution) {
  const record = world?.builtInMap === "erafield-modern-day-2026-v3" && MODERN_DAY.get(institution?.id);
  if (record && institution.kind === record[0]) return record[1];
  return "";
}
