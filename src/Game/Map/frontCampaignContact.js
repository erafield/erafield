/*! erafield - Contact lines and dated fighting on the campaign map. AGPL-3.0-or-later (see LICENSE). */
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { unwrapLng } from "../../runtime/fronts/frame.js";

// Trace the half-share contour of the same interpolated field that paints
// territorial control. Never connect troop positions, look ahead to touched
// cells, or extend a line across a sea or neutral cell. A directed edge
// starts on a 0 -> 1 crossing going counterclockwise, keeping side 0 left.
// Each pair of neighbouring cells owns one crossing so adjacent segments
// join into uninterrupted paths, including closed pockets.
const contours = new WeakMap();
export function campaignLines(field, toLngLat) {
  if (!field?.writtenShown) return [];
  const cached = contours.get(field);
  if (cached?.version === field.version && cached.project === toLngLat) return cached.paths;
  const { width, rows, even, share } = field;
  const points = new Map(), next = new Map(), ends = new Set();
  for (let y = 0; y + 1 < rows; y++) {
    for (let x = 0; x + 1 < width; x++) {
      const i = y * width + x;
      const a = even[i] >= 0.5;
      if (a === (even[i + 1] >= 0.5) && a === (even[i + width] >= 0.5) && a === (even[i + width + 1] >= 0.5)) continue;
      const cells = [i, i + 1, i + width + 1, i + width];
      const exits = [];
      for (let n = 0; n < 4; n++) {
        const u = cells[n], v = cells[(n + 1) % 4];
        if ((even[u] >= 0.5) === (even[v] >= 0.5) || share[u] < 0 || share[v] < 0) continue;
        const id = Math.min(u, v) * 2 + n % 2;
        if (!points.has(id)) {
          const t = (0.5 - even[u]) / (even[v] - even[u]);
          const xx = u % width + t * (v % width - u % width);
          const yy = Math.floor(u / width) + t * (Math.floor(v / width) - Math.floor(u / width));
          points.set(id, toLngLat(xx + 0.5, yy + 0.5));
        }
        exits.push({ id, start: even[u] < 0.5 });
      }
      // Saddle cells turn round each separate pocket. An unpaired
      // crossing stops here, e.g. where the front reaches the coast.
      for (let n = 0; n < exits.length; n++) {
        const first = exits[n], second = exits[(n + 1) % exits.length];
        if (!first.start || second.start) continue;
        next.set(first.id, second.id);
        ends.add(second.id);
      }
    }
  }
  const paths = [];
  const follow = (id) => {
    const path = [points.get(id)];
    while (next.has(id)) {
      const to = next.get(id);
      next.delete(id);
      path.push(points.get(to));
      id = to;
    }
    paths.push(path);
  };
  for (const id of next.keys()) if (!ends.has(id)) follow(id);
  for (const id of next.keys()) follow(id);
  contours.set(field, { version: field.version, project: toLngLat, paths });
  return paths;
}

const contacts = new WeakMap();
const weight = e => e.attacker.count + e.defender.count + Math.min(e.km, 50)
  + (e.attacker.before - e.attacker.strength + e.defender.before - e.defender.strength) / 3;

// Only the player's confirmed contacts. The shown replay day, reveal
// window and calendar are independent ceilings. Keep the date on old pins,
// and only light a flash as the corresponding report actually comes in.
export function campaignBattles(record, country, day, date, project, zoom, animate) {
  if (!date || !country || !Number.isFinite(day) || !record?.engagements?.length) return [];
  const cutoff = Math.floor(day);
  let sample = contacts.get(record);
  if (!sample || sample.cutoff !== cutoff || sample.date !== date || sample.country !== country) {
    const visible = frontEngagements(record, country, cutoff, date);
    const latest = visible.at(-1)?.day;
    const reports = visible.filter(e => e.day === latest)
      .sort((a, b) => weight(b) - weight(a))
      .map(e => ({ lng: unwrapLng(e.lng, record.frame.lng0 + record.frame.cell * record.frame.cols / 2),
        lat: e.lat, date: e.date, day: e.day,
        favorable: e.advanced === (e.ours === "attacker"),
        label: formatGameDateShort(e.date) + "  " + (e.advanced
          ? (e.ours === "attacker" ? "+" : "-") + e.km + " km"
          : "0 km"),
      }));
    sample = { cutoff, date, country, reports };
    contacts.set(record, sample);
  }
  const pins = [];
  const limit = zoom >= 8.25 ? 4 : zoom >= 6.8 ? 2 : 1;
  for (const report of sample.reports) {
    const { x, y } = project([report.lng, report.lat]);
    if (pins.some(pin => Math.abs(pin.x - x) < 121 && Math.abs(pin.y - y) < 72)) continue;
    const age = day - report.day;
    const phase = animate && age >= 0 && age < 1 ? Math.floor(age * 5) : -1;
    pins.push({ ...report, x, y, phase });
    if (pins.length === limit) break;
  }
  return pins;
}
