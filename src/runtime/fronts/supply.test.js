/*! Open Historia — battlefields and fronts: supply, patches and pockets: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/fronts/supply.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeMask, encodeMask } from "./codec.js";
import { HOLDER_SIDE_A, HOLDER_SIDE_B } from "./constants.js";
import { findPockets, loadSupply, refreshSupply, saveSupply } from "./supply.js";

// The least of a battle that findPockets reads: the field, whose home ground
// each cell is (as three stand-in regions: side A's, side B's, nobody's), and
// how big a cell is.
const battleOf = ({ cols, rows, holders, play, home, rowKm }) => {
  const size = cols * rows;
  const homeOf = decodeMask(home, size);
  return {
    field: { cols, rows, size, holders: decodeMask(holders, size), play: decodeMask(play, size), turns: 1 },
    arena: { region: Uint8Array.from(homeOf, (side) => side + 1) },
    homeSide: Int8Array.from([-1, HOLDER_SIDE_A, HOLDER_SIDE_B, -1]),
    place: { rowKm: Float64Array.from(rowKm) },
    anchors: [],
    sieges: [],
    siegeKey: "",
    pockets: [],
    pocketOf: null,
  };
};

test("a body that alone holds a province of its own side's is fed by it, though it holds a little more of the main body's home ground", () => {
  // Reported from a 1946 scenario: the Communists' southern body (Jiangsu, their own, and Anhui and
  // Shanghai, taken) also held a strip of Henan, their own too but part of the home ground their
  // northern body holds most of. The day that strip outgrew their part of Jiangsu by one cell, the
  // body was read as cut off; ten days later all of it gave up, every troop in it lost and every
  // region of it the Republic's.
  const fixture = JSON.parse(readFileSync(new URL("./testdata/home-province-pocket.json", import.meta.url), "utf8"));
  const battle = battleOf(fixture);
  const [x, y] = fixture.probe;
  const cell = y * fixture.cols + x;
  assert.equal(battle.field.holders[cell], HOLDER_SIDE_B);
  findPockets(battle);
  assert.equal(battle.pocketOf[HOLDER_SIDE_B][cell], -1, "the southern body is no pocket");
  assert.equal(battle.fed[HOLDER_SIDE_B][cell], 1, "and it is supplied");
  assert.deepEqual(battle.pockets.filter((pocket) => pocket.s === HOLDER_SIDE_B && pocket.cells > 100), [], "no great body of theirs is cut off");
});

test("a scrap of home ground inside a ring does not feed the ring", () => {
  // Side B's country is one stretch, with a scrap of its own (a lake's far shore, say) set apart from
  // it; side A has ringed a part of B's country that holds the scrap too.
  const cols = 30;
  const rows = 12;
  const size = cols * rows;
  const holders = new Uint8Array(size).fill(HOLDER_SIDE_B);
  const home = new Uint8Array(size).fill(HOLDER_SIDE_B);
  const play = new Uint8Array(size).fill(1);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      holders[row * cols + col] = HOLDER_SIDE_A;
      home[row * cols + col] = HOLDER_SIDE_A;
    }
  }
  // The ring: a square of A's ground from column 6 to 16.
  for (let row = 2; row <= 9; row += 1) {
    for (let col = 6; col <= 16; col += 1) {
      if (row === 2 || row === 9 || col === 6 || col === 16) holders[row * cols + col] = HOLDER_SIDE_A;
    }
  }
  // The scrap, inside the ring: ground of nobody's round two cells of B's own.
  for (let row = 4; row <= 7; row += 1) for (let col = 8; col <= 11; col += 1) home[row * cols + col] = 2;
  home[5 * cols + 9] = HOLDER_SIDE_B;
  home[5 * cols + 10] = HOLDER_SIDE_B;
  const battle = {
    field: { cols, rows, size, holders, play, turns: 1 },
    arena: { region: Uint8Array.from(home, (side) => side + 1) },
    homeSide: Int8Array.from([-1, HOLDER_SIDE_A, HOLDER_SIDE_B, -1]),
    place: { rowKm: new Float64Array(rows).fill(16) },
    anchors: [],
    sieges: [],
    siegeKey: "",
    pockets: [],
    pocketOf: null,
  };
  findPockets(battle);
  const inside = 5 * cols + 12;
  assert.notEqual(battle.pocketOf[HOLDER_SIDE_B][inside], -1, "the ringed ground is a pocket");
  assert.equal(battle.fed[HOLDER_SIDE_B][20], 1, "and the rest of the country is fed");
});

test("reopening preserves the previous supply ground and next refresh without changing holders or pockets", () => {
  const fixture = () => ({
    field: { cols: 6, rows: 2, size: 12, holders: Uint8Array.from([0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1]),
      play: new Uint8Array(12).fill(1), turns: 1 },
    arena: { region: Uint8Array.from([0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1]), frame: { km: 200 } },
    homeSide: Int8Array.from([0, 1]), place: { rowKm: [200, 200] }, anchors: [], sieges: [], pockets: [],
    troops: [[{ strength: 10, supply: 0.5 }], [{ strength: 10, supply: 1 }]],
  });
  const a = fixture();
  const run = { era: 0, mech: {} };
  const record = { field: {}, frame: { ...a.arena.frame, cols: 6, rows: 2 }, brief: { carry: { motion: { id: 123 } } } };
  refreshSupply(a, 3, 0);
  const old = a.supply;
  a.field.holders[3] = 0;
  a.field.turns += 1;
  record.field.mask = encodeMask(a.field.holders);
  refreshSupply(a, 4, 0);
  const saved = JSON.parse(JSON.stringify(saveSupply(a, record, run, 4)));
  assert.ok(saved.mask && saved.phase === 1);
  const restore = (value, input = run, change = () => {}) => {
    const b = fixture();
    b.field.holders.set(a.field.holders);
    b.troops[0][0].supply = 1;
    b.pockets = [{ cell: 4, s: 1, days: 2 }];
    change(b);
    const before = structuredClone([b.field, b.homeSide, b.pockets]);
    record.brief.carry.motion.supply = value;
    loadSupply(b, record, b.troops, input);
    assert.deepEqual([b.field, b.homeSide, b.pockets], before);
    return b;
  };
  const b = restore(saved);
  assert.equal(b.troops[0][0].supply, 0.5);
  assert.deepEqual(b.supply, old);
  refreshSupply(b, 1, 0);
  assert.deepEqual(b.supply, old);
  refreshSupply(a, 6, 0);
  refreshSupply(b, 2, 0);
  assert.notDeepEqual(b.supply, old);
  assert.deepEqual(b.supply, a.supply);
  const current = saveSupply(b, record, run, 2);
  assert.equal(current.mask, "");
  assert.equal(current.phase, 0);
  assert.deepEqual(restore(current).supply, b.supply);
  for (const bad of [undefined, {}, { ...saved, key: null }, { ...saved, phase: 3 },
    { ...saved, phase: 1.5 }, { ...saved, mask: "bad" }, { ...saved, mask: "A".repeat(26) },
    { ...saved, levels: [[0], [1]] }, { ...saved, levels: [[1, 1], [1]] }]) {
    const ignored = restore(bad);
    assert.equal(ignored.supply, undefined);
    assert.equal(ignored.troops[0][0].supply, 1);
  }
  assert.equal(restore(saved, { ...run, era: 1 }).supply, undefined);
  assert.equal(restore(saved, { ...run, mech: { supply: true } }).supply, undefined);
  assert.equal(restore(saved, run, (r) => { r.homeSide[0] = 1; }).supply, undefined);
  assert.equal(restore(saved, run, (r) => { r.anchors.push({ s: 0, x: 1, y: 1 }); }).supply, undefined);
  assert.equal(restore(saved, run, (r) => { r.field.holders[1] = 1; }).supply, undefined);
  // A prior mask with a different wall must fail even with a matching key.
  a.supply[0][0] = 0;
  a.supplyTurns = -1;
  assert.equal(restore(saveSupply(a, record, run, 6)).supply, undefined);
  record.brief.carry.motion.id += 1;
  assert.equal(restore(saved).supply, undefined);
});
