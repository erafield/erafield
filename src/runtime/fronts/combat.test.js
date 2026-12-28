/*! erafield - directional assault costs for battlefield fortifications - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";

import { closeDay, stepForward } from "./combat.js";
import {
  ATTACK_COST,
  ATTACK_LAPSE_DAYS,
  ATTRITION,
  ATTRITION_RATIO_MAX,
  ATTRITION_RATIO_MIN,
  DIFFICULTY_EDGES,
  DUG_IN_DEFENCE,
  STRONG_WORKS,
  TROOP_ATTACK,
  TROOP_DEFENCE,
} from "./constants.js";
import { guardLeft, punchLeft, tireDay } from "./fatigue.js";
import { createTroop } from "./troops.js";

// One infantry attack, with no ground taken. Mirror the field for the other side.
// The slope of the distance grid fixes which way the defender faces.
const contact = (side, rear, dig, dug = false) => {
  const cols = 12;
  const rows = 12;
  const size = cols * rows;
  const direction = side === 0 ? 1 : -1;
  const attacker = createTroop({ x: 6 - direction * 0.5, y: 5.5 });
  const defender = createTroop({ x: 6 + direction * 0.5, y: 5.5, dig });
  defender.dug = dug;
  Object.assign(attacker, { stepping: true, gx: direction, gy: 0, radiusKm: 10 });
  const slope = rear ? -direction : direction;
  const distance = Array.from({ length: size }, (_, i) => 3 * (slope > 0 ? i % cols : cols - 1 - i % cols));
  const battle = {
    field: { cols, rows, size, play: Array(size).fill(1), holders: Array.from({ length: size }, (_, i) => i % cols < 6 ? 0 : 1) },
    arena: { speed: Array(size).fill(1) },
    place: { kmAt: () => 10, rowKm: Array(rows).fill(10) },
    claims: { moment: 0 },
    quality: [1, 1],
    edge: [{ pace: 1, power: 1 }, { pace: 1, power: 1 }],
    troops: side === 0 ? [[attacker], [defender]] : [[defender], [attacker]],
    spared: [[], []],
    kept: [null, null],
    toSide: [distance, distance],
    works: STRONG_WORKS,
    pool: [0, 0],
  };
  return { battle, attacker, defender, slope };
};

const assaultLoss = (side, rear, dig, dug = false) => {
  const { battle, attacker, defender, slope } = contact(side, rear, dig, dug);
  stepForward(battle, [0], 1);
  assert.equal(defender.faceX, -slope);
  assert.ok(attacker.fought && attacker.loss > 0);
  return attacker.loss;
};

test("a rear attack pays no assault premium for works facing away, on either side", () => {
  for (const side of [0, 1]) {
    const open = assaultLoss(side, true, 0);
    assert.equal(assaultLoss(side, true, STRONG_WORKS.most / 2), open);
    assert.equal(assaultLoss(side, true, 1, true), open);
  }
});

test("a frontal attack still pays the assault premium in proportion to the works", () => {
  for (const side of [0, 1]) {
    const open = assaultLoss(side, false, 0);
    const half = assaultLoss(side, false, STRONG_WORKS.most / 2);
    const full = assaultLoss(side, false, 1, true);
    assert.ok(Math.abs(half / open - Math.sqrt(1 + STRONG_WORKS.most / 2) * (1 + STRONG_WORKS.assault) / 2) < 1e-9);
    assert.ok(Math.abs(full / open - Math.sqrt(STRONG_WORKS.defence) * STRONG_WORKS.assault) < 1e-9);
  }
});

test("works count towards the loss ceiling and still cost extra at overwhelming advantage", () => {
  const base = ATTRITION * ATTACK_COST;
  for (const side of [0, 1]) {
    const loss = (power, works) => {
      const { battle, attacker } = contact(side, false, 1, true);
      battle.quality[side] = power;
      battle.works = works;
      stepForward(battle, [0], 1);
      return attacker.loss;
    };
    assert.ok(Math.abs(loss(0.1, STRONG_WORKS) - base * ATTRITION_RATIO_MAX) < 1e-9);
    assert.ok(Math.abs(loss(100, STRONG_WORKS) - base * ATTRITION_RATIO_MIN * STRONG_WORKS.assault) < 1e-9);
    const classic = base * Math.sqrt(TROOP_DEFENCE[0] * DUG_IN_DEFENCE / TROOP_ATTACK[0]);
    assert.ok(Math.abs(loss(1, null) - classic) < 1e-9);
  }
});

test("a fresh frontal assault still costs more at each higher difficulty", () => {
  for (const side of [0, 1]) {
    let previous = 0;
    for (const level of ["very-easy", "easy", "medium", "hard", "very-hard", "impossible"]) {
      const { battle, attacker } = contact(side, false, 1, true);
      battle.edge[1 - side] = DIFFICULTY_EDGES[level];
      stepForward(battle, [0], 1);
      assert.ok(attacker.loss > previous, level);
      previous = attacker.loss;
    }
  }
});

test("a sustained frontal assault badly depletes the attacker within the daily combat limit", () => {
  // One fixed contact for the life of an advance, with fatigue and no replacements or weather.
  const remaining = (side) => {
    const { battle, attacker, defender } = contact(side, false, 1, true);
    attacker.order = { done: false };
    const limit = ATTRITION * ATTACK_COST * ATTRITION_RATIO_MAX / 100;
    for (let day = 1; day <= ATTACK_LAPSE_DAYS; day += 1) {
      attacker.stepping = true;
      for (const troop of [attacker, defender]) {
        troop.punch = punchLeft(troop.fatigue);
        troop.guard = guardLeft(troop.fatigue);
      }
      stepForward(battle, [0], 1);
      assert.ok(attacker.loss > 0 && attacker.loss <= attacker.strength * limit + 1e-9, "day " + day);
      tireDay({ advanceKm: [10], pace: 1 }, battle);
      closeDay(battle);
    }
    assert.ok(attacker.strength >= 100 * (1 - limit) ** ATTACK_LAPSE_DAYS - 1e-9);
    assert.ok(attacker.strength < 10 && defender.strength > 80);
    return [attacker.strength, defender.strength];
  };
  assert.deepEqual(remaining(0), remaining(1));
});
