/*! erafield - scripted event history rehearsal. AGPL-3.0-or-later (see LICENSE). */
import React, { useState } from "react";
import { scriptedImpactType } from "../../../server/scriptedImpacts.js";
import { scriptedIncumbent, rehearseHistory } from "./scriptedEventAuthoring.js";

export function HistoryCriteria({ outcome = false, value, onChange }) {
  return <label className="se-criteria">
    {outcome ? "What else must be true for this outcome? (optional)" : "What must already be true? (optional)"}
    <textarea rows={3} maxLength={1000} value={value || ""}
      placeholder={outcome ? "An opposition party has enough votes to form a government." :
        "The coalition withdrew its support because of the border incident."}
      onChange={e => onChange(e.target.value)} />
    <small>{value?.length || 0} / 1000</small>
  </label>;
}

export function ExpectedIncumbent({ row, world, onChange }) {
  const current = scriptedIncumbent(world, row);
  return <div className="se-history">
    <label>Expected incumbent
      <input maxLength={160} value={row.expectedIncumbent || ""} aria-invalid={!row.expectedIncumbent?.trim()}
        onChange={e => onChange(e.target.value)} />
    </label>
    <small>Enter the person's ID, or their exact name if they have no ID. A replacement keeps the office.</small>
    {current && <button className="se-button" type="button" onClick={() => onChange(current)}>
      Use current incumbent · {current}
    </button>}
  </div>;
}

function Vacancy({ row, world }) {
  const current = scriptedIncumbent(world, row);
  return <>
    {" · "}{row.office === "headOfGovernment" ? "Head of government" : row.office === "headOfState" ? "Head of state" : "Select impact value"}
    <div>Expected incumbent · {row.expectedIncumbent || "Missing"}</div>
    <div>Current incumbent · {current || "Unknown"}</div>
    {current && row.expectedIncumbent && current !== row.expectedIncumbent.trim() &&
      <em>This vacancy would be blocked in the current world.</em>}
  </>;
}

function Episode({ entry, world }) {
  return <div className="se-episode">
    <strong data-no-translate>{entry.title || entry.text}</strong>
    {entry.title && <div data-no-translate>{entry.text}</div>}
    {(entry.trigger?.criteria || entry.criteria) && <p data-no-translate>{entry.trigger?.criteria || entry.criteria}</p>}
    {entry.impactRows?.map((row, i) => <div key={i}>
      {scriptedImpactType(row.type)?.label} · {row.polity || row.actor || row.to}
      {row.type === "vacate_office" && <Vacancy row={row} world={world} />}
    </div>)}
  </div>;
}

// The evidence packet retains native field names for the model. Translate the
// office for the author without modifying the record or a narrative title.
function EvidenceTitle({ record }) {
  const office = record.id.startsWith("office:") && record.id.split(":").at(-1);
  if (!["headOfGovernment", "headOfState"].includes(office) || !record.title.endsWith(" " + office))
    return <span data-no-translate>{record.title}</span>;
  return <><span data-no-translate>{record.title.slice(0, -office.length - 1)}</span>
    {" · "}{office === "headOfGovernment" ? "Head of government" : "Head of state"}</>;
}

// Mount only on request. Closing the rehearsal discards every temporary
// selection. It has no reference to the editor's patch or save callbacks.
function Rehearsal({ event, world }) {
  const [selected, setSelected] = useState([]);
  const preview = rehearseHistory(event, world, selected);
  if (!preview) return <p>Enter a valid event date or range.</p>;
  const { records, warnings, conditions, outcomes } = preview;
  return <div className="se-rehearsal">
    <strong>Before {event.date} · {event.trigger.percent ?? 100}% if eligible</strong>
    {event.endDate && <small>The preview uses the earliest possible date.</small>}
    <small>Only saved starting history and the current world are shown. Future events, player choices and earlier scripted decisions may change the result.</small>
    <small>No AI request, roll or saved decision. Review the evidence yourself.</small>
    {conditions.results.length > 0 && <div>
      Conditions met · {conditions.matchedCount} / {conditions.results.length}
      <small> · {conditions.requiredCount} required</small>
      {!conditions.matched && <div><em>Some required conditions are missing or cannot be checked here.</em></div>}
    </div>}
    <Episode entry={event} world={world} />
    <strong>Available evidence</strong>
    {records.length === 0 && <small>No records available here.</small>}
    {warnings.map((warning, index) => <small key={index}>{warning}</small>)}
    <div className="se-records">
      {records.map(record => <details key={record.id}>
        <summary>{record.id.startsWith("event:") ? record.date : "Current world"} · <EvidenceTitle record={record} /></summary>
        <p data-no-translate>{record.summary}</p>
      </details>)}
    </div>
    {outcomes.length > 0 && <>
      <strong>Try different endings</strong>
      <small>Mark outcomes you think the evidence supports to compare their odds if the event fires.</small>
      {outcomes.map(({ entry, weight, share }, index) => <div className="se-ending" key={index}>
        <label><input type="checkbox" checked={selected.includes(index)} disabled={!weight}
          onChange={e => setSelected(e.target.checked ? [...selected, index] : selected.filter(i => i !== index))} />
          Outcome {index + 1} · {share}%
        </label>
        <Episode entry={entry} world={world} />
      </div>)}
      {!selected.length && <small>Without an eligible outcome, the whole event is skipped.</small>}
    </>}
  </div>;
}

export function ScriptedHistory({ event, world, rules, onChange }) {
  const [open, setOpen] = useState(false);
  const enabled = rules.mode === "history";
  return <section className="se-history">
    <label><input type="checkbox" checked={enabled} onChange={e => {
      setOpen(false);
      onChange({ mode: e.target.checked ? "history" : "rules" });
    }} /> Check campaign history</label>
    <small>Ask the AI to check the event and its outcomes against earlier campaign history before rolling. This can add requests.</small>
    {enabled && <>
      <small>Use Conditions for exact rules. Explain causes here. If the evidence falls short, the event is skipped. A failed check stays pending for retry.</small>
      <small>Campaign history checks require a single-player game.</small>
      <small>Older versions skip these events and can erase their rules when saving.</small>
      <HistoryCriteria value={rules.criteria} onChange={criteria => onChange({criteria})} />
      <button type="button" className="se-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Close preview" : "Test against history"}
      </button>
      {open && <Rehearsal event={event} world={world} />}
    </>}
  </section>;
}
