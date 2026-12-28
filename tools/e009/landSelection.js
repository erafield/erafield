// Private E009/1 exercise. One selection is submitted with the next advance.
// The native run issues all orders. Replaying the dated decisions reconstructs
// the exact previous orders and waypoint cursors, without a client restore blob.
import { isDeepStrictEqual as same } from "node:util";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";

function requireOrder(valid, reason) {
  if (!valid) throw new Error("Land selection: " + reason);
}
const id = value => typeof value === "string" && value.trim() === value && value.length > 0;
const exact = (obj, fields) => !!obj && same(Object.keys(obj).sort(), fields.sort());

export function bindSelection(request, advance, world) {
  const { actor, contract, date, campaignId, warId, expectedRevision } = advance;
  const { commandId, kind, payload } = request;
  requireOrder(exact(request, ["actor", "contract", "date", "campaignId", "warId", "expectedRevision",
    "commandId", "kind", "payload"]) && request.actor === actor && request.campaignId === campaignId
    && request.contract === contract && request.warId === warId && request.date === date
    && request.expectedRevision === expectedRevision && id(commandId) && commandId !== advance.commandId
    && ["halt", "resume"].includes(kind), "invalid command or authority");
  requireOrder(exact(payload, ["armyId", "formationIds"]), "invalid selectors");
  const { armyId, formationIds } = payload;
  requireOrder(id(armyId) && Array.isArray(formationIds) && formationIds.length
    && formationIds.every(id) && new Set(formationIds).size === formationIds.length, "invalid formation IDs");
  const { formations } = normalizeForces(world.forces);
  const priorOrders = formationIds.map(unit => {
    const t = formations.find(f => f.id === unit);
    requireOrder(t?.owner === actor && t.army === armyId && t.order, "unavailable formation");
    return t.order;
  });
  return { ...structuredClone(request), priorOrders };
}

export function selectionRetry(receipts, turn, request) {
  const tag = runtimeAssetEtag(request);
  const prior = receipts.find(r => r.selection?.commandId === request.commandId);
  if (!prior) {
    requireOrder(!receipts.some(r => r.commandId === request.commandId), "command ID reused");
    return null;
  }
  requireOrder(prior.selection.tag === tag && prior.commandId === turn.commandId
    && prior.tag === runtimeAssetEtag(turn), "command ID reused");
  return { status: "duplicate", commandId: prior.commandId, revision: prior.revision, effects: [],
    selection: structuredClone(prior.selection) };
}

// Preserve only the intent of the old order. The engine owns its identity,
// closure, inferred incursions, current routes and new progress after resuming.
function intent(order, troop) {
  const { kind, by, to, via, path, regions, pace, stand, trespass, line, target, bearing } = order;
  requireOrder(by === "player" && !order.operation && ["move", "take", "attack", "withdraw", "hold"].includes(kind)
    && (kind !== "hold" || order.slots?.[troop.id]) && (!path || order.slots?.[troop.id]),
  "no supported prior order");
  const part = { kind, by, to, via, path, regions, pace, stand, trespass, line, target, bearing };
  for (const key of ["slots", "arrows", "passed", "lanes"]) {
    if (Object.hasOwn(order[key] ?? {}, troop.id)) part[key] = { [troop.id]: order[key][troop.id] };
  }
  return structuredClone(part);
}

export function selectedOrders() {
  const paused = new Map();
  const results = new Map();

  function apply(run, item) {
    const { actor, date, kind, payload: { armyId, formationIds }, priorOrders } = item;
    const war = run.wars.find(w => w.id === item.warId);
    requireOrder(war?.status === "active" && [...war.sideA, ...war.sideB].includes(actor)
      && run.armies.some(a => a.owner === actor && a.id === armyId), "unavailable army or war");
    const plan = formationIds.map((unit, index) => {
      const t = run.troops.find(f => f.id === unit);
      requireOrder(t && !t.gone && !t.out && t.owner === actor && t.army === armyId
        && t.orderId === priorOrders[index], "formation or order changed");
      const old = run.orders.find(o => o.id === t.orderId);
      requireOrder(old?.owner === actor && old.troops.includes(t)
        && ["standing", "under-way"].includes(old.state), "inactive prior order");
      if (kind === "halt") {
        return { unit, previous: old.id, mode: t.mode, order: intent(old, t) };
      }
      const saved = paused.get(unit);
      requireOrder(kind === "resume" && saved && old.kind === "hold" && saved.hold === old.id
        && saved.armyId === armyId && saved.warId === war.id && saved.actor === actor,
      "no matching suspension");
      const { order } = saved;
      const points = [order.to, ...order.via ?? [], ...order.path ?? [],
        ...order.arrows?.[unit] ?? [], order.slots?.[unit]].filter(Boolean);
      requireOrder(order.regions.every(r => run.atlas.indexOf.has(r))
        && points.every(([x, y]) => run.atlas.regionAt(x, y) >= 0), "unresolved prior geometry");
      return saved;
    });

    // run.give unions army and unit selectors. Use the army only to check
    // membership. Validate the entire batch before issuing even one order.
    const applied = [];
    for (const entry of plan) {
      const { unit, previous, mode, order } = entry;
      const halt = kind === "halt";
      if (!halt) run.setMode(actor, [unit], mode);
      const given = run.give({ ...(halt ? { kind: "hold" } : order),
        owner: actor, units: [unit], issued: date });
      requireOrder(given?.troops.length === 1 && given.troops[0].id === unit, "incomplete selection");
      if (halt) paused.set(unit, { ...entry, hold: given.id, armyId, actor, warId: war.id });
      else paused.delete(unit);
      applied.push({ unit, previous, orderId: given.id });
    }
    results.set(item.commandId, applied);
  }

  // Only an explicit offensive arrow can reclaim a suspended conquest
  // posture. A halt, ordinary route or defensive line grants no such intent.
  // Bind using the live suspension at preparation, never a browser flag.
  function redirected(item) {
    if (item.kind !== "stroke" || item.tool !== "push") return [];
    return item.before.filter(({ unit, previous }) => {
      const row = paused.get(unit);
      return row?.mode === "conquer" && row.hold === previous && row.actor === item.actor
        && row.armyId === item.armyId && row.warId === item.warId;
    }).map(({ unit }) => unit);
  }

  function bindAdvance(item) {
    const units = redirected(item);
    if (units.length) item.restoreConquest = units;
    return item;
  }

  function afterStroke(run, item) {
    // Older recorded decisions carry no restoration. Replay them exactly.
    if (item.restoreConquest !== undefined) {
      const units = redirected(item);
      requireOrder(units.length && same(units, item.restoreConquest), "invalid advance suspension");
      requireOrder(run.setMode(item.actor, units, "conquer") === units.length, "advance posture unavailable");
    }
    for (const { unit } of item.before) paused.delete(unit);
  }

  return { apply, bindAdvance, afterStroke, receipt(request) {
    const orders = results.get(request.commandId);
    requireOrder(orders?.length === request.payload.formationIds.length, "missing result");
    return { commandId: request.commandId, kind: request.kind, tag: runtimeAssetEtag(request), orders };
  } };
}
