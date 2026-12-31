// Private E009 exercise. Several disjoint orders can accompany one advance.
// The caller never supplies a native order ID, a prior intent or an effect.
import { isDeepStrictEqual as same } from "node:util";
import { pointOf } from "../../src/runtime/forces/state.js";
import { prepareStroke } from "./landDrawing.js";
import { bindSelection } from "./landSelection.js";

function check(valid, why) {
  if (!valid) throw new Error("Gesture: " + why);
}

const fields = (data, keys) => data && same(Object.keys(data).sort(), keys.sort());

// Test atlas only. Keep reversals and every bend, even a small one. Use the
// native five-decimal grid to avoid a tolerance-dependent change in shape.
export function compactWay(samples) {
  check(Array.isArray(samples) && samples.length > 0 && samples.length <= 301, "invalid samples");
  const kept = [];
  for (const sample of samples) {
    check(Array.isArray(sample) && sample.length === 2 && sample.every(Number.isFinite)
      && Math.abs(sample[0]) <= 180 && Math.abs(sample[1]) <= 90, "invalid point");
    const c = pointOf(sample).map(v => Math.round(v * 1e5));
    if (same(kept.at(-1), c)) continue;
    while (kept.length > 1) {
      const [x, y] = kept.at(-2);
      const [u, v] = kept.at(-1);
      const dx = u - x, dy = v - y, ex = c[0] - u, ey = c[1] - v;
      if (dx * ey !== dy * ex || dx * ex + dy * ey <= 0) break;
      kept.pop();
    }
    kept.push(c);
  }
  check(samples.length === 1 || kept.length > 1, "collapsed gesture");
  return kept.map(p => p.map(n => n / 1e5));
}

export const itemsOf = receipt => receipt.plan?.items ?? [];
export const commandUsed = (receipts, id) => receipts.some(r =>
  r.commandId === id || r.selection?.commandId === id || itemsOf(r).some(i => i.commandId === id));

// Reserve identifiers within this advance only. Replay applies bound decisions
// in the same order, including per-formation suspensions and their cursors.
export function preparePlan(world, turn, plan) {
  check(fields(plan, ["armyId", "planId", "orders"]), "invalid plan fields");
  const { armyId, planId, orders } = plan;
  const { actor, campaignId, expectedRevision, date, warId, commandId } = turn;
  const { receipts } = world.landProof;
  check(typeof planId === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(planId)
    && !receipts.some(r => r.plan?.planId === planId), "invalid or repeated plan ID");
  check(turn.payload.days === 1 && Array.isArray(orders) && orders.length > 0
    && orders.length <= 32, "invalid plan size or duration");
  const seen = new Set();
  const prepared = [];
  for (const draft of orders) {
    check(fields(draft, ["tool", "formationIds", "points"]), "unexpected order fields");
    const { tool, formationIds, points } = draft;
    check(Array.isArray(formationIds) && formationIds.length && Array.isArray(points), "invalid draft");
    for (const unit of formationIds) {
      check(typeof unit === "string" && unit.length && !seen.has(unit), "overlapping or invalid formations");
      seen.add(unit);
    }
    if (tool === "halt" || tool === "resume") {
      const id = commandId + ":" + prepared.length;
      check(!points.length && !commandUsed(receipts, id), "unexpected points or reused ID");
      const request = { ...turn, commandId: id, kind: tool, payload: { armyId, formationIds } };
      prepared.push({ request, decision: bindSelection(request, turn, world) });
    } else {
      const input = { actor, campaignId, expectedRevision, date, warId, armyId,
        formationIds, tool, points: compactWay(points) };
      prepared.push({ decision: prepareStroke(world, turn, input) });
    }
  }
  return prepared;
}

export function planReceipt(prepared, selections, strokes) {
  return prepared.map(({ request, decision }) => {
    if (request) return selections.receipt(request);
    const orderId = strokes.get(decision);
    check(orderId, "missing plan order");
    return { kind: decision.tool, orders: decision.before.map(b => ({ ...b, orderId })) };
  });
}
