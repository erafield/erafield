/*! erafield | National World Tools edits. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { previewMilitaryNational, readMilitaryNational, nationalStock } from "./adminMilitaryNational.js";
import { normalizeGroundEquipment, beginGroundDay, endGroundDay, groundSnapshot } from "./fronts/groundEquipment.js";

const owner = "Latvia", gameDate = "2026-01-01", game = { gameDate, startDate: gameDate, round: 1 };
const world = () => ({
    polityOverrides: { Latvia: { name: "Latvia", military: { quality: 47, readiness: 55, weariness: 21 } } },
    countryStats: { Latvia: { population: { total: 1900000 }, military: { land: 60, quality: 65, spending: 63, manpowerShare: 5 } } },
    warSettings: { manpowerShare: 4, militaryModifiers: [{ id: "winter", owner, name: "Winter training", effects: { quality: 5, attack: 10000 } }] },
    units: [{ id: "army", ownerCode: owner, type: "infantry", strength: 100, lat: 50, lng: 30, source: "scenario", personnel: 24000 }],
    battlefields: [], nationalRosters: [],
});
const read = w => readMilitaryNational(w, game, owner);
const edit = (w, view, change) => previewMilitaryNational(w, game, owner, view, change);
const stock = (w, values) => edit(w, "equipment", { stock: { artillery: values } });
const supplies = (w, values) => edit(w, "supply", { values });
const ratings = (w, values, reset) => edit(w, "ratings", { values, ...(reset && { reset }) });

test("changing a base rating previews the live score and never bakes in modifiers", () => {
    const w = world(), before = structuredClone(w);
    const result = ratings(w, { quality: "70", sea: 0, readiness: 0 });
    assert.equal(result.world.countryStats.Latvia.military.quality, 70);
    assert.equal(read(result.world).overview.profile.figures.quality, 75);
    assert.equal(read(result.world).overview.profile.figures.sea, 0);
    assert.equal(read(result.world).overview.readiness, 0);
    assert.equal(result.world.countryStats.Latvia.military.technology, undefined);
    assert.deepEqual(result.world.warSettings, before.warSettings);
    assert.deepEqual(w, before);
});

test("restore defaults removes only rating overrides and permits a further edit", () => {
    const w = world();
    const result = ratings(w, { technology: 90 }, true);
    assert.deepEqual(result.world.countryStats.Latvia.military, { manpowerShare: 5, technology: 90 });
    assert.equal(read(result.world).overview.profile.figures.quality, 52);
    assert.equal(read(result.world).overview.readiness, 55);
    assert.deepEqual(result.world.countryStats.Latvia.population, w.countryStats.Latvia.population);
});

test("legacy display-name sheets keep their existing identity and people", () => {
    const w = world();
    w.polityOverrides.Latvia.name = "Republic of Latvia";
    w.countryStats = { "Republic of Latvia": w.countryStats.Latvia };
    const next = ratings(w, { spending: 85 }).world;
    assert.equal(next.countryStats.Latvia, undefined);
    assert.equal(next.countryStats["Republic of Latvia"].military.spending, 85);
    assert.equal(read(next).population, 1900000);
});

test("available manpower changes use actual forces, the scenario floor and tenths of a percent", () => {
    const w = world();
    assert.equal(read(w).supply.reserveMen, 71000);
    const result = supplies(w, { reserveMen: 90001, warResources: 0, warWeariness: 0 });
    const after = read(result.world);
    assert.equal(after.supply.manpowerShare, 6);
    assert.equal(after.supply.reserveMen, 90000);
    assert.equal(after.supply.warResources, 0);
    assert.equal(after.supply.warWeariness, 0);
    assert.equal(after.overview.forces.personnel, 24000);
    assert.equal(read(supplies(w, { reserveMen: 0 }).world).supply.reserveMen, 52000);
    assert.deepEqual(result.world.units, w.units);
    assert.deepEqual(result.rows.map(row => row.label), ["Manpower share", "Available manpower", "War resources", "War weariness"]);
});

test("unknown personnel, disabled mechanics and absent arms do not create recruits", () => {
    const w = world();
    delete w.countryStats.Latvia.population;
    assert.throws(() => supplies(w, { reserveMen: 30 }), /population/);
    const noLand = ratings(world(), { land: 0 }).world;
    assert.throws(() => supplies(noLand, { reserveMen: 100000 }), /land force/);
    const ignored = world();
    ignored.warSettings.mechanics = { military: false };
    assert.throws(() => supplies(ignored, { reserveMen: 100000 }), /land force/);
});

test("invalid inputs never cross into an unrelated country capability", () => {
    const w = world(), initial = structuredClone(w);
    for (const bad of [false, null, "", " ", 101, -1, 0.1, NaN, Infinity]) assert.throws(() => ratings(w, { land: bad }));
    assert.throws(() => ratings(w, { intelligence: 20 }));
    assert.throws(() => supplies(w, { readiness: 1 }));
    assert.throws(() => supplies(w, { reserveMen: 11, manpowerShare: 15 }));
    assert.throws(() => supplies(w, { warResources: 10, warWeariness: -1 }));
    assert.throws(() => ratings(w, { land: 60 }), /no changes/i);
    assert.deepEqual(w, initial);
});

const issued = () => {
    const w = world();
    w.warSettings.groundEquipment = [{ owner, stock: { artillery: 100 }, templates: { infantry: { artillery: 4 } } }];
    w.groundEquipment = { asOf: gameDate, stocks: [{ owner, kind: "artillery", initial: 100, stock: 5,
        serviceable: 85, required: 100, damaged: 8, destroyed: 5, captured: 1, received: 3, repaired: 5, returned: 1,
        issued: 98, exposure: 0.4, seizure: 0, repairShare: 0, queue: [["2026-01-04", 8, "war", "East", gameDate]] }],
        losses: [{ owner, kind: "artillery", warId: "war", front: "East", openedDate: gameDate,
            destroyed: 5, captured: 1, damaged: 8, repaired: 0, delivered: 3 }] };
    return w;
};

test("live equipment edits balance stock and preserve old losses, deliveries and repair identities", () => {
    const w = issued(), original = structuredClone(w);
    const next = stock(w, { serviceable: 100, damaged: 20, stock: 9 }).world;
    const ledger = next.groundEquipment;
    const row = ledger.stocks[0];
    assert.deepEqual(ledger, normalizeGroundEquipment(ledger));
    assert.deepEqual(ledger.losses, w.groundEquipment.losses);
    assert.deepEqual(row.queue, [["2026-01-04", 8, "war", "East", gameDate], ["2026-01-08", 12, "", "", ""]]);
    assert.equal(row.initial + row.received, 100 + 20 + 9 + 5);
    assert.equal(row.issued, 98);
    assert.equal(row.required, 100);
    assert.deepEqual(next.warSettings, w.warSettings);
    assert.deepEqual(w, original);
    const fixed = stock(next, { damaged: 2 }).world;
    assert.deepEqual(fixed.groundEquipment.stocks[0].queue, [["2026-01-04", 2, "war", "East", gameDate]]);
    const run = { input: fixed, dateOf: () => "2026-01-04", battles: [] };
    beginGroundDay(run, 1);
    endGroundDay(run, 1);
    const repaired = groundSnapshot(run).stocks[0];
    assert.equal(repaired.damaged, 0);
    assert.equal(repaired.stock, 111);
    assert.equal(repaired.repaired, 7);
});

test("new requirements and opening stocks are editable without forcing a premature issue", () => {
    const first = edit(world(), "equipment", { templates: { infantry: { artillery: 4 }, armour: { artillery: 7 } }, stock: { artillery: { stock: 90 } } }).world;
    const next = stock(first, { stock: 100 }).world;
    assert.equal(next.groundEquipment, undefined);
    assert.equal(read(next).overview.forces.equipment.rows[0].initial, 100);
    const tracked = stock(next, { serviceable: 60, damaged: 4 }).world;
    assert.equal(tracked.groundEquipment.stocks[0].stock, 100);
    assert.equal(tracked.groundEquipment.stocks[0].initial, 164);
    assert.equal(tracked.warSettings.groundEquipment[0].templates.armour.artillery, 7);
    assert.equal(nationalStock(tracked, game, owner).items.airDefence.tracked, false);
});

test("invalid stock, broken queues, replays and removing the last requirement fail closed", () => {
    const w = issued();
    for (const stock of [-1, "", 1.5, 100000001]) assert.throws(() => edit(w, "equipment", { stock: { artillery: { stock } } }));
    assert.throws(() => edit(w, "equipment", { templates: { infantry: { artillery: 0 } } }), /requirement/);
    assert.throws(() => stock(world(), { stock: 8 }), /requirement/);
    assert.throws(() => stock(w, { received: 200 }));
    assert.throws(() => stock({ ...w, battlefields: [{ replay: { until: 1, n: 4 } }] }, { stock: 1 }), /turn/);
    w.groundEquipment.stocks[0].queue[0][1] = 4;
    assert.throws(() => stock(w, { stock: 10 }), /records/);
});

test("an explicit neutral spending assessment unlocks a previously unrated score", () => {
    const w = world();
    delete w.countryStats.Latvia.military.spending;
    assert.equal(read(w).overview.profile.power, null);
    const result = ratings(w, { spending: "50" });
    assert.ok(read(result.world).overview.profile.power > 0);
    assert.deepEqual(result.rows, [{ label: "Spending", before: "50", after: "50 (set)" }]);
});
