import { parseGameDate } from "../../runtime/gameDates.js";

// Read-only display helpers; no save IDs, labels or catalog order are rewritten.
export function groupCampaigns(records) {
  const groups = new Map();
  for (const record of records) {
    const key = record.scenarioId || "";
    if (!groups.has(key)) groups.set(key, { key, name: record.scenarioName || "", records: [] });
    groups.get(key).records.push(record);
  }
  return [...groups.values()];
}
export function scenarioEra(date) {
  const year = parseGameDate(date)?.year;
  if (year === undefined) return "unknown";
  if (year < 0) return "bce";
  if (year < 1500) return "early";
  if (year < 1800) return "early-modern";
  if (year < 1900) return "nineteenth";
  if (year < 1946) return "world-wars";
  if (year < 2000) return "late-twentieth";
  return "modern";
}
export function filterScenarioEra(records, era) {
  return era === "all" ? records : records.filter(record => scenarioEra(record.startDate) === era);
}
