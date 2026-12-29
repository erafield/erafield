/*! erafield - the part of a front's recorded movement the player can review. AGPL-3.0-or-later. */
import { diffGameDays } from "../../runtime/gameDates.js";
import { mainContact } from "./warReport.js";

// A restored game can have a full replay and a cut-off in the middle.
// Clip to the earliest of its window, the record and the campaign date.
export const warReviewSpan = (record, date) => {
  const replay = record?.replay;
  if (!replay?.d || !Array.isArray(replay.t) || !replay.t.some(Boolean) || record.home || record.status === "standing") return null;
  const elapsed = Math.min(diffGameDays(replay.d, date),
    record.asOf ? diffGameDays(replay.d, record.asOf) : Infinity);
  if (!Number.isFinite(elapsed)) return null;
  const start = Math.ceil(Math.max(replay.s, replay.from ?? 0));
  const end = Math.floor(Math.min(elapsed, replay.e, replay.until ?? replay.e));
  return end > start ? { start, end, date: replay.d } : null;
};

// Spend more of the review on actual engagements. This is presentation
// time only. A complete recorded day remains the smallest step.
export const warReviewTick = (span, speed, contact = false) =>
  (contact ? 1600 : Math.max(100, Math.min(900, 11000 / (span.end - span.start)))) / speed;

// Publish one snapshot so the map never starts an animation with the
// previous day's duration or treats an inspection/seek as a playing step.
export const warReviewFrame = (span, reports, day, speed, playing, id) => {
  const reviewDay = Math.max(span.start, Math.min(span.end, day));
  const contact = mainContact(reports, reviewDay, id);
  return {
    reviewDay,
    reviewPlaying: playing,
    reviewDuration: warReviewTick(span, speed, !!contact),
    focusedBattle: contact?.id ?? "",
  };
};
