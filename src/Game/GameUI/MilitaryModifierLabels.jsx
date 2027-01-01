/*! erafield | Military modifier presentation. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { MILITARY_RATINGS, militaryFactor } from "../../runtime/militaryModifiers.js";

export { EFFECT_LABELS } from "../../runtime/militaryModifiers.js";

export const ICON_LABELS = Object.freeze({
    shield: "Shield", star: "Star", swords: "Swords",
    supply: "Supply", warning: "Warning", medal: "Medal", winter: "Winter", fuel: "Fuel",
});

export const effectUnit = key => MILITARY_RATINGS.includes(key) ? "pts" : "%";
export const effectFactorText = percent => "×" + Number(militaryFactor(percent).toFixed(2));
export function effectText(key, value) {
    return (value > 0 ? "+" : "") + value + (effectUnit(key) === "%" ? "%" : " pts");
}

// i18n-ignore: vector paths in a 24 x 24 square
const badges = {
    winter: "M12 1v22M3 6l18 12M3 18 21 6M9 3l3 3 3-3M9 21l3-3 3 3M3 10l4-1-1-4M3 14l4 1-1 4M21 10l-4-1 1-4M21 14l-4 1 1 4",
    fuel: "M12 2C9 6 5 10 5 15a7 7 0 0 0 14 0c0-5-4-9-7-13ZM8 15q1 3 4 3",
    shield: "M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5z M12 6v11m-4-7h8",
    star: "m12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1Z",
    swords: "m3 3 4 1 11 12-2 2L4 7z M14 20l6-6m-3 3 4 4 M14 7l3-3 4-1-1 4-5 5 M9 15l-4 4m-1-5 6 6M3 21l4-4",
    supply: "m3 7 9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10M7 5l9 5v4",
    warning: "M12 3 2 21h20ZM12 10v4m0 3v.2",
    medal: "M4 3h6l4 7M20 3h-6l-4 7 M18 16a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM12 14v4m-2-2h4",
};
export function ModifierIcon({ icon }) {
    return <svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d={Object.hasOwn(badges, icon) ? badges[icon] : badges.shield} />
    </svg>;
}
