/*! erafield | Starting armies in a scenario front. AGPL-3.0-or-later (see LICENSE). */
import { LAND_UNIT_TYPES } from "./unitTypes.js";
import { GENERAL_NAME_MAX, MAX_COMMANDS, MAX_TROOPS_PER_SIDE } from "./fronts/constants.js";

export const STARTING_LINE_POINTS = 128;
const list = value => Array.isArray(value) ? value : [];
const text = (value, max = GENERAL_NAME_MAX) => typeof value === "string" ? value.replace(/\s+/g," ").trim().slice(0,max) : "";
const key = value => text(value,120).toLowerCase();
const validId = id => typeof id === "string" && id.length > 0 && text(id,120) === id;
const validPath = points => points == null || (Array.isArray(points) && points.length <= STARTING_LINE_POINTS
  && points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 540 && Math.abs(p[1]) <= 90));

// The editor reports a bad assignment before saving. An imported file can
// never create new formations, admit a reserve, or run an attack at peace.
export function validateStartingArmies(front, units) {
  if (front?.armies == null) return "";
  if (!Array.isArray(front.armies) || front.armies.length !== front.sides?.length) return "Review each side of the army roster.";
  const known = new Map(list(units).map(unit => [unit?.id,unit]));
  const claimed = new Set(), keys = new Set();
  for (const [side,armies] of front.armies.entries()) {
    if (!Array.isArray(armies) || armies.length > MAX_COMMANDS) return "This side has too many army commands.";
    if (!armies.length) continue;
    const plan = front.deployment?.[side];
    const available = new Set(list(plan?.ids));
    const names = new Set(), leaders = new Set();
    if (available.size > MAX_TROOPS_PER_SIDE) return "This side has too many formations.";
    for (const army of armies) {
      if (!validId(army?.id) || keys.has(army.id)) return "Give each army a unique identity.";
      keys.add(army.id);
      if (!Array.isArray(army.ids) || !army.ids.length) return "Assign at least one formation to every army.";
      const owners = new Set();
      for (const id of army.ids) {
        const unit = known.get(id), owner = key(unit?.ownerCode ?? unit?.owner);
        if (!validId(id) || !available.has(id) || !LAND_UNIT_TYPES.includes(unit?.type) || unit.committedTo
          || unit.covert || unit.status === "pending" || unit.status === "defeated" || unit.strength === 0
          || !list(front.sides?.[side]).some(country => key(country) === owner)) return "Select land formations assigned to this side of the front.";
        if (claimed.has(id)) return "A formation can belong to only one army.";
        claimed.add(id);
        owners.add(owner);
      }
      if (owners.size !== 1) return "Each army needs formations from a single country.";
      for (const [label, used] of [[army.name,names],[army.general,leaders]]) {
        if (label == null || label === "") continue;
        if (!text(label) || label.length > GENERAL_NAME_MAX) return "Review the length of the army and commander names.";
        if (used.has(key(label))) return "Each army and commander on a side needs a distinct name.";
        used.add(key(label));
      }
      if (!validPath(army.line) || !validPath(army.attack)) return "Check the points of the army line and offensive objective.";
      if (army.kind != null && !["front","fallback"].includes(army.kind)) return "Choose a frontline or a fallback line.";
      if (army.kind === "fallback" && (army.line?.length === 1 || army.attack?.length)) return "A fallback line needs two points and cannot launch an attack.";
      if (army.execute != null && typeof army.execute !== "boolean") return "Review the opening order.";
      if (army.execute && (front.war === false || front.armistice || !army.attack?.length)) return "Execution requires an active war and a valid offensive objective.";
    }
    const extra = [...available].some(id=>!claimed.has(id)) || (plan?.mode === "fill" && front.troops?.[side] > available.size);
    if (extra && armies.length === MAX_COMMANDS) return "Leave a free command for the remaining formations.";
  }
  return "";
}

export function readStartingArmies(raw, front) {
  const keys = new Set(), assigned = new Set();
  const result = front.sides.map((_,side) => {
    const allowed = new Set(list(front.deployment?.[side]?.ids));
    const rows = [];
    for (const army of list(raw?.[side]).slice(0,MAX_COMMANDS)) {
      if (!validId(army?.id) || keys.has(army.id)) continue;
      const ids = [...new Set(list(army.ids).slice(0, MAX_TROOPS_PER_SIDE).filter(id => allowed.has(id) && !assigned.has(id)))];
      if (!ids.length) continue;
      ids.forEach(id=>assigned.add(id));
      keys.add(army.id);
      const row = { id:army.id, name:text(army.name), general:text(army.general), ids };
      if (army.kind === "fallback") row.kind = "fallback";
      if (validPath(army.line) && validPath(army.attack) && [undefined, "front","fallback"].includes(army.kind)) {
        if (army.line?.length) row.line = army.line.map(p=>p.slice());
        if (!row.kind && army.attack?.length) {
          row.attack = army.attack.map(p=>p.slice());
          if (army.execute === true && front.war && !front.armistice) row.execute = true;
        }
      }
      rows.push(row);
    }
    return rows;
  });
  return result.some(rows=>rows.length) ? result : null;
}
