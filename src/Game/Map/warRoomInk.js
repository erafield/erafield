/*! erafield - War Room map drawing. AGPL-3.0-or-later (see LICENSE). */
import { PAINT_WALL } from "../../runtime/fronts/codec.js";
import { createPaintPlayer } from "./frontPaint.js";
import { projectMovement } from "./warCounters.js";
import { stableCounterLayout } from "./warCounterMotion.js";
import { layoutBattlePins } from "./warBattlePins.js";
import { battleContacts, impactProgress, paintBattleLinks, paintBattlePins } from "./warInkBattles.js";
import { armyStyle } from "../../runtime/fronts/divisionDesigns.js";
import { warArmyColor } from "./warInkPalette.js";
import { paintGraticule } from "./warInkGrid.js";
import { paintTowns } from "./warInkTowns.js";
import { approach, compactMovements, inspectedMovements, movementColor } from "./warOrderInk.js";
import { movementDetail, warScale } from "./warZoom.js";

const INK = "#0e191d";
const BONE = "#fbf5e7";
const GOLD = "#ffd572";
const COLD = warArmyColor(0);
const HOT = "#f39b87";
const FONT = '"Montserrat", "Segoe UI", Arial, sans-serif';
const accent = (row) => row.own ? row.badge?.colour ?? warArmyColor(row.command) : row.friendly ? "#c3dfcf" : HOT;

// Trace only edges shared by opposing cells, with the player consistently
// on one side. No synthetic fronts across the sea or through neutral ground.
// Joining the segments before projection keeps the flank ticks continuous.
export const contactLines = (view, side, day, toLngLat) => {
  if (!view?.replay?.paint || view.status === "standing") return [];
  const player = createPaintPlayer(view);
  player.seek(day ?? view.replay.end);
  const { rows, cols, state, sideOf } = player;
  const stride = cols + 1;
  const edges = new Map();
  const ends = new Set();
  const add = (a, b, p, q) => {
    if (b === PAINT_WALL || sideOf(a) === sideOf(b)) return;
    if (sideOf(a) !== side) [p, q] = [q, p];
    if (!edges.has(p)) edges.set(p, []);
    edges.get(p).push(q);
    ends.add(q);
  };
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const i = y * cols + x;
      if (state[i] === PAINT_WALL) continue;
      const br = (y + 1) * stride + x + 1;
      if (x + 1 < cols) add(state[i], state[i + 1], br - stride, br);
      if (y + 1 < rows) add(state[i], state[i + cols], br, br - 1);
    }
  }
  const lines = [];
  const walk = (start) => {
    let point = start;
    const points = [];
    while (true) {
      points.push(toLngLat(point % stride, Math.floor(point / stride)));
      const next = edges.get(point);
      if (!next?.length) break;
      point = next.pop();
    }
    if (points.length > 1) lines.push(points);
  };
  for (const [start, next] of edges) if (!ends.has(start) && next.length) walk(start);
  for (const [start, next] of edges) while (next.length) walk(start);
  return lines;
};

const stroke = (ctx, color, width, dash = []) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke();
  if (dash.length) ctx.setLineDash([]);
};
const line = (ctx, a, b) => {
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
};
const disk = (ctx, p, radius, color) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
  ctx.fill();
};
const text = (ctx, word, x, y, px, color, w) => {
  ctx.font = "600 " + px + "px " + FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(word, x, y, w);
};

// A light seam separates the armies. Short strokes on our bank match
// nearby army counters. Frame Y increases north, canvas Y increases south.
const drawContact = (ctx, lines, project, width, height, rows, visible, large, scale) => {
  const narrow = scale === "nation" || scale === "army";
  const ticks = [];
  const edges = [];
  const friends = visible ? rows.filter((row) => row.friendly) : [];
  ctx.beginPath();
  for (const points of lines) {
    let prev = project(points[0]);
    ctx.moveTo(prev.x, prev.y);
    let next = 11;
    for (let i = 1; i < points.length; i += 1) {
      const p = project(points[i]);
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const d = Math.hypot(dx, dy);
      if (d > 0 && Math.max(p.x, prev.x) >= -100 && Math.min(p.x, prev.x) <= width + 100
        && Math.max(p.y, prev.y) >= -100 && Math.min(p.y, prev.y) <= height + 100) {
        edges.push({ a: prev, b: p });
        while (visible && !narrow && next < d) {
          const x = prev.x + next * dx / d;
          const y = prev.y + next * dy / d;
          if (x >= -10 && x <= width + 10 && y >= -10 && y <= height + 10) {
            let nearest = 125 ** 2;
            let color = COLD;
            for (const row of friends) {
              const distance = (row.x - x) ** 2 + (row.y - y) ** 2;
              if (distance >= nearest) continue;
              nearest = distance;
              color = accent(row);
            }
            ticks.push({ x, y, nx: dy / d, ny: -dx / d, color });
          }
          next += large ? 30 : 25;
        }
        next -= d;
      }
      if (i + 1 === points.length) ctx.lineTo(p.x, p.y);
      else ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + p.x) / 2, (prev.y + p.y) / 2);
      prev = p;
    }
  }
  // Hiding the ink must not let labels or their leaders cross the front.
  if (!visible) return edges;
  stroke(ctx, "rgba(34,30,32,.42)", narrow ? 7 : large ? 13 : 11);
  stroke(ctx, "#202627", narrow ? 5 : large ? 8 : 7);
  stroke(ctx, "#f8ebc3", narrow ? 2 : large ? 3.5 : 3);
  const reach = large ? 13 : 11;
  for (const { x, y, nx, ny, color } of ticks) {
    ctx.beginPath();
    ctx.moveTo(x + nx * 5, y + ny * 5);
    ctx.lineTo(x + nx * reach, y + ny * reach);
    stroke(ctx, "#1c292a", large ? 6 : 5);
    stroke(ctx, color, large ? 3 : 2.5);
  }
  return edges;
};

// Keep every destination on the frontage. Attach a single count opposite
// the incoming routes so the formation arrows stay legible in a dense line.
const objectiveLayout = (routes, taken, tips, width, height, large) => {
  const lines = new Map();
  for (const { route, tip } of routes) {
    if (!route.draft || !route.assault) continue;
    if (!lines.has(route.assault)) lines.set(route.assault, { points: [], count: 0, dx: 0, dy: 0 });
    const goal = lines.get(route.assault);
    const { points } = goal;
    goal.count++;
    for (const p of route.branches) {
      goal.dx += tip.x - p.x;
      goal.dy += tip.y - p.y;
    }
    const last = points.at(-1);
    if (!last || Math.hypot(last.x - tip.x, last.y - tip.y) > 0.01) points.push(tip);
  }
  const radius = large ? 23 : 19;
  for (const goal of lines.values()) {
    const { points } = goal;
    const mid = (points.length - 1) / 2;
    const a = points[Math.floor(mid)], b = points[Math.ceil(mid)];
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const nx = points[0].y - points.at(-1).y;
    const ny = points.at(-1).x - points[0].x;
    const length = Math.hypot(nx, ny);
    const side = nx * goal.dx + ny * goal.dy < 0 ? -1 : 1;
    const k = side * (radius + 14) / (length || 1);
    const anchor = { x: center.x + k * nx, y: center.y + (length ? k * ny : radius + 14) };
    const badge = placeBadge(anchor, radius, taken, width, height);
    taken.push({ ...badge, radius });
    tips.push({ ...badge, size: radius * 2 });
    Object.assign(goal, { center, badge, radius });
  }
  return [...lines.values()];
};

const objectives = (ctx, goals, large) => {
  const cap = (p, q) => {
    const k = (large ? 17 : 13) / Math.hypot(q.x - p.x, q.y - p.y);
    const dx = (p.y - q.y) * k;
    const dy = (q.x - p.x) * k;
    ctx.moveTo(p.x - dx, p.y - dy);
    ctx.lineTo(p.x + dx, p.y + dy);
  };
  for (const { points, center, badge } of goals) {
    ctx.beginPath();
    line(ctx, center, badge);
    stroke(ctx, "#513e26", 4);
    stroke(ctx, GOLD, 2);
    if (points.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    stroke(ctx, "#50351c", large ? 8 : 7);
    stroke(ctx, "#ffb644", large ? 4 : 3.5, large ? [12, 8] : [9, 7]);
    ctx.beginPath();
    cap(points[0], points[1]);
    cap(points.at(-1), points.at(-2));
    stroke(ctx, "#50351c", large ? 8 : 7);
    stroke(ctx, "#ffb644", large ? 4 : 3.5);
  }
};

const movement = (ctx, route, radius, large) => {
  const { way, branches, draft, pointed } = route;
  const narrow = draft && route.assault;
  const color = movementColor(route);
  const casing = draft ? "rgba(69,51,34,.82)" : "rgba(22,52,59,.85)";
  const width = (route.fine ? 1.5 : pointed ? 6 : narrow ? 2.4 : route.count ? 5.5 : draft ? 4 : 3.2) * (large ? 1.12 : 1);
  const dash = route.tone === "decoy" ? [1.5, width * 2.1] : route.tone === "known" ? [7, 6] : narrow ? [width * 3.4, width * 2] : draft ? [width * 2, width * 1.65] : [];
  const tip = way.at(-1);
  // Look back beyond the badge. Freehand routes can finish with repeated
  // samples (or a tiny hooked tail) hidden under the destination number.
  const distance = (p) => Math.hypot(p.x - tip.x, p.y - tip.y);
  const from = way.findLast((p) => distance(p) >= radius + 12)
    ?? way.findLast((p) => distance(p) > radius)
    ?? branches.find((p) => distance(p) > 0) ?? way[0];
  if (!distance(from)) return;
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const size = route.fine ? 7 : narrow ? (large ? 12 : 10) : Math.max(9, Math.min(large ? 19 : 16, (distance(from) - radius) * 0.8));
  const split = way[0];
  ctx.beginPath();
  if (branches.length > 1) {
    for (const p of branches) line(ctx, p, split);
    stroke(ctx, casing, width + 2);
    stroke(ctx, color, width * 0.56, dash);
    ctx.beginPath();
    ctx.moveTo(split.x, split.y);
  } else line(ctx, branches[0], split);
  // Stop the shaft under the arrowhead. The apex meets the near edge
  // of the badge for a draft, or the exact destination for an issued order.
  const end = way.indexOf(from);
  for (let i = 1; i <= end; i += 1) ctx.lineTo(way[i].x, way[i].y);
  const x = tip.x - radius * Math.cos(angle);
  const y = tip.y - radius * Math.sin(angle);
  ctx.lineTo(x - size * 0.7 * Math.cos(angle), y - size * 0.7 * Math.sin(angle));
  stroke(ctx, casing, width + (route.fine ? 1.4 : narrow ? 2.4 : 3));
  stroke(ctx, color, width, dash);
  if (!route.origin && !route.fine && way.length > 2) for (let i = 0; i <= end; i++) {
    disk(ctx, way[i], 4.5, INK);
    disk(ctx, way[i], 2.8, BONE);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.65);
  ctx.lineTo(-size * 0.73, 0);
  ctx.lineTo(-size, size * 0.65);
  ctx.closePath();
  stroke(ctx, draft ? "#513e26" : "#16343b", route.fine ? 1.6 : narrow ? 2.4 : large ? 4.5 : 3.5);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  if (route.count && distance(from) > radius + 68) {
    const bx = x - 46 * Math.cos(angle), by = y - 46 * Math.sin(angle);
    ctx.fillStyle = INK;
    ctx.fillRect(bx - 16, by - 9, 32, 18);
    text(ctx, "×" + route.count, bx, by, 12, color, 29);
  }
};

// Several orders can converge on one battle. Move only the printed
// number, never the arrow's destination or the battle's click target.
const badgeOffsets = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const placeBadge = (tip, radius, taken, width, height) => {
  const clear = (x, y) => !taken.some((p) => Math.hypot(p.x - x, p.y - y) < radius + p.radius + 3);
  if (tip.x < 0 || tip.x > width || tip.y < 0 || tip.y > height || clear(tip.x, tip.y)) return tip;
  for (const [dx, dy] of badgeOffsets) {
    const x = tip.x + dx * (radius * 2 + 5);
    const y = tip.y + dy * (radius * 2 + 5);
    if (x >= radius && x <= width - radius && y >= radius && y <= height - radius && clear(x, y)) return { x, y };
  }
  return tip;
};

const destination = (ctx, badge, number, radius) => {
  disk(ctx, badge, radius, "#774c27");
  disk(ctx, badge, radius - 1, "#17272a");
  disk(ctx, badge, radius - 3, "#ffe8a6");
  disk(ctx, badge, radius - 4.5, "#f3cf72");
  text(ctx, String(number), badge.x, badge.y + 0.5, radius * 0.92, "#101d20", radius * 1.32);
};

// Area counts use an arrow tab, with the same dashed gold / solid blue
// distinction as the full orders. No arrow is drawn to the area centre.
const orderCount = (ctx, { x, y, draft, tone, count }) => {
  const color = movementColor({ draft, tone });
  ctx.beginPath();
  ctx.moveTo(x - 24, y - 11);
  ctx.lineTo(x + 16, y - 11);
  ctx.lineTo(x + 24, y);
  ctx.lineTo(x + 16, y + 11);
  ctx.lineTo(x - 24, y + 11);
  ctx.closePath();
  ctx.fillStyle = draft ? "#392f20" : "#122c37";
  ctx.fill();
  stroke(ctx, INK, 4);
  stroke(ctx, color, 1.7, draft ? [6, 3] : []);
  text(ctx, "×" + count, x - 3, y + 0.5, 13, color, 34);
};

const typeGlyph = (ctx, kind) => {
  ctx.strokeStyle = BONE;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(29, 5, 19, 12);
  ctx.beginPath();
  if (kind === "infantry" || kind === "mixed") {
    ctx.moveTo(29, 5); ctx.lineTo(48, 17);
    ctx.moveTo(29, 17); ctx.lineTo(48, 5);
  }
  if (kind === "armor") ctx.ellipse(38.5, 11, 7, 3.6, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (kind === "artillery" || kind === "mixed") disk(ctx, { x: 38.5, y: 11 }, 3.1, BONE);
};

// Keep posture separate from unit type. Mixed stacks list each posture
// in the hover detail instead of attributing one to the entire army.
const stanceGlyph = (ctx, state, picked) => {
  ctx.beginPath();
  if (state === "advancing") {
    ctx.moveTo(26, 30); ctx.lineTo(32, 24); ctx.lineTo(27, 24);
    ctx.moveTo(32, 24); ctx.lineTo(32, 29);
  } else if (state === "dug in") {
    ctx.moveTo(25, 30); ctx.lineTo(25, 24); ctx.lineTo(28, 24); ctx.lineTo(28, 27);
    ctx.lineTo(30, 27); ctx.lineTo(30, 24); ctx.lineTo(33, 24); ctx.lineTo(33, 30);
  } else if (state === "encircled") {
    ctx.arc(29, 27, 3.5, 0, 2 * Math.PI);
  } else if (state === "spent") {
    ctx.moveTo(26, 24); ctx.lineTo(32, 30); ctx.moveTo(26, 30); ctx.lineTo(32, 24);
  } else if (state === "holding") {
    if (!picked) return disk(ctx, { x: 29, y: 27 }, 1.5, "#b6c7c2");
    ctx.moveTo(27, 24); ctx.lineTo(30, 27); ctx.lineTo(27, 30);
  }
  stroke(ctx, state === "encircled" || state === "spent" ? HOT : "#e2c680", 1.8);
};

// Keep the corner marks outside the flag and the printed strength.
// The hit rectangle remains the face of the counter, as it is unpicked.
const selection = (ctx) => {
  ctx.beginPath();
  for (const x of [-3, 77]) for (const y of [-3, 41]) {
    ctx.moveTo(x + (x < 0 ? 11 : -11), y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + (y < 0 ? 10 : -10));
  }
  stroke(ctx, "rgba(34,30,32,.65)", 4.5);
  stroke(ctx, "#ffda7c", 2.8);
};

// Batch the lines within each stack. Only partial selections need a
// second stroke, even when hundreds of formations share the same front.
const leaders = (ctx, group, members, color, large, fine) => {
  ctx.beginPath();
  for (const p of members) line(ctx, p, group);
  stroke(ctx, "rgba(29,41,42,.86)", fine ? 2.3 : large ? 4.5 : 3.5);
  stroke(ctx, color, fine ? 1 : large ? 1.8 : 1.4);
  for (const p of members) {
    disk(ctx, p, fine ? 3 : large ? 5 : 4, "#182729");
    disk(ctx, p, fine ? 1.8 : large ? 3.3 : 2.6, color);
  }
};

// A single strip keeps the flag, NATO mark and count readable at a glance.
// The lower rule carries strength. Exact numbers stay in the hover detail.
const slimCounter = (ctx, group, flag, role) => {
  const { x, y, width, height, picked, lit, owner, kind, strength, command, friendly, indices, face } = group;
  const national = face === "nation";
  const w = national ? 42 : 54;
  const tint = picked ? GOLD : accent(group);
  ctx.save();
  ctx.translate(x - width / 2, y - height / 2);
  ctx.scale(width / w, height / 20);
  if (picked) {
    ctx.save();
    ctx.scale(w / 74, 20 / 38);
    selection(ctx);
    ctx.restore();
  }
  const cut = friendly ? 0 : 4;
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(w - cut, 0); ctx.lineTo(w, cut);
  ctx.lineTo(w, 20); ctx.lineTo(cut, 20); ctx.lineTo(0, 20 - cut);
  ctx.closePath();
  if (lit && !picked) stroke(ctx, BONE, 5);
  stroke(ctx, INK, 3);
  ctx.fillStyle = picked ? "#383123" : friendly ? "#122a31" : "#402629";
  ctx.fill();
  stroke(ctx, tint, picked ? 1.6 : 1);
  if (flag) ctx.drawImage(flag, 3, 3, 16, 11);
  else text(ctx, owner.slice(0, 3).toUpperCase(), 11, 9, 10, BONE, 16);
  if (!national) {
    if (face === "army" && command >= 0) text(ctx, group.badge?.insignia ?? "A" + (command + 1), 29, 9, 11, group.badge?.colour ?? tint, 15);
    else {
      ctx.save();
      ctx.translate(-1.5, 0);
      ctx.scale(0.8, 0.8);
      typeGlyph(ctx, kind);
      ctx.restore();
    }
  }
  const count = picked && picked < indices.length ? picked + "/" + indices.length : "×" + indices.length;
  text(ctx, count, national ? 30 : 45, 9, 11, BONE, national ? 19 : 15);
  ctx.fillStyle = INK;
  ctx.fillRect(4, 16, w - 7, 2);
  ctx.fillStyle = strength < 30 ? "#f47f68" : strength < 60 ? "#e2c680" : tint;
  ctx.fillRect(4, 16, Math.max(1, (w - 7) * strength / 100), 2);
  if (group.state === "spent" || group.state === "encircled") {
    ctx.save();
    ctx.translate(-29, -17);
    stanceGlyph(ctx, group.state, picked);
    ctx.restore();
  }
  if (role) {
    ctx.scale(w / 74, 1);
    battleTab(ctx, role, friendly);
  }
  ctx.restore();
};

// The clipped corner on the opposing side and rectangular friendly counters
// remain distinct without colour. The strength bar always shows the mean.
const counter = (ctx, group, flag, role) => {
  const { x, y, width, height, picked, lit, owner, kind, strength, command, friendly, indices } = group;
  const color = picked ? GOLD : accent(group);
  ctx.save();
  ctx.translate(x - width / 2, y - height / 2);
  ctx.scale(width / 74, height / 38);
  if (picked) selection(ctx);
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(friendly ? 74 : 66, 0);
  ctx.lineTo(74, friendly ? 0 : 8); ctx.lineTo(74, 38);
  ctx.lineTo(friendly ? 0 : 8, 38); ctx.lineTo(0, friendly ? 38 : 30);
  ctx.closePath();
  if (lit && !picked) stroke(ctx, BONE, 7);
  stroke(ctx, INK, 5);
  ctx.fillStyle = picked ? "#383123" : friendly ? "#142b30" : "#40292b";
  ctx.fill();
  stroke(ctx, color, picked ? 2.6 : 1.65);
  const national = group.face === "nation";
  const count = picked && picked < indices.length ? picked + "/" + indices.length : "×" + indices.length;
  if (national || group.face === "army") {
    if (flag) ctx.drawImage(flag, 5, 8, 24, 17);
    else text(ctx, owner.slice(0, 3).toUpperCase(), 17, 17, 13, BONE, 24);
    if (!national && command >= 0) text(ctx, group.badge?.insignia ?? "A" + (command + 1), 40, 17, 14, group.badge?.colour ?? color, 17);
    text(ctx, count, national ? 49 : 59, 17, national ? 18 : 15, BONE, national ? 34 : 21);
  } else {
    if (flag) {
      ctx.fillStyle = "rgba(251,245,231,.48)";
      ctx.fillRect(4, 4, 22, 14);
      ctx.drawImage(flag, 5, 5, 20, 12);
      ctx.fillStyle = "rgba(233,225,210,.08)";
      ctx.fillRect(5, 5, 20, 12);
    } else text(ctx, owner.slice(0, 3).toUpperCase(), 15, 11, 11, BONE, 21);
    typeGlyph(ctx, kind);
    text(ctx, count, 60, 12, 13, BONE, 20);
    text(ctx, group.badge?.insignia ?? (command >= 0 ? "A" + (command + 1) : "—"), 14, 27, 12, group.badge?.colour ?? color, 18);
    stanceGlyph(ctx, group.state, picked);
    text(ctx, strength + "%", 52, 27, 12, BONE, 34);
  }
  ctx.fillStyle = INK;
  ctx.fillRect(10, 33, 59, 2.5);
  ctx.fillStyle = strength < 30 ? "#f47f68" : strength < 60 ? "#e2c680" : color;
  ctx.fillRect(10, 33, Math.max(1, Math.round(59 * strength / 100)), 2.5);
  if (role) battleTab(ctx, role, friendly);
  ctx.restore();
};

const battleTab = (ctx, role, friendly) => {
  // The gold tab links this stack to the focused report. Keep it on the
  // top rule, clear of the flag, strength, type and the pin painted above.
  ctx.beginPath();
  ctx.moveTo(28, 1.5);
  if (role === "attacker" || role === "advancing") ctx.lineTo(37, -5);
  else { ctx.lineTo(28, -3); ctx.lineTo(46, -3); }
  ctx.lineTo(46, 1.5);
  ctx.closePath();
  stroke(ctx, INK, 2.4);
  ctx.fillStyle = role === "advancing" || role === "opposing" ? (friendly ? "#9deaff" : "#ff9b72") : GOLD;
  ctx.fill();
};

export const paintWarRoom = (ctx, map, model, width, height, flags, motion = {}, now = 0) => {
  const center = map.getCenter().lng;
  const project = ([lng, lat]) => map.project([lng + 360 * Math.round((center - lng) / 360), lat]);
  // Use the nearest copy to the displayed destination at the date line.
  const projectPrevious = ([lng, lat], [target]) => {
    const visible = target + 360 * Math.round((center - target) / 360);
    return map.project([lng + 360 * Math.round((visible - lng) / 360), lat]);
  };
  const rows = model.rows.map((row) => ({ ...row, ...project(row.at) }));
  const zoom = map.getZoom();
  const scale = warScale(zoom);
  const large = width >= 2160 && height >= 1050;
  const pins = layoutBattlePins(model.events, project, width, height, large, scale);
  const battles = model.showBattles === false ? [] : pins;
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.fillStyle = "rgba(16,29,32,.08)";
  ctx.fillRect(0, 0, width, height);
  if (model.showMarkers !== false) paintGraticule(ctx, map);
  const edges = drawContact(ctx, model.lines, project, width, height, rows, model.showFront !== false, large, scale);
  const positions = new Map(rows.filter((row) => row.friendly).map((row) => [row.index, row]));
  const routes = [];
  const tips = [];
  const taken = [...pins];
  const projected = [];
  for (const order of model.orders) {
    // A fan of issued arrows can cover an entire front. Keep drafts and
    // inspected orders, without changing the saved Orders layer setting.
    if (model.focus && !model.individualRoutes && !order.draft && !order.pointed) continue;
    const route = projectMovement(order, positions, project);
    if (!route) continue;
    const tip = route.way.at(-1);
    if (!Number.isFinite(tip.x) || !Number.isFinite(tip.y)) continue;
    projected.push(route);
  }
  const { detailed, summaries } = model.individualRoutes
    ? { detailed: projected, summaries: [] }
    : movementDetail(compactMovements(projected), scale);
  let routePaths = 0;
  for (const route of detailed) {
    const tip = route.way.at(-1);
    const assault = route.draft && route.assault;
    const radius = assault ? (large ? 5 : 4) : route.draft && route.number ? (large ? 16 : 15) : 0;
    const badge = radius && !assault ? placeBadge(tip, radius, taken, width, height) : tip;
    if (radius) taken.push({ x: badge.x, y: badge.y, radius });
    routes.push({ route, tip, badge, radius });
    tips.push({ x: badge.x, y: badge.y, size: radius ? radius * 2 : 31 });
  }
  const goals = objectiveLayout(routes, taken, tips, width, height, large);
  for (const summary of summaries) {
    Object.assign(summary, placeBadge(summary, 24, taken, width, height));
    taken.push({ ...summary, radius: 24 });
    tips.push({ x: summary.x, y: summary.y, size: 48 });
  }
  // Keep the same reservation through a hide/show, so a layer control
  // never shuffles the stacks. Only the visible pins enter the hit list.
  const counters = stableCounterLayout({
    ...model, rows, project, projectPrevious, width, height, large, zoom, battles: pins, tips, edges,
    moving: map.isMoving?.() ?? false,
  }, motion, now);
  if (model.towns?.length) paintTowns(ctx, map, project, model.towns, {
    width: width - (model.cover || 0), left: model.rail || 0, height, large, counters, pins, tips, edges,
  });
  // Even when the counter is stacked, mark each formation's real position.
  const slim = model.classicCounters === false;
  // Only ink fades. At a fractional stop a newly separated label must be
  // fully readable, without moving another pixel or delaying its hit box.
  if (motion.lastZoom != null && motion.lastZoom !== zoom) {
    const speed = Math.abs(zoom - motion.lastZoom) / Math.max(1, now - motion.lastPaint);
    motion.fade = { start: now, ms: Math.max(28, 90 / (1 + 160 * speed)) };
  }
  motion.lastZoom = zoom;
  motion.lastPaint = now;
  const fade = model.reduced || model.held || !motion.fade ? 1
    : Math.min(1, (now - motion.fade.start) / motion.fade.ms);
  for (const group of counters) if (group.reveal != null) {
    group.reveal = group.picked || group.lit ? 1 : Math.max(fade, group.reveal);
    motion.animating ||= group.reveal < 1;
  }
  for (const group of counters) {
    if (group.face === "nation" || group.face === "army") continue;
    if (model.focus && !group.picked && !group.lit) continue;
    if (group.members.length === 1 && Math.abs(group.x - group.cx) < 0.5 && Math.abs(group.y - group.cy) < 0.5) continue;
    if (group.reveal != null) {
      ctx.save();
      ctx.globalAlpha = group.reveal;
    }
    if (group.picked && group.picked < group.members.length) {
      leaders(ctx, group, group.members.filter((p) => !model.selected.has(p.index)), accent(group), large, slim);
      leaders(ctx, group, group.members.filter((p) => model.selected.has(p.index)), GOLD, large, slim);
    } else leaders(ctx, group, group.members, group.picked ? GOLD : accent(group), large, slim);
    if (group.reveal != null) ctx.restore();
  }
  if (model.showOrders !== false) {
    for (const summary of summaries) orderCount(ctx, summary);
    objectives(ctx, goals, large);
    for (const { route, tip, badge, radius } of routes) {
      if (badge !== tip) {
        ctx.beginPath(); line(ctx, tip, badge);
        stroke(ctx, "#513e26", 4); stroke(ctx, GOLD, 2);
      }
      const offset = badge === tip ? radius : 0;
      if (model.individualRoutes && route.branches.length > 1) {
        for (const start of route.branches) {
          movement(ctx, { ...approach(route, start), fine: true }, offset, large);
          routePaths++;
        }
      } else {
        const path = route.count ? approach(route, route.branches[0]) : route;
        movement(ctx, path, offset, large);
        routePaths++;
      }
    }
    if (!model.individualRoutes) {
      for (const path of inspectedMovements(projected, model.selected, model.traced)) {
        movement(ctx, { ...path, fine: true }, 0, large);
      }
    }
    // Print the draft numbers last, above every crossing movement.
    for (const { route, badge, radius } of routes) if (radius) {
      if (route.assault) {
        disk(ctx, badge, radius, INK);
        disk(ctx, badge, radius - 1.6, GOLD);
      } else destination(ctx, badge, route.number, radius);
    }
    for (const { badge, count, radius } of goals) destination(ctx, badge, "×" + count, radius);
  }
  const contacts = battleContacts(battles, rows, model);
  const impact = impactProgress(model, motion, now, battles.length > 0);
  motion.animating ||= impact < 1;
  const roles = paintBattleLinks(ctx, contacts, counters, impact);
  const inspecting = contacts.some(c => c.focused) || counters.some(c => c.picked || c.lit);
  for (const group of counters) {
    const muted = (model.focus || inspecting) && !group.picked && !group.lit && !roles.has(group);
    if (muted || group.reveal != null) {
      ctx.save();
      ctx.globalAlpha = (muted ? model.focus ? 0.46 : 0.72 : 1) * (group.reveal ?? 1);
    }
    if (group.own && group.command >= 0 && model.reviewDay == null) {
      const badge = armyStyle(model.armyStyles?.[group.side]?.[group.command]);
      if (badge) group.badge = badge;
    }
    const paint = slim ? slimCounter : counter;
    paint(ctx, group, flags.get(group.owner), roles.get(group));
    // A slim division still needs the branch symbol. Put its badge on the
    // top edge, leaving flag, count, selection and strength unobstructed.
    if (slim && group.badge && group.face !== "army") {
      const px = Math.max(10, Math.min(15,group.height*0.68));
      const x = group.x - group.width/2 + px/2, y = group.y - group.height/2 - px/3;
      ctx.save();
      ctx.fillStyle = INK;
      ctx.fillRect(x-px/2,y-px/2,px,px);
      text(ctx,group.badge.insignia,x,y,px*0.88,group.badge.colour,px-1);
      ctx.restore();
    }
    if (muted || group.reveal != null) ctx.restore();
  }
  paintBattlePins(ctx, contacts);
  return { counters, battles, scale, routePaths, summaries: model.showOrders !== false ? summaries : [] };
};
