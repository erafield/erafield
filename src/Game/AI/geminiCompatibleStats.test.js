import assert from "node:assert/strict";
import test from "node:test";
import { geminiCompatibleStatTool, geminiCompatibleStatRequest, toGeminiSchema } from "./geminiSchema.js";
import { getGameplayToolForCustomStatSheet, prepareScopedCountryAssessment } from "./gameplaySchemas.js";
import { buildCustomStatsAssessment, readCustomStatsAssessment } from "./customStatsAssessment.js";
import { flattenStatSheetRows, normalizeStatSheetDefinition, readCompositionValue } from "../../runtime/statIndexDefinitions.js";
import { mergeCountryStatPatch } from "../../runtime/countryStats.js";

const model = "google/gemini-3.8-flash";
const composition = { mode: "dynamic", maxCategories: 4, totalMetric: "totalPopulation" };
const definition = normalizeStatSheetDefinition({ version: 2, sections: [{
    key: "national", label: "National", stats: [
        { key: "ethnicComposition", label: "Population", kind: "composition", composition },
        { key: "gdpBySector", label: "Output", kind: "composition", composition: {
            categories: ["a", "b"].map(key => ({ key, label: key, color: "#123456" })),
        } },
    ],
}] }, { fallbackStandard: false });
const previous = mergeCountryStatPatch(null, { population: { total: 100003 }, economy: { gdp: 2e9 } });
const assessment = buildCustomStatsAssessment({ previous, definition, decision: { reason: "legacy-baseline" } });
const original = getGameplayToolForCustomStatSheet("countryStatSheet", flattenStatSheetRows(definition), { custom: true, assessment });
const options = { targets: ["USA"], customAssessment: assessment, compositionSchema: original.schema };
const dynamic = shares => ({ kind: "composition", mode: "dynamic", shares });
const group = (name, basisPoints) => ({ name, basisPoints });
const complete = { groups: [group("A", 8950), group("B", 950)], Other: 100 };
const fixed = { kind: "composition", shares: { a: 3000, b: 7000 } };
const answer = shares => ({ customStats: { ethnicComposition: dynamic(shares), gdpBySector: fixed } });
function read(raw) {
    const { payload } = prepareScopedCountryAssessment(raw, options);
    return readCustomStatsAssessment(payload, assessment, definition);
}

test("OpenRouter Gemini gets named groups, keeping all other JSON Schema constraints and other providers intact", () => {
    const before = structuredClone(original);
    const gateway = geminiCompatibleStatTool(model, original);
    const fields = gateway.schema.properties.customStats.properties;
    const native = original.schema.properties.customStats.properties;
    assert.equal(fields.gdpBySector, native.gdpBySector);
    assert.deepEqual(gateway.schema.required, original.schema.required);
    assert.equal(gateway.schema.additionalProperties, false);
    assert.equal(gateway.schema.properties.customStats.additionalProperties, false);
    const shares = fields.ethnicComposition.properties.shares;
    assert.deepEqual(shares.required, ["groups", "Other"]);
    assert.equal(shares.additionalProperties, false);
    assert.equal(shares.properties.groups.minItems, 1);
    assert.equal(shares.properties.groups.maxItems, 3);
    assert.deepEqual(shares.properties.groups.items.required, ["name", "basisPoints"]);
    assert.equal(shares.properties.groups.items.properties.basisPoints.minimum, 1);
    assert.equal(shares.properties.Other.minimum, 0);
    assert.match(fields.ethnicComposition.description, /groups: \[\{name, basisPoints\}\]/);
    assert.deepEqual(toGeminiSchema(gateway.schema), toGeminiSchema(original.schema));
    assert.deepEqual(original, before);
    for (const id of ["gemini-2.5-flash", "GOOGLE/GEMINI-3.8-FLASH:free", "openrouter/google/gemini-3.8-flash"]) {
        assert.deepEqual(geminiCompatibleStatTool(id, original), gateway);
    }
    for (const id of ["anthropic/claude-sonnet-5.5", "other/not-gemini", "openai/gpt", ""]) {
        assert.equal(geminiCompatibleStatTool(id, original), original);
    }
    const other = { ...original, name: "unrelated_task" };
    assert.equal(geminiCompatibleStatTool(model, other), other);
    const fixedOnly = getGameplayToolForCustomStatSheet("countryStatSheet",
        flattenStatSheetRows(definition).filter(row => row.key === "gdpBySector"), { custom: true });
    assert.equal(geminiCompatibleStatTool(model, fixedOnly), fixedOnly);
});

test("the outgoing shape matches the generated instructions and corrective retry without rewriting evidence", () => {
    const contract = assessment.dynamicCompositionTargets[0].contract;
    const history = [
        { role: "user", parts: [{ text: "ethnicComposition: " + contract }] },
        { role: "model", parts: [{ text: contract }] },
        { role: "user", parts: [{ functionResponse: { result: contract } }, { text: "Try again. " + contract }] },
    ];
    const before = structuredClone(history);
    const request = geminiCompatibleStatRequest(model, original, contract, history);
    for (const text of [request.systemPrompt, request.history[0].parts[0].text, request.history[2].parts[1].text]) {
        assert.match(text, /groups: \[\{name, basisPoints\}\]/);
        assert.doesNotMatch(text, /category name: integer/);
    }
    assert.equal(request.history[1], history[1]);
    assert.equal(request.history[2].parts[0], history[2].parts[0]);
    assert.deepEqual(history, before);
    assert.equal(geminiCompatibleStatRequest("anthropic/claude", original, contract, history).history, history);
});

test("tool and scoped JSON answers yield the same complete native sheet as a category map", () => {
    const wire = answer(complete);
    const canonical = answer({ A: 8950, B: 950, Other: 100 });
    const native = read(canonical);
    assert.equal(native.error, "");
    for (const raw of [wire, { countryStatSheet: { USA: wire } }, wire.customStats]) {
        const result = read(JSON.parse(JSON.stringify(raw)));
        assert.equal(result.error, "");
        assert.deepEqual(result.patch, native.patch);
        const saved = mergeCountryStatPatch(previous, result.patch);
        assert.deepEqual(saved.customStats, canonical.customStats);
    }
    assert.equal(readCompositionValue(wire.customStats.ethnicComposition, composition), null);
    assert.deepEqual(wire, answer(complete));
    assert.equal(read(answer({ groups: [group("X", 10000)], Other: 0 })).error, "");
    assert.ok(read({ countryStatSheet: { Canada: wire } }).error);
});

test("Other-only partials and ambiguous or out-of-range groups can never become accepted shares", () => {
    assert.match(read(answer({ Other: 2000 })).error, /shares total 2000 instead of 10000/);
    for (const shares of [
        { Other: 10000 }, { Other: 10000, groups: [] }, { groups: complete.groups },
        { ...complete, Other: 99 }, { ...complete, Other: 101 }, { ...complete, extra: 0 },
        { Other: 0, groups: [group("A", 10000), group("A", 10000)] },
        { Other: 0, groups: [group("A", 5000), group("a", 5000)] },
        { Other: 0, groups: [group("Other", 10000)] },
        { Other: 0, groups: [group("A", 10000), group("B", 0)] },
        { Other: 0, groups: [group("A", "10000")] },
        { Other: 0, groups: [{ ...group("A", 10000), extra: "discard" }] },
        { Other: 0, groups: ["A", "B", "C", "D"].map(name => group(name, 2500)) },
    ]) assert.ok(read(answer(shares)).error, JSON.stringify(shares));
    const wrongKind = answer(complete);
    wrongKind.customStats.gdpBySector = dynamic(complete);
    assert.ok(read(wrongKind).error);
});
