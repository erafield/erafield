// erafield E009 - a turn boundary cannot reroll the next day's movement.
import assert from "node:assert/strict";
import test from "node:test";
import { createForcesRun } from "./run.js";
import { worldOf } from "./testKit.js";

const march = () => {
  const w = worldOf({ layout: ["A".repeat(26)], legend: { A: "Aland" }, step: 2, seed: "steady" });
  const unit = w.stand("Aland", 0, 0);
  w.order({ owner: "Aland", kind: "move", units: [unit.id], to: w.place(0, 25) });
  return w;
};

test("a fresh run draws the next stride from the persistent clock, keeping local day zero", () => {
  const w = march();
  const continuous = w.begin();
  const seen = [];
  let forces = w.forces;
  for (let day = 0; day < 7; day++) {
    continuous.step();
    const part = w.begin({ forces, onDay: (_, local) => seen.push(local), dateOf: i => "d" + (day + i) });
    part.step();
    assert.ok(Number.isFinite(part.troops[0].stride));
    assert.equal(part.troops[0].stride, continuous.troops[0].stride, "stride on day " + day);
    forces = JSON.parse(JSON.stringify(part.result().forces));
    assert.equal(forces.clock, day + 1);
  }
  assert.deepEqual(seen, Array(7).fill(0));
});

test("checkpoint resume from a nonzero starting clock never counts the offset twice", () => {
  const w = march();
  const input = w.input({ forces: w.run(3).forces });
  const run = createForcesRun(input);
  run.step();
  const resumed = createForcesRun(input, run.checkpoint());
  run.step();
  resumed.step();
  assert.equal(resumed.ground.clock(), 5);
  assert.deepEqual(resumed.result().forces, run.result().forces);
  assert.equal(resumed.troops[0].stride, w.run(5).run.troops[0].stride);
});