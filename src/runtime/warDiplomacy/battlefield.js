// A bounded projection for one visible place and one known polity. The native
// owner supplies a reveal-safe scope and authenticated observations from the
// current history. This is not an authority check or a reader of global state.
import { compareGameDates, isCanonicalGameDate } from "../gameDates.js";

const token = (s) => typeof s === "string" && s.length > 0 && s.length <= 96
  && s.trim() === s && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(s);
const day = (s) => token(s) && isCanonicalGameDate(s);
const revision = (n) => Number.isSafeInteger(n) && n >= 0;
const fields = ["controller", "sovereign", "troopsPresent", "strengthPct", "supplyPct", "losses"];
const percent = (field) => field === "strengthPct" || field === "supplyPct";

const validValue = (row, scope) => {
  const { field, value, subject } = row;
  if (field === "controller" || field === "sovereign") return token(value) && scope.parties.includes(value);
  if (subject !== scope.subject) return false;
  if (field === "troopsPresent") return typeof value === "boolean";
  if (percent(field)) return Number.isFinite(value) && value >= 0 && value <= 100;
  return field === "losses" && Number.isSafeInteger(value) && value >= 0;
};

// Filter before ranking. A hidden recapture cannot invalidate an older report,
// alter its timestamp or even signal to this viewer that another report exists.
const visible = (row, scope) => {
  if (!row || row.campaignId !== scope.campaignId || row.warId !== scope.warId
    || row.regionId !== scope.regionId || !fields.includes(row.field)) return false;
  const { audience } = row;
  if (audience !== "public" && (scope.shared || !Array.isArray(audience)
    || !audience.includes(scope.viewer) || !audience.every(p => token(p) && scope.parties.includes(p)))) return false;
  return token(row.sourceId) && revision(row.revision) && row.revision <= scope.revision
    && day(row.observedOn) && day(row.knownOn) && compareGameDates(row.observedOn, row.knownOn) <= 0
    && compareGameDates(row.knownOn, scope.date) <= 0 && validValue(row, scope);
};

const newer = (a, b) => compareGameDates(a.observedOn, b.observedOn) || a.revision - b.revision;

const fact = (entry, scope) => {
  if (!entry || entry.conflict) return { status: "unknown" };
  const { value, observedOn, revision, sourceId } = entry.row;
  const status = observedOn === scope.date && revision === scope.revision ? "fresh" : "outdated";
  return { status, value, observedOn, revision, sourceId };
};

const describe = (key, facts) => {
  const { status, value, observedOn } = facts[key];
  if (status === "unknown") return "unknown";
  const shown = key === "troopsPresent" ? (value ? "yes" : "no") : percent(key) ? value + "%" : String(value);
  return status === "fresh" ? shown : "unknown now (outdated report from " + observedOn + " said " + shown + ")";
};

export const battlefieldContext = (scope, reports) => {
  if (scope?.contract !== "E009/1" || !day(scope.date) || !revision(scope.revision)
    || ![scope.campaignId, scope.warId, scope.regionId, scope.label, scope.subject, scope.viewer].every(token)
    || !Array.isArray(scope.parties) || !scope.parties.includes(scope.viewer) || !scope.parties.includes(scope.subject)
    || typeof scope.shared !== "boolean") return null;

  const latest = new Map();
  for (const row of Array.isArray(reports) ? reports : []) {
    if (!visible(row, scope)) continue;
    const prior = latest.get(row.field);
    const order = prior ? newer(row, prior.row) : 1;
    if (order > 0) latest.set(row.field, { row, conflict: false });
    if (order === 0) {
      if (row.value !== prior.row.value) prior.conflict = true;
      if (row.sourceId < prior.row.sourceId) prior.row = row;
    }
  }
  const facts = Object.fromEntries(fields.map(key => [key, fact(latest.get(key), scope)]));
  const show = key => describe(key, facts);
  // Only this text enters the existing prompt budget. Provenance stays local.
  const summary = [
    scope.label + " (" + scope.date + ")",
    "Controller " + show("controller") + ", sovereign " + show("sovereign"),
    scope.subject + " troops present " + show("troopsPresent") + ", strength " + show("strengthPct")
      + ", supply " + show("supplyPct") + ", losses on observation day " + show("losses"),
  ].join("\n");
  return summary.length <= 800 ? { facts, summary } : null;
};
