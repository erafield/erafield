/*! erafield - War Room army colours. AGPL-3.0-or-later (see LICENSE). */

// Counter borders, front ticks and the command drawer use the same
// zero-based command slot. Unassigned formations retain the side colour.
const ARMY = ["#8ed0d8", "#a1d1ae", "#a7bce7", "#e0c895", "#a3d8e6", "#abc6b2", "#8cb4c6", "#b6cffe"];
export const warArmyColor = (index) => ARMY[index] ?? ARMY[0];
