/*! erafield | Front command and personal orders. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { delegationOf, personalTroopsOf } from "../../runtime/fronts/warHandover.js";
import { warCommandAction, warCommandState } from "./warRoomControl.js";
import "./warCommand.css";

export function WarCommand({
  record, side, player, ownTroops, selected, locked, shared, drafting, onDelegate, onRelease,
}) {
  const title = useId();
  const description = useId();
  const [pending, setPending] = useState(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const command = useMemo(() => ({
    mode: delegationOf(record, side, player),
    personal: personalTroopsOf(record, side, player),
  }), [record, side, player]);
  const state = useMemo(() => warCommandState({ ...command, ownTroops, selected }), [command, ownTroops, selected]);
  const { mode, total, direct, returning } = state;
  const disabled = locked || shared || drafting || saving || record.status !== "active" || record.home || !total;

  // A prompt belongs to this exact record, roster and selection. Invalidate
  // immediately at render time as well as removing the old question.
  const question = !disabled && pending?.record === record && pending.selected === selected
    && pending.player === player && pending.side === side ? pending.action : null;
  useEffect(() => {
    if (pending && !question) setPending(null);
  }, [pending, question]);

  const apply = async action => {
    if (!action || disabled || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setPending(null);
    try {
      if (action.target === "release") await onRelease(action.troops);
      else await onDelegate(action.target);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  const choose = target => {
    if (disabled) return;
    const action = warCommandAction(state, target);
    if (!action) return setPending(null);
    if (action.troops.length) setPending({ record, selected, side, player, action });
    else void apply(action);
  };

  const option = (value, label, hint) => (
    <button type="button" data-ef-command-mode={value} title={hint}
      aria-pressed={mode === value} disabled={disabled}
      onClick={() => choose(value)}>{label}</button>
  );

  return (
    <div className="ewa-command" data-ef-command={mode}
      onKeyDown={event => {
        if (question && event.key === "Escape") {
          event.preventDefault();
          setPending(null);
        }
      }}>
      <div className="ewa-command-heading">
        <h2 id={title}>Front command</h2>
        <span>Personal orders <b data-ef-command-count="">{direct.length}</b> of {total}</span>
      </div>
      <div className="ewa-command-modes" role="group" aria-labelledby={title} aria-describedby={description}>
        {option("manual", "Manual", "Stop automatic command and keep current orders.")}
        {option("hybrid", "Hybrid", "Keep personal orders and let generals command the rest.")}
        {option("generals", "Full AI", "Return all your formations on this front to your generals.")}
      </div>
      <div id={description} className="ewa-command-note" role="status" aria-atomic="true">
        {question ? (
          <>Return {question.troops.length === 1 ? <>1 formation</> : <>{question.troops.length} formations</>} to your generals?
            {" "}This clears {question.troops.length === 1 ? <>its personal order.</> : <>their personal orders.</>}</>
        ) : saving ? <>Updating command...</>
          : record.status === "frozen" ? <>Command is paused during the ceasefire.</>
          : record.status !== "active" || record.home ? <>Command is available on an active front.</>
          : !total ? <>No formations to command.</>
          : shared ? <>Automatic command is unavailable in shared games.</>
          : drafting ? <>Issue or discard drafts to change command.</>
          : mode === "generals" ? <>Generals plan when time advances. A direct order switches you to Hybrid.</>
          : mode === "hybrid" ? <>Direct orders stay yours. Generals handle the rest.</>
          : <>Choose Full AI to hand over this front or Hybrid to keep your orders.</>}
      </div>
      {question ? (
        <div className="ewa-command-confirm">
          <button type="button" onClick={() => setPending(null)}>Cancel</button>
          <button type="button" data-ef-command-confirm="" aria-describedby={description}
            onClick={() => void apply(question)}>
            {question.target === "generals" ? <>Hand over all</> : <>Hand over selected</>}
          </button>
        </div>
      ) : !disabled && mode === "hybrid" && returning.length > 0 && (
        <button type="button" data-ef-command-release="" onClick={() => choose("release")}>
          Return selected to generals ({returning.length})
        </button>
      )}
    </div>
  );
}
