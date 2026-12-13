/*! erafield shared campaign presentation helpers. AGPL-3.0-or-later. */
import { waitsForTheHost } from "./roundBar.js";

// Preserve the exact names supplied by the host. A held seat remains held
// even while the AI plays it; local filtering never grants claim authority.
export function availableSharedCountries(lobby) {
  const held = new Set((lobby?.seats ?? []).filter(seat => seat.held).map(seat => seat.country));
  return [...new Set(lobby?.countries ?? [])].filter(country => typeof country === "string" && country && !held.has(country));
}

export function sharedReadyAdmitted({ round, me, watching = "", cutOff = "", pending = false } = {}) {
  return Boolean(me && !watching && !cutOff && !pending && round &&
    ["planning", "countdown"].includes(round.phase) && !waitsForTheHost(round));
}

// An interaction latch, not a local authority or a new request queue.
// A native ack/refusal/timeout releases it. UI state still follows the host.
export function createSharedRequestLatch() {
  let pending = false;
  return {
    get pending() { return pending; },
    async run(send, onPending = () => {}) {
      if (pending) return null;
      pending = true;
      try {
        onPending(true);
        return await send();
      } finally {
        pending = false;
        onPending(false);
      }
    },
  };
}
