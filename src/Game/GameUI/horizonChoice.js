// Presentation-only time selection. Native jumpTargetDate and runJump own the
// calendar and turn transaction; this module never requests or mutates a turn.
export const HORIZON_PRESETS = Object.freeze([0.25, 1, 3, 7, 30, 90, 180, 365]);
const UNIT_DAYS = Object.freeze({ hours: 1 / 24, days: 1, weeks: 7, months: 30, years: 365 });

export function horizonChoice(selection, customValue, customUnit) {
    if (selection === "auto") return { mode: "auto", days: 365 };
    if (selection === "custom") {
        if (!Object.hasOwn(UNIT_DAYS, customUnit) || String(customValue).trim() === "") return null;
        const days = Number(customValue) * UNIT_DAYS[customUnit];
        return Number.isFinite(days) && days > 0 ? { mode: "jump", days } : null;
    }
    return HORIZON_PRESETS.includes(selection) ? { mode: "jump", days: selection } : null;
}

export function confirmHorizon({ selection, customValue, customUnit, blocked, onJump, onAutoJump }) {
    if (blocked) return false;
    const choice = horizonChoice(selection, customValue, customUnit);
    if (!choice) return false;
    if (choice.mode === "auto") onAutoJump();
    else onJump(choice.days);
    return true;
}
