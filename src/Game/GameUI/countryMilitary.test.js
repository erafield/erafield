/*! erafield | Country panel integration. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = name => readFileSync(new URL(name, import.meta.url), "utf8");
const pane = source("./stats.jsx");
const military = source("./CountryMilitary.jsx");

test("Military owns the live overview once, outside custom, standard and advanced Stats", () => {
    assert.equal(pane.match(/<MilitarySection\b/g)?.length, 1);
    assert.match(pane, /active && statsView === "military" && worldSnapshot && \(\s*<MilitarySection/);
    assert.doesNotMatch(pane, /MilitaryCard|useMilitaryProfile|militaryReadinessOf|militaryProfile\(/);
    assert.match(military, /militaryOverview\(world, country, \{ date, viewer, startDate, round \}\)/);
    assert.match(military, /forces \? <Forces/);
    assert.match(military, /forces && warSettingsOf\(world\)\.mechanics\.attrition/);
    assert.doesNotMatch(military, /world\.(units|battlefields|nationalRosters|warResources)/);
});

test("inspecting a military record or ranking never requests an AI rating", () => {
    assert.match(pane, /else if \(statsView === "military"\) \{\s*(?:\/\/[^\n]*\s*)?return undefined;/);
    assert.doesNotMatch(pane + military, /ensureMilitaryFigures/);
    assert.doesNotMatch(military, /\.\.\/AI\/|\bfetch\(/);
});

test("the handoff to Rankings retains the selected country, metric and units", () => {
    assert.match(pane, /setRankingStart\(statsView === "military" \? "military" : ""\)/);
    assert.match(pane, /<RankingSection\s+initialMetric=\{rankingStart\}[\s\S]*?targetCountry=\{resolvedTargetKey \|\| targetCountry\}/);
    assert.match(pane, /formatMilitaryPotential\(value\)/);
    assert.match(military, /buildRanking\(\{ world, countries, metric: potential, date, startDate \}\)/);
    assert.match(military, /formatMilitaryPotential\(entry\.value\)/);
});
