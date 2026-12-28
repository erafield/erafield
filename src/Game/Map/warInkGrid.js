/*! erafield - War Room graticule. AGPL-3.0-or-later (see LICENSE). */

// Keep the spacing fixed in degrees through a pan. Choose the next
// coarser interval at wide views, with a bound on work for steep pitches.
const graduation = (degrees) => {
  const power = 10 ** Math.floor(Math.log10(degrees));
  return [1, 2, 5, 10].find((n) => n * power >= degrees) * power;
};

export const paintGraticule = (ctx, map) => {
  const bounds = map.getBounds?.();
  if (!bounds) return;
  let west = bounds.getWest();
  let east = bounds.getEast();
  if (east < west) east += 360;
  const north = bounds.getNorth();
  const south = bounds.getSouth();
  if (!(east > west && north > south) || ![west, east, north, south].every(Number.isFinite)) return;
  // The straight parallels of the folded-out map would cut across the
  // globe at world scale. Don't project its far side through the near side.
  if (map.getProjection?.()?.type === "globe" && map.getZoom() < 6) return;
  const center = map.getCenter();
  const shift = 360 * Math.round((center.lng - (west + east) / 2) / 360);
  west += shift;
  east += shift;
  const span = 200 * 360 / (512 * 2 ** map.getZoom());
  const dx = graduation(Math.max(span, (east - west) / 24));
  const dy = graduation(Math.max(span * Math.cos((center.lat ?? 0) * Math.PI / 180), (north - south) / 16));
  const meridians = [];
  const parallels = [];
  const rule = (value, a, b) => {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    // The short cross marks turn with the map, including a pitched view.
    const k = 5 / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
    return { value, x: (b.x - a.x) * k, y: (b.y - a.y) * k };
  };
  // MapLibre bounds include the visible world copy. Keep its longitudes
  // unwrapped, including when a battlefield straddles the antimeridian.
  ctx.beginPath();
  for (let i = Math.ceil(west / dx); i <= Math.floor(east / dx); i++) {
    const lng = i * dx;
    meridians.push(rule(lng, map.project([lng, south]), map.project([lng, north])));
  }
  for (let i = Math.ceil(south / dy); i <= Math.floor(north / dy); i++) {
    const lat = i * dy;
    parallels.push(rule(lat, map.project([west, lat]), map.project([east, lat])));
  }
  ctx.strokeStyle = "rgba(248,235,195,.105)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  for (const m of meridians) for (const p of parallels) {
    const { x, y } = map.project([m.value, p.value]);
    ctx.moveTo(x - m.x, y - m.y); ctx.lineTo(x + m.x, y + m.y);
    ctx.moveTo(x - p.x, y - p.y); ctx.lineTo(x + p.x, y + p.y);
  }
  ctx.strokeStyle = "rgba(248,235,195,.24)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
};
