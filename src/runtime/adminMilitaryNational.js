/*! erafield | Campaign edits for national military figures and ground equipment. AGPL-3.0-or-later. */
import { applyCountryCapabilityPatchToWorld, countryCapabilityFormFromWorld, countryCapabilityPatchFromForm } from "./countryCapabilities.js";
import { GROUND_KINDS, normalizeGroundEquipment, normalizeGroundRules } from "./fronts/groundEquipment.js";
import { addGameDays, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { militaryOverview, publicMilitaryWorld } from "./militaryOverview.js";
import { MANPOWER_PERCENT, peopleFor } from "./militaryPower.js";
import { warSettingsOf } from "./warSettings.js";
import { resolvePolityIdentity } from "./polityIdentity.js";

export const NATIONAL_RATINGS = {
    land: "Land rating", sea: "Naval rating", air: "Air rating",
    quality: "Troop quality", technology: "Technology", spending: "Spending", readiness: "Military readiness",
};
const SUPPLY = { manpowerShare: "Manpower share", reserveMen: "Available manpower", warResources: "War resources", warWeariness: "War weariness" };
export const GROUND_FORMATIONS = { infantry: "Infantry", armour: "Armour", artillery: "Artillery" };
const KINDS = { armour: "Armour", artillery: "Artillery", transport: "Transport", airDefence: "Air defence" };
const STOCK = { serviceable: "Issued", damaged: "Damaged", stock: "Spare stock" };
const count = n => Number.isFinite(n) ? n.toLocaleString("en-US") : "—";
const fold = name => String(name ?? "").trim().toLowerCase();
const has = (obj, key) => Object.hasOwn(obj ?? {}, key);
const record = value => value && typeof value === "object" && !Array.isArray(value);
const requireKeys = (obj, keys) => {
    if (!record(obj) || Object.keys(obj).some(k => !keys.includes(k))) throw new Error("Check the fields for this military edit.");
};
function numeric(value, label) {
    if (!(typeof value === "number" || (typeof value === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) || !Number.isFinite(Number(value))) {
        throw new Error("Enter a number for " + label + ".");
    }
    return Number(value);
}
function whole(value, label, limit = Number.MAX_SAFE_INTEGER) {
    const n = numeric(value, label);
    if (!Number.isSafeInteger(n) || n < 0 || n > limit) throw new Error(label + " must be a whole number from 0 to " + count(limit) + ".");
    return n;
}
const dated = game => ({ date: game.gameDate, startDate: game.startDate, round: game.round, omniscient: true });

// Match the private Military panel. An unambiguous old display-name sheet must
// stay intact, especially its population and any existing recruitment charges.
export function readMilitaryNational(world, game, owner) {
    const overview = militaryOverview(world, owner, dated(game));
    if (!owner || overview.country !== owner || !overview.forces) throw new Error("Choose an existing country.");
    const publicWorld = publicMilitaryWorld(world);
    const actor = !has(world.countryStats, owner) && has(publicWorld.countryStats, owner)
        ? world.polityOverrides[owner].name : owner;
    const raw = countryCapabilityFormFromWorld(world, actor);
    const base = overview.baseline ?? { ...overview.profile.figures, readiness: overview.readiness };
    const ratings = Object.fromEntries(Object.keys(NATIONAL_RATINGS).map(key =>
        [key, raw[key] === "" ? base[key] : Number(raw[key])]));
    const floor = warSettingsOf(world).manpowerShare ?? MANPOWER_PERCENT;
    const population = peopleFor(world, actor);
    const share = overview.profile.figures.manpowerShare;
    const pool = population > 0 ? Math.floor(population * (Math.max(share, floor) / 100)) : null;
    const supply = {
        manpowerShare: raw.manpowerShare === "" ? share : Number(raw.manpowerShare),
        reserveMen: overview.forces.reserveMen, warResources: Number(raw.warResources),
        warWeariness: overview.profile.figures.weariness,
    };
    return { actor, raw, overview, ratings, supply, floor, population, pool };
}

function withoutOverrides(world, actor) {
    const sheet = world.countryStats?.[actor];
    if (!sheet?.military) return world;
    const next = { ...sheet, military: { ...sheet.military } };
    for (const key of Object.keys(NATIONAL_RATINGS)) delete next.military[key];
    if (!Object.keys(next.military).length) delete next.military;
    return { ...world, countryStats: { ...world.countryStats, [actor]: next } };
}

// Use the engine itself to price recruitment. A roster, a call-up already
// charged to a front and an out-of-service unit all affect the free pool.
function closestShare(world, game, owner, before, requested) {
    const { overview, actor, population, floor, supply } = before;
    const target = whole(requested, SUPPLY.reserveMen);
    if (supply.reserveMen === null || !overview.profile.counted || !overview.profile.figures.land) {
        throw new Error("Available manpower needs a known population and an active land force.");
    }
    if (target === supply.reserveMen) return supply.manpowerShare;
    const reserveAt = share => {
        const trial = { ...world };
        applyCountryCapabilityPatchToWorld(trial, actor, { military: { manpowerShare: share } });
        return militaryOverview(trial, owner, dated(game)).forces.reserveMen;
    };
    // Once commitments have been covered the free pool is linear in share,
    // rounded down by the engine. Check its two nearest legal tenths.
    const maximum = reserveAt(100);
    const tenths = Math.min(1000, Math.max(Math.round(floor * 10), (population - maximum + target) * 1000 / population));
    let best = supply.manpowerShare, distance = Math.abs(supply.reserveMen - target);
    for (const tenth of new Set([Math.floor(tenths), Math.ceil(tenths)])) {
        const share = tenth / 10;
        const delta = Math.abs((share === 100 ? maximum : reserveAt(share)) - target);
        if (delta < distance) { best = share; distance = delta; }
    }
    return best;
}

export function nationalCapabilityDraft(world, game, owner, view, change, before = readMilitaryNational(world, game, owner)) {
    const ratings = view === "ratings";
    const labels = ratings ? NATIONAL_RATINGS : SUPPLY;
    requireKeys(change, ratings ? ["values", "reset"] : ["values"]);
    if (has(change, "reset") && typeof change.reset !== "boolean") throw new Error("Check the reset option.");
    requireKeys(change.values, Object.keys(labels));
    const { actor } = before;
    let next = change.reset ? withoutOverrides(world, actor) : world;
    const loaded = change.reset ? countryCapabilityFormFromWorld(next, actor) : before.raw;
    const edits = Object.fromEntries(Object.entries(change.values).map(([key, value]) => [key, numeric(value, labels[key])]));
    if (has(edits, "reserveMen")) {
        if (has(edits, "manpowerShare")) throw new Error("Change the share or the available manpower separately.");
        edits.manpowerShare = closestShare(world, game, owner, before, edits.reserveMen);
        delete edits.reserveMen;
    }
    const patch = countryCapabilityPatchFromForm({ world: next, country: actor, form: { ...loaded, ...edits }, loaded });
    if (patch) {
        next = { ...next };
        // Public potential reads weariness by stable identity, even when the
        // operational stock and population still live on a legacy sheet.
        if (actor !== owner && has(patch, "warWeariness")) {
            const { warWeariness, ...rest } = patch;
            next.warWeariness = (next.warWeariness ?? []).filter(r => fold(r.country) !== fold(actor) && fold(r.country) !== fold(owner));
            applyCountryCapabilityPatchToWorld(next, warWeariness === 0 ? actor : owner, { warWeariness });
            if (Object.keys(rest).length) applyCountryCapabilityPatchToWorld(next, actor, rest);
        } else applyCountryCapabilityPatchToWorld(next, actor, patch);
    }
    const after = next === world ? before : readMilitaryNational(next, game, owner);
    const rows = [];
    for (const [key, label] of Object.entries(labels)) {
        const old = before[view][key], updated = after[view][key];
        const removed = change.reset && has(world.countryStats?.[actor]?.military, key) && !has(next.countryStats?.[actor]?.military, key);
        const explicit = has(edits, key) && before.raw[key] === "" && after.raw[key] !== "";
        if (old === updated && !removed && !explicit) continue;
        const suffix = ratings || key === "reserveMen" ? "" : "%";
        rows.push({ label, before: count(old) + suffix, after: count(updated) + suffix + (removed ? " (default)" : explicit ? " (set)" : "") });
    }
    return { world: next, rows, after };
}

const matchesOwner = (world, owner) => {
    const display = world.polityOverrides?.[owner]?.name;
    const alias = display && display !== owner && resolvePolityIdentity(display, world, {
        allowMapRefs: false, allowStockBase: !world.customRegions, allowUnknown: false,
    }).resolved === owner;
    return name => fold(name) === fold(owner) || (alias && fold(name) === fold(display));
};
function emptyStock(owner, kind, initial) {
    return { owner, kind, initial, stock: initial, serviceable: 0, required: 0, damaged: 0,
        destroyed: 0, captured: 0, received: 0, repaired: 0, returned: 0, issued: 0,
        exposure: 0, seizure: 0, repairShare: 0, queue: [] };
}

export function nationalStock(world, game, owner) {
    const raw = world.groundEquipment;
    const ledger = normalizeGroundEquipment(raw);
    const matches = matchesOwner(world, owner);
    const rules = world.warSettings?.groundEquipment ?? [];
    const own = normalizeGroundRules(rules).filter(r => matches(r.owner));
    const rule = own[0] ?? { owner, templates: {}, stock: {} };
    const stocks = ledger.stocks.filter(r => matches(r.owner));
    const date = ledger.asOf || game.gameDate;
    let error = "";
    if (!isCanonicalGameDate(game.gameDate) || diffGameDays(date, game.gameDate) < 0 ||
        world.battlefields?.some(f => Number.isFinite(f?.replay?.until) && f.replay.until < f.replay.n)) {
        error = "Finish the current turn before editing equipment.";
    } else if ((raw != null && !record(raw)) || (has(raw, "stocks") && !Array.isArray(raw.stocks))
        || (has(raw, "losses") && !Array.isArray(raw.losses))
        || (raw?.asOf && !ledger.asOf) || ledger.stocks.length !== (raw?.stocks?.length ?? 0)
        || ledger.losses.length !== (raw?.losses?.length ?? 0) || !Array.isArray(rules)
        || own.length > 1 || own.length !== rules.filter(r => matches(r?.owner)).length
        || stocks.some(r => fold(r.owner) !== fold(rule.owner) || !has(rule.stock, r.kind))) {
        error = "The equipment records do not match this country's stock. No changes were made.";
    }
    const items = Object.fromEntries(GROUND_KINDS.map(kind => {
        const live = stocks.find(r => r.kind === kind);
        const tracked = has(rule.stock, kind);
        const opening = tracked ? emptyStock(rule.owner, kind, rule.stock[kind]) : null;
        return [kind, { live: Boolean(live), tracked, row: live ?? opening }];
    }));
    return { rules, rule, ledger, items, date, error };
}

// Edits change the amount of equipment in existence. Never invent receipts,
// combat losses or repairs to balance it. Existing queues retain their sources.
function adjustStock(row, date, gameDate) {
    row.initial = row.stock + row.serviceable + row.damaged + row.destroyed - row.received;
    if (row.initial < 0) throw new Error("Keep enough equipment to account for past deliveries.");
    let delta = row.damaged - row.queue.reduce((sum, line) => sum + line[1], 0);
    if (delta > 0) {
        if (date !== gameDate) throw new Error("Wait for an equipment report dated today before adding damage.");
        const due = addGameDays(date, 7);
        const existing = row.queue.find(line => line[0] === due && !line[2]);
        if (existing) existing[1] += delta;
        else row.queue.push([due, delta, "", "", ""]);
    } else if (delta < 0) {
        for (let i = row.queue.length - 1; i >= 0 && delta < 0; i--) {
            const amount = Math.min(row.queue[i][1], -delta);
            row.queue[i][1] -= amount;
            delta += amount;
            if (!row.queue[i][1]) row.queue.splice(i, 1);
        }
    }
}

function equipmentDraft(world, game, owner, change) {
    requireKeys(change, ["stock", "templates"]);
    const { stock = {}, templates = {} } = change;
    requireKeys(stock, GROUND_KINDS);
    requireKeys(templates, Object.keys(GROUND_FORMATIONS));
    const { rules, rule, ledger, items, date, error } = nationalStock(world, game, owner);
    if (error) throw new Error(error);
    const rows = [];
    let newRules = false, newLedger = false;
    for (const [type, values] of Object.entries(templates)) {
        requireKeys(values, GROUND_KINDS);
        for (const [kind, value] of Object.entries(values)) {
            const n = whole(value, KINDS[kind], 10000);
            const prior = rule.templates[type]?.[kind] ?? 0;
            if (prior === n) continue;
            const template = rule.templates[type] ??= {};
            if (n) template[kind] = n;
            else delete template[kind];
            rows.push({ label: GROUND_FORMATIONS[type] + " · " + KINDS[kind], before: count(prior), after: count(n) });
            newRules = true;
        }
    }
    for (const kind of GROUND_KINDS) {
        const { live, row, tracked } = items[kind];
        const fields = has(stock, kind) ? stock[kind] : {};
        requireKeys(fields, Object.keys(STOCK));
        const needed = Object.values(rule.templates).some(t => t[kind]);
        if (!needed && !tracked && !Object.keys(fields).length) continue;
        if (!needed) throw new Error("Set the " + KINDS[kind].toLowerCase() + " requirement above zero for at least one formation type.");
        const entry = row ?? emptyStock(rule.owner, kind, 0);
        let changed = false;
        for (const [field, value] of Object.entries(fields)) {
            const n = whole(value, STOCK[field]);
            if (n === entry[field] && (tracked || field !== "stock")) continue;
            rows.push({ label: KINDS[kind] + " · " + STOCK[field], before: tracked ? count(entry[field]) : "Untracked", after: count(n) });
            entry[field] = n;
            changed = true;
        }
        if (!tracked && !has(fields, "stock")) {
            rows.push({ label: KINDS[kind] + " · Spare stock", before: "Untracked", after: "0" });
        }
        if (!live) {
            // Spare-only changes before first issue must retain full opening
            // allocation. A live row would instead trigger daily replacement.
            rule.stock[kind] = whole(entry.stock + entry.damaged + entry.serviceable, KINDS[kind], 100000000);
            newRules ||= changed || !tracked;
            if (!entry.serviceable && !entry.damaged) continue;
            ledger.stocks.push(entry);
        }
        if (changed) {
            adjustStock(entry, date, game.gameDate);
            newLedger = true;
        }
    }
    const result = { ...world };
    if (newRules) {
        const [clean] = normalizeGroundRules([rule]);
        if (!clean || Object.keys(clean.stock).length !== Object.keys(rule.stock).length) throw new Error("Check the equipment requirements.");
        const list = [...rules];
        const index = rules.findIndex(item => fold(item?.owner) === fold(rule.owner));
        if (index >= 0) list[index] = clean;
        else list.push(clean);
        if (!normalizeGroundRules(list).some(r => r.owner === clean.owner)) throw new Error("There is no room for another equipment allocation.");
        result.warSettings = { ...world.warSettings, groundEquipment: list };
    }
    if (newLedger) {
        ledger.asOf = date;
        const clean = normalizeGroundEquipment(ledger);
        if (clean.stocks.length !== ledger.stocks.length || clean.losses.length !== ledger.losses.length) {
            throw new Error("Check the stock totals and repair schedule. Past losses and deliveries must stay on record.");
        }
        result.groundEquipment = clean;
    }
    return { world: result, rows };
}

export function previewMilitaryNational(world, game, owner, view, change) {
    if (!owner || !isCanonicalGameDate(game?.gameDate)) throw new Error("Choose a country and a campaign date.");
    const options = {
        ratings: ["Review national ratings", "Only base ratings change. Active modifiers still apply."],
        supply: ["Review manpower & supply", "Mobilised troops and past recruitment stay on record."],
        equipment: ["Review ground equipment", "Formation requirements take effect on the next equipment update. Past losses stay on record."],
    };
    if (!has(options, view)) throw new Error("Choose a military tool.");
    const [title, description] = options[view];
    const draft = view === "equipment" ? equipmentDraft(world, game, owner, change) : nationalCapabilityDraft(world, game, owner, view, change);
    if (!draft.rows.length) throw new Error("There are no changes to review.");
    return { world: draft.world, title, description, rows: draft.rows };
}
