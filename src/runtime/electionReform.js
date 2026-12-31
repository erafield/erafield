/*! erafield (election-specific chamber capacity) - AGPL-3.0-or-later (see LICENSE). */
import { electionSettingsFor } from "./electionSettings.js";

// Legislative reform belongs to one exact, scoped contest. The incumbent
// chamber stays in force until that contest's complete return is applied.
export function electionChamberSize(actor,row,settings = electionSettingsFor(actor,row)) {
  const existing = actor?.government?.legislatureSeats;
  if (!row?.id || row.scope !== "national" || !["unspecified","legislative"].includes(row.kind)) return existing;
  const size = settings?.legislatureSeats ?? existing;
  return Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

export function contestedChamber(actor,row,settings) {
  const capacity = electionChamberSize(actor,row,settings);
  if (!capacity) return {reason:"The number of contested chamber seats is unknown."};
  const fields = {legislatureSeats:capacity};
  let seats = capacity;
  for (const key of ["legislatureIndependentSeats","legislatureVacancies"]) {
    const value = actor.government[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) return {reason:"Check independent and vacant seats."};
    fields[key] = value;
    seats -= value;
  }
  if (seats <= 0) return {reason:"No seats remain for a party ballot."};
  return {fields,seats};
}
