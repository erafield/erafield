/*! erafield - War Room town labels. AGPL-3.0-or-later (see LICENSE). */

// Rank the current scenario's names once, outside the camera loop. Never
// reorder the array used by the command panel to name route destinations.
export const rankTowns = (cities = []) => cities
  .filter((c) => c.name && Number.isFinite(c.lng) && Number.isFinite(c.lat))
  .sort((a, b) => Number(b.capital) - Number(a.capital) || (b.population || 0) - (a.population || 0));

export const paintTowns = (ctx, map, project, towns, { width, left, height, large, counters, pins, tips, edges }) => {
  const bounds = map.getBounds();
  const south = bounds.getSouth(), north = bounds.getNorth();
  const west = bounds.getWest(), east = bounds.getEast();
  const span = east < west ? east + 360 - west : east - west;
  const boxes = counters.map((c) => ({ x: c.x, y: c.y, w: c.width / 2 + 10, h: c.height / 2 + 10 }));
  for (const p of pins) boxes.push({ x: p.x, y: p.y, w: p.radius + 9, h: p.radius + 9 });
  for (const p of tips) boxes.push({ x: p.x, y: p.y, w: p.size / 2 + 8, h: p.size / 2 + 8 });
  const top = large ? 116 : 74;
  const bottom = height - (large ? 218 : 150);
  const free = (x, y, w, h) => x - w > left + 10 && x + w < width - 10 && y - h > top && y + h < bottom
    && !boxes.some((b) => Math.abs(x - b.x) < w + b.w && Math.abs(y - b.y) < h + b.h)
    && !edges.some(({ a, b }) => Math.min(a.x, b.x) < x + w + 10 && Math.max(a.x, b.x) > x - w - 10
      && Math.min(a.y, b.y) < y + h + 10 && Math.max(a.y, b.y) > y - h - 10);
  // Bound both the projection cost and the density at world scale.
  let budget = 96;
  let remaining = Math.min(28, Math.max(4, Math.floor((width - left) * height / 108000)));
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const city of towns) {
    if (city.lat < south || city.lat > north || ((city.lng - west) % 360 + 360) % 360 > span) continue;
    if (!budget-- || !remaining) break;
    const { x, y } = project([city.lng, city.lat]);
    if (!free(x, y, 9, 9)) continue;
    const size = (city.capital ? 21 : city.population >= 50000 ? 18 : 16) * (large ? 1.16 : 1);
    ctx.font = '600 ' + size + 'px "Crimson Text", Georgia, serif';
    const w = ctx.measureText(city.name).width / 2 + 5;
    const h = size * 0.6;
    const r = city.capital ? 6 : 3;
    const dx = w + r + 4, dy = h + r + 3;
    const place = [[x + dx, y], [x - dx, y], [x, y - dy], [x, y + dy]]
      .find(([u, v]) => free(u, v, w, h));
    if (!place) continue;
    const [u, v] = place;
    const color = city.capital ? "#ffe5a0" : "#f9edda";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = "#352f2b";
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(52,42,37,.78)";
    ctx.lineWidth = large ? 4.5 : 3.5;
    ctx.strokeText(city.name, u, v);
    ctx.fillStyle = color;
    ctx.fillText(city.name, u, v);
    boxes.push({ x: u, y: v, w: w + 38, h: h + 24 }, { x, y, w: 26, h: 22 });
    remaining--;
  }
  ctx.restore();
};
