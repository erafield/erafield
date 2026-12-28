/*! erafield - War Room turn review. AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { addGameDays, formatGameDateShort } from "../../runtime/gameDates.js";
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { getWarRoom, setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { inspectWarBattle } from "./warBattleInspect.js";
import { ContactLosses, DailyLosses } from "./warReportLosses.jsx";
import WarBattle from "./WarBattle.jsx";
import { contactTicks, dayContacts, dayStrength, lastEngagement, mainContact, nextEngagement, placeOf } from "./warReport.js";
import { AMBER, BONE, BONE_SOFT, STEEL, keyStyle, stencilStyle } from "./warRoomTheme.js";
import { warReviewFrame, warReviewSpan } from "./warReview.js";
import { listenForOrders } from "./warReviewAudio.js";

// Remember only which turn this player last visited on this front in this
// window. No campaign payload or review cursor goes into a save.
const visited = new Map();
const line = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" };
const key = (on = false, disabled = false) => ({ ...keyStyle(on, disabled), padding: "0.48rem 0.64rem", minHeight: 32, justifyContent: "center" });
const reviewDate = (span, day) => formatGameDateShort(addGameDays(span.date, day));

// Show only the current day's strength, never the closing roster on an
// earlier day. Tracks are the same compressed positions drawn by the map.
const DayReport = ({ record, side, span, day, contacts }) => {
  const { count, strength } = dayStrength(record, side, day);
  return <section data-oh-day-report="" style={{ color: BONE, fontSize: "0.86rem", lineHeight: 1.4 }}>
    <div style={{ ...stencilStyle, color: AMBER, padding: "0.45rem 0" }}>Field report <span data-no-translate="">{reviewDate(span, day)}</span></div>
    <div style={{ ...line, justifyContent: "space-between" }}>
      <span>Friendly formations</span><strong>{count}</strong>
    </div>
    <div style={{ ...line, justifyContent: "space-between" }}>
      <span>Average strength of surviving formations</span><strong>{strength}%</strong>
    </div>
    <div style={{ height: 5, marginTop: 6, background: STEEL.seam }}><div style={{ height: "100%", width: strength + "%", background: "#8cded0" }} /></div>
    <DailyLosses {...{ record, span, day, side }} />
    <div style={{ ...stencilStyle, margin: "1.25rem 0 0.5rem", color: AMBER }}>Engagements</div>
    {!contacts.length && <span style={{ color: BONE_SOFT }}>No reported contact on this day.</span>}
    {contacts.map((event) => (
      <button key={event.id} type="button" onClick={() => inspectWarBattle(record.name, event.id)} style={{ ...key(), display: "block", width: "100%", textAlign: "left", marginBottom: "0.4rem", textTransform: "none", lineHeight: 1.4, letterSpacing: "normal" }}>
        <div style={{ ...line, justifyContent: "space-between" }}>
          <strong data-no-translate="">{placeOf(event)}</strong>
          <span style={{ color: AMBER }}>{event.ours === "attacker" ? <>Attack</> : <>Defence</>}</span>
        </div>
        <div style={{ color: BONE_SOFT }}>{event.attacker.count} attacking · {event.defender.count} defending</div>
        <ContactLosses entry={event} />
        {event.advanced ? <>Farthest advance {event.km} km</> : <>Defenders held</>}
      </button>
    ))}
  </section>;
};

const WarReview = ({
  open, dispatchReport, record, side, game, isMobile, foldedNow, panelWidth, locked, turnRunning, activeGame,
  atlas = false, reportsVisible, showReports, backToOrders,
}) => {
  const reviewDay = useWarRoom((state) => state.reviewDay);
  const pending = useWarRoom((state) => state.routeDrafts.length > 0 || state.issuingRoutes);
  const playing = useWarRoom((state) => state.reviewPlaying);
  const duration = useWarRoom((state) => state.reviewDuration);
  const [speed, setSpeed] = useState(1);
  const span = useMemo(() => warReviewSpan(record, game.gameDate), [record, game.gameDate]);
  const keyOfFront = JSON.stringify([activeGame?.id, game.country, game.playerControl?.revision, record?.warId, record?.name]);
  const mapped = useWarRoom((state) => state.open && state.battlefield === record?.name);
  const visible = open && !!record && side >= 0 && mapped;
  const reviewing = visible && !turnRunning && !!span && reviewDay != null && reviewDay >= span.start && reviewDay <= span.end;
  const reports = useMemo(() => visible && span ? frontEngagements(record, game.country, span.end, game.gameDate) : [], [visible, span, record, game.country, game.gameDate]);
  const marks = useMemo(() => reviewing ? contactTicks(reports, span, reviewDay) : [], [reviewing, reports, span, reviewDay]);
  const showDay = useCallback((day, run = false, id, rate = speed) => {
    const room = getWarRoom();
    if (!visible || !span || turnRunning || !room.open || room.battlefield !== record.name || room.reviewDay !== reviewDay) return;
    setWarRoom(warReviewFrame(span, reports, day, rate, run, id));
  }, [visible, span, turnRunning, record, reviewDay, reports, speed]);
  const start = () => {
    if (!span || pending || turnRunning || locked || getWarRoom().battlefield !== record.name) return;
    showDay(span.start, true);
  };
  useEffect(() => visible ? listenForOrders() : undefined, [visible, keyOfFront]);
  useEffect(() => {
    if (!visible || turnRunning) return;
    const previous = visited.get(keyOfFront);
    const date = game.gameDate;
    visited.set(keyOfFront, date);
    if (visited.size > 64) visited.delete(visited.keys().next().value);
    // A click in the campaign Dispatch requests a particular recorded day.
    // Re-resolve the id after the lazy panel loads, before ordinary autoplay.
    const request = dispatchReport?.current;
    if (request) {
      dispatchReport.current = null;
      if (span && !pending && !locked && request.gameId === activeGame?.id
        && request.epoch === (game.playerControl?.revision ?? 0) && request.country === game.country
        && request.date === date && request.name === record.name && request.warId === record.warId
        && request.day >= span.start && request.day <= span.end
        && reports.some(e => e.id === request.id && e.day === request.day)) {
        showDay(request.day, false, request.id);
        return;
      }
    }
    // Only on a return to a watched front after a new turn. Never interrupt
    // opening a save, looking back, touching a map tool or reviewing a draft.
    if (!previous || previous === date || !span || span.date !== previous || pending || locked || isMobile
      || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const room = getWarRoom();
    if (room.open && room.battlefield === record.name && !room.selected.length && !room.draft) {
      showDay(span.start, true);
    }
  }, [visible, turnRunning, keyOfFront, game.gameDate, pending, locked, isMobile, span, record, showDay, dispatchReport, activeGame?.id, game.country, game.playerControl?.revision, reports]);
  useEffect(() => {
    if (reviewDay == null) return;
    if (!reviewing) {
      setWarRoom({ reviewDay: null });
      return;
    }
    if (!playing) return;
    // Keep the last day playing for its full interval so its final move
    // reaches the recorded position. A paused or inspected day never advances.
    const timer = setTimeout(() => {
      const room = getWarRoom();
      if (!room.reviewPlaying || room.reviewDuration !== duration) return;
      showDay(reviewDay + 1, reviewDay < span.end);
    }, duration);
    return () => clearTimeout(timer);
  }, [reviewing, span, reviewDay, duration, playing, showDay]);

  const inspect = useCallback((entry) => {
    const room = getWarRoom();
    if (!visible || !room.open || room.battlefield !== record.name || room.reviewDay !== reviewDay) return false;
    if (reviewDay == null) setWarRoom({ focusedBattle: entry.id });
    else {
      if (!reviewing || turnRunning || entry.day < span.start || entry.day > span.end
        || !reports.some((report) => report.day === entry.day && report.id === entry.id)) return false;
      showDay(entry.day, false, entry.id);
    }
    return true;
  }, [visible, reviewing, record, reviewDay, reports, span, showDay, turnRunning]);
  const release = useCallback((id) => {
    const room = getWarRoom();
    if (!visible || room.battlefield !== record.name || room.reviewDay !== reviewDay || room.focusedBattle !== id) return;
    setWarRoom({ focusedBattle: reviewing ? mainContact(reports, reviewDay)?.id ?? "" : "" });
  }, [visible, record, reviewDay, reviewing, reports]);

  if (reviewDay != null && !reviewing) return null;
  if (!visible || record.home || record.status === "standing") {
    return atlas && open && reportsVisible ? <div className="ef-war-reports"><p>No battle reports for this turn.</p></div> : null;
  }
  const blocked = locked || pending || turnRunning;
  const exit = () => {
    setWarRoom({ reviewDay: null });
    if (atlas) backToOrders();
  };
  const toggle = () => showDay(!playing && reviewDay === span.end ? span.start : reviewDay, !playing);
  const changeSpeed = () => {
    const rate = speed === 4 ? 1 : speed * 2;
    setSpeed(rate);
    showDay(reviewDay, playing, getWarRoom().focusedBattle, rate);
  };
  const controls = {
    reportsVisible, showReports, side, panelWidth, span, start, blocked, country: game.country, date: game.gameDate,
    playing, speed, changeSpeed, toggle, marks, seek: showDay, exit, next: nextEngagement(reports, reviewDay),
    last: reviewing ? lastEngagement(reports, span, reviewDay) : null,
  };
  const battles = <WarBattle key={keyOfFront} {...{ open, record, foldedNow, reviewDay, controls, atlas }}
    country={game.country} date={game.gameDate} onInspect={inspect} onRelease={release} />;
  if (atlas) return battles;
  const opponent = (record.sides?.[1 - side] ?? []).join(", ");
  return <>
    {!foldedNow && <div style={{ ...line, marginBottom: "0.42rem", justifyContent: "space-between", color: BONE }}>
      <div style={{ minWidth: 0, flex: "1 1 9rem" }}>
        <div style={{ ...stencilStyle, color: AMBER }}>{reviewing ? <>Turn review</> : record.status === "frozen" ? <>Ceasefire</> : <>At war with</>}</div>
        <strong data-no-translate="" style={{ fontSize: "0.95rem", overflowWrap: "anywhere" }}>{opponent}</strong>
      </div>
      {span && !reviewing && <button type="button" className="oh-tap" data-oh-review-start="" style={key(false, blocked)} disabled={blocked} onClick={start}>Watch turn</button>}
    </div>}
    {battles}
    {reviewing && !foldedNow && <DayReport {...{ record, side, span }} contacts={dayContacts(reports, reviewDay)} day={reviewDay} />}
  </>;
};

export default WarReview;
