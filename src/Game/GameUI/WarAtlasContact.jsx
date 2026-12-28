/*! erafield - the selected replay engagement above the front. AGPL-3.0-or-later. */
import React, { useMemo } from "react";
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { useWarRoom } from "../Map/warRoomStore.js";
import { WarFlag, WarIcon } from "./WarAtlasKit.jsx";
import { inspectWarBattle } from "./warBattleInspect.js";
import { Outcome } from "./warReportPanel.jsx";
import { mainContact, lastEngagement, placeOf } from "./warReport.js";
import { warReviewSpan } from "./warReview.js";

function Force({ force }) {
  return <span className="ewa-combatant">
    <WarFlag name={force.members[0]} width="1.85em"/>
    <span title={force.members.join(", ")} data-no-translate>{force.members[0]}</span>
    {force.members.length > 1 && <small>+{force.members.length - 1}</small>}
    <b>×{force.count}</b>
  </span>;
}

export default function WarAtlasContact({ record, country, gameDate }) {
  const day = useWarRoom(state => state.reviewDay);
  const focus = useWarRoom(state => state.focusedBattle);
  const battlefield = useWarRoom(state => state.battlefield);
  const span = useMemo(() => warReviewSpan(record, gameDate), [record, gameDate]);
  const reports = useMemo(() => day == null || !span || record.name !== battlefield ? [] :
    frontEngagements(record, country, day, gameDate).filter(entry => entry.day >= span.start),
  [record, country, day, gameDate, span, battlefield]);
  if (!span || day == null || day < span.start || day > span.end) return null;
  const entry = mainContact(reports, day, focus);
  if (!entry) {
    const back = lastEngagement(reports, span, day);
    if (!back) return null;
    const last = reports.at(-1);
    return <button type="button" className="ewa-contact ewa-last" data-ef-last-battle=""
      onClick={() => inspectWarBattle(record.name, back.id, back.day)}>
      <WarIcon name="book" color="#e2c680" size="1.35em"/>
      <span>Review last contact</span>
      <span data-no-translate>{placeOf(last)} · {formatGameDateShort(last.date)}</span>
      <WarIcon name="chevron" size="1.2em"/>
    </button>;
  }
  const success = (entry.ours === "attacker") === entry.advanced;
  return <button type="button" className="ewa-contact" data-ef-contact={entry.id} data-gained={success}
    title="Inspect battle" onClick={() => inspectWarBattle(record.name, entry.id)}>
    <span className="ewa-flash">
      <WarIcon name={entry.advanced ? "rise" : "shield"} size="1.25em"/>
      <strong data-no-translate>{placeOf(entry)}</strong>
      <span><Outcome entry={entry} />{entry.advanced && <> · {entry.km} km</>}</span>
      <WarIcon name="chevron" size="1.1em"/>
    </span>
    <span className="ewa-sides">
      <Force force={entry.attacker}/>
      <WarIcon name="sword" color="#e2c680" size="1.2em"/>
      <Force force={entry.defender}/>
    </span>
  </button>;
}
