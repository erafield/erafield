/*! erafield - War Room contact selection. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { inspectWarBattle, onInspectWarBattle } from "./warBattleInspect.js";

test("the marker hands off only the front and contact id with no stale or queued selection", () => {
  const seen = [];
  inspectWarBattle("unseen", "earlier");
  const stop = onInspectWarBattle((...args) => seen.push(args));
  inspectWarBattle("North", "daily-contact", { private: true });
  stop();
  inspectWarBattle("unmounted", "later");
  assert.deepEqual(seen, [["North", "daily-contact"]]);
});
