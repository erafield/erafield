/*! erafield - public diplomatic mandate. AGPL-3.0-or-later. */
import { isCanonicalGameDate, compareGameDates } from "./gameDates.js";
import { getPoliticalProfileKey } from "./politicalActors.js";
import { politicalAuthorityView, emptyAuthority, seedOffices } from "./politicalAuthority.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";

// Absence of institutional data is not a constitutional prohibition. Only a
// dated public mandate can restrict an otherwise eligible diplomatic party.
export function politicalDiplomaticAuthority(world, polity, date) {
  if (!polity || !isCanonicalGameDate(date)) return null;
  const key = getPoliticalProfileKey(world, polity) || polity;
  const actor = world?.politicalActors?.byPolity?.[key];
  const government = actor?.government;
  let book = world?.politicalAuthority;
  // A scenario can define restricted powers before the first clock tick.
  // Never run a succession rule or materialise a future appointment here.
  if (government?.officeDefinitions && !Object.values(book?.offices || {}).some(o =>
    o.polityKey === key && !/^(?:party|bloc):/.test(o.slot))) {
    book = structuredClone(book || emptyAuthority());
    seedOffices(book, world, key, date);
    world = { ...world, politicalAuthority: book };
  }
  if (!book) return null;
  const view = politicalAuthorityView(world, key, date);
  const offices = [];
  for (const { id, slot, status, holders } of view.offices) {
    if (/^(?:party|bloc):/.test(slot)) continue;
    const office = book.offices[id];
    if (!["headOfState", "headOfGovernment", "leader"].includes(slot) &&
        !office.powers.includes("diplomacy") && !office.powers.includes("bargain") &&
        !(government?.officeDefinitions?.[slot] && office.powers.includes("speech"))) continue;
    // Seeding creates empty head-of-state and premier placeholders even
    // in worlds which do not have those offices.
    if (!holders.length && status === "vacant" && !government?.officeDefinitions?.[slot] &&
        !view.history.some(row => row.officeId === id || row.slot === slot) &&
        !book.tenures.some(t => t.officeId === id && visible(t, date) && compareGameDates(t.from, date) <= 0 &&
          visible(book.people[t.personId], date))) continue;
    offices.push({ slot, status, collective: office.collective === true,
      holders: holders.map(({ name, personId, capacity, powers, suspended, until, territory }) => ({
        name, personId, capacity, powers, suspended,
        ...(until && { until }), ...(territory && { territory }),
      })) });
  }
  if (!offices.length) return null;
  const seats = offices.flatMap(o => o.holders);
  const national = seats.filter(h => !h.suspended && !h.territory);
  // Diplomacy is the specific external power. Civil orders, military
  // command or a party vote are neither substitutes nor prerequisites.
  // Collective power is exercised by the government as a whole in chat.
  const canCommit = national.some(h => h.powers.includes("diplomacy"));
  const canNegotiate = canCommit || national.some(h => h.powers.includes("bargain"));
  return { offices, canNegotiate, canCommit, limited: !canCommit || offices.some(o =>
    o.status !== "confirmed" || o.collective || o.holders.some(h =>
      h.suspended || h.territory || !h.powers.includes("diplomacy"))) };
}

// The callers still own identity, consent, party, campaign and ballot checks.
// Proposals, exploratory speech and refusals do not enter this gate.
export const missingDiplomaticMandate = (world, parties, date) =>
  parties.some(party => politicalDiplomaticAuthority(world, party, date)?.canCommit === false);
