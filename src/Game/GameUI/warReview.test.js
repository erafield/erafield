import test from "node:test";
import assert from "node:assert/strict";
import { warReviewFrame, warReviewSpan, warReviewTick } from "./warReview.js";

test("the operational review respects both restored dates and partial replay windows", () => {
  const replay = { d: "2026-03-01", s: 0, e: 14, t: ["a", ""] };
  const at = (date, overrides) => warReviewSpan({ replay: { ...replay, ...overrides } }, date);
  assert.deepEqual(at("2026-03-08"), { start: 0, end: 7, date: replay.d });
  assert.equal(at("2026-03-01"), null);
  assert.equal(at("2026-02-28"), null);
  assert.equal(at("invalid"), null);
  assert.equal(at("2026-04-01", { t: ["", ""] }), null);
  assert.deepEqual(at("2026-04-01", { from: 6, until: 11 }), { start: 6, end: 11, date: replay.d });
  assert.equal(at("2026-03-08", { s: 7 }), null);
  assert.deepEqual(warReviewSpan({ replay, asOf: "2026-03-04" }, "2026-03-08"), { start: 0, end: 3, date: replay.d });
  assert.equal(warReviewSpan({ replay, asOf: "invalid" }, "2026-03-08"), null);
  assert.equal(warReviewSpan({ home: true, replay }, "2026-04-01"), null);
  const clipped = at("2026-04-01");
  assert.equal(clipped.end, 14);
  assert.equal(warReviewTick(clipped, 2), warReviewTick(clipped, 1) / 2);
});

test("a playing frame spends longer on actual contacts, with speed applied to both quiet and combat days", () => {
  const span = { start: 2, end: 14 };
  const reports = [{ day: 4, id: "minor" }, { day: 4, id: "main" }, { day: 14, id: "last" }];
  for (const speed of [1, 2, 4]) {
    const quiet = warReviewFrame(span, reports, 3, speed, true, "main");
    const battle = warReviewFrame(span, reports, 4, speed, true);
    assert.deepEqual(quiet, { reviewDay: 3, reviewPlaying: true, reviewDuration: 900 / speed, focusedBattle: "" });
    assert.deepEqual(battle, { reviewDay: 4, reviewPlaying: true, reviewDuration: 1600 / speed, focusedBattle: "main" });
    assert.deepEqual(warReviewFrame(span, reports, 4, speed, false, "minor"),
      { ...battle, reviewPlaying: false, focusedBattle: "minor" });
    const last = warReviewFrame(span, reports, 14, speed, true);
    assert.deepEqual(last, { ...battle, reviewDay: 14, focusedBattle: "last" });
    assert.deepEqual(warReviewFrame(span, reports, 15, speed, false), { ...last, reviewPlaying: false });
    assert.equal(warReviewFrame(span, reports, 1, speed, false).reviewDay, 2);
  }
});
