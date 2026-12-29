/*! erafield - War Room map marker to local engagement inspector. AGPL-3.0-or-later (see LICENSE). */
// Pass an id, never a record. The panel resolves it against its own current
// battlefield, country and day. A hidden or unmounted panel retains nothing.
const listeners = new Set();

export const inspectWarBattle = (name, id, replayDay) => {
  for (const listener of listeners) {
    if (Number.isSafeInteger(replayDay) && replayDay >= 0) listener(name, id, replayDay);
    else listener(name, id);
  }
};

export const onInspectWarBattle = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
