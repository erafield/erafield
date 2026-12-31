/*! erafield - Formation counters on the campaign map. AGPL-3.0-or-later (see LICENSE). */
import { latToY, yToLat } from "../../runtime/fronts/frame.js";
import { counterLayout } from "./warCounters.js";
import { warScale } from "./warZoom.js";
import { shortUnitLabel } from "./unitLabels.js";
import { formationIcon } from "./frontCampaignIcons.js";
import { campaignBattles, campaignLines } from "./frontCampaignContact.js";

// Dispatch keeps the campaign scale. Other fronts in the War Room follow
// the same zoom thresholds as its selected front, with quieter symbols.
const roomLevels = { nation: 0, army: 1, stack: 2, detail: 3 };
export const campaignLevel = (zoom, context = false) => context ? roomLevels[warScale(zoom)]
  : zoom < 5.8 ? 0 : zoom < 6.85 ? 1 : zoom < 8.25 ? 2 : 3;

const EMPTY = new Set();
const fold = (s) => String(s ?? "").trim().toLowerCase();
// Initials alone can be identical even on opposite sides. Resolve those
// pairs from the distinguishing word before abbreviating to fit the badge.
const monograms = (owners) => {
  const choices = new Map(), taken = new Set(), seen = new Set(), codes = new Map();
  for (const owner of owners) {
    const words = owner.trim().toUpperCase().split(/\s+/);
    const initials = words.length > 1 ? words.map((w) => w[0]).join("") : words[0];
    const options = new Set([initials, ...words.reverse()].map((s) => s.slice(0, 3)));
    choices.set(owner, options);
    for (const option of options) {
      if (seen.has(option)) taken.add(option);
      seen.add(option);
    }
  }
  for (const [owner, options] of choices) {
    const unique = [...options].find((s) => !taken.has(s));
    codes.set(owner, unique ?? owner[0].toUpperCase() + (codes.size + 1));
  }
  return codes;
};

// frontAt has already sampled the reveal clock. Its standing-position
// fallback is useful on a finished turn, but has no date on a partial one.
export const campaignSample = (drawing, day) => {
  if (!drawing || (!drawing.stage.view.window && day >= drawing.stage.end)) return drawing;
  const troops = drawing.troops.map((list, side) => list.map((troop, index) =>
    drawing.stage.troops[side][index].track.length ? troop : null));
  return { ...drawing, troops };
};

// A mean of points along a curved border can land inside the opposing
// country. Choose a real formation nearest the group's geographic median.
// Read the same bilinear field as the contact line, preferring formations
// still on their own bank. If all are across the line (an advance or a
// pocket), keep the actual positions rather than inventing a rear echelon.
const onBank = (field, troop, side) => {
  if (!field?.writtenShown) return true;
  const { width, rows, even, share } = field;
  const x = Math.max(0, Math.min(width - 1, troop.x - 0.5));
  const y = Math.max(0, Math.min(rows - 1, troop.y - 0.5));
  const u = Math.floor(x), v = Math.floor(y);
  if (share[Math.round(y) * width + Math.round(x)] < 0) return false;
  const sample = row => {
    const i = row * width + u;
    return even[i] + (even[row * width + Math.min(u + 1, width - 1)] - even[i]) * (x - u);
  };
  const south = sample(v);
  const control = south + (sample(Math.min(v + 1, rows - 1)) - south) * (y - v);
  return side === 0 ? control < 0.5 : control > 0.5;
};

const armyAnchor = (row, prior) => {
  const members = row.positions;
  const median = axis => {
    const values = members.map(p => p[axis]).sort((a, b) => a - b);
    return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2;
  };
  const x = median("x"), y = median("y");
  const own = members.some(p => p.onBank);
  let nearest = Infinity;
  for (const p of members) {
    if (own && !p.onBank) continue;
    // Keep an equally central soldier across fractional replay frames.
    const distance = Math.hypot(p.x - x, p.y - y) - (p.index === prior?.anchorIndex ? 16 : 0);
    if (distance >= nearest) continue;
    nearest = distance;
    row.x = p.x;
    row.y = p.y;
    row.anchorIndex = p.index;
  }
  delete row.positions;
};

// Use the very same map plane as the engine. A pan then costs no layout
// work, and two neighbours across 180 degrees remain neighbours because
// projectorOf supplies a continuous longitude within each battlefield.
export const campaignCounters = (drawn, { zoom, context = false, detail = campaignLevel(zoom, context) === 3, country, days = [],
  fields = [], records = [], date, animate = false }, cache) => {
  const world = 512 * 2 ** zoom;
  const pixels = world / 360;
  const at = (x, y) => [(x - world) / pixels, yToLat((world - y) / pixels)];
  const project = ([lng, lat]) => ({ x: world + lng * pixels, y: world - latToY(lat) * pixels });
  const boxes = [], features = [], occupied = [];
  const level = campaignLevel(zoom, context);
  const anchors = new Map();
  const marker = (center, properties) => features.push({
    type: "Feature", geometry: { type: "Point", coordinates: at(center.x, center.y) }, properties,
  });
  const player = fold(country);
  for (const [field, front] of drawn.entries()) {
    if (!front) continue;
    const rows = [], previous = new Map();
    const sideOfPlayer = front.sides.findIndex((list) => list.some((name) => fold(name) === player));
    const friendlySide = sideOfPlayer < 0 ? 0 : sideOfPlayer;
    const paths = front.status === "active" ? campaignLines(fields[field], front.toLngLat) : [];
    const edges = [];
    const regional = !detail && level > 0;
    for (const coordinates of paths) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates },
        properties: context ? { what: "contact" } : { what: "contact", leftFriendly: friendlySide === 0 } });
      let a = project(coordinates[0]);
      for (let i = 1; i < coordinates.length; i++) {
        const b = project(coordinates[i]);
        // Regional leaders must respect even the smallest bend.
        if (!regional && i + 1 < coordinates.length && Math.hypot(a.x - b.x, a.y - b.y) < 6) continue;
        edges.push({ a, b });
        a = b;
      }
    }
    // Secondary fronts are read-only context. Reports and movement belong
    // to the field being inspected, including during a rewind.
    const pins = context ? [] : campaignBattles(records[field], country, days[field], date, project, zoom,
      Array.isArray(animate) ? animate[field] : animate);
    for (const pin of pins) {
      marker(pin, { what: "battle", date: pin.date, label: pin.label, favorable: pin.favorable, phase: pin.phase, icon: "ef-battle-" + pin.phase });
      occupied.push({ x: pin.x, y: pin.y, width: 31, height: 32, weight: 5 });
      if (level > 0) occupied.push({ x: pin.x, y: pin.y + 23, width: 79, height: 16, weight: 3 });
    }
    front.troops.forEach((list, side) => {
      const bodies = new Map();
      const commands = detail || level < 2 ? [] : [...new Set(list.filter(t => t?.strength > 0)
        .map(t => t.command ?? 0))].sort((a, b) => a - b);
      list.forEach((troop, index) => {
        if (!troop?.owner || !(troop.strength > 0)) return;
        const [lng, lat] = front.toLngLat(troop.x, troop.y);
        const x = world + lng * pixels, y = world - latToY(lat) * pixels;
        // Aggregate commands only at regional scale. Command numbers
        // stay constant through the run even when individual troops fall.
        const group = detail ? troop.command : level < 2 ? 0
          : Math.floor(commands.indexOf(troop.command ?? 0) * Math.min(3, commands.length) / commands.length);
        const command = JSON.stringify([front.name, group]);
        const id = JSON.stringify([command, side, troop.owner, detail ? index : null]);
        const position = regional ? { x, y, index, onBank: onBank(fields[field], troop, side) } : null;
        const body = bodies.get(id);
        if (body) {
          body.count++;
          if (regional) body.positions.push(position);
          else {
            body.x += (x - body.x) / body.count;
            body.y += (y - body.y) / body.count;
          }
          body.strength += (troop.strength - body.strength) / body.count;
          if (body.kind !== troop.kind) body.kind = "mixed";
          if (body.state !== troop.state) body.state = "mixed";
          return;
        }
        const row = {
          x, y, side, command, index: id, count: 1, battlefield: front.name, run: front.stage.view.replay.tracks,
          day: days[field] ?? 0,
          owner: troop.owner, kind: troop.kind, strength: troop.strength, state: troop.state,
          label: detail && !context && troop.named ? shortUnitLabel(troop.label) : "",
          friendly: side === (context ? sideOfPlayer : friendlySide),
        };
        if (regional) row.positions = [position];
        bodies.set(id, row);
        const prior = cache.previous?.get(id);
        if (prior?.run === row.run && prior.day <= row.day && row.day - prior.day <= 1
            && Math.abs(zoom - cache.zoom) < 0.12) previous.set(row, prior);
        rows.push(row);
      });
    });
    if (!rows.length) continue;
    if (!level) {
      // One paired standard for a war, a single standard for a garrison.
      // Anchor to the longest continuous stretch. Where there is no
      // contact, keep the pennant with the troops without inventing a line.
      const sides = [friendlySide, 1 - friendlySide].map(s => rows.filter(r => r.side === s)).filter(side => side.length);
      const owners = sides.map(side => side.find(r => fold(r.owner) === player)?.owner ?? side[0].owner);
      const codes = monograms(owners);
      const longest = paths.reduce((best, path) => path.length > best.length ? path : best, []);
      const first = rows[0];
      const prior = cache.anchors?.get(first.run);
      let anchor = longest.length ? project(longest[Math.floor(longest.length / 2)]) : first;
      // A bend can split one stretch into two. Follow the old point on
      // the new line instead of jumping to whichever path is longest now.
      if (prior && prior.day <= first.day && first.day - prior.day <= 1) {
        const before = project(prior.at);
        let nearest = 28;
        for (const path of paths) for (const point of path) {
          const here = project(point);
          const distance = Math.hypot(before.x - here.x, before.y - here.y);
          if (distance < nearest) {
            nearest = distance;
            anchor = here;
          }
        }
      }
      anchors.set(first.run, { day: first.day, at: at(anchor.x, anchor.y) });
      const width = owners.length * (context ? 48 : 64);
      let standard;
      for (const distance of [-34, 34, -67, 67, -100, 100]) {
        const dy = context ? Math.round(distance * 0.75) : distance;
        const x = anchor.x, y = anchor.y + dy;
        if (occupied.some(b => Math.abs(x - b.x) < (width + b.width) / 2 + 5 && Math.abs(y - b.y) < (28 + b.height) / 2 + 4)) continue;
        standard = { x, y, width, height: 28 };
        break;
      }
      if (!standard) continue;
      occupied.push(standard);
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: [at(anchor.x, anchor.y), at(standard.x, standard.y)] },
        properties: { what: "leader" } });
      marker(standard, { what: "summary", icon: "ef-war-" + field + "-" + owners.length, battlefield: front.name,
        ...(context ? { context, side: sides[0][0].side } : {}),
        owners, codes: owners.map((name, i) => codes.get(name) + (sides[i].length > 1 ? "+" : "")), friendly: sides[0][0].friendly });
      continue;
    }
    if (regional) for (const row of rows) armyAnchor(row, previous.get(row));
    // Keep distant wars out of each other's slot searches. Where hundreds
    // of divisions occupy a small area, widen the stacking distance within
    // each command before placing labels. No country or command is dropped.
    const xs = rows.map((r) => r.x), ys = rows.map((r) => r.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const reserved = [...boxes, ...occupied].filter((b) => b.x > left - 290 && b.x < right + 290 && b.y > top - 250 && b.y < bottom + 250);
    const area = (right - left + 74) * (bottom - top + 38);
    const density = rows.length > 120 ? Math.min(5, Math.sqrt(rows.length * 74 * 38 / area)) : 1;
    // The compact army face already has a wider grouping radius.
    const minimumSpacing = !context && level === 3 ? Math.max(density, 11 - zoom) : density;
    boxes.push(...counterLayout({
      rows, selected: EMPTY, width: world * 2, height: world * 2, zoom, previous, reserved, minimumSpacing, edges,
      face: context ? "army" : undefined,
    }));
  }

  // A local stack replaces its army badge at close zoom.
  const codes = monograms(new Set(boxes.map((b) => b.owner)));
  cache.anchors = anchors;
  cache.previous = new Map();
  cache.zoom = zoom;
  const banks = new Map();
  for (const box of boxes) {
    const row = box.members[0];
    const count = detail ? box.members.length : row.count;
    const location = at(box.x, box.y);
    const prior = { box, run: row.run, day: row.day, anchorIndex: row.anchorIndex, dx: box.x - box.cx, dy: box.y - box.cy };
    for (const member of box.members) cache.previous.set(member.index, prior);
    if (Math.abs(prior.dx) > (context ? 25 : 31) || Math.abs(prior.dy) > (context ? 12 : 14)) {
      features.push({
        type: "Feature", geometry: { type: "LineString", coordinates: [at(box.cx, box.cy), location] },
        properties: { what: "leader" },
      });
    }
    const label = count === 1 ? row.label : "";
    if (!banks.has(row.owner)) banks.set(row.owner, banks.size);
    // Keep only the owner and visible stack count on a secondary front.
    // No unit identifiers, commands, strengths or named labels enter its source.
    if (context) {
      const bank = Math.min(32, banks.get(row.owner));
      marker(box, {
        what: "formation", battlefield: row.battlefield, side: row.side, owner: row.owner, count,
        context, national: true, noFlag: bank === 32,
        icon: "ef-context-" + bank + "-" + row.side,
        caption: codes.get(row.owner) + "\nx" + count,
      });
      continue;
    }
    const national = !detail && banks.get(row.owner) < 32;
    features.push({
      type: "Feature", geometry: { type: "Point", coordinates: location },
      properties: {
        what: "formation", battlefield: row.battlefield, side: row.side, owner: row.owner, count,
        strength: box.strength, kind: box.kind, state: box.state, named: !!label, label,
        friendly: box.friendly, national,
        icon: national ? "ef-army-" + banks.get(row.owner) + "-" + Number(box.friendly) : formationIcon(box.friendly, box.kind, box.state),
        caption: codes.get(box.owner) + (count > 9 ? "×" : " ×") + count + "\n" + box.strength + "%",
      },
    });
  }
  return { type: "FeatureCollection", features };
};
