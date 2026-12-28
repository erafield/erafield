/*! erafield - War Room land engagements. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { battlefieldSideOf } from "../../runtime/fronts/record.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { onInspectWarBattle } from "./warBattleInspect.js";
import { dayContacts, placeOf } from "./warReport.js";
import { BattleLosses } from "./warReportLosses.jsx";
import WarReportPanel, { BattleEffects, Kind, Outcome } from "./warReportPanel.jsx";
import WarReportReplay from "./warReportReplay.jsx";
import { AMBER, BONE, BONE_SOFT, BRASS, STEEL, STENCIL, keyStyle, plateStyle, stencilStyle, trayStyle } from "./warRoomTheme.js";

const FRIEND = "#93dac7";
const FOE = "#ffab91";
const note = { color: BONE_SOFT, fontSize: "0.76rem", lineHeight: 1.4 };
const row = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" };
const headline = { fontFamily: STENCIL, fontWeight: 700, fontSize: "1.03rem", lineHeight: 1.18 };
const stamp = { ...stencilStyle, fontSize: "0.72rem", letterSpacing: "0.1em" };
const dateOf = (entry) => formatGameDateReadable(entry.date, "D MMM YYYY");

const Formation = ({ unit, coalition }) => (
  <li style={{ borderTop: "1px solid " + STEEL.lip, padding: "0.4rem 0" }}>
    <div style={{ ...row, alignItems: "baseline", gap: "0.15rem 0.4rem" }}>
      <strong style={{ fontSize: "0.82rem" }}>
        {unit.name ? <span data-no-translate="">{unit.name}</span> : <><Kind kind={unit.kind} /> · {unit.index + 1}</>}
      </strong>
      <span data-no-translate="" style={{ fontSize: "0.75rem" }}>{unit.before}% → {unit.strength}%</span>
    </div>
    {unit.name || coalition ? (
      <div style={note}>
        {unit.name ? <Kind kind={unit.kind} /> : null}
        {unit.name && coalition ? " · " : null}
        {coalition ? <span data-no-translate="">{unit.owner}</span> : null}
      </div>
    ) : null}
  </li>
);

const Army = ({ force, ours, attacking }) => {
  const color = ours ? FRIEND : FOE;
  return (
    <section style={{ ...trayStyle(), minWidth: 0, padding: "0.7rem", borderTop: "3px solid " + color }}>
      <div style={{ ...row, ...stamp, color }}>
        <span>{attacking ? <>Attacking</> : <>Defending</>}</span>
        {ours && <span>Our side</span>}
      </div>
      <div data-no-translate="" style={{ ...headline, marginTop: "0.32rem" }}>{force.members.join(", ")}</div>
      <div style={{ ...note, marginTop: "0.25rem" }}><BattleLosses force={force} color={color} /></div>
      <div style={{ ...row, ...note, marginTop: "0.6rem" }}>
        <span>{force.count === 1 ? <>1 formation</> : <>{force.count} formations</>}</span>
        <strong data-no-translate="" style={{ color, fontSize: "0.88rem" }}>{force.before}% → {force.strength}%</strong>
      </div>
      <div aria-hidden="true" style={{ background: STEEL.seam, position: "relative", height: "0.42rem", margin: "0.34rem 0 0.75rem" }}>
        <div style={{ background: color, width: force.strength + "%", height: "100%" }} />
        <div style={{ position: "absolute", right: (100 - force.before) + "%", top: -2, bottom: -2, width: 2, background: BONE }} />
      </div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {force.units.map((unit) => <Formation key={unit.index} unit={unit} coalition={force.members.length > 1} />)}
      </ul>
      {force.units.length < force.count && <div style={note}>And {force.count - force.units.length} more</div>}
    </section>
  );
};

// Keep the report above the folded phone drawer, and trap focus while the map
// is covered. Escape dismisses this detail without closing the War Room too.
const BattleDetail = ({ events, index, select, dismiss }) => {
  const dialog = useRef(null);
  const entry = events[index];
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    const escape = (event) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      element.close();
    };
  }, [dismiss]);
  return createPortal(
    <dialog
      ref={dialog} data-oh-battle-detail="" aria-labelledby="oh-battle-title"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === dialog.current) dismiss(); }}
      style={{
        ...plateStyle(), color: BONE, border: "1px solid " + BRASS, borderRadius: "4px", padding: 0,
        boxShadow: "0 10px 60px rgba(0,0,0,0.65)", boxSizing: "border-box", width: "min(37rem, 95vw)",
        maxWidth: "95vw", maxHeight: "88dvh", overflowY: "auto", overscrollBehavior: "contain",
        fontFamily: "sans-serif", fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere",
      }}
    >
      <div style={{ padding: "0.9rem" }}>
        <header style={row}>
          <div style={{ flex: "1 1 11rem" }}>
            <div style={stamp}>Battle report · <span data-no-translate="">{dateOf(entry)}</span></div>
            <h2 id="oh-battle-title" data-no-translate="" style={{ ...headline, margin: "0.22rem 0 0", fontSize: "1.36rem" }}>{placeOf(entry)}</h2>
          </div>
          <button type="button" className="oh-tap" style={keyStyle(false, false)} onClick={dismiss}>Close</button>
        </header>
        <div style={{ ...row, margin: "0.8rem 0", padding: "0.45rem 0", borderTop: "1px solid " + STEEL.lip, borderBottom: "1px solid " + STEEL.lip }}>
          <strong style={{ ...headline, color: AMBER }}><Outcome entry={entry} /></strong>
          {entry.advanced && <span style={note}>Farthest attacking unit moved {entry.km} km in combat.</span>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.55rem" }}>
          <Army force={entry.attacker} ours={entry.ours === "attacker"} attacking />
          <Army force={entry.defender} ours={entry.ours === "defender"} />
        </div>
        <p style={{ ...note, margin: "0.55rem 0 0" }}>{entry.attacker.casualties != null && <>Casualties count combat losses before replacements. </>}Average strength at contact and at day's end includes replacements.</p>
        <BattleEffects entry={entry} style={{ color: BONE, paddingLeft: "1.05rem", fontSize: "0.82rem", lineHeight: 1.5 }} />
        {events.length > 1 && (
          <nav aria-label="Battle reports" style={{ ...row, borderTop: "1px solid " + STEEL.lip, paddingTop: "0.7rem", marginTop: "0.7rem" }}>
            <button type="button" className="oh-tap" disabled={!index} style={keyStyle(false, !index)} onClick={() => select(events[index - 1])}>Previous</button>
            <span data-no-translate="" style={note}>{index + 1} / {events.length}</span>
            <button type="button" className="oh-tap" disabled={index === events.length - 1} style={keyStyle(false, index === events.length - 1)} onClick={() => select(events[index + 1])}>Next</button>
          </nav>
        )}
      </div>
    </dialog>,
    document.body,
  );
};

// The map and drawer use exactly the same membership and replay cutoff. No
// marker payload can inject a force or bypass the selected date.
export default function WarBattle({ record, country, date, open = true, reviewDay = null, foldedNow, onInspect, onRelease, atlas, controls }) {
  const [picked, setPicked] = useState(null);
  const active = open && !record?.home && record?.status !== "standing" && battlefieldSideOf(record, country) >= 0;
  const { last, playing } = controls;
  const showReports = atlas ? controls.showReports : undefined;
  const reportsVisible = !atlas || controls.reportsVisible;
  const events = useMemo(() => {
    if (!active) return [];
    return dayContacts(frontEngagements(record, country, reviewDay, date), reviewDay);
  }, [active, record, country, reviewDay, date]);
  const dismiss = React.useCallback(() => {
    if (picked) onRelease(picked.id);
    setPicked(null);
  }, [picked, onRelease]);
  const select = React.useCallback((entry) => {
    if (!entry || !onInspect(entry)) return;
    showReports?.();
    setPicked({ id: entry.id, day: reviewDay == null ? null : entry.day, record, country, date });
  }, [onInspect, showReports, reviewDay, record, country, date]);
  useEffect(() => {
    if (!active || (!events.length && !last)) return undefined;
    return onInspectWarBattle((name, id, day) => {
      if (name !== record.name) return;
      if (day == null) select(events.find((entry) => entry.id === id));
      else if (last && last.id === id && last.day === day) select(last);
    });
  }, [active, events, last, record, select]);
  const index = active && !playing && picked?.record === record && picked.country === country && picked.date === date
    && picked.day === reviewDay ? events.findIndex((entry) => entry.id === picked.id) : -1;
  useEffect(() => {
    if (picked && (index === -1 || !reportsVisible)) dismiss();
  }, [picked, index, reportsVisible, dismiss]);
  if (!active) return null;
  if (atlas) return <WarReportPanel {...{ record, reviewDay, events, index, select, dismiss, controls }} />;
  const latest = events.at(-1);
  const current = reviewDay ?? record.replay?.until ?? record.replay?.e;
  const today = latest && latest.day === current && (reviewDay !== null || record.status === "active");
  const opponents = latest ? [...new Set(events.filter((entry) => entry.day === latest.day)
    .flatMap((entry) => (entry.ours === "attacker" ? entry.defender : entry.attacker).members))] : [];
  return (
    <>
      {reviewDay != null && controls.span && <WarReportReplay {...{ controls, select, foldedNow }} mobile day={reviewDay} contact={latest} />}
      {!foldedNow && reviewDay == null && (
        <section data-oh-war-battle="" style={{ ...trayStyle(), margin: "0 0 0.7rem", padding: "0.6rem 0.65rem", overflowWrap: "anywhere" }}>
          {latest ? (
            <div style={row}>
              <div style={{ minWidth: 0, flex: "1 1 9rem" }}>
                <div style={stamp}>
                  {today ? <>In combat</> : <>Last combat</>} · <span data-no-translate="">{dateOf(latest)}</span>
                </div>
                <div style={{ marginTop: "0.2rem", ...headline }}>Against <span data-no-translate="">{opponents.join(", ")}</span></div>
                <div style={note}><span data-no-translate="">{placeOf(latest)}</span> · <Outcome entry={latest} /></div>
              </div>
              <button data-oh-battle-open="" className="oh-tap" type="button" style={keyStyle(false, false)} onClick={() => select(latest)}>Inspect</button>
            </div>
          ) : (
            <div style={note}>
              {record.status === "frozen" && reviewDay === null ? <>Ceasefire</>
                : !record.replay?.e ? <>No combat reported yet. Orders take effect when time advances.</>
                : !Array.isArray(record.engagements) ? <>No battle reports for this turn.</>
                  : <>No assaults reported by our troops so far.</>}
            </div>
          )}
        </section>
      )}
      {index >= 0 && <BattleDetail events={events} index={index} select={select} dismiss={dismiss} />}
    </>
  );
}
