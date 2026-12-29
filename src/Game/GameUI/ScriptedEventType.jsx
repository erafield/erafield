/*! erafield - scripted event type selection. AGPL-3.0-or-later (see LICENSE). */
import React, { useId, useLayoutEffect, useRef, useState } from "react";

// A fixed milestone or several possible routes through the same map.
function Route({ history }) {
  const paths = history
    ? ["M-8 61H94C139 61 128 25 174 25H311", "M94 61H353", "M94 61C139 61 128 97 174 97H261"]
    : ["M-8 61H353"];
  const waypoints = history ? [[47,61],[94,61],[174,25],[195,97],[270,61]] : [[45,61],[102,61],[244,61],[302,61]];
  return <svg viewBox="0 0 344 122" className="se-route" aria-hidden="true" focusable="false">
    <g fill="none" stroke="currentColor">
      <g opacity=".18" strokeWidth=".8">
        {Array.from({ length: 10 }, (_, n) =>
          <path key={n} transform={"translate(" + (n*6) + " " + (-n*5) + ")"}
            d="M-70 106 Q-46 79 -22 83 T32 40 C55 -16 119 35 135 -21 M141 198 C137 115 207 131 218 96 S261 66 284 82 Q320 103 331 58 T417 11"/>)}
        <path strokeDasharray="2 7" d="M0 25H344M0 97H344M47 0V122M94 0V122M172 0V122M250 0V122M297 0V122"/>
      </g>
      {paths.map((d,i) => <path key={i} d={d} strokeWidth="1.7" opacity={i === 0 ? 1 : .55}
        strokeDasharray={i ? "5 5" : undefined}/>)}
      {waypoints.map(([cx,cy]) => <circle key={cx} cx={cx} cy={cy} r="3.5" strokeWidth="1.5" fill="var(--se-panel)"/>)}
      {history ? <>
        <path d="M311 17l8 8-8 8-8-8z" fill="currentColor"/>
        <circle cx="311" cy="25" r="13" opacity=".55"/>
        <path d="M261 90l7 7-7 7-7-7z" fill="var(--se-panel)" strokeWidth="1.5"/>
      </> : <>
        <circle cx="172" cy="61" r="37" opacity=".42" strokeDasharray="2 4"/>
        <circle cx="172" cy="61" r="31" fill="var(--se-panel)"/>
        <g strokeWidth="2" strokeLinecap="round">
          <rect x="157" y="48" width="30" height="28" rx="3"/>
          <path d="M157 56H187M164 45V51M180 45V51M166 65l4 4 8-8"/>
        </g>
      </>}
    </g>
  </svg>;
}

export function EventTypeMark({ history }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    {history ? <>
      <path d="M2 10H6Q9 10 10 7T14 4H15M6 10Q9 10 10 13T14 16H15"/>
      <circle cx="16.5" cy="4" r="1.7"/><circle cx="16.5" cy="16" r="1.7"/>
    </> : <>
      <rect x="2.5" y="4" width="15" height="13.5" rx="2"/><path d="M6 2v4m8-4v4M3 8h14"/>
    </>}
  </svg>;
}

export const typeName = history => history ? "History-dependent event" : "Standard event";

function Choice({ history, current, onChoose }) {
  const mode = history ? "history" : "rules";
  const name = typeName(history);
  return <button type="button" className="se-type-card" data-kind={mode} aria-current={current === mode || undefined}
    onClick={() => onChoose(mode)}>
    <Route history={history}/>
    <span className="se-type-copy">
      <strong>{name}</strong>
      <span>{history
        ? "Describe what must have happened first. AI checks the campaign history before the chance roll."
        : "Set a date, optional conditions and a chance. The game follows the rules you set."}</span>
    </span>
    <span className="se-example">
      <span>Example</span>
      {history ? "The cabinet resigns only if a border incident cost it coalition support." : "On 15 September, the cabinet has a 40% chance of resigning."}
    </span>
    <span className="se-type-action">{current === mode ? "Current type" : history ? "Use campaign history" : "Use standard rules"}
      {current !== mode && <svg aria-hidden="true" width="21" height="14" viewBox="0 0 21 14" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M1 7h18m-6-6 6 6-6 6"/></svg>}
    </span>
  </button>;
}

export function EventTypes({ current, onChoose, headingId, inline = false }) {
  return <div className="se-type-layout">
    <div className="se-type-kicker">Scripted events</div>
    <h2 id={headingId}>{current ? "Change event type" : inline ? "Create your first event" : "Choose an event type"}</h2>
    <div className="se-type-grid">
      <Choice current={current} history={false} onChoose={onChoose}/>
      <Choice current={current} history onChoose={onChoose}/>
    </div>
    <p className="se-type-hint">{current === "history"
      ? "Switching to standard rules removes history requirements when you save."
      : "Both types support multiple outcomes. History-dependent events require single-player and can add AI requests."}</p>
  </div>;
}

function EventDialog({ title, children, className = "", onDismiss }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    (dialog.querySelector('[aria-current=true]') || dialog.querySelector('[data-initial-focus], .se-type-card'))?.focus({ preventScroll:true });
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={"se-type-dialog " + className} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); onDismiss(); }}
    onClick={e => { if (e.target === e.currentTarget) onDismiss(); }}>
    {children}
    <button type="button" aria-label="Close" className="se-type-close" onClick={onDismiss}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" strokeWidth="1.6"><path d="M4 4l12 12M4 16L16 4"/></svg>
    </button>
  </dialog>;
}

export function EventTypeDialog({ current, onChoose, onDismiss }) {
  const title = useId();
  return <EventDialog title={title} onDismiss={onDismiss}>
    <EventTypes current={current} onChoose={onChoose} headingId={title}/>
  </EventDialog>;
}

export function HistoryConversionDialog({ rows, filtered, stale, onConvert, onDismiss }) {
  const title = useId();
  const [checked, setChecked] = useState(() => new Set());
  const selected = rows.filter(row => checked.has(row.index));
  const all = selected.length === rows.length;
  const toggle = index => setChecked(previous => {
    const next = new Set(previous);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  });

  return <EventDialog title={title} className="se-convert-dialog" onDismiss={onDismiss}>
    <div className="se-conversion">
      <div className="se-convert-head">
        <h2 id={title}>Convert standard events</h2>
        <p>Make these events history-dependent. The AI checks their existing text and possible outcomes against earlier campaign history. You can add requirements later.</p>
      </div>
      <div className="se-convert-tools">
        <button type="button" className="se-review-link" data-initial-focus
          onClick={() => setChecked(all ? new Set() : new Set(rows.map(row => row.index)))}>
          {all ? "Clear selection" : filtered ? "Select all matches" : "Select all"}
        </button>
        <small role="status">{selected.length} of {rows.length} selected</small>
      </div>
      <div className="se-convert-list">
        {rows.map(({ event, index, name, summary, review }) =>
          <label key={index} data-checked={checked.has(index)}>
            <input type="checkbox" checked={checked.has(index)} onChange={() => toggle(index)}/>
            <span>
              <strong data-no-translate>{name}</strong>
              <small>{event.date || "No date"}{event.endDate && " - " + event.endDate} &middot; {summary}</small>
            </span>
            {review && <em>Check officeholder</em>}
          </label>)}
      </div>
      <div className="se-convert-foot">
        {stale ? <div role="alert" className="se-warning">The timeline changed. Close this window and select the events again.</div> :
          selected.some(row => row.review) && <div role="status" className="se-warning">Name the expected officeholder for each flagged vacancy before saving. Find them with the Needs review filter.</div>}
        <small>Your dates, rules, weights and impacts stay intact. History checks are single-player only and can add AI requests.</small>
        <div className="se-actions">
          <button type="button" className="se-button" onClick={onDismiss}>Cancel</button>
          <button type="button" className="se-button se-primary" disabled={stale || !selected.length}
            onClick={() => onConvert(selected)}>
            {selected.length === 1 ? "Convert 1 event" : <>Convert {selected.length} events</>}
          </button>
        </div>
      </div>
    </div>
  </EventDialog>;
}
