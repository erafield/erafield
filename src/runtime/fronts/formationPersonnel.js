/*! erafield | Existing land formations entering a front. AGPL-3.0-or-later (see LICENSE). */
import { diffGameDays, isCanonicalGameDate } from "../gameDates.js";

const serviceKinds = new Set(["home","expedition","garrison","reserve","recruit"]);
export const validPersonnel = value => Number.isSafeInteger(value) && value > 0 && value <= 1000000;

// The old editor wrote "Combined arms: 250 servicemen" into composition.
// Accept this specific format, including its optional attribution, only on
// authored troops. Never read a headcount out of model text or a unit name.
export function personnelOfFormation(unit) {
  const count = unit?.frontService?.personnel;
  if (validPersonnel(count)) return count;
  if (unit?.source !== "scenario" && unit?.source !== "admin") return;
  if (validPersonnel(unit.personnel)) return unit.personnel;
  const match = /^(?:combined arms:\s*)?([1-9]\d{0,6}|[1-9]\d{0,2}(?:,\d{3}){1,2})\s+(?:servicemen|soldiers|personnel|troops)(?:\s+\[[^\]\r\n]{1,80}\])?$/i
    .exec(String(unit.composition ?? "").trim());
  const personnel = match && Number(match[1].replaceAll(",", ""));
  if (validPersonnel(personnel)) return personnel;
}

export const isPostedFormation = unit => Boolean(unit?.frontService || unit?.source === "scenario" || unit?.source === "admin");

// The native service record comes from the campaign's validated funding path.
// No bare AI spawn, fleet or wing can be used as a free ground reinforcement.
export function readyForLandDuty(unit, date) {
  const service = unit?.frontService;
  if (!service) return unit?.source !== "ai";
  if (!serviceKinds.has(service.kind)) return false;
  if (service.readyOn == null) return service.kind !== "recruit";
  return isCanonicalGameDate(service.readyOn) && (diffGameDays(service.readyOn, date) ?? -1) >= 0;
}
