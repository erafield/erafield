/*! erafield - War Room battle pin layout. AGPL-3.0-or-later (see LICENSE). */

// frontEngagements returns the player's reports up to the allowed cutoff.
// In planning keep the latest dated group. Never fill a quiet replay day
// with a previous day's fighting.
export const reportsForMap = (events, reviewDay) => {
  const day = reviewDay ?? events.at(-1)?.day;
  return events.filter((event) => event.day === day);
};

// The day's reports stay in draw and hit-test order. Only the pin moves.
// Its leader still points to the exact projected location of the battle.
export const layoutBattlePins = (events, project, width, height, large, scale) => {
  const radius = scale === "nation" ? 11 : scale === "army" ? 13 : large ? 18 : 15;
  const gap = 2 * (radius + 3);
  const xPad = Math.min(gap / 2, width / 2);
  const yPad = Math.min(gap / 2, height / 2);
  const clampX = (x) => Math.max(xPad, Math.min(width - xPad, x));
  const clampY = (y) => Math.max(yPad, Math.min(height - yPad, y));
  const outside = ({ origin: { x, y } }) => Math.max(0, -x, -y, x - width, y - height);
  const pins = [];
  for (const event of events) {
    const origin = project([event.lng, event.lat]);
    if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) continue;
    pins.push({ x: clampX(origin.x), y: clampY(origin.y), radius, event, origin });
  }

  // Fix each separation axis before nudging anything. Recomputing bearings
  // from displaced pins can flip two close reports as their neighbours move.
  // Reports at exactly the same place use spokes in stable replay order.
  const pairs = [];
  for (let i = 0; i < pins.length; i += 1) {
    for (let j = i + 1; j < pins.length; j += 1) {
      const a = pins[i];
      const b = pins[j];
      let dx = b.origin.x - a.origin.x;
      let dy = b.origin.y - a.origin.y;
      if (dx === 0 && dy === 0) {
        const angle = 2 * Math.PI / pins.length;
        dx = Math.cos(j * angle) - Math.cos(i * angle);
        dy = Math.sin(j * angle) - Math.sin(i * angle);
      }
      const distance = Math.hypot(dx, dy);
      // Let a departing pin release its neighbours over the next pin width
      // instead of snapping them back the frame its origin leaves the map.
      pairs.push({ a, b, x: dx / distance, y: dy / distance, spacing: gap - outside(a) - outside(b) });
    }
  }

  // Share only the missing distance, then repeat to pass the correction
  // down a chain. A row of all six reports against one edge converges
  // slowly. Cap the passes in case the viewport cannot fit them all.
  for (let pass = 0; pass < 180; pass += 1) {
    let settled = true;
    for (const { a, b, x, y, spacing } of pairs) {
      const overlap = spacing - ((b.x - a.x) * x + (b.y - a.y) * y);
      if (overlap < 0.0001) continue;
      settled = false;
      a.x = clampX(a.x - x * overlap / 2);
      a.y = clampY(a.y - y * overlap / 2);
      b.x = clampX(b.x + x * overlap / 2);
      b.y = clampY(b.y + y * overlap / 2);
    }
    if (settled) break;
  }
  return pins.filter((pin) => outside(pin) === 0);
};
