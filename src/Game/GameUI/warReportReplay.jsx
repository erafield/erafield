/*! erafield - War Room map playback controls. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { createPortal } from "react-dom";
import { addGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import { replayTicks } from "./warReport.js";

const ReplayTimeline = ({ span, marks, day, date, playing, seek }) => {
  const offset = (value) => (value - span.start) * 100 / (span.end - span.start) + "%";
  return (
    <div className="ef-replay-slider">
      <div aria-hidden="true" className="ef-replay-track">
        <div style={{ width: offset(day) }} />
        {replayTicks(span).map((tick) => <i key={tick} style={{ left: offset(tick) }} />)}
        {marks.map((mark) => <b key={mark.day} data-outcome={mark.outcome} style={{ left: offset(mark.day) }} />)}
      </div>
      <input type="range" min={span.start} max={span.end} value={day}
        onPointerDown={() => { if (playing) seek(day); }} onChange={(event) => seek(Number(event.target.value))}
        aria-label="Day of the turn" aria-valuetext={date} />
    </div>
  );
};

export default function WarReportReplay({ controls, day, select, mobile, foldedNow, contact }) {
  const { span, panelWidth, playing, speed, changeSpeed, toggle, next, marks, seek, exit } = controls;
  const date = formatGameDateReadable(addGameDays(span.date, day), "D MMM YYYY");
  const playLabel = playing ? "Pause" : day === span.end ? "Replay" : "Play";
  const dock = (
    <div data-oh-review-day={day} className="ef-war-replay" data-mobile={mobile} data-folded={foldedNow}
      style={mobile ? undefined : { right: panelWidth }}>
      <div className="ef-replay-dock">
        <div className="ef-replay-date">
          <span className="ef-report-label">Turn replay</span>
          <strong data-no-translate="">{date}</strong>
          <span>Day {day - span.start} of {span.end - span.start}</span>
        </div>
        <div className="ef-replay-transport">
          <div className="ef-replay-keys">
            <button type="button" aria-label="Previous day" title="Previous day" disabled={day === span.start} onClick={() => seek(day - 1)}>
              <WarIcon name="back" size="1.45em" />
            </button>
            <button type="button" data-oh-review-play="" className="ef-replay-primary" aria-label={playLabel} title={playLabel} onClick={toggle}>
              <WarIcon name={playing ? "pause" : "play"} size="1.45em" /><span>{playLabel}</span>
            </button>
            <button type="button" aria-label="Next day" title="Next day" disabled={day === span.end} onClick={() => seek(day + 1)}>
              <WarIcon name="rewind" size="1.45em" />
            </button>
            <button type="button" aria-label="Change playback speed" title="Change playback speed" onClick={changeSpeed}>
              <span data-no-translate="">{speed}×</span>
              <span aria-hidden="true" className="ef-replay-rate" data-speed={speed}><i /><i /><i /></span>
            </button>
            <button type="button" className="ef-replay-next" disabled={!next} aria-label="Next battle" title="Next battle"
              onClick={() => select(next)}>
              <WarIcon name="sword" size="1.2em" /><span>Next battle</span>
            </button>
          </div>
          <ReplayTimeline {...{ span, marks, day, date, playing, seek }} />
        </div>
        <div className="ef-replay-exit">
          <button type="button" data-oh-review-exit="" onClick={exit}>
            <WarIcon name="undo" size="1.2em" /> Back to orders
          </button>
        </div>
        {mobile && foldedNow && contact && <button className="ef-replay-contact" type="button" onClick={() => select(contact)}>
          <span data-no-translate="">{contact.attacker.members.join(", ")}</span>
          <WarIcon name="sword" size="1.2em" />
          <span data-no-translate="">{contact.defender.members.join(", ")}</span>
          <WarIcon name="chevron" size="1em" />
        </button>}
      </div>
    </div>
  );
  // Inside an expanded phone sheet, keep the controls in its scroll flow.
  return mobile && !foldedNow ? dock : createPortal(dock, document.body);
}
