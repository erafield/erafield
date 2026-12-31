/*! erafield | A wing shares the national pool only after crew training. AGPL-3.0-or-later. */
import { addGameDays, diffGameDays } from "../gameDates.js";

export const WING_RESERVE = 12;
export const WING_TRAINING_DAYS = 7;

export function wingTrainingUntil(unit, date) {
  if (unit?.type !== "air") return null;
  const until = unit.frontService?.readyOn || (unit.commissionedOn && addGameDays(unit.commissionedOn, WING_TRAINING_DAYS));
  return until && (diffGameDays(date, until) ?? 1) > 0 ? until : null;
}
