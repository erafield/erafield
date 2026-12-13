import { changedEditorFields } from "./countryEditorStats.js";

// Read-only review of the existing form. No replacement world owner or writes.
const shown = value => value == null || value === "" ? "" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
const humanize = key => String(key).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_:]/g, " ");
const cleanRecord = value => Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => !key.startsWith("_")));
export function countryDraftReview(draft, baseline) {
    if (!baseline) return [];
    const rows = [];
    const add = (group, id, label, before, after) => {
        if (shown(before) === shown(after)) return;
        rows.push({ group, id: group + ":" + id, label, before: shown(before), after: shown(after) });
    };
    const flat = (group, current, previous, labelOf = humanize) => {
        for (const key of changedEditorFields(current, previous))
            add(group, key, labelOf(key), previous?.[key], current?.[key]);
    };
    const identity = new Set(["name", "color"]);
    const labels = { name: "Display name", color: "Color", populationM: "Population (millions)", gdpB: "GDP (display currency, billions)", gdpGrowth: "GDP growth (%)", annualGrowthRate: "Annual population change (%)", publicDebt: "Public debt (%)", budgetBalance: "Budget balance (%)" };
    for (const key of changedEditorFields(draft.form, baseline.form))
        add(identity.has(key) ? "Identity" : "Economy & Treasury", key, labels[key] ?? humanize(key), baseline.form?.[key], draft.form?.[key]);
    const statLabels = new Map((baseline.statsDefinition?.sections ?? []).flatMap(section => (section.stats ?? []).map(stat => [stat.key, stat.label])));
    flat("Stats", draft.customStatForm, baseline.customStats, key => statLabels.get(key) ?? humanize(key));
    flat("Military", draft.capabilityForm, baseline.capabilities);
    const old = baseline.politics ?? {}, next = draft.politicsForm ?? {};
    const politicsFields = new Set([...Object.keys(old), ...Object.keys(next)]);
    for (const key of politicsFields) {
        if (key.startsWith("_") || key === "parties" || key === "powerBlocs") continue;
        add("Politics", key, humanize(key), old[key], next[key]);
    }
    for (const family of ["parties", "powerBlocs"]) {
        const previous = Array.isArray(old[family]) ? old[family] : [], current = Array.isArray(next[family]) ? next[family] : [];
        const keyOf = row => row._editorKey || row._sourceId || row.id;
        const oldRows = new Map(previous.map(row => [keyOf(row), row]));
        const newRows = new Map(current.map(row => [keyOf(row), row]));
        for (const key of new Set([...oldRows.keys(), ...newRows.keys()])) {
            const a = oldRows.get(key), b = newRows.get(key);
            const label = (b?.name || a?.name || key) + " (" + (b?.id || a?.id || key) + ")";
            if (!a || !b) add("Politics", family + ":" + key, label, a ? cleanRecord(a) : undefined, b ? cleanRecord(b) : undefined);
            else for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
                if (!field.startsWith("_")) add("Politics", family + ":" + key + ":" + field, label + " / " + humanize(field), a[field], b[field]);
            }
        }
        if (previous.length === current.length && previous.every(row => newRows.has(keyOf(row))))
            add("Politics", family + ":order", humanize(family) + " order", previous.map(keyOf), current.map(keyOf));
    }
    return rows;
}
export const countryReviewInputKey = (draft, baseline) => JSON.stringify([baseline.target, baseline.reloadKey, baseline.gameUrl, baseline.writeOptions, baseline.epoch, draft]);

// Compare the selected country's native owners, not an entire stale world copy.
// Native patches still operate on the freshly read world inside the queue.
const countryLedgerRows = (rows, target) => (Array.isArray(rows) ? rows : []).filter(row => String(row?.country ?? "").trim().toLowerCase() === String(target).trim().toLowerCase());
export const countryReviewStateKey = (world, target, politicalActor, capabilities) => JSON.stringify({
    polity: world.polityOverrides?.[target] ?? null,
    statistics: world.countryStats?.[target] ?? null,
    politics: politicalActor ?? null,
    intelligence: world.intelligence?.[target] ?? null,
    reputation: world.internationalReputation?.[target] ?? null,
    debt: world.projectFinanceDebt?.find(row => row.owner === target) ?? null,
    capabilities,
    weariness: countryLedgerRows(world.warWeariness, target),
    resources: countryLedgerRows(world.warResources, target),
});
export const assertCountryReviewContext = (baseline, target, reloadKey, campaignId, gameUrl, epoch) => {
    if (!baseline || !target || baseline.target !== target || baseline.reloadKey !== reloadKey || !campaignId ||
        baseline.writeOptions?.expectedGameId !== campaignId || baseline.gameUrl !== gameUrl || baseline.epoch !== epoch)
        throw new Error("The country or campaign changed. Reload the country before editing.");
};
