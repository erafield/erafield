/*! erafield - War Room inline battle reports. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useRef } from "react";
import { addGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { focusWarPoint, WarFlag, WarIcon } from "./WarAtlasKit.jsx";
import { readAssaults } from "../../runtime/fronts/frontage.js";
import { contactSummary, dayStrength, placeOf } from "./warReport.js";
import { BattleLosses, ContactLosses, DailyLosses } from "./warReportLosses.jsx";
import WarReportReplay from "./warReportReplay.jsx";
import "./warReport.css";

// Shared by the inline report and the mobile dialog.
export const Kind = ({ kind }) => {
  if (kind === "armor") return <>Armour</>;
  if (kind === "artillery") return <>Artillery</>;
  return <>Infantry</>;
};

export const Outcome = ({ entry }) => {
  if (entry.ours === "attacker") return entry.advanced ? <>We advanced</> : <>Our attack stalled</>;
  return entry.advanced ? <>Enemy advanced</> : <>Our line held</>;
};

export const BattleEffects = ({ entry, style }) => {
  if (!entry.terrain && !entry.works && !entry.wall && !entry.flanked) return null;
  return <ul style={style}>
    {entry.terrain && <li>Rough ground favoured the defence.</li>}
    {entry.works && <li>Defenders fought from prepared positions.</li>}
    {entry.wall && <li>Fortifications obstructed the attack.</li>}
    {entry.flanked && <li>A flanking attack weakened the defence.</li>}
  </ul>;
};

const UnitName = ({ unit }) => unit.name
  ? <><span data-no-translate="">{unit.name}</span> · <Kind kind={unit.kind} /></>
  : <><Kind kind={unit.kind} /> {unit.index + 1}</>;

const UnitMark = ({ kind }) => {
  if (kind === "infantry") return <WarIcon name="land" size="1.12em" />;
  return <svg viewBox="0 0 24 24" width="1.12em" height="1.12em" aria-hidden="true">
    {kind === "armor" ? <ellipse cx="12" cy="12" rx="9" ry="5" stroke="currentColor" strokeWidth="1.6" fill="none" />
      : <circle cx="12" cy="12" r="4" fill="currentColor" />}
  </svg>;
};

// Show both armies before showing any individual unit. Compare each side
// with its own strength at contact. Neither bar represents odds of victory.
const ReportForce = ({ force, ours, attacking }) => (
  <section className="ef-report-force" data-ours={ours}>
    <span className="ef-report-label">{attacking ? <>Attacking</> : <>Defending</>}</span>
    <header>
      {force.members.length === 1 && <WarFlag name={force.members[0]} width="2.05em" />}
      <strong data-no-translate="">{force.members.join(", ")}</strong>
    </header>
    <BattleLosses force={force} color="var(--side)" />
    <span>{force.count === 1 ? <>1 formation</> : <>{force.count} formations</>}</span>
    <strong data-no-translate=""><span className="ef-report-before">{force.before}% → </span>{force.strength}%</strong>
    <div className="ef-report-bar" aria-hidden="true">
      <div style={{ "--initial": force.before / 100, transform: "scaleX(" + force.strength / 100 + ")" }} />
      <i style={{ left: force.before + "%" }} />
    </div>
  </section>
);

const BattleSummary = ({ entry, playing, inspect, returnFocus }) => (
  <>
    <div className="ef-report-title">
      <h2 id="oh-battle-title">
        {entry.place ? <>Battle of <span data-no-translate="">{entry.place}</span></> : <span data-no-translate="">{placeOf(entry)}</span>}
      </h2>
      {inspect ? <button ref={returnFocus} type="button" className="ef-report-inspect" data-oh-battle-open="" onClick={() => inspect(entry)}>
        Inspect <WarIcon name="chevron" size="1em" />
      </button> : <button type="button" className="ef-report-icon" aria-label="Show battle on map" title="Show battle on map"
        onClick={() => focusWarPoint(entry.lng, entry.lat)}><WarIcon name="loc" size="1.55em" /></button>}
    </div>
    <div className="ef-report-duel" data-playing={playing} key={entry.id}>
      <ReportForce force={entry.attacker} ours={entry.ours === "attacker"} attacking />
      <WarIcon name="sword" size="1.45em" />
      <ReportForce force={entry.defender} ours={entry.ours === "defender"} />
    </div>
    <div className="ef-report-outcome" data-gained={(entry.ours === "attacker") === entry.advanced}>
      <WarIcon name={entry.advanced ? "rise" : "shield"} size="1.4em" />
      <div>
        <strong><Outcome entry={entry} /></strong>
        {entry.advanced && <div>Farthest advance in combat {entry.km} km</div>}
      </div>
    </div>
  </>
);

const FormationList = ({ force, ours }) => (
  <section className="ef-report-units" data-ours={ours}>
    <strong data-no-translate="">{force.members.join(", ")}</strong>
    <ul>
      {force.units.map((unit) => (
        <li key={unit.index}>
          <UnitMark kind={unit.kind} />
          <span>
            <UnitName unit={unit} />
            {force.members.length > 1 && <span data-no-translate=""> · {unit.owner}</span>}
          </span>
          <strong data-no-translate=""><span className="ef-report-before">{unit.before}% → </span>{unit.strength}%</strong>
        </li>
      ))}
    </ul>
    {force.count > force.units.length && <div>And {force.count - force.units.length} more</div>}
  </section>
);

const InlineReport = ({ events, index, select, dismiss }) => {
  const entry = events[index];
  const report = useRef(null);
  useEffect(() => {
    report.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    // Consume one Escape before the War Room's own step-out handler.
    const escape = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [dismiss]);
  return (
    <article ref={report} data-oh-battle-detail="" tabIndex={-1} aria-labelledby="oh-battle-title">
      <header className="ef-report-line">
        <span className="ef-report-label" data-no-translate="">{formatGameDateReadable(entry.date, "D MMM YYYY")}</span>
        {events.length > 1 && <nav aria-label="Battle reports">
          <button type="button" aria-label="Previous" title="Previous engagement" disabled={!index} onClick={() => select(events[index - 1])}>
            <WarIcon name="arrow" size="1.2em" />
          </button>
          <span>{index + 1} of {events.length}</span>
          <button type="button" aria-label="Next" title="Next engagement" disabled={index === events.length - 1} onClick={() => select(events[index + 1])}>
            <WarIcon name="arrow" size="1.2em" />
          </button>
        </nav>}
        <button type="button" className="ef-report-icon" aria-label="Close" title="Close" onClick={dismiss}>
          <WarIcon name="close" size="1.3em" />
        </button>
      </header>
      <BattleSummary entry={entry} />
      <div className="ef-report-notes">
        {entry.attacker.casualties != null && <>Casualties count combat losses before replacements. </>}
        Strength compares first contact with the end of the day, including replacements.
        <BattleEffects entry={entry} />
      </div>
      <FormationList force={entry.attacker} ours={entry.ours === "attacker"} />
      <FormationList force={entry.defender} ours={entry.ours === "defender"} />
    </article>
  );
};

const DaySummary = ({ record, side, span, day }) => {
  const { count, strength } = dayStrength(record, side, day);
  return <section data-oh-day-report="">
    <div className="ef-report-line">
      <span className="ef-report-label">Field report</span>
      <strong data-no-translate="">{formatGameDateReadable(addGameDays(span.date, day), "D MMM YYYY")}</strong>
    </div>
    <div className="ef-report-line ef-report-readings">
      <span>Friendly formations <strong>{count}</strong></span>
      <span>Average strength <strong>{strength}%</strong></span>
    </div>
    <div className="ef-report-bar" aria-hidden="true"><div style={{ width: strength + "%" }} /></div>
    <DailyLosses {...{ record, span, day, side }} />
  </section>;
};

// This describes how the turn ended. Never show it during an earlier day.
export const AssaultReturn = ({ record, country, date }) => {
  if (!country || !date || record?.asOf !== date) return null;
  const [row] = readAssaults(record.assaults, record, country);
  if (!row) return null;
  const { held, moving, stalled, ended } = row;
  const total = held + moving + stalled + ended;
  return <section className="ef-line-return" data-ef-assault-return={total}>
    <header><span>Frontal assault</span><time data-no-translate="">{formatGameDateReadable(date, "D MMM YYYY")}</time></header>
    <div className="ef-line-tally" aria-hidden="true">
      {[held, moving, stalled, ended].map((n, i) => <i key={i} style={{ flexGrow: n }} />)}
    </div>
    <div className="ef-line-count">
      {held > 0 && <span><b>{held}</b> Reached the line</span>}
      {moving > 0 && <span><b>{moving}</b> Still ordered forward</span>}
      {stalled > 0 && <span><b>{stalled}</b> Stalled</span>}
      {ended > 0 && <span><b>{ended}</b> Other orders ended</span>}
    </div>
    {held > 0 && <p>Arrivals switched to Hold. Use Release to return them to their general.</p>}
    {stalled > 0 && <p>Stalled routes ended. Select those formations to give fresh orders.</p>}
  </section>;
};

const CombatSummary = ({ events }) => {
  const { attacks, gains, defences, held } = contactSummary(events);
  if (!attacks && !defences) return null;
  return <div className="ef-contact-summary" data-ef-contact-count={attacks + defences}>
    {attacks > 0 && <div><WarIcon name="rise" size="1.25em" />Attacks that gained ground <b>{gains} / {attacks}</b></div>}
    {defences > 0 && <div><WarIcon name="shield" size="1.25em" />Defences that held <b>{held} / {defences}</b></div>}
  </div>;
};

const EmptyReport = ({ record, reviewing }) => {
  if (reviewing) return <>No reported contact on this day.</>;
  if (record.status === "frozen") return <>Ceasefire</>;
  if (!record.replay?.e) return <>No combat reported yet. Orders take effect when time advances.</>;
  if (!Array.isArray(record.engagements)) return <>No battle reports for this turn.</>;
  return <>No assaults reported by our troops so far.</>;
};

const ReportList = ({ record, controls, reviewDay, events, select, returnTo }) => {
  const { side, span, start, blocked, playing } = controls;
  const reviewing = reviewDay != null && !!span;
  const latest = events.at(-1);
  const today = latest && record.status === "active" && latest.day === (record.replay?.until ?? record.replay?.e);
  const contacts = events.slice().reverse();
  if (reviewing) contacts.shift();
  const returnFocus = useRef(null);
  useEffect(() => {
    returnFocus.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="ef-report-list">
      {reviewing ? <>
        <DaySummary {...{ record, side, span }} day={reviewDay} />
        <CombatSummary events={events} />
        {reviewDay === span.end && <AssaultReturn record={record} country={controls.country} date={controls.date} />}
        {latest && <div className="ef-report-feature">
          <BattleSummary entry={latest} playing={playing} inspect={select} returnFocus={latest.id === returnTo ? returnFocus : null} />
        </div>}
      </> : <>
        <span className="ef-report-label">{record.status === "frozen" ? <>Ceasefire</> : <>At war with</>}</span>
        <h2 data-no-translate="">{record.sides[1 - side].join(", ")}</h2>
        {span && <button type="button" className="ef-report-watch" data-oh-review-start="" onClick={start} disabled={blocked}>
          <WarIcon name="play" size="1.25em" /> Watch turn
        </button>}
        <AssaultReturn record={record} country={controls.country} date={controls.date} />
        <CombatSummary events={events} />
      </>}
      {(!reviewing || !latest || contacts.length > 0) && <h3>Engagements</h3>}
      {!events.length && <EmptyReport record={record} reviewing={reviewing} />}
      {contacts.map((entry) => (
        <button className="ef-report-contact" key={entry.id} type="button" onClick={() => select(entry)}
          data-oh-battle-open={entry === latest ? "" : undefined} ref={entry.id === returnTo ? returnFocus : null}>
          <span>
            {!reviewing && <span className="ef-report-label">
              {entry === latest && <>{today ? <>In combat</> : <>Last combat</>} · </>}
              <span data-no-translate="">{formatGameDateReadable(entry.date)}</span>
            </span>}
            <strong data-no-translate="">{placeOf(entry)}</strong>
            <span><Outcome entry={entry} />{entry.advanced && <> · {entry.km} km</>}</span>
            <span>{entry.attacker.count} attacking · {entry.defender.count} defending</span>
            <ContactLosses entry={entry} />
          </span>
          <WarIcon name="chevron" size="1.25em" />
        </button>
      ))}
    </section>
  );
};

export default function WarReportPanel({ record, controls, reviewDay, events, index, select, dismiss }) {
  const [returnTo, setReturnTo] = React.useState(null);
  const close = React.useCallback(() => {
    setReturnTo(events[index]?.id);
    dismiss();
  }, [events, index, dismiss]);
  return <>
    {controls.reportsVisible && <div className="ef-war-reports" data-oh-war-battle="" onFocus={returnTo ? () => setReturnTo(null) : undefined}>
      {index >= 0
        ? <InlineReport {...{ events, index, select }} dismiss={close} />
        : <ReportList {...{ record, controls, reviewDay, events, select, returnTo }} />}
    </div>}
    {reviewDay != null && controls.span && <WarReportReplay {...{ controls, select }} day={reviewDay} />}
  </>;
}
