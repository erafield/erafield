/*! erafield | AGPL-3.0-or-later (see LICENSE). */
import { test } from "node:test";
import { prepareProjectBudgetAmendment } from "./projectBudgetAuthority.js";
import { startRemoteRuntime, stopRemoteRuntime } from "../multiplayer/client/remoteRuntime.js";
import { seatProjectOps } from "../multiplayer/host/seatProjects.js";
import { withSeatBoard } from "../multiplayer/host/gameHost.js";
import { lendBoards, returnBoards, seatBoardInSkip } from "./seatBoards.js";
import assert from "node:assert/strict";
import { applyProjectOpsToWorld, advanceProjectsInWorld, applyProjectOutcomesToWorld, normalizeWorldState } from "./gameState.js";
import { availableMilitaryReforms, militaryProjectForecast, completeMilitaryReform } from "./militaryReform.js";
import { activeMilitaryModifiers, withMilitaryModifier } from "./militaryModifiers.js";
import { proposedMilitaryReform, reviewProjectPlanCandidate } from "../Game/AI/projectPlanReview.js";

const owner = "Ukraine", date = "2026-01-01", toDate = "2026-08-01";
const period = { fromDate: date, toDate, host: owner, round: 2 };
const condition = { name: "Corruption", owner, id: "corruption", remedy: "Procurement standards", effects: { attack: -15 } };
const candidate = { durationDays: 40, monthlyCost: 0, effects: [] };
const active = (world, day = toDate) => activeMilitaryModifiers(world, owner, day, date);
const available = world => availableMilitaryReforms(world, owner, date, date);
const fixture = (conditions = [condition]) => {
    const world = normalizeWorldState({
        countryStats: { Ukraine: { economy: { gdp: 1e11 } } },
        warSettings: { militaryModifiers: conditions },
    });
    const approvedReform = available(world)[0];
    const plan = { ...reviewProjectPlanCandidate(candidate, { world, owner, militaryReform: approvedReform }), plannedAt: date };
    const op = { op: "create", name: "Reform", plan };
    const create = (override = {}) => applyProjectOpsToWorld({
        world, actor: "player", reviewedPlan: true, date, startDate: date, round: 1,
        playerCountry: owner, ops: [op], approvedReform, ...override,
    }).world;
    return { world, plan, op, approvedReform, create };
};
const tick = world => advanceProjectsInWorld({ world, ...period });
const settle = ({ world, outcomes }) => applyProjectOutcomesToWorld({ world, outcomes, host: owner, date: toDate, round: 2 }).world;

test("A planner may nominate only an active authored remedy and cannot bundle extra benefits", () => {
    const { world, approvedReform } = fixture([condition,
        { ...condition, id: "hidden", activation: "event" },
        { ...condition, id: "foreign", owner: "Poland" },
        { ...condition, id: "locked", remedy: "" },
    ]);
    const options = available(world);
    assert.deepEqual(options, [approvedReform]);
    assert.equal(proposedMilitaryReform(candidate, options), null);
    assert.deepEqual(proposedMilitaryReform({ ...candidate, reformId: condition.id }, options), approvedReform);
    assert.deepEqual(proposedMilitaryReform(candidate, options, approvedReform), approvedReform);
    for (const bad of [{ reformId: "foreign" }, { ongoing: true }, { effects: [{}] }, { yields: [{}] }]) {
        assert.throws(() => proposedMilitaryReform({ ...candidate, ...bad }, options, approvedReform));
    }
});

test("Reforms require an explicit single reviewed player operation at the approved price", () => {
    const { create, approvedReform, op, plan } = fixture();
    assert.ok(plan.monthlyCost > 0 && plan.durationDays > candidate.durationDays);
    for (const change of [{ actor: "ai" }, { reviewedPlan: false }, { playerCountry: "Poland" },
        { ops: [op, op] }, { approvedReform: { ...approvedReform, remedy: "Unrelated work" } },
        { ops: [{ ...op, plan: { ...plan, monthlyCost: 0 } }] }]) assert.throws(() => create(change));
    const injected = { ...op, militaryReform: approvedReform, approvedReform, plan: { ...plan, militaryReform: approvedReform } };
    for (const actor of ["ai", "player"]) {
        const board = create({ actor, reviewedPlan: false, approvedReform: null, ops: [injected] });
        assert.ok(!board.projects.some(row => row.militaryReform));
        assert.equal(active(settle(tick(board))).length, 1);
    }
    const started = create();
    assert.deepEqual(available(started), []);
    assert.throws(() => create({ world: started }));
});

test("Budget amendments preserve the reform's price floor and nonmonetary projects pay in work time", () => {
    const { create, approvedReform } = fixture();
    const world = create();
    const game = { country: owner, gameDate: date, round: 1 };
    const projectId = world.projects[0].id;
    const proposal = { projectId, monthlyCost: 0, durationDays: 40 };
    assert.throws(() => prepareProjectBudgetAmendment({ world, game, proposal }), /Native minimum/);
    const plan = reviewProjectPlanCandidate(candidate, { world: { ...world, projectFundingMode: "nonmonetary" },
        owner, militaryReform: approvedReform });
    assert.equal(plan.monthlyCost, 0);
    assert.ok(plan.durationDays > candidate.durationDays);
    const noBudget = { ...world, countryStats: {} };
    assert.throws(() => reviewProjectPlanCandidate(candidate, { world: noBudget, owner, militaryReform: approvedReform }), /assessed monetary/);
});

test("After save/load, combat forecast and actual project completion agree to the day and settle only once", () => {
    const world = normalizeWorldState(JSON.parse(JSON.stringify(fixture().create())));
    const forecast = militaryProjectForecast(world, period);
    assert.equal(active(world).length, 1);
    assert.equal(active(forecast, "2026-04-01").length, 1);
    assert.equal(active(forecast, "2026-04-02").length, 0);
    const turn = tick(world), outcome = turn.outcomes[0];
    assert.equal(completeMilitaryReform(world, world.projects[0], outcome, owner), world);
    for (const bad of [{ projectId: "wrong" }, { owner: "Poland" }, { date: toDate }]) {
        assert.equal(completeMilitaryReform(turn.world, turn.world.projects[0], { ...outcome, ...bad }, owner), turn.world);
    }
    const result = settle(turn);
    assert.deepEqual(result.militaryModifierChanges, forecast.militaryModifierChanges);
    assert.equal(result.projects[0].militaryReform.result, "removed");
    assert.equal(result.militaryModifierChanges.length, 1);
    assert.deepEqual(settle({ ...turn, world: result }).militaryModifierChanges, result.militaryModifierChanges);
});

test("earlier reform completion and later scripted removal and recurrence share one chronological history", () => {
    const initial = fixture().create();
    const change = (state, op, day) => withMilitaryModifier(state, {
        owner, id: condition.id, op, date: day, startDate: date, ref: "scripted:weather:" + day,
    });
    const removed = change(initial, "remove", "2026-05-01");
    const recurring = change(removed, "activate", "2026-06-01");
    const forecast = militaryProjectForecast(recurring, period);
    const result = settle(tick(recurring));
    assert.deepEqual(result.militaryModifierChanges, forecast.militaryModifierChanges);
    assert.deepEqual(result.militaryModifierChanges.slice(1), recurring.militaryModifierChanges);
    assert.equal(result.militaryModifierChanges.length, 3);
    assert.equal(result.militaryModifierChanges[0].date, "2026-04-02");
    assert.equal(result.projects[0].militaryReform.result, "removed");
    assert.equal(active(result, "2026-04-01").length, 1);
    assert.equal(active(result, "2026-04-02").length, 0);
    assert.equal(active(result, "2026-06-01").length, 1);
    assert.equal(militaryProjectForecast(forecast, period), forecast);
    assert.equal(initial.militaryModifierChanges?.length ?? 0, 0);
    const beganAgain = change(change(initial, "remove", "2026-03-01"), "activate", "2026-03-02");
    assert.equal(settle(tick(beganAgain)).projects[0].militaryReform.result, "lapsed");
    assert.equal(active(settle(tick(beganAgain))).length, 1);
});

test("A shared seat's plan is priced by the host and completes only on that seat's own board", () => {
    const host = "Poland";
    const { world, op, approvedReform, create } = fixture();
    const { ops } = seatProjectOps([{ ...op, approvedReform }], { country: owner, world, mint: () => "issued", board: [] });
    assert.equal(ops.length, 1);
    assert.ok(!ops[0].project.militaryReform);
    const started = withSeatBoard(world, owner, create({ ops }).projects, { host });
    const loan = lendBoards(started, { host, humans: [host, owner] });
    const advance = { ...period, host };
    const forecast = militaryProjectForecast(loan, advance);
    const turn = advanceProjectsInWorld({ world: loan, ...advance });
    const { world: result } = applyProjectOutcomesToWorld({ ...turn, host, date: toDate, round: 2 });
    assert.deepEqual(result.militaryModifierChanges, forecast.militaryModifierChanges);
    const returned = returnBoards(result, { host, humans: [host, owner], before: loan });
    assert.equal(returned.projects.length, 0);
    assert.equal(seatBoardInSkip(returned, owner)[0].militaryReform.result, "removed");
});

test("Public rating projections survive only on a connected shared screen", () => {
    const world = { warSettings: { projectedMilitaryEffectsDate: date,
        projectedMilitaryEffects: { Poland: { land: 3, attack: 10000, air: 999, sea: -10000, readiness: 2.5, quality: Infinity } } } };
    assert.equal(normalizeWorldState(world).warSettings?.projectedMilitaryEffects, undefined);
    startRemoteRuntime();
    try {
        const projected = normalizeWorldState(world).warSettings;
        assert.deepEqual(projected.projectedMilitaryEffects, { Poland: { land: 3, air: 999, sea: -10000 } });
        assert.equal(projected.projectedMilitaryEffectsDate, date);
    } finally { stopRemoteRuntime(); }
});

test("Exclusive expiry blocks approval only when even the fastest funded project would finish too late", () => {
    const early = fixture([{ ...condition, durationDays: 41 }]);
    assert.equal(early.approvedReform.until, "2026-02-11");
    assert.throws(() => early.create(), /before the condition expires/);
    const later = fixture([{ ...condition, durationDays: 42 }]);
    assert.equal(later.create().projects[0].militaryReform.until, "2026-02-12");
});

test("A cancellation, changed terms, expiry or fresh activation cannot spend the original approval", () => {
    const world = fixture().create();
    const cancelled = { ...world, projects: world.projects.map(row => ({ ...row, status: "cancelled" })) };
    assert.equal(militaryProjectForecast(cancelled, period), cancelled);
    assert.equal(active(settle(tick(cancelled))).length, 1);
    const changed = { ...world, warSettings: { militaryModifiers: [{ ...condition, effects: { attack: -5 } }] } };
    const expired = fixture([{ ...condition, durationDays: 60 }]).create();
    const renewed = withMilitaryModifier(expired, {
        date: "2026-03-15", startDate: date, owner, id: condition.id, op: "activate", ref: "later",
    });
    for (const state of [expired, changed, renewed]) {
        const result = settle(tick(state));
        assert.deepEqual(result.militaryModifierChanges, state.militaryModifierChanges);
        assert.equal(result.projects[0].militaryReform.result, "lapsed");
    }
    assert.equal(active(settle(tick(renewed)), "2026-04-02").length, 1);
});
