/*! erafield | Scenario limits shared by the designer, diplomacy and campaign. AGPL-3.0-or-later. */
export const DEFAULT_FRONT_LIMIT = 12;
export const MAX_FRONT_LIMIT = 32;
export const DEFAULT_VOLUNTEER_LIMIT = 3;
export const MAX_VOLUNTEER_LIMIT = 64;

// Zero deliberately disables volunteers. An absent setting retains the
// original rules, including when a campaign predates these settings.
const limit = (value,min,max,fallback) =>
  Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
export const frontLimitOf = world =>
  limit(world?.warSettings?.frontLimit,1,MAX_FRONT_LIMIT,DEFAULT_FRONT_LIMIT);
export const volunteerLimitOf = world =>
  limit(world?.warSettings?.volunteerLimit,0,MAX_VOLUNTEER_LIMIT,DEFAULT_VOLUNTEER_LIMIT);
