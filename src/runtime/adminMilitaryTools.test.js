/*! erafield | Campaign military review, persistence and isolation. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { createMilitaryToolsService } from "./adminMilitaryTools.js";
import { normalizeWorldState } from "./gameState.js";
import { militaryEffects } from "./militaryModifiers.js";

const owner = "Latvia", today = "2026-01-01";
const offensive = {
    kind: "modifier", op: "add", id: "offensive", name: "Baltic offensive", icon: "swords",
    durationDays: 30, effects: { attack: 10000, speed: 50 },
};
const values = { values: { quality: 70 } };
const reload = value => normalizeWorldState(JSON.parse(JSON.stringify(value)));
function fixture() {
    const data = {
        world: reload({
            ownerCodes: [owner, "Lithuania"],
            polityOverrides: { Latvia: { name: owner }, Lithuania: { name: "Lithuania" } },
            countryStats: { Latvia: { population: { total: 1900000 }, military: { land: 60, quality: 65, spending: 63, manpowerShare: 5 } } },
            warSettings: { mechanics: { military: true }, militaryModifiers: [
                { id: "fuel", name: "Fuel shortage", owner, durationDays: 14, effects: { speed: -20 } },
            ] },
        }),
        game: { country: owner, round: 1, startDate: today, gameDate: today },
        activeGameId: "test", gameUrl: "local", writes: 0, running: false, allowed: true,
    };
    const api = createMilitaryToolsService({
        allowed: () => data.allowed, shared: () => data.shared, busy: () => data.running,
        begin: () => { data.running = true; }, end: () => { data.running = false; },
        library: () => data, endpoints: { get game() { return data.gameUrl; } },
        gameRead: async () => structuredClone(data.game), worldRead: async () => reload(data.world),
        unseen: () => new Set(data.hidden ? [1] : []),
        loadPolities: async world => ({ polities: world.ownerCodes.map(code => ({ code, name: code })) }),
        mutate: async (fn, options) => {
            assert.ok(options.strictRead && options.matchWorld);
            assert.equal(options.expectedGameId, data.activeGameId);
            assert.equal(options.expectedActor.country, owner);
            data.interrupt?.();
            const next = await fn(reload(data.world));
            data.world = reload(next);
            data.writes++;
            return data.world;
        },
    });
    return { data, ...api };
}

test("military reviews survive native save normalization and stay in the selected campaign", async () => {
    const { load, review, apply, data } = fixture();
    for (const [view, draft] of [
        ["ratings", values], ["supply", { values: { manpowerShare: 7 } }],
        ["equipment", { stock: { artillery: { stock: 5 } }, templates: { infantry: { artillery: 2 } } }], ["modifiers", offensive],
    ]) {
        const session = await load();
        const original = JSON.stringify(data.world);
        const summary = review(session, owner, view, draft);
        assert.equal(JSON.stringify(data.world), original);
        assert.ok(summary.rows.length);
        await apply(summary);
        await assert.rejects(apply(summary));
        assert.equal(data.running, false);
        assert.match(data.world.gmChanges[0].summary, /Latvia/);
        assert.equal(data.world.gmChanges[0].date, today);
    }
    const { world } = await load();
    assert.equal(world.countryStats.Latvia.military.quality, 70);
    assert.equal(world.countryStats.Latvia.military.manpowerShare, 7);
    assert.equal(militaryEffects(world, owner, today, today).attack, 10000);
    assert.equal(militaryEffects(world, owner, today, today).speed, 30);
    assert.equal(data.writes, 4);
});

test("reject a stale or altered military review and always release the simulation", async () => {
    for (const interrupt of [
        d => { d.game.country = "Lithuania"; }, d => { d.game.round++; }, d => { d.game.gameDate = "2026-01-02"; },
        d => { d.activeGameId = "other"; }, d => { d.gameUrl = "other"; }, d => { d.shared = true; },
        d => { d.allowed = false; }, d => { d.hidden = true; }, d => { d.world.countryStats.Latvia.military.quality++; },
    ]) {
        const { load, review, apply, data } = fixture();
        const summary = review(await load(), owner, "ratings", values);
        data.interrupt = () => interrupt(data);
        await assert.rejects(apply(summary));
        assert.equal(data.running, false);
        assert.equal(data.writes, 0);
    }
});

test("a live roster and unaltered review are required and unrelated changes survive", async () => {
    const { load, review, apply, data } = fixture();
    data.shared = true;
    await assert.rejects(load());
    data.shared = false;
    data.running = true;
    await assert.rejects(load());
    data.running = false;
    const session = await load();
    assert.throws(() => review(session, "Missing", "ratings", values));
    const summary = review(session, owner, "ratings", values);
    summary.rows[0].after = "1";
    await assert.rejects(apply(summary));
    const original = structuredClone(values);
    const checked = review(session, owner, "ratings", original);
    original.values.quality = 99;
    data.world.customNote = "leave this alone";
    await apply(checked);
    assert.equal(data.world.customNote, "leave this alone");
    assert.equal(data.world.countryStats.Latvia.military.quality, 70);
});
