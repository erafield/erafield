/*! erafield | Dated national equipment in the War Room and country panel. AGPL-3.0-or-later. */
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { normalizeGroundEquipment, normalizeGroundRules } from "./fronts/groundEquipment.js";

const fold = value => String(value ?? "").trim().toLowerCase();
const partial = field => Number.isFinite(field?.replay?.until) && field.replay.until < field.replay.n;

// Only call for the viewer's own country. A replay may contain the ledger at
// the end of the skip, even while the map is showing an earlier day.
export function nationalEquipment(world, { country, date, startDate, round, alias } = {}) {
    const key = fold(country);
    if (!key || !isCanonicalGameDate(date) || world?.battlefields?.some(partial)) return null;
    const matches = value => fold(value) === key || (alias && fold(value) === fold(alias));
    const input = world?.groundEquipment;
    const { asOf, stocks } = normalizeGroundEquipment(input);
    const rules = normalizeGroundRules(world?.warSettings?.groundEquipment);
    const assigned = rules.find(r => matches(r.owner));
    const rows = stocks.filter(r => matches(r.owner));
    if (input?.asOf && (!asOf || diffGameDays(asOf, date) < 0)) return null;
    if (rows.length) {
        if (!asOf) return null;
        return { stage: "issued", date: asOf, rows: rows.map(({ kind, stock, serviceable, required, damaged, destroyed }) =>
            ({ kind, stock, serviceable, required, damaged, destroyed })) };
    }
    // A damaged record must never look like a fresh allocation.
    if (Array.isArray(input?.stocks) && input.stocks.some(r => matches(r?.owner))) return null;
    if (!assigned) return world?.warSettings || Array.isArray(world?.units) ? { stage: "untracked", rows: [] } : null;
    if (asOf || round !== 1 || (startDate && startDate !== date)) return null;
    return { stage: "opening", date, rows: Object.entries(assigned.stock).map(([kind, initial]) => ({ kind, initial })) };
}
