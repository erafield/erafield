// E009/1, single-user offline QA only. The caller supplies an isolated store.
// The browser sees its own formations and an opaque view handle. The owner
// retains the source image, actor, date, revision and six preconditions.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { CANONICAL_TURN_ASSETS } from "../../server/canonicalTurnSourceIfMatch.js";
import { runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";
import { actorStamp } from "../../server/runtimeActorTransition.js";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { compactWay, itemsOf } from "./landPlan.js";
export { compactWay };
import { planLandTurn } from "./landTurn.js";

function check(valid, why) {
  if (!valid) throw new Error("Gesture: " + why);
}

const fields = (data, keys) => data && same(Object.keys(data).sort(), keys.sort());
const tags = state => CANONICAL_TURN_ASSETS.map(k => runtimeAssetEtag(state[k]));
const live = (state, session) => {
  const who = actorStamp(state.game);
  const proof = state.world.landProof;
  check(proof.opening.campaignId === session.campaignId && who.country === session.country
    && who.revision === session.revision && !state.game.humanCountries?.length, "unavailable seat");
};

function visible(state, session, armyId, token) {
  const { world, game } = state;
  const forces = normalizeForces(world.forces);
  const held = new Set(world.landProof.receipts.flatMap(r =>
    [r.selection, ...itemsOf(r)].flatMap(i => i?.kind === "halt" ? i.orders.map(o => o.orderId) : [])));
  const own = forces.formations.filter(t => t.owner === session.country && t.army === armyId).map(t => {
    const o = forces.orders.find(row => row.id === t.order && row.owner === session.country);
    return { unit: t.id, at: [t.lng, t.lat], orderId: t.order, kind: o?.kind ?? null,
      held: held.has(t.order), via: o?.via, to: o?.to, line: o?.path, slot: o?.slots?.[t.id],
      arrow: o?.arrows?.[t.id], passed: o?.passed?.[t.id] ?? 0 };
  });
  return structuredClone({ token, date: game.gameDate, revision: game.canonicalCommitRevision, own });
}

const quiet = () => ({});

export function gestureDesk({ current, publish, session, armyId, warId }) {
  const seat = { ...session };
  let pin;
  let previous;
  function show(state) {
    live(state, seat);
    const token = randomUUID();
    pin = { token, state: structuredClone(state), tags: tags(state) };
    return visible(state, seat, armyId, token);
  }
  function refresh() {
    previous = null;
    return show(current());
  }
  function reject(state, reason) {
    previous = null;
    return { status: "rejected", reason, effects: [], frame: show(state) };
  }
  function submit(input) {
    const state = current();
    live(state, seat);
    if (!pin || !same(pin.tags, tags(state))) return reject(state, "source changed");
    if (previous && same(previous.input, input)) {
      return { status: "duplicate", effects: [], frame: visible(state, seat, armyId, pin.token) };
    }
    const batch = input && Object.hasOwn(input, "viewToken");
    if (!input || (batch ? input.viewToken : input.token) !== pin.token) return reject(state, "expired view");
    const { token } = pin;
    const { tool, formationIds, points } = input;
    const { game } = pin.state;
    const turn = { contract: "E009/1", campaignId: seat.campaignId, commandId: "advance-" + token,
      actor: seat.country, date: game.gameDate, expectedRevision: game.canonicalCommitRevision,
      warId, kind: "advance", payload: { days: 1 } };
    let plan;
    try {
      if (batch) {
        check(fields(input, ["viewToken", "planId", "date", "expectedRevision", "orders"])
          && input.date === turn.date && input.expectedRevision === turn.expectedRevision, "invalid plan view");
        const bundle = { armyId, planId: input.planId, orders: structuredClone(input.orders) };
        plan = planLandTurn(pin.state, turn, seat, quiet, null, null, bundle);
      } else {
        check(fields(input, ["token", "tool", "formationIds", "points"]), "unexpected input");
        check(Array.isArray(formationIds) && Array.isArray(points), "invalid gesture");
        const ids = structuredClone(formationIds);
        const step = tool === "step";
        const select = tool === "halt" || tool === "resume";
        check(step || select || ["route", "front", "push"].includes(tool), "unknown tool");
        check(!step || !ids.length, "step cannot select");
        check(!(step || select) || !points.length, "unexpected geometry");
        const selection = select ? { ...turn, commandId: tool + "-" + token, kind: tool,
          payload: { armyId, formationIds: ids } } : null;
        const drawing = step || select ? null : { actor: turn.actor, campaignId: turn.campaignId,
          expectedRevision: turn.expectedRevision, date: turn.date, warId, armyId, formationIds: ids,
          tool, points: compactWay(points) };
        plan = planLandTurn(pin.state, turn, seat, quiet, selection, drawing);
      }
    } catch (error) {
      return reject(state, error.message);
    }
    // Never rebase a stale gesture onto a newer save. The writer checks the
    // pinned six tags and actor again. Storage errors require recovery.
    publish(plan);
    const saved = current();
    const receipt = saved.world.landProof.receipts.at(-1);
    check(receipt?.commandId === turn.commandId && receipt.revision === saved.game.canonicalCommitRevision,
      "commit not confirmed");
    const frame = show(saved);
    previous = { input: structuredClone(input) };
    const effects = receipt.plan?.items.flatMap(item => item.orders) ?? receipt.selection?.orders ?? receipt.stroke?.units.map(unit => ({
      unit, orderId: receipt.stroke.orderId })) ?? [];
    return { status: "applied", effects: structuredClone(effects), frame };
  }
  return { refresh, submit };
}
