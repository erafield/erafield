import test from "node:test";
import assert from "node:assert/strict";
import { withTurnAttrition } from "../attrition.js";
import { watchRecord } from "./battle.js";
import { createFrontRun, runFronts } from "./engine.js";
import { generalMark, generalsOf, motionOrdersKey, orderTroops, releaseTroops } from "./command.js";
import { battlefieldForViewer } from "./view.js";
import { applyFlips, frontInput, syntheticMap } from "./syntheticMap.js";
import { battlefieldOn } from "./testKit.js";
import { decodeTroops, encodeTroops } from "./codec.js";
import { createField, packField, unpackField } from "./field.js";
import { ADRIFT_DAYS, BREAK_OUT_DAYS } from "./constants.js";
import { loadMotion, resumeMotion, saveMotion } from "./motion.js";
import { KIND_ARTILLERY, STATE_ENCIRCLED, createTroop } from "./troops.js";

const world = syntheticMap({
  legend: { A: "Aland", B: "Borduria" },
  layout: ["AAABBB", "AAABBB", "AAABBB", "AAABBB"], west: 20, north: 52, step: 0.5,
});
const line = (lng) => Array.from({ length: 14 }, (_, i) => ({ lng, lat: 50.2 + i * 0.12 }));
const initial = () => orderTroops(battlefieldOn(world, { troops: [line(21.3), line(21.7)] }), {
  side: 0, troops: [3, 4, 5], way: [[21.3, 50.65], [21.48, 50.75], [21.8, 51]],
  since: "2024-03-01", by: "Aland",
});
const step = (record, days) => {
  const input = frontInput(world, {
    days, fromDate: record.asOf, battlefields: [record], seed: "turn-" + record.asOf,
    landSeed: "test-campaign", mechanics: { fatigue: true, air: true }, airArms: true,
  });
  return JSON.parse(JSON.stringify(runFronts(input).battlefields[0]));
};

test("a split advance retains the same troops, route and held territory", () => {
  const first = initial();
  assert.ok(first.orders.some((o) => o.way?.length));
  const two = step(first, 2);
  assert.ok(two.brief.carry.motion);
  const oneOne = step(step(first, 1), 1);
  for (const k of ["troops", "field", "held", "orders", "asOf"]) assert.deepEqual(oneOne[k], two[k], k);
});

test("private steering and virtual air losses are absent for every viewer", () => {
  const saved = step(initial(), 1);
  for (const name of ["Aland", "Borduria", "Neutralia", ""]) {
    assert.equal(battlefieldForViewer(saved, name).brief.carry.motion, undefined);
  }
  assert.ok(saved.brief.carry.motion.rows[0].length);
});

test("changing a route cannot reinstate the original legs", () => {
  const saved = step(initial(), 1);
  const next = orderTroops(saved, {
    side: 0, troops: [3, 4, 5], way: [[21.18, 50.71], [20.7, 51.3]], since: saved.asOf, by: "Aland",
  });
  const result = step(next, 1);
  assert.deepEqual(result.orders.filter((o) => o.way).map((o) => o.way.at(-1)), [[20.7, 51.3]]);
});

test("an invalid continuation falls back to the existing save codec", () => {
  const saved = step(initial(), 1);
  const legacy = structuredClone(saved);
  delete legacy.brief.carry.motion;
  const expected = step(legacy, 1);
  saved.brief.carry.motion.id = null;
  assert.deepEqual(step(saved, 1), expected);
  saved.brief.carry.motion = { v: 1, rows: [["broken"]] };
  assert.deepEqual(step(saved, 1), expected);
});

test("private distances beyond the band survive JSON without overriding packed or unavailable cells", () => {
  const arena = {
    key: "outer", cols: 12, rows: 1, size: 12,
    speed: new Uint8Array(12).fill(1), region: new Uint8Array(12),
  };
  arena.speed[11] = 0;
  const field = createField(arena);
  field.holders.set([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2]);
  field.phi.set([-8, -3.751, -8, -8, -1.5, -0.5, 0.5, 1.5, 2.5, 3.125, 8, 0]);
  const sides = [["Aland"], ["Borduria"]];
  const battle = { arena, field, sides, radiusKm: [], troops: [[], []] };
  const record = {
    frame: { cols: arena.cols, rows: arena.rows }, field: packField(field), sides,
    named: [], orders: [], troops: ["", ""], brief: { carry: {} },
  };
  const saved = JSON.parse(JSON.stringify(saveMotion(battle, record, 0)));
  const restore = (outer, frame = record.frame, ground = arena) => {
    const copy = unpackField(ground, record.field, [0]);
    const holders = copy.holders.slice();
    record.brief.carry.motion = { ...saved, outer };
    loadMotion({ ...battle, field: copy }, { ...record, frame }, [[], []]);
    assert.deepEqual(copy.holders, holders);
    if (ground === arena) assert.deepEqual(packField(copy), record.field);
    return copy.phi;
  };
  assert.deepEqual(saved.outer, [1, -3.751, 9, 3.125]);
  assert.deepEqual(restore(saved.outer), field.phi);
  const legacy = restore(undefined);
  assert.equal(legacy[1], -8);
  assert.equal(legacy[9], 8);
  assert.equal(legacy[3], -8, "existing in-band precision still restores a saturated byte");
  for (const bad of [
    {}, [1], [1, -3, 1, -3], [9, 3, 1, -3], [1, -3, 9, -3], [1, -3, 11, 3],
    [1, -3, 3, -3], [1, -3, 8, 3], [-1, -3], [12, 3], [1.5, -3], ["1", -3],
    [1, -3, 9, 3.125], [1, "-3"], [1, 0], [1, -1.99], [1, -4.01], [1, NaN], [1, -Infinity], Array(14).fill(1),
  ]) assert.deepEqual(restore(bad), legacy);
  for (const change of [{ lng0: 1 }, { km: 2 }, { flat: true, scale: 12 }, { factor: 2 }]) {
    assert.equal(restore(saved.outer, { ...record.frame, ...change })[1], -8);
  }
  const changed = { ...arena, speed: arena.speed.slice() };
  changed.speed[0] = 0;
  assert.equal(restore(saved.outer, record.frame, changed)[1], -8);
});

test("private continuation restores a weakened survivor and keeps packed casualties at zero", () => {
  const strength = 0.025;
  const sides = [["Aland"], ["Borduria"]];
  const field = { cols: 1, rows: 1, holders: new Uint8Array(1), phi: new Float64Array(1) };
  const troop = (value) => createTroop({ x: 0.5, y: 0.5, strength: value });
  const battle = {
    arena: { key: "strength" }, field, sides, radiusKm: [],
    troops: [[troop(strength), troop(0)], []],
  };
  const record = {
    frame: field, field: { key: battle.arena.key }, sides, named: [], orders: [],
    troops: battle.troops.map(encodeTroops), brief: { carry: {} },
  };
  record.brief.carry.motion = JSON.parse(JSON.stringify(saveMotion(battle, record, 0)));

  const reopen = () => {
    const troops = record.troops.map((packed) => decodeTroops(packed).map(createTroop));
    loadMotion(battle, record, troops);
    return troops[0].map((t) => t.strength);
  };
  assert.deepEqual(reopen(), [strength, 0]);
  record.brief.carry.motion.rows[0][1][2] = strength;
  assert.deepEqual(reopen(), [strength, 0], "a contradictory motion row cannot revive a packed zero");
  record.brief.carry.motion.rows[0][0][2] = 0;
  assert.deepEqual(reopen(), [100 / 63, 0], "a contradictory motion row cannot erase a packed survivor");
});

test("reopening cannot teleport a troop or invent a new route from damaged data", () => {
  const saved = step(initial(), 1);
  const motion = saved.brief.carry.motion;
  const row = motion.rows[0][3];
  row[0] = 100000;
  row[2] = 999;
  row[15] = [[20000, 20000], 99, -1, 0, 0, 0];
  const result = step(saved, 1);
  const rebuilt = result.brief.carry.motion.rows[0][3];
  assert.ok(rebuilt[0] >= 0 && rebuilt[0] < result.frame.cols);
  assert.ok(rebuilt[2] <= 100);
  assert.deepEqual(result.orders.map((o) => o.way), saved.orders.map((o) => o.way));
});

test("fractional attrition is charged exactly once across save boundaries", () => {
  const wars = [{ status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
  const loss = (kept, exactMen) => withTurnAttrition(kept, {
    wars, attrition: [{ name: "Aland", men: Math.round(exactMen), exactMen }],
  });
  const a = loss([], 14.4);
  const b = loss(JSON.parse(JSON.stringify(a)), 12.4);
  assert.equal(b[0].warMen, loss([], 26.8)[0].warMen);
  assert.equal(b[0].lastMen, 13);
  assert.equal(loss(b, 0)[0].lastMen, 0);
  assert.deepEqual(withTurnAttrition(b, { wars: [] }), []);
  assert.equal(loss([{ country: "Aland", warMen: 26, remainder: 500 }], 1)[0].warMen, 27);
});

test("redirect and release reset only the affected waypoints across order compaction", () => {
  const saved = step(orderTroops(initial(), {
    side: 0, troops: [8, 9], way: [[21.3, 51.2], [21.9, 51.7]], by: "Aland",
  }), 1);
  const snapshot = structuredClone(saved);
  const before = saved.brief.carry;
  assert.ok(before.motion.rows[0][8][15]);
  const next = orderTroops(saved, { side: 0, troops: [4], way: [[21.000023, 51.00002], [20.80001, 50.70002]], by: "Aland" });
  assert.deepEqual(next.orders.at(-1).way, [[21, 51], [20.8, 50.7]]);
  const result = releaseTroops(next, { side: 0, troops: [3, 5] });
  const after = result.brief.carry;
  assert.deepEqual(saved, snapshot);
  assert.equal(after.motion.orders[0], motionOrdersKey(result, 0));
  for (const i of [3, 4, 5]) {
    assert.equal(after.next[0][i], -1);
    assert.equal(after.motion.rows[0][i][15], null);
  }
  assert.notEqual(after.under[0][8], before.under[0][8]);
  for (const i of [8, 9]) {
    assert.deepEqual(after.motion.rows[0][i], before.motion.rows[0][i]);
    assert.equal(after.next[0][i], before.next[0][i]);
  }
  assert.deepEqual(step(result, 2).troops, step(step(result, 1), 1).troops);
});

test("reassignment cannot refresh a stale side or require motion in an old save", () => {
  const saved = step(initial(), 1);
  saved.brief.carry.motion.orders[0] = -1;
  const revise = (r) => orderTroops(r, { side: 0, troops: [4], order: "hold", by: "Aland" });
  const result = revise(saved);
  assert.equal(result.brief.carry.motion.orders[0], -1);
  delete saved.brief.carry.motion;
  assert.equal(revise(saved).brief.carry.motion, undefined);
});

test("a long ceasefire does not spend a chosen route or release a Hold", () => {
  const opening = step(orderTroops(initial(), { side: 0, troops: [8], order: "hold", by: "Aland" }), 1);
  const truce = { ...opening, status: "frozen" };
  const frozen = runFronts(frontInput(world, {
    days: 56, fromDate: opening.asOf, battlefields: [truce], landSeed: "test-campaign",
    wars: [{ id: "war-1", status: "ceasefire", sideA: ["Aland"], sideB: ["Borduria"] }],
    mechanics: { fatigue: true, air: true }, airArms: true,
  })).battlefields[0];
  assert.equal(frozen.status, "frozen");
  assert.deepEqual(frozen.troops, opening.troops);
  assert.deepEqual(frozen.orders, opening.orders);
  assert.deepEqual(frozen.brief.carry.under, opening.brief.carry.under);
  assert.deepEqual(frozen.brief.carry.next, opening.brief.carry.next);
  assert.ok(opening.brief.carry.motion.arms.flat(2).length > 0);
  assert.deepEqual(frozen.brief.carry.motion.arms, opening.brief.carry.motion.arms);
  assert.deepEqual(frozen.brief.carry.motion.band, opening.brief.carry.motion.band);
});

test("an advancing line retains its heading and spacing through daily saves", () => {
  const start = battlefieldOn(world, { troops: [line(21.3), line(21.7)], orders: [
    { s: 0, sector: "all", order: "advance", since: "2024-03-01", by: "Aland" },
  ] });
  const held = orderTroops(start, { side: 0, troops: [8], order: "hold", by: "Aland" });
  const one = step(held, 1);
  const daily = step(step(one, 1), 1);
  const full = step(held, 3);
  assert.ok(one.brief.carry.motion.rows[0].some((row) => row[15]?.[0] === "out"));
  assert.deepEqual(daily.troops, full.troops);
  assert.deepEqual(daily.brief.carry.under, full.brief.carry.under);
});

test("an intelligence review uses the same generals as a saved advancing front", () => {
  const opening = battlefieldOn(world, { troops: [line(21.3), line(21.7)], orders: [
    { s: 0, sector: "all", order: "advance", since: "2024-03-01", by: "Aland" },
  ] });
  const first = step(opening, 1);
  let sample;
  const observe = (battle) => {
    sample = watchRecord(battle);
    return { keep: true };
  };
  observe.often = true;
  runFronts(frontInput(world, { days: 1, fromDate: first.asOf, battlefields: [first],
    landSeed: "test-campaign", staff: true, staffPolicy: observe }));
  assert.ok(sample);
  assert.deepEqual(sample.brief.carry.command, first.brief.carry.command);
});

test("a ceasefire does not shift the staff review due on resumption", () => {
  const observe = (record, days, moments) => {
    const reviews = new Set();
    const policy = (_battle, _side, context, run) => {
      if (context.regular) reviews.add(run.dateOf(run.day + 1));
      return { keep: true };
    };
    policy.often = true;
    const result = runFronts(frontInput(world, { days, moments, fromDate: record.asOf,
      battlefields: [record], landSeed: "test-campaign", staff: true, staffPolicy: policy,
      wars: [{ id: "war-1", status: record.status === "frozen" ? "ceasefire" : "active", sideA: ["Aland"], sideB: ["Borduria"] }],
    }));
    return { reviews: [...reviews], front: result.battlefields[0] };
  };
  const start = { ...initial(), openedDate: "2024-03-01" };
  const halt = { type: "war", warId: "war-1", op: "ceasefire", day: 2, names: [] };
  const resume = { ...halt, op: "resume", day: 11 };
  const all = observe(start, 11, [halt, resume]);
  const first = observe(start, 10, [halt]);
  const last = observe(first.front, 1, [{ ...resume, day: 1 }]);
  assert.deepEqual(all.reviews, ["2024-03-02", "2024-03-12"]);
  assert.deepEqual(all.reviews, [...first.reviews, ...last.reviews]);
});

// Preserve regional control at each cut. Reopening with the original controller
// would repaint captured regions and test a different battle.
const overrunWeek = (n, periods) => {
  const map = syntheticMap({
    layout: ["ABBBB", "ABBBB"], legend: { A: "Aland", B: "Borduria" },
    west: 20, north: 51, step: 1, stepLat: 1, key: "strength-probe",
  });
  const row = (lng, count, weak) => Array.from({ length: count }, (_, i) => ({
    lng, lat: 49.22 + 1.55 * i / (count - 1), strength: weak && i < count - 1 ? 1.6 : 100,
  }));
  const start = battlefieldOn(map, { troops: [row(20.98, n * 2, false), row(21.02, n, true)], pool: [0, 0] });
  const input = (record, days, moments = []) => frontInput(map, {
    battlefields: [record], fromDate: record.asOf, days, moments,
    landSeed: "e009-strength-serialization", seed: "e009-strength-serialization", steering: { even: true, wander: 0 },
  });
  let record = createFrontRun(input(start, 7)).snapshot().battlefields[0];
  const hold = { side: 1, order: "hold", by: "Borduria", since: record.asOf };
  for (const { troops } of generalsOf(record, 1)) {
    const mark = generalMark(record.brief.carry.command[1][troops[0]]);
    record = orderTroops(record, { ...hold, troops, mark });
  }
  record = orderTroops(record, { ...hold, troops: [n - 1], personal: true });
  const moments = Array.from({ length: 10 }, (_, i) => ({
    type: "order", battlefield: "The front", day: 0, order: "advance", side: "Aland", sector: "all",
    ref: i + 1, ...(i < 9 ? { result: "breakthrough" } : {}),
  }));
  let ids = Array.from({ length: n }, (_, i) => i);
  const living = () => record.brief.carry.motion.rows[1].flatMap((r, i) => r[2] > 0 ? [i] : []);
  for (const [cut, days] of periods.entries()) {
    ids = living().map((i) => ids[i]);
    const result = runFronts(input(record, days, cut ? [] : moments));
    applyFlips(map, result.flips);
    record = JSON.parse(JSON.stringify(result.battlefields[0]));
  }
  const carry = record.brief.carry;
  const roster = living().map((i) => {
    const order = record.orders[carry.under[1][i]];
    assert.equal(order.order, "hold");
    assert.equal(order.mark ?? "", ids[i] === n - 1 ? "" : generalMark(carry.command[1][i]));
    assert.equal(!!carry.manual?.[1][i], ids[i] === n - 1);
    return [ids[i], carry.command[1][i]];
  });
  const rows = carry.motion.rows.map((side) => side.filter((r) => r[2] > 0));
  return { roster, rows, field: record.field, held: record.held, band: carry.motion.band, outer: carry.motion.outer };
};

for (const n of [12, 24]) {
  test("daily saves preserve overruns, closing and Hold assignments among " + n + " defenders", () => {
    const full = overrunWeek(n, [7]);
    assert.ok(full.roster.length > 0 && full.roster.length < n / 2);
    assert.equal(full.roster.at(-1)[0], n - 1);
    for (const periods of [[3, 4], Array(7).fill(1)]) {
      const split = overrunWeek(n, periods);
      assert.deepEqual(split.roster, full.roster);
      assert.deepEqual(split.rows, full.rows);
      assert.deepEqual(split.field, full.field);
      assert.equal(split.held, full.held);
      assert.deepEqual(split.band, full.band);
      assert.deepEqual(split.outer, full.outer);
    }
  });
}

test("overrun and closing progress reject stale records, reassignment, casualties and invalid counters", () => {
  const sides = [["Aland"], ["Borduria"]];
  const field = { cols: 1, rows: 1, holders: new Uint8Array(1), phi: new Float64Array(1) };
  const troop = (strength) => ({ ...createTroop({ x: 0.5, y: 0.5, strength }), adrift: 99,
    order: { kind: "reduce", day: 2, entered: true, resume: null } });
  const battle = {
    arena: { key: "closing" }, field, sides, radiusKm: [], troops: [[troop(70), troop(0)], []],
  };
  const record = {
    frame: field, field: { key: battle.arena.key }, sides, named: [], orders: [],
    troops: battle.troops.map(encodeTroops), brief: { carry: { under: [[-1, -1], []] } },
  };
  record.brief.carry.motion = JSON.parse(JSON.stringify(saveMotion(battle, record, 5)));
  const reopen = (saved) => {
    const troops = saved.troops.map((packed) => decodeTroops(packed).map(createTroop));
    loadMotion(battle, saved, troops);
    resumeMotion({ ...battle, orders: saved.orders, troops });
    return troops[0].map((t) => [t.adrift, t.order?.kind, t.order?.day, t.order?.entered]);
  };
  const clear = [0, undefined, undefined, undefined];
  assert.deepEqual(reopen(record), [[ADRIFT_DAYS, "reduce", -3, true], clear]);
  const reassigned = orderTroops(record, { side: 0, troops: [0], order: "hold", by: "Aland" });
  assert.equal(reassigned.brief.carry.motion.rows[0][0][15], null);
  assert.equal(reopen(reassigned)[0][1], undefined);
  const stale = JSON.parse(JSON.stringify(record));
  stale.brief.carry.motion.orders[0] = -1;
  assert.equal(reopen(stale)[0][1], undefined);
  stale.brief.carry.motion.id = -1;
  assert.deepEqual(reopen(stale), [clear, clear]);
  const motion = record.brief.carry.motion;
  motion.adrift = [[-1, 1], []];
  motion.rows[0][0][15][1] = 1000;
  assert.deepEqual(reopen(record), [clear, clear]);
  delete motion.adrift;
  motion.rows[0][0][15] = null;
  assert.deepEqual(reopen(record), [clear, clear]);
});

test("reopening during a breakout keeps the fight going even after the gap widens", () => {
  const all = overrunWeek(6, [10]);
  for (const periods of [[9, 1], Array(10).fill(1)]) {
    const split = overrunWeek(6, periods);
    assert.deepEqual(split.rows, all.rows);
    assert.deepEqual(split.roster, all.roster);
    assert.deepEqual(split.field, all.field);
  }
});

test("only a live, encircled formation can resume a valid breakout on its original clock", () => {
  const sides = [["Aland"], ["Borduria"]];
  const field = { cols: 1, rows: 1, holders: new Uint8Array(1), phi: new Float64Array(1) };
  const troop = (override) => ({
    ...createTroop({ x: 0.5, y: 0.5, state: STATE_ENCIRCLED, ...override }),
    order: { kind: "breakout", day: 2, since: 2 },
  });
  const units = [troop(), troop({ strength: 0 }), troop({ state: 0 }), troop({ kind: KIND_ARTILLERY })];
  const battle = { arena: { key: "escape" }, field, sides, radiusKm: [], troops: [units, []] };
  const record = {
    frame: field, field: { key: battle.arena.key }, sides, named: [], orders: [],
    troops: battle.troops.map(encodeTroops), brief: { carry: { under: [units.map(() => -1), []] } },
  };
  record.brief.carry.motion = JSON.parse(JSON.stringify(saveMotion(battle, record, 5)));
  const reopen = (saved) => {
    const troops = saved.troops.map((packed) => decodeTroops(packed).map(createTroop));
    loadMotion(battle, saved, troops);
    resumeMotion({ ...battle, orders: saved.orders, troops });
    return troops[0].map((t) => t.order);
  };
  assert.deepEqual(reopen(record), [{ kind: "breakout", day: -3, since: -3 }, null, null, null]);
  const reassigned = orderTroops(record, { side: 0, troops: [0], order: "hold", by: "Aland" });
  assert.equal(reopen(reassigned)[0], null);
  const motion = record.brief.carry.motion;
  const row = motion.rows[0][0];
  row[14] = 2;
  assert.equal(reopen(record)[0], null);
  row[14] = 0;
  for (const age of [-1, BREAK_OUT_DAYS, 0.5, "1"]) {
    row[15] = ["breakout", age];
    assert.equal(reopen(record)[0], null);
  }
  row[15] = ["breakout", 1];
  motion.orders[0] = -1;
  assert.equal(reopen(record)[0], null);
});

const contestedAdvance = () => orderTroops(battlefieldOn(world, {
  troops: [line(21.3), line(21.54)],
  orders: [{ s: 0, sector: "all", order: "hold", since: "2024-03-01", by: "Aland" }],
}), { side: 0, troops: [3, 4, 5], order: "advance", by: "Aland" });

test("one formation's progress keeps its group moving until the entire advance stalls", () => {
  const opening = contestedAdvance();
  const week = step(opening, 7);
  const day = step(week, 1);
  assert.equal(week.orders.at(-1).order, "advance");
  assert.deepEqual(week.brief.carry.under[0].slice(3, 6), [1, 1, 1]);
  assert.deepEqual(day.orders.map((o) => o.order), ["hold"]);
  const full = step(opening, 10);
  let daily = opening;
  for (let i = 0; i < 10; i += 1) daily = step(daily, 1);
  for (const other of [daily, step(week, 3), step(day, 2)]) {
    for (const key of ["orders", "troops", "field", "held"]) assert.deepEqual(other[key], full[key], key);
    assert.deepEqual(other.brief.carry.under, full.brief.carry.under);
    assert.ok(other.brief.carry.under[0].every((index) => index < 1));
  }
});

test("hand order progress belongs to its formation and is optional in old or damaged saves", () => {
  const record = step(contestedAdvance(), 4);
  const original = structuredClone(record);
  const marks = record.brief.carry.motion.marks[0];
  assert.ok(marks[3] && marks[4] && marks[5]);
  const held = orderTroops(record, { side: 0, troops: [3], order: "hold", by: "Aland" });
  const released = releaseTroops(held, { side: 0, troops: [4] });
  assert.deepEqual(released.brief.carry.motion.marks[0].slice(3, 6), [null, null, marks[5]]);
  assert.deepEqual(record, original);
  const old = structuredClone(record);
  delete old.brief.carry.motion.marks;
  const legacy = step(old, 1);
  for (const invalid of [[-1, 0, 0], [1, 1, 1.5], [1, 1, 7], [1, 1, -1], [1, 1], null]) {
    const bad = structuredClone(record);
    bad.brief.carry.motion.marks[0].fill(invalid);
    assert.deepEqual(step(bad, 1).brief.carry.motion.marks, legacy.brief.carry.motion.marks);
  }
  const frozen = runFronts(frontInput(world, {
    days: 30, fromDate: record.asOf, battlefields: [{ ...record, status: "frozen" }], landSeed: "test-campaign",
    wars: [{ id: "war-1", status: "ceasefire", sideA: ["Aland"], sideB: ["Borduria"] }],
    mechanics: { fatigue: true, air: true }, airArms: true,
  })).battlefields[0];
  assert.deepEqual(frozen.brief.carry.motion.marks, record.brief.carry.motion.marks);
  assert.deepEqual(frozen.orders, record.orders);
});
