// Private E009 exercise. A run consists of separately confirmed mornings.
// No clock, mutation, retry or authority is owned by this read boundary.
import { addGameDays } from "../../src/runtime/gameDates.js";

function requireView(ok) {
  if (!ok) throw new Error("Unconfirmed military morning");
}
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const id = s => typeof s === "string" && s.trim().length > 0;
const own = s => s.frame.own;
const positions = s => new Map(s.report.units.map(t => [t.unit, t.state]));

function check(s) {
  const { frame: f, report: r, depth } = s ?? {};
  requireView(f && r && Number.isInteger(depth) && depth >= 0 && depth <= 7
    && id(f.token) && id(r.receipt) && f.date === r.date && /^\d{4}-\d\d-\d\d$/.test(r.date)
    && f.revision === r.revision && Number.isSafeInteger(r.revision)
    && Array.isArray(f.own) && Array.isArray(r.units) && Array.isArray(r.contacts)
    && r.units.length === f.own.length && r.units.every(u => id(u?.unit) && id(u.state))
    && positions(s).size === f.own.length && new Set(f.own.map(u => u?.unit)).size === f.own.length
    && f.own.every(u => id(u?.unit) && positions(s).has(u.unit) && point(u.at))
    && r.contacts.every(c => point(c?.at) && c.through === addGameDays(r.date, -1))
    && id(r.war) && id(r.objective?.label) && point(r.objective.at));
}

// Only compare adjacent confirmations from the same private worker.
// Report current activity separately from whether an old order still exists.
export function morningEvents(before, after) {
  check(before);
  check(after);
  const a = before.report, b = after.report;
  requireView(after.status === "applied" && after.depth === before.depth + 1
    && b.revision === a.revision + 1 && b.date === addGameDays(a.date, 1)
    && a.receipt !== b.receipt && before.frame.token !== after.frame.token
    && a.objective.label === b.objective.label && String(a.objective.at) === String(b.objective.at));
  const events = [];
  const prior = positions(before), now = positions(after);
  for (const [unit, state] of prior) {
    if (!now.has(unit)) events.push({ kind: "left-command", unit });
    else if (now.get(unit) !== state && ["fighting", "cut-off", "falling-back"].includes(now.get(unit))) {
      events.push({ kind: now.get(unit), unit });
    }
  }
  for (const unit of now.keys()) if (!prior.has(unit)) events.push({ kind: "joined-command", unit });
  for (const c of b.contacts) {
    if (!a.contacts.some(p => String(p.at) === String(c.at))) events.push({ kind: "contact", at: c.at.slice() });
  }
  for (const u of own(after)) {
    if (!u.orderId && own(before).some(v => v.unit === u.unit && v.orderId)) {
      events.push({ kind: "order-ended", unit: u.unit });
    }
  }
  if (!id(b.objective.controller)) events.push({ kind: "unconfirmed-control" });
  else if (a.objective.controller !== b.objective.controller) events.push({ kind: "control", holder: b.objective.controller });
  if (a.objective.sovereign !== b.objective.sovereign) events.push({ kind: "title" });
  if (b.war !== "active") events.push({ kind: "war-status" });
  if (after.depth === 7) events.push({ kind: "horizon" });
  return events;
}

// One permit per worker. A pause during publication cannot cancel or hide
// that one morning. A lost acknowledgement requires a fresh read.
export function dayWatch() {
  let pending = null, uncertain = false, running = false;
  function pause() { running = false; }
  function reopen(view) {
    requireView(!pending && view?.status === "opened");
    check(view);
    uncertain = running = false;
  }
  function start(view) {
    check(view);
    requireView(!pending && !uncertain && view.depth < 7 && own(view).length
      && view.report.war === "active" && id(view.report.objective.controller));
    running = true;
  }
  async function step(view, submit) {
    requireView(running && !pending && !uncertain);
    check(view);
    requireView(view.depth < 7 && own(view).length && view.report.war === "active");
    const prior = structuredClone(view);
    pending = prior;
    try {
      const result = await submit({ token: prior.frame.token, tool: "step", formationIds: [], points: [] });
      const events = morningEvents(prior, result);
      if (events.length) pause();
      return { result, events, running };
    } catch (error) {
      pause();
      uncertain = true;
      throw error;
    } finally {
      pending = null;
    }
  }
  return { start, pause, reopen, step, status: () => ({ pending: !!pending, uncertain, running }) };
}
