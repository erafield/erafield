/*! erafield | Country panel and rankings. AGPL-3.0-or-later (see LICENSE). */
import { MAX_STATS_WIDGETS, packStatsWidgets, statsSectionLimit } from "../../runtime/statIndexDefinitions.js";

// Only native bindings move to the military view. A creator may use the
// same label or key for a distinct, independently tracked statistic.
export const isNativeMilitaryStat = stat =>
    stat?.nativeMetric === "militaryReadiness" || stat?.nativeMetric === "militaryPower";

// Display projection only. Never write these coordinates or filtered rows
// back into a scenario, its source reviews or its historical observations.
export function campaignStatDisplay(definition, { hiddenKeys = [], showHistory = false } = {}) {
    const { layout } = definition;
    const sections = definition.sections.map(section => ({
        ...section,
        stats: section.stats.filter(stat => !isNativeMilitaryStat(stat) && !hiddenKeys.includes(stat.key)),
    }));
    if (!layout) return { sections: sections.filter(section => section.stats.length) };

    // A widget can live in another section. Compact the section that lost
    // the widget, even if its own metrics did not change.
    const military = new Set(definition.sections.flatMap(section =>
        section.stats.filter(isNativeMilitaryStat).map(stat => stat.key)));
    const affected = new Set(layout.widgets.filter(w => military.has(w.metricKey)).map(w => w.sectionKey));
    const visible = new Set(sections.flatMap(section => section.stats.map(stat => stat.key)));
    const widgets = layout.widgets.filter(w =>
        w.system === "assessmentHistory" ? showHistory : visible.has(w.metricKey));
    const populated = new Set(widgets.map(w => w.sectionKey));
    const displayed = sections.filter(section => populated.has(section.key));
    if (!affected.size) return { sections: displayed, widgets };

    const packed = displayed.flatMap(({ key }) => {
        const items = widgets.filter(w => w.sectionKey === key);
        if (!affected.has(key)) return items;
        items.sort((a, b) => a.y - b.y || a.x - b.x);
        // As on narrow screens, editor position locks don't pin a projected
        // widget to an empty row. Preserve dimensions, row breaks and limits.
        return packStatsWidgets(items, key, statsSectionLimit(layout, key), {
            responsive: true, rows: MAX_STATS_WIDGETS * 4,
        });
    });
    return { sections: displayed, widgets: packed };
}
