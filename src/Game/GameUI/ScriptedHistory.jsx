/*! erafield - scripted event history rehearsal. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useState } from "react";
import { scriptedImpactType } from "../../../server/scriptedImpacts.js";
import { scriptedIncumbent, rehearseHistory, previewOutcomeShares } from "./scriptedEventAuthoring.js";

function HistoryNote({ label, ariaLabel, placeholder, hint, value, onChange }) {
  return <label className="se-criteria">
    <span className="se-criteria-title">{label}<small>Optional</small></span>
    <textarea rows={2} maxLength={1000} value={value || ""}
      aria-label={ariaLabel} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
    <span className="se-criteria-foot">
      <small>{hint}</small>
      <small>{value?.length || 0} / 1000</small>
    </span>
  </label>;
}

export function HistoryCriteria({ outcome = false, value, onChange, blocker, onBlockerChange }) {
  return <div className={"se-requirements" + (outcome ? " se-outcome-rule" : "")}>
    <HistoryNote
      label={outcome ? "What does this outcome require?" : "What must have happened first?"}
      ariaLabel={outcome ? "Outcome history requirement" : "Event history requirement"}
      placeholder={outcome ? "An opposition party has enough votes to form a government." :
        "A coalition partner withdrew support because of a border incident."}
      hint={outcome ? "This applies only to this outcome." : "Describe the cause. Leave blank to use the event text alone."}
      value={value} onChange={onChange} />
    <HistoryNote
      label={outcome ? "What would prevent this outcome?" : "What would prevent this event?"}
      ariaLabel={outcome ? "Outcome history blocker" : "Event history blocker"}
      placeholder={outcome ? "The opposition leader resigned." : "The coalition partners signed a new agreement."}
      hint={outcome ? "Only evidence that this happened rules out this outcome." :
        "Only evidence that this happened stops the event. Missing evidence does not."}
      value={blocker} onChange={onBlockerChange} />
  </div>;
}

function BlockerTest({ text, checked, onChange }) {
  return text?.trim() ? <label className="se-blocker-test">
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span><small>Assume this happened</small><span data-no-translate>{text}</span></span>
  </label> : null;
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

function Effects({ entry, world }) {
  return entry.impactRows?.map((row, i) => <div className="se-effect" key={i}>
    {scriptedImpactType(row.type)?.label} &middot; <span data-no-translate>{row.polity || row.actor || row.to}</span>
    {row.type === "vacate_office" && <Vacancy row={row} world={world} />}
  </div>);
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

// Preview selections are local to this event. Closing the preview clears them.
// Toggling eligible endings reuses the starting evidence and never calls AI.
export function HistoryPreview({ event, world, onEdit }) {
  const snapshot = useMemo(() => rehearseHistory(event, world), [event, world]);
  const [choices, setSelected] = useState([]);
  const [blocked, setBlocked] = useState(false);
  const [excluded, setExcluded] = useState([]);
  const selected = blocked ? [] : choices.filter(i => !excluded.includes(i));
  if (!snapshot) return <div className="se-no-preview">
    <strong>Set the event date first</strong>
    <p>The preview can only show records from before the event. Enter a valid date or date range.</p>
    <button className="se-button se-primary" type="button" onClick={()=>onEdit("event")}>Edit event</button>
  </div>;
  const { records, warnings, conditions } = snapshot;
  const outcomes = previewOutcomeShares(event.outcomes, selected);
  const available = outcomes.flatMap(({weight, entry}, i) => !blocked && !excluded.includes(i) && weight && entry.text?.trim() ? [i] : []);
  const hasBranches = outcomes.length > 0;
  return <div className="se-preview">
    <div className="se-preview-head">
      <div>
        <h2>Test against history</h2>
        <p>Review the starting world and try different endings. The AI checks the actual campaign during play.</p>
      </div>
      <span>No AI call or saved decision</span>
    </div>
    <div className="se-preview-columns">
      <div>
        <section className="se-review-block">
          <div className="se-row"><strong>Before {event.date}</strong>
            <button type="button" className="se-review-link" onClick={()=>onEdit("event")}>Edit event</button>
          </div>
          {event.endDate && <small>The preview uses the earliest possible date.</small>}
          {event.trigger.criteria?.trim()
            ? <p data-no-translate className="se-requirement">{event.trigger.criteria}</p>
            : <p>The AI uses the event text to check history.</p>}
          <BlockerTest text={event.trigger.blocker} checked={blocked} onChange={setBlocked} />
          {blocked && <em role="status">This would prevent the entire event.</em>}
          {hasBranches && <>
            {event.text ? <p data-no-translate>{event.text}</p> : <em>Add event text before saving.</em>}
            <Effects entry={event} world={world}/>
          </>}
          <button type="button" className="se-review-stat" onClick={()=>onEdit("conditions")}>
            <span>Chance if eligible</span><strong>{blocked ? 0 : event.trigger.percent ?? 100}%</strong>
          </button>
          {conditions.results.length > 0 && <>
            <button type="button" className="se-review-stat" onClick={()=>onEdit("conditions")}>
              <span>Conditions met</span><strong>{conditions.matchedCount} / {conditions.results.length}</strong>
            </button>
            <small>{conditions.requiredCount} required</small>
            {!conditions.matched && <em>Some required conditions are missing or cannot be checked here.</em>}
          </>}
        </section>
        <section className="se-review-block">
          <div className="se-row"><strong>Available evidence</strong><small>{records.length}</small></div>
          {!records.length && !warnings.length && <small>No records available here.</small>}
          {warnings.map((warning, index) => <small key={index}>{warning}</small>)}
          <div className="se-records">
            {records.map(record => <details key={record.id}>
              <summary>{record.id.startsWith("event:") ? record.date : "Current world"} &middot; <EvidenceTitle record={record}/></summary>
              <p data-no-translate>{record.summary}</p>
            </details>)}
          </div>
        </section>
      </div>
      <section className="se-review-block">
        <div className="se-row"><strong>{hasBranches ? "Try different endings" : "When the event happens"}</strong>
          <button type="button" className="se-review-link" onClick={()=>onEdit("outcomes")}>{hasBranches ? "Edit outcomes" : "Add outcomes"}</button>
        </div>
        {hasBranches ? <>
          <p>Choose the outcomes the evidence supports. The percentages show their odds if the event happens.</p>
          <div className="se-row">
            <small role="status">{selected.length} of {outcomes.length} selected</small>
            <button type="button" className="se-review-link" disabled={!available.length}
              onClick={()=>setSelected(selected.length === available.length ? [] : available)}>
              {available.length && selected.length === available.length ? "Clear selection" : "Select all"}
            </button>
          </div>
          {outcomes.map(({ entry, weight, share }, index) => {
            const active = selected.includes(index);
            return <div key={index} className="se-ending" data-selected={active}>
              <label>
                <input type="checkbox" checked={active} disabled={blocked || excluded.includes(index) || !weight || !entry.text?.trim()}
                  onChange={e => setSelected(e.target.checked ? [...selected, index] : selected.filter(i => i !== index))} />
                <span data-no-translate>{entry.title || entry.text || "Untitled outcome"}</span>
                <strong>{share}%</strong>
              </label>
              <div className="se-share"><div style={{width:share+"%"}}/></div>
              {entry.title && entry.title !== entry.text && <p data-no-translate>{entry.text}</p>}
              {!entry.text?.trim() && <small>Add outcome text before saving.</small>}
              {entry.criteria && <p data-no-translate>{entry.criteria}</p>}
              <BlockerTest text={entry.blocker} checked={excluded.includes(index)}
                onChange={checked => setExcluded(checked ? [...excluded, index] : excluded.filter(i => i !== index))} />
              {!weight && <small>Zero weight excludes this outcome.</small>}
              <Effects entry={entry} world={world}/>
            </div>;
          })}
          {!blocked && !selected.length && <small>Without an eligible outcome, the whole event is skipped.</small>}
        </> : <>
          <p>This event has one ending. Its impacts apply when the history check, conditions and chance roll all pass.</p>
          {event.text ? <p data-no-translate className="se-requirement">{event.text}</p> : <em>Add event text before saving.</em>}
          <Effects entry={event} world={world}/>
          <button type="button" className="se-button" onClick={()=>onEdit("impacts")}>Review impacts</button>
        </>}
      </section>
    </div>
  </div>;
}
