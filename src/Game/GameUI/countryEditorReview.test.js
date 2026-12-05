import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { countryDraftReview, countryReviewInputKey, countryReviewStateKey, assertCountryReviewContext } from "./countryEditorReview.js";
import { countryStatPatchFromForm, changedEditorFields } from "./countryEditorStats.js";

const baseline = () => ({
    target: "France", reloadKey: 3, epoch: 5, gameUrl: "/game",
    writeOptions: { expectedGameId: "campaign-a", expectedActor: { country: "France", revision: 0, round: 1, gameDate: "1912-01-01" } },
    form: { name: "French Republic", color: "#123456", populationM: "40", gdpB: "25", inflation: "", publicDebt: "10" },
    customStats: { customMetric: "" },
    capabilities: { readiness: "25" },
    politics: { parties: [{ _editorKey: "p-a", id: "p1", name: "A", seats: "1" }, { _editorKey: "p-b", id: "p2", name: "B", seats: "2" }], powerBlocs: [], traitValues: { trait: "" } },
    statsDefinition: { sections: [{ stats: [{ key: "customMetric", label: "Authored metric" }] }] },
});
const draftOf = b => structuredClone({ form: b.form, customStatForm: b.customStats, capabilityForm: b.capabilities, politicsForm: b.politics });

test("review includes only changed inputs, preserves exact zero and does not mutate forms", () => {
    const b = baseline(), d = draftOf(b);
    assert.deepEqual(countryDraftReview(d, b), []);
    d.form.inflation = 0;
    d.form.gdpB = 25; // no change: native string/number equivalence
    d.customStatForm.customMetric = "0";
    d.capabilityForm.readiness = "0";
    d.politicsForm.traitValues.trait = "0";
    const original = structuredClone([b, d]);
    const rows = countryDraftReview(d, b);
    assert.deepEqual(rows.map(row => [row.group, row.before, row.after]), [
        ["Economy & Treasury", "", "0"], ["Stats", "", "0"], ["Military", "25", "0"], ["Politics", '{\n  "trait": ""\n}', '{\n  "trait": "0"\n}'],
    ]);
    assert.equal(rows[1].label, "Authored metric");
    assert.deepEqual([b,d], original);
    assert.deepEqual(countryStatPatchFromForm({ form: d.form, changed: changedEditorFields(d.form, b.form) }), { economy: { inflation: 0 } });
});

test("political party edits use stable editor identity rather than row position", () => {
    const b = baseline(), d = draftOf(b);
    d.politicsForm.parties.reverse();
    d.politicsForm.parties[0].seats = "0";
    let rows = countryDraftReview(d, b);
    assert.deepEqual(rows.map(row => row.id), ["Politics:parties:p-b:seats", "Politics:parties:order"]);
    assert.equal(rows[0].label, "B (p2) / seats");
    assert.equal(rows[0].before, "2");
    assert.equal(rows[0].after, "0");
    d.politicsForm.parties = [d.politicsForm.parties[0], {_editorKey:"p-c",id:"p3",name:"C",seats:"3"}];
    rows = countryDraftReview(d,b);
    assert.ok(rows.some(row => row.id === "Politics:parties:p-a" && row.after === "" && !row.before.includes("_editorKey")));
    assert.ok(rows.some(row => row.id === "Politics:parties:p-c" && row.before === ""));
});

test("review approval is invalidated by changed draft, selected polity, reload, or campaign epoch", () => {
    const b = baseline(), d = draftOf(b), key = countryReviewInputKey(d,b);
    assert.equal(countryReviewInputKey(structuredClone(d), structuredClone(b)), key);
    d.form.name = "New name";
    assert.notEqual(countryReviewInputKey(d,b), key);
    assert.notEqual(countryReviewInputKey(draftOf(b), {...b, epoch:6}), key);
    assert.doesNotThrow(() => assertCountryReviewContext(b,"France",3,"campaign-a","/game",5));
    for (const args of [
        ["Spain",3,"campaign-a","/game",5], ["France",4,"campaign-a","/game",5],
        ["France",3,"campaign-b","/game",5], ["France",3,"","/game",5],
        ["France",3,"campaign-a","/other",5], ["France",3,"campaign-a","/game",6],
    ]) assert.throws(() => assertCountryReviewContext(b,...args), /Reload the country/);
});

test("native review context changes for selected country, not unrelated world edits", () => {
    const world = { polityOverrides:{France:{name:"France"},Spain:{name:"Spain"}},countryStats:{France:{economy:{gdp:100}},Spain:{economy:{gdp:200}}},intelligence:{France:0},projectFinanceDebt:[{owner:"France",otherMinor:"100"}] };
    const politics = { government:{form:"Republic"} }, capabilities = {readiness:"0"};
    const key = () => countryReviewStateKey(world,"France",politics,capabilities);
    const original = key();
    world.countryStats.Spain.economy.gdp = 100;
    assert.equal(key(),original);
    world.countryStats.France.economy.gdp = 101;
    assert.notEqual(key(),original);
    world.countryStats.France.economy.gdp = 100;
    world.projectFinanceDebt[0].otherMinor = "0";
    assert.notEqual(key(),original);
    world.projectFinanceDebt[0].otherMinor = "100";
    world.warResources = [{country:"Spain",value:20}];
    assert.equal(key(),original);
    world.warResources.push({country:"France",value:40});
    assert.notEqual(key(),original);
    world.warResources.pop();
    delete world.intelligence.France;
    assert.notEqual(key(),original, "unknown is not explicit zero");
});

test("UI previews on a strict detached read and applies only through the fenced native queue", () => {
    const source = readFileSync(new URL("./cheats.jsx",import.meta.url),"utf8");
    const ui = source.slice(source.indexOf("const CountryEditorView ="),source.indexOf("const cleanEventText ="));
    const preview = ui.slice(ui.indexOf("const reviewChanges ="),ui.indexOf("const save ="));
    const apply = ui.slice(ui.indexOf("const save ="),ui.indexOf("const previewPopulation"));
    assert.match(preview,/readWorldState\(\{ force: true, strict: true \}\)/);
    assert.match(preview,/prepareCountryEdit\(world, liveGame\)/);
    assert.doesNotMatch(preview,/writeWorldState|writeJson|mutateWorldState|recordGmChange/);
    assert.match(apply,/PRIVATE_BUILD && !reviewCurrent/);
    assert.match(apply,/mutateWorldState\(async world =>/);
    assert.match(apply,/plan\.planKey !== review\.planKey/);
    assert.match(apply,/return recordGmChange\(plan\.world/);
    assert.match(apply,/\{ strictRead: true, \.\.\.baseline\.writeOptions \}/);
    assert.match(apply,/beginSimulation\(\)/);
    assert.match(apply,/finally \{[\s\S]*endSimulation\(\)/);
    assert.match(apply,/worldSaved[\s\S]*separate follow-up failed/);
    assert.doesNotMatch(ui,/await writeWorldState\(world\)/);
    assert.match(ui,/baseline\.target === target && baseline\.reloadKey === reloadKey && !loading/);
    assert.match(ui,/assertActorStamp\(baseline\.writeOptions\.expectedActor, liveGame\)/);
    assert.match(ui,/inert=\{busy \|\| undefined\}/);
});
