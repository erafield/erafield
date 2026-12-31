import { assaultRoutes } from "./warAssault.js";
import { thinRoute } from "../../runtime/fronts/command.js";
import { routeArea, ROUTE_BLOCKED } from "../../runtime/fronts/routeAccess.js";
import { applyRouteDrafts, WAR_ROOM_WAY_MOST } from "../../runtime/fronts/warRoomOps.js";

export const formationCount = (routes) => routes.reduce((sum, route) => sum + route.troops.length, 0);

// Redraw only the picked formations. The previous array is untouched, even
// on a rejected stroke, so Undo can also restore a partially replaced group.
export const planRoute = ({ record, routes, troops, way, direct, assault = false, options }) => {
  const picked = new Set(troops);
  const drafts = routes.map((route) => {
    const rest = route.troops.filter((id) => !picked.has(id));
    return rest.length === route.troops.length ? route : { ...route, troops: rest };
  }).filter((route) => route.troops.length);
  // Check before sampling or assigning assault slots, including an excursion
  // between two otherwise legal destinations.
  if (!Array.isArray(way) || way.length > WAR_ROOM_WAY_MOST * 25 || !routeArea(record)(way)) return { error: ROUTE_BLOCKED };
  if (!way.some(([x, y]) => x !== way[0][0] || y !== way[0][1])) {
    return { error: "Choose a destination away from the starting point." };
  }
  if (assault) {
    const { error, strokes } = assaultRoutes(record, options.player, troops, way, drafts);
    if (error) return { error };
    drafts.push(...strokes);
    const preview = applyRouteDrafts([record], record, drafts, options);
    return preview.error ? { error: preview.error } : { drafts };
  }
  const path = way.length <= WAR_ROOM_WAY_MOST ? way : Array.from({ length: WAR_ROOM_WAY_MOST },
    (_, i) => way[Math.round(i * (way.length - 1) / (WAR_ROOM_WAY_MOST - 1))]);
  const stroke = { troops, way: path, ...(direct ? { direct: true } : {}) };
  drafts.push(stroke);
  const preview = applyRouteDrafts([record], record, drafts, options);
  if (preview.error) return { error: preview.error };
  stroke.way = thinRoute(path);
  return { drafts };
};
