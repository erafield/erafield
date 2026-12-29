/*! erafield - War Room report display. AGPL-3.0-or-later (see LICENSE). */
import { replayOf, trackAt } from "../../runtime/fronts/replay.js";
import { addGameDays } from "../../runtime/gameDates.js";
import { frontDayCasualties, frontDayMateriel } from "../../runtime/fronts/casualties.js";

// Read the complete day from the ledger. Engagements are a bounded
// selection of contacts, not an accounting of the whole battlefield.
const reportDay = (span, day) => span?.date && Number.isInteger(day) && day >= Math.max(1, span.start ?? 1) && day <= span.end
  ? addGameDays(span.date, day) : null;

export const dailyCasualties = (record, span, day) => {
  const date = reportDay(span, day);
  return date ? frontDayCasualties(record, date) : null;
};

export const dailyMateriel = (record, span, day) => {
  const date = reportDay(span, day);
  return date ? frontDayMateriel(record, date) : null;
};

// Display only measured categories. Missing values and measured zeroes
// have different meanings, particularly for scenarios without air stocks.
export const groundLabels = {
  armour: "Armour", artillery: "Artillery", transport: "Transport", airDefence: "Air defence",
};
const equipment = [...Object.entries(groundLabels), ["aircraft", "Aircraft"], ["drones", "Drones"]];
const knownCount = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
export function materielGroups(sides) {
  const groups = [];
  function add(id, title, labels, read) {
    const rows = labels.map(([type, label]) => ({
      type, label, values: sides.map(m => knownCount(read(m, type))),
    })).filter(row => row.values.some(n => n !== null));
    if (rows.length) groups.push({ id, title, rows });
  }
  add("personnel", "", [["replacements", "Replacements"]], m => m?.replacements);
  add("destroyed", "Equipment lost", equipment, (m, type) => m?.destroyed?.[type]);
  add("expended", "Expended", [["missiles", "Missiles"]], m => m?.missilesExpended);
  add("repaired", "Equipment repaired", equipment, (m, type) => m?.repaired?.[type]);
  add("delivered", "Equipment delivered", equipment, (m, type) => m?.delivered?.[type]);
  return groups;
}

export const placeOf = (entry) => entry.place || [entry.lat.toFixed(2) + "°", entry.lng.toFixed(2) + "°"].join(", ");

// Use the same compressed positions as the map, never the closing roster.
export const dayStrength = (record, side, day) => {
  const tracks = replayOf(record)?.tracks?.[side] ?? [];
  let count = 0;
  let total = 0;
  for (const track of tracks) {
    const unit = trackAt(track, day);
    if (unit?.strength > 0) {
      count += 1;
      total += unit.strength;
    }
  }
  return { count, strength: count ? Math.round(total / count) : 0 };
};

// The replay map shows contacts on this day alone. Outside replay the
// player can page through every contact already cleared by frontEngagements.
export const dayContacts = (events, day) => day == null ? events : events.filter((entry) => entry.day === day);

// engagementDay puts the principal player contact last on each day. Retain
// its priority when moving the cursor and ignore ids from any other day.
export const mainContact = (reports, day, id) => {
  const entries = dayContacts(reports, day);
  return (id && entries.find((entry) => entry.id === id)) || entries.at(-1);
};

// Annotate only days in this restored window. A later contact is a neutral
// navigation tick. Never send its result, location or participants to the UI.
export const contactTicks = (reports, { start, end }, day) => {
  const marks = new Map();
  for (const entry of reports) {
    if (entry.day < start || entry.day > end) continue;
    const outcome = entry.day > day ? "pending"
      : (entry.ours === "attacker") === entry.advanced ? "gained" : "lost";
    marks.set(entry.day, { day: entry.day, outcome });
  }
  return [...marks.values()];
};

// A quiet closing day may offer to revisit the last cleared contact.
// Only its exact destination can bypass a current-day marker lookup.
export const lastEngagement = (reports, { start, end }, day) => {
  if (day !== end) return null;
  const last = reports.at(-1);
  return last && last.day >= start && last.day < end ? { day: last.day, id: last.id } : null;
};

// Only pass a destination and an id. The inspector must resolve that id
// again against the actual date, player and front after the seek.
export const nextEngagement = (reports, day) => {
  const next = day == null ? null : reports.find((entry) => entry.day > day);
  return next ? { id: next.id, day: next.day } : null;
};

// One record is one local contact. A formation can fight repeatedly.
// Count attacks and defences separately rather than adding up casualties.
export const contactSummary = (events) => {
  const sums = { attacks: 0, gains: 0, defences: 0, held: 0 };
  for (const event of events) {
    if (event.ours === "attacker") {
      sums.attacks++;
      if (event.advanced) sums.gains++;
    } else if (event.ours === "defender") {
      sums.defences++;
      if (!event.advanced) sums.held++;
    }
  }
  return sums;
};

// Keep long turns legible. The range itself always advances one day at a time.
export const replayTicks = ({ start, end }) => {
  const step = Math.max(1, Math.ceil((end - start) / 24));
  const ticks = [];
  for (let day = start; day < end; day += step) ticks.push(day);
  return [...ticks, end];
};
