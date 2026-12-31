/*! erafield - War Room map scale. AGPL-3.0-or-later (see LICENSE). */

// Projected labels only. Keep the underlying roster, draft numbering and
// planned waypoints intact when different levels of detail are visible.
export const warScale = (zoom) => zoom < 4.75 ? "nation" : zoom < 5.8 ? "army"
  : zoom < 6.85 ? "stack" : "detail";

// Keep widely separated destinations separate, even at world scale. The
// centroid represents an area of orders, never a new endpoint or guessed
// route. A hovered order can always be traced to its real destination.
export const movementDetail = (routes, scale) => {
  const grouped = [];
  const hidden = new Set();
  const far = scale === "nation" || scale === "army";
  const range = scale === "nation" ? 180 : scale === "army" ? 106 : 72;
  for (const route of routes) {
    if (route.pointed || scale === "detail") continue;
    const tip = route.way.at(-1);
    // An assault is a single line. Avoid joining two detailed sections
    // across a stretch where the endpoints were collapsed to a count.
    let group = grouped.find(g => g.draft === route.draft && g.tone === route.tone && g.assault === route.assault
      && (route.assault || Math.hypot(g.x - tip.x, g.y - tip.y) < range));
    if (!group) {
      group = { draft: route.draft, tone: route.tone, assault: route.assault, x: tip.x, y: tip.y, routes: [] };
      grouped.push(group);
    }
    group.routes.push(route);
    group.x += (tip.x - group.x) / group.routes.length;
    group.y += (tip.y - group.y) / group.routes.length;
  }
  const summaries = [];
  for (const { x, y, draft, tone, assault, routes: cluster } of grouped) {
    // At regional scale retain sparse orders and line assaults where
    // there is room for each endpoint. Don't draw a carpet of arrows.
    const dense = assault ? cluster.length > 16 : cluster.length > 3 || cluster.some(r => r.branches.length > 6);
    if (!far && !dense) continue;
    summaries.push({ x, y, draft, tone, count: cluster.reduce((n, r) => n + (r.count ?? 1), 0) });
    for (const route of cluster) hidden.add(route);
  }
  return { detailed: hidden.size ? routes.filter(r => !hidden.has(r)) : routes, summaries };
};
