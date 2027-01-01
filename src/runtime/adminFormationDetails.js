/*! erafield | Force Manager ground formation settings. AGPL-3.0-or-later. */
import { LAND_UNIT_TYPES } from "./unitTypes.js";
import { personnelOfFormation, validPersonnel } from "./fronts/formationPersonnel.js";

// Keep service defaults implicit. An ordinary unit needs no extra save fields.
const defaults = {training:100, readiness:100, fatigue:0, entrenchment:0, supply:100};
const percentage = value => Number.isInteger(value) && value >= 0 && value <= 100;

export function readGroundCondition(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const condition = {};
    for (const [key,base] of Object.entries(defaults)) {
        if (percentage(raw[key]) && raw[key] !== base) condition[key] = raw[key];
    }
    return Object.keys(condition).length ? {condition} : {};
}

export const canSetGroundCondition = unit => LAND_UNIT_TYPES.includes(unit?.type) &&
    !unit.covert && !unit.storyVessel && !unit.frontService?.post &&
    Boolean(unit.frontService || unit.source === "scenario" || unit.source === "admin");

export function formationDetails(unit) {
    return {personnel:personnelOfFormation(unit) ?? "", ...defaults, ...readGroundCondition(unit?.frontService?.condition).condition};
}

// No free postings for unregistered or covert troops. The caller verifies the
// exact formation, campaign, orders and service before applying a sparse patch.
export function updateFormationDetails(unit, patch) {
    if (!canSetGroundCondition(unit) || !unit.frontService) throw Error("Choose a registered ground formation.");
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) {
        throw Error("Choose a formation detail to change.");
    }
    const {condition,...service} = unit.frontService;
    const updated = {...condition};
    for (const [key,value] of Object.entries(patch)) {
        if (key === "personnel") {
            if (!validPersonnel(value)) throw Error("Personnel must be a whole number from 1 to 1,000,000.");
            service.personnel = value;
        } else {
            if (!Object.hasOwn(defaults,key) || !percentage(value)) throw Error("Enter whole condition percentages from 0 to 100.");
            updated[key] = value;
        }
    }
    return {...service,...readGroundCondition(updated)};
}
