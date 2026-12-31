/*! erafield | In-campaign national statistics. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { campaignStatDisplay } from "./campaignStatDisplay.js";
import { validateStatsLayout } from "../../runtime/statIndexDefinitions.js";

const readiness = { key: "militaryForces", nativeMetric: "militaryReadiness", kind: "index" };
const potential = { key: "potential", nativeMetric: "militaryPower", kind: "number" };
const stability = { key: "stability", kind: "index" };
const intelligence = { key: "intelligence", kind: "index", nativeMetric: "intelligenceService" };
const innovation = { key: "innovation", kind: "index" };
const widget = (metric, x, y, extra = {}) => ({
    id: metric.key, metricKey: metric.key, sectionKey: "national",
    x, y, w: 4, h: 1, appearance: "number", ...extra,
});

test("Modern Day National closes the readiness slot without rewriting authored placement", () => {
    const sections = [{ key: "national", stats: [stability, intelligence, readiness, innovation] }];
    const layout = validateStatsLayout({ version: 1, widgets: [
        widget(stability, 0, 0), widget(intelligence, 4, 0),
        widget(readiness, 8, 0), widget(innovation, 0, 1, { constraints: { lockPosition: true } }),
    ] }, sections);
    const original = structuredClone({ sections, layout });
    const display = campaignStatDisplay({ sections, layout });
    assert.deepEqual(display.widgets.map(w => [w.metricKey, w.x, w.y]), [
        ["stability", 0, 0], ["intelligence", 4, 0], ["innovation", 8, 0],
    ]);
    assert.deepEqual({ sections, layout }, original);
});

test("legacy sheets hide only the native bindings and skip empty sections", () => {
    const authored = { key: "militaryPower", label: "Military power", kind: "number" };
    const sections = [
        { key: "national", stats: [authored, readiness, stability] },
        { key: "other", stats: [potential] },
    ];
    const display = campaignStatDisplay({ sections }, { hiddenKeys: ["stability"] });
    assert.deepEqual(display.sections, [{ key: "national", stats: [authored] }]);
    assert.equal(display.widgets, undefined);
});

test("widgets follow their destination, retaining hidden history, row limits and independent layouts", () => {
    const sections = [
        { key: "national", stats: [stability, intelligence, innovation] },
        { key: "armed", stats: [potential, readiness] },
        { key: "other", stats: [{ key: "gdp", kind: "currency" }] },
    ];
    const layout = validateStatsLayout({
        version: 1, sectionRules: [{ sectionKey: "national", maxPerRow: 2 }],
        widgets: [
            widget(stability, 8, 0), widget(potential, 0, 0),
            widget(intelligence, 0, 1, { constraints: { newRow: true }, appearance: "gauge" }),
            widget(innovation, 4, 1, { appearance: "line", options: { range: "1y" } }),
            widget(stability, 0, 2, { id: "anotherStability" }),
            widget(readiness, 4, 2), widget(readiness, 0, 0, { id: "second", sectionKey: "armed" }),
            { id: "history", sectionKey: "armed", system: "assessmentHistory", x: 0, y: 1, w: 12, h: 2, appearance: "history" },
            widget({ key: "gdp" }, 6, 9, { sectionKey: "other" }),
        ],
    }, sections);
    const display = campaignStatDisplay({ sections, layout });
    assert.deepEqual(display.sections.map(s => s.key), ["national", "other"]);
    assert.deepEqual(display.widgets.map(w => [w.id, w.x, w.y]), [
        ["stability", 0, 0], ["intelligence", 0, 1], ["innovation", 4, 1],
        ["anotherStability", 0, 2], ["gdp", 6, 9],
    ]);
    assert.equal(display.widgets[2].options.range, "1y");
    const own = campaignStatDisplay({ sections, layout }, { showHistory: true });
    assert.deepEqual(own.sections.map(s => s.key), ["national", "armed", "other"]);
    assert.equal(own.widgets.find(w => w.system === "assessmentHistory").y, 0);
    assert.deepEqual(own.widgets.find(w => w.id === "gdp"), layout.widgets.at(-1));
});
