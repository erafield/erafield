/*! erafield | Movement overlays at map scale. AGPL-3.0-or-later (see LICENSE). */
import { planTone, smoothWay } from "./warRoomGeometry.js";

export const movementColor = ({ draft, tone }) => draft ? "#ffd66f"
  : tone === "decoy" ? "#ffbd69" : tone === "known" ? "#ff9789"
  : tone === "project" ? "#72dccd" : tone === "idle" ? "#acb8bd" : "#91c7d7";

// A staff arrow expresses intent. Never map an inferred avenue of attack,
// an enemy report or a feint back onto individual friendly positions.
export function staffArrows(plan, pointed, theirs = false) {
  if (plan.kind === "deploy" || (!theirs && (plan.done || plan.begun) && !pointed)) return [];
  const arrows = [];
  for (const raw of plan.ways ?? []) {
    if (!Array.isArray(raw) || raw.length < 2 ||
        !raw.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
    const [origin, ...way] = smoothWay(raw);
    arrows.push({ origin, way, tone: planTone(plan, { theirs }), draft: false, pointed });
  }
  return arrows;
}

// Keep the full set of starts available to selection, hover and Alt. The
// condensed arrow starts at a real formation near the middle of the group.
function bundle(route) {
  const { branches } = route;
  if (branches.length < 4 || route.assault || route.origin) return route;
  const x = branches.reduce((n, p) => n + p.x, 0) / branches.length;
  const y = branches.reduce((n, p) => n + p.y, 0) / branches.length;
  const dist = p => (p.x - x) ** 2 + (p.y - y) ** 2;
  const middle = branches.reduce((a, b) => dist(a) <= dist(b) ? a : b);
  return { ...route, branches: [middle], count: branches.length };
}

export function approach(route, start) {
  const way = route.direct ? [start, route.way.at(-1)] : route.way;
  return { ...route, way, branches: [start] };
}

// Collapse coincident issued paths only when every remaining waypoint
// matches. Keep separate draft numbers, assault lines and inspected orders.
export function compactMovements(routes) {
  const byWay = new Map(), result = [];
  for (const route of routes) {
    if (!route.draft && !route.pointed && !route.origin && !route.assault && route.pathKey) {
      const match = byWay.get(route.pathKey);
      if (match) {
        match.branches.push(...route.branches);
        continue;
      }
      const copy = { ...route, branches: [...route.branches] };
      byWay.set(route.pathKey, copy);
      result.push(copy);
    } else result.push(route);
  }
  return result.map(bundle);
}

export function inspectedMovements(routes, selected, traced) {
  if (!traced?.length && !selected?.size) return [];
  const result = [];
  for (const route of routes) {
    if (route.origin) continue;
    const hovered = traced?.length ? route.branches.filter(p => traced.includes(p.index)) : [];
    const picked = hovered.length ? hovered : selected?.size <= 3 ? route.branches.filter(p => selected.has(p.index)) : [];
    if (picked.length && picked.length <= 3) {
      for (const start of picked) result.push(approach(route, start));
    }
  }
  return result;
}
