/*! erafield | Existing formation orders. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { advanceStandingOrders } from "./gameState.js";
import { applyUnassigned, previewUnassigned, unassignedForces } from "./unassignedForces.js";

const game = { country: "North", gameDate: "2026-01-01", round: 1 };
const base = { type: "infantry", id: "field", name: "Field", ownerCode: game.country, lng: 1, lat: 1,
  status: "idle", source: "scenario", strength: 90 };
const home = { ...base, id: "base", type: "garrison", lng: 23 };
const world = { units: [base, home] };
const chart = { sea: lng => lng > 4 && lng < 12, landingMap: {
  locate: lng => lng >= 20 ? "A" : "B", holderOf: id => id === "A" ? "North" : "South",
  cities: [{ name: "South capital", lng: 12, lat: 1, capital: true, population: 10000 },
    { name: "North city", lng: 23, lat: 4, population: 10000 }, { name: "North capital", lng: 25, lat: 1, capital: true }],
} };

test("only own unique land units outside a command are accessible", () => {
  const others = [{ ownerCode: "South" }, { covert: true }, { committedTo: "Front" }, { status: "pending" },
    { type: "naval" }, { type: "air" }, { strength: 0 }, { status: "defeated" }].map((props, i) => ({ ...base, id: String(i), ...props }));
  assert.deepEqual(unassignedForces({ units: [base, ...others, home, home] }, "North").map(row => row.unit.id), ["field"]);
  assert.deepEqual(unassignedForces({ ...world, battlefields: [{ status: "active", named: [{ unitId: "field" }] }] },
    "North").map(row => row.unit.id), ["base"]);
});

test("return estimates include a temporary stop and reject an indefinite one", () => {
  const preview = durationDays => previewUnassigned({ ...world, militaryModifierStartDate: game.gameDate,
    warSettings: { militaryModifiers: [{ owner: "North", id: "mud", name: "Mud", effects: { speed: -100 }, durationDays }] },
  }, game, "field", chart);
  assert.equal(preview(4).days, previewUnassigned(world, game, "field", chart).days + 3);
  assert.throws(() => preview(0), /Unit speed is zero/);
});

test("return previews held capital, adds one move and travels at normal campaign speed", async () => {
  const review = previewUnassigned(world, game, "field", chart);
  assert.equal(review.targetLabel, "North capital");
  assert.ok(review.days > 1 && review.seaShare > 0);
  const next = await applyUnassigned(world, game, review, chart, () => assert.fail());
  assert.equal(next.units.length, 2);
  assert.equal(next.units[0].lng, base.lng);
  assert.equal(next.units[0].status, "moving");
  assert.equal(next.pendingUnitOrders.length, 1);
  await assert.rejects(applyUnassigned(next, game, review, chart), /changed/);
  const moved = advanceStandingOrders(next, { fromDate: game.gameDate, toDate: "2026-01-02" });
  assert.ok(moved.units[0].lng > base.lng && moved.units[0].lng < review.toLng);
  const arrived = advanceStandingOrders(moved, { fromDate: "2026-01-02", toDate: "2026-10-01" });
  assert.equal(arrived.units[0].lng, review.toLng);
  assert.equal(arrived.units[0].status, "idle");
  assert.equal(arrived.pendingUnitOrders.length, 0);
  assert.equal(previewUnassigned(arrived, game, "field", chart).action, "assign");
  assert.equal(base.status, "idle");
});

test("garrison stays fixed abroad and can join home only on verified ground", async () => {
  assert.throws(() => previewUnassigned({ units: [{ ...home, lng: 1 }] }, game, "base", chart), /fixed garrison/);
  const review = previewUnassigned(world, game, "base", chart);
  assert.equal(review.action, "assign");
  await assert.rejects(applyUnassigned(world, game, review, chart, async state => state), /No home/);
  const accepted = await applyUnassigned(world, game, review, chart, async (state, actor, id) => {
    assert.equal(state, world);
    assert.equal(actor, game);
    assert.equal(id, "base");
    return { ...world, units: [base, { ...home, committedTo: "Home" }] };
  });
  assert.equal(unassignedForces(accepted, game.country).length, 1);
});

test("stale preview, competing orders, reserved troops, actor mismatch and missing map fail closed", async () => {
  const review = previewUnassigned(world, game, base.id, chart);
  for (const change of [{ units: [{ ...base, name: "Changed" }] }, { units: [{ ...base, lng: 22 }] },
    { units: [{ ...base, source: "ai" }] }, { pendingUnitOrders: [{ unitId: base.id }] },
    { scenarioFronts: [{ deployment: [{ ids: [base.id] }] }] }]) {
    await assert.rejects(applyUnassigned({ ...world, ...change }, game, review, chart), /changed/);
  }
  await assert.rejects(applyUnassigned(world, game, { ...review, toLng: 4 }, chart), /changed/);
  await assert.rejects(applyUnassigned(world, { ...game, country: "South" }, review, chart), /changed/);
  await assert.rejects(applyUnassigned(world, game, review, null), /verify/);
});
