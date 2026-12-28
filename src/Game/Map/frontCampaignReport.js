/*! erafield - the last revealed day for the campaign HUD. AGPL-3.0-or-later. */
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { battlefieldSideOf, foldBattlefieldName } from "../../runtime/fronts/record.js";

// A sortie ledger describes only the end of the run. Publish a new
// snapshot when that endpoint becomes visible, never on a camera frame.
let air = [];
const airListeners = new Set();
export const readCampaignAir = () => air;
export function watchCampaignAir(listener) {
  airListeners.add(listener);
  return () => airListeners.delete(listener);
}
export function publishCampaignAir(entries, country, date) {
  const next = [];
  for (const { day, start, target: { record } } of entries) {
    const { replay, brief } = record;
    if (record.status !== "active" || !(replay?.e > 0) || !(day >= replay.e)
      || (Number.isFinite(replay.until) && replay.until < replay.e)
      || !date || diffGameDays(replay.d, date) !== replay.e) continue;
    const side = battlefieldSideOf(record, country);
    if (side < 0 || !(brief?.air?.sorties?.[side] > 0)) continue;
    next.push({ record, country, date, animate: start < replay.e });
  }
  if (next.length === air.length && air.every((entry, i) => entry.record === next[i].record
    && entry.country === country && entry.date === date)) return;
  air = next;
  for (const fn of airListeners) fn();
}

const listeners = new Set();
let shown = [];
export const readCampaignDays = () => shown;
export const watchCampaignDays = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// The map may be showing a partial reveal, a replay or a different save.
// Publish only whole days, never turn a camera frame into a React update.
export function publishCampaignDays(entries) {
  const next = [];
  for (const { target, day } of entries) {
    if (!target.record.engagements?.length || !Number.isFinite(day)) continue;
    next.push({ record: target.record, day: Math.floor(day) });
  }
  if (shown.length === next.length && shown.every((p, i) => p.day === next[i].day && p.record === next[i].record)) return;
  shown = next;
  for (const fn of listeners) fn();
}

export function latestCampaignContact(days, fronts, records, country, date) {
  let latest = null;
  for (const { record, day } of days) {
    const name = foldBattlefieldName(record.name);
    if (!fronts.some(f => f.status === "active" && foldBattlefieldName(f.name) === name)) continue;
    const live = records.find(r => r?.warId === record.warId && foldBattlefieldName(r.name) === name);
    if (!live || !record.replay?.d || live.replay?.d !== record.replay.d) continue;
    const visible = frontEngagements(record, country, day, date).at(-1);
    if (!visible || (latest && latest.event.date >= visible.date)) continue;
    // The chosen day and contact must still exist in the active player's
    // world. A stale report from a previous campaign cannot open a new one.
    const event = frontEngagements(live, country, day, date).find(e => e.id === visible.id);
    if (event) latest = { event, name: live.name, warId: live.warId };
  }
  return latest;
}
