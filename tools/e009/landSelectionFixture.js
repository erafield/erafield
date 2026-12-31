// Trusted geometry in the disposable atlas only. The desktop does not accept
// any of these points from a client. Real drawing needs a reviewed command.
import { worldOf } from "../../src/runtime/forces/testKit.js";
import { advanceOrder } from "../../src/runtime/forces/advance.js";
import { formationOrder } from "../../src/runtime/forces/formationShape.js";
import { planLandTurn } from "./landTurn.js";
import { sample, initialize, advance, current, session, publish } from "./landTurnFixture.js";

export function seedMarch(style = "arrows") {
  const { viewer: owner, campaignId, formations, army, date, war, region } = sample;
  const w = worldOf({ layout: Array(7).fill("AAAAAAAAAAAAB"), step: 1.05,
    legend: { A: owner, B: region.sovereign }, wars: [war] });
  const units = [1, 4].map((row, i) => w.stand(owner, row, 0, { name: formations[i].name }).id);
  const ways = [1, 4].map(row => [w.place(row, 0), w.place(row, 1), w.place(row + 1, 4), w.place(row, 10)]);
  if (style === "route") {
    ways.forEach((v, i) => w.order({ owner, kind: "move", units: [units[i]], via: v.slice(1, -1), to: v.at(-1) }));
  } else if (style === "arrows") {
    const arrows = units.map((unit, i) => ({ unit, way: ways[i] }));
    w.order({ owner, ...advanceOrder({ arrows }) });
  } else if (style === "line") {
    const places = units.map((unit, i) => ({ unit, at: ways[i].at(-1) }));
    w.order({ owner, ...formationOrder({ way: places.map(p => p.at) }, { places }) });
  } else throw new Error("Unknown march fixture");
  w.forces.armies = [army];
  for (const t of w.forces.formations) t.army = army.id;
  for (const o of w.forces.orders) o.issued = date;
  const city = w.id(0, 0);
  const regions = w.map.regions.map(r => r.id === city ? { ...r, id: region.id, name: region.label } : r);
  const control = Object.fromEntries([...w.map.owners].map(([key, value]) => [key === city ? region.id : key, value]));
  initialize(JSON.parse(JSON.stringify({ campaignId, start: date, seed: "E009-fixed", era: 2,
    regions, control, sovereignty: { ...control, [region.id]: region.sovereign },
    manpower: { [owner]: 100000, [region.sovereign]: 100000 }, forces: w.forces, wars: [war] })));
}

export const quiet = () => ({});
export function orderTurn(state, kind, formationIds, days = 1) {
  const turn = advance(state, days);
  const selection = kind ? { ...turn, commandId: kind + "-" + turn.expectedRevision,
    kind, payload: { armyId: sample.army.id, formationIds } } : null;
  return { turn, selection, plan: planLandTurn(state, turn, session, quiet, selection) };
}

export function march(kind, ids, days) {
  const { plan } = orderTurn(current(), kind, ids, days);
  publish(plan);
}

// Single-player exercise caller. No success is exposed until the owner
// publishes and the committed receipt is readable. Storage faults propagate
// to the caller for recovery and an exact retry, never a false rejection.
export function submitSelection(turn, request) {
  const state = current();
  let plan;
  try {
    if (!request) throw new Error("Missing order");
    plan = planLandTurn(state, turn, session, quiet, request);
  } catch (error) {
    return { status: "rejected", commandId: request?.commandId, revision: state.game.canonicalCommitRevision,
      reason: error.message, effects: [] };
  }
  if (plan.status === "duplicate") {
    return { status: "duplicate", commandId: request.commandId, revision: plan.revision, effects: [] };
  }
  publish(plan);
  const stored = current();
  const receipt = stored.world.landProof.receipts.at(-1);
  if (receipt.selection?.commandId !== request.commandId || receipt.commandId !== turn.commandId
    || receipt.revision !== stored.game.canonicalCommitRevision) throw new Error("Missing committed selection");
  return { status: "applied", commandId: request.commandId, revision: receipt.revision,
    effects: receipt.selection.orders };
}
