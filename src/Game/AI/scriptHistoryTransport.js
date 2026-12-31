/*! erafield - single-send history transport. AGPL-3.0-or-later (see LICENSE). */
export const HISTORY_TASK = "scriptedHistoryCheck";

// callAI awaits the current game before choosing a carrier. Check at that
// boundary and again immediately before dispatch, including after pacing.
// A 200 response with unusable text may otherwise trigger a second POST in
// a provider's structured-mode negotiation, even with retries set to one.
export function historySendGuard({ taskKey, signal }, shared) {
  if (taskKey !== HISTORY_TASK) return null;
  const check = () => {
    signal?.throwIfAborted();
    if (shared()) throw new Error("Campaign history checks require a single-player game.");
  };
  check();
  let sent = false;
  return () => {
    check();
    if (sent) throw new Error("A campaign history check cannot be sent twice.");
    sent = true;
  };
}
