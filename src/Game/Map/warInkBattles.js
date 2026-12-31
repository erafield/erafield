/*! erafield - Recorded engagements on the War Room map. AGPL-3.0-or-later (see LICENSE). */
const INK = "#0e191d";
const BONE = "#fff6de";
const GOLD = "#ffd572";
const FRIEND = "#8edce5";
const ENEMY = "#ff9077";
const TAU = 2 * Math.PI;

// Indices are local to a side and run. Use the same sampled formations as
// the report. A nearby reserve or an unseen unit cannot supply a bearing.
const participants = (force, friendly, rows) => rows.filter((row) =>
  row.friendly === friendly && Number.isFinite(row.x) && Number.isFinite(row.y) &&
  force?.units?.some((unit) => unit.index === row.index && unit.owner === row.owner));

const mean = (rows, axis) => rows.reduce((acc, p) => acc + p[axis], 0) / rows.length;

// This is the axis between the two recorded forces, not a reconstruction of
// an individual attacker's path. Suppress it when they overlap or straddle
// each other. Stack displacement, pin separation and motion never steer it.
const bearing = (attack, defence) => {
  if (!attack.length || !defence.length) return null;
  const x = mean(attack, "x"), y = mean(attack, "y");
  const dx = mean(defence, "x") - x, dy = mean(defence, "y") - y;
  const span = Math.hypot(dx, dy);
  if (span < 0.1) return null;
  const along = (p) => ((p.x - x) * dx + (p.y - y) * dy) / span;
  if (Math.max(...attack.map(along)) >= Math.min(...defence.map(along))) return null;
  return Math.atan2(dy, dx);
};

export const battleContacts = (pins, rows, model) => pins.map((pin) => {
  const { event } = pin;
  const focused = Boolean(model.focusedBattle) && event.id === model.focusedBattle;
  // Planning pins are dated reports. They can predate today's positions.
  if (model.reviewDay == null) return { pin, focused, angle: null };
  const attack = participants(event.attacker, event.ours === "attacker", rows);
  const defence = participants(event.defender, event.ours === "defender", rows);
  return { pin, focused, angle: bearing(attack, defence), attack, defence };
});

// One impulse per visible playback day. A redraw, speed change or flag load
// cannot replay an old strike. No timer runs once its last frame is painted.
export const impactProgress = (model, motion, now, visible) => {
  const day = model.reviewDay;
  if (motion.contact?.day !== day) motion.contact = null;
  if (day == null || !model.reviewPlaying || !(model.reviewDuration > 0) || !Number.isFinite(model.reviewDuration)) {
    if (motion.contact) motion.contact.done = true;
    return 1;
  }
  motion.contact ??= { day, start: now, duration: Math.min(1250, model.reviewDuration) };
  if (!visible || model.reduced || model.held) motion.contact.done = true;
  if (motion.contact.done) return 1;
  const age = Math.max(0, now - motion.contact.start) / motion.contact.duration;
  if (age >= 1) motion.contact.done = true;
  return Math.min(age, 1);
};

const outline = (ctx, color, width) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
};
const ring = (ctx, point, radius, color, width, from = 0, to = TAU) => {
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, from, to);
  outline(ctx, color, width);
};

// Trace only the inspected fight to its actual participating counters.
// A fragmented stack gets one thread per visible box. Solid incoming strokes
// meet short defensive dashes at the real contact, even if its pin moved.
const threads = (ctx, report, counters, t, roles) => {
  const { attack, defence, pin: { origin } } = report;
  for (const box of counters) {
    const matches = (row) => row.side === box.side && row.owner === box.owner && box.indices.includes(row.index);
    const incoming = attack.some(matches);
    if (!incoming && !defence.some(matches)) continue;
    roles.set(box, incoming ? "attacker" : "defender");
    const dx = origin.x - box.x, dy = origin.y - box.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) continue;
    ctx.beginPath();
    ctx.moveTo(box.x, box.y);
    ctx.lineTo(origin.x, origin.y);
    outline(ctx, "rgba(14,25,29,.82)", 5.5);
    if (!incoming) ctx.setLineDash([4, 5]);
    outline(ctx, box.friendly ? FRIEND : ENEMY, 2.8);
    if (!incoming) ctx.setLineDash([]);
    if (incoming && t < 0.5) {
      const end = Math.min(1, 0.35 + t * 1.65);
      const start = Math.max(0, end - 20 / distance);
      ctx.beginPath();
      ctx.moveTo(box.x + dx * start, box.y + dy * start);
      ctx.lineTo(box.x + dx * end, box.y + dy * end);
      outline(ctx, BONE, 4);
    }
  }
};

// A single expanding impact, centred on recorded geography. A stalled attack
// breaks against the line. An advance carries the accent towards the defence.
const impact = (ctx, { pin, angle, focused }, t) => {
  const { radius, origin, event } = pin;
  const reach = radius * (1.2 + 1.35 * (1 - (1 - t) ** 2));
  ctx.save();
  ctx.globalAlpha = (1 - t) * (focused ? 1 : 0.68);
  ring(ctx, origin, reach, "rgba(71,39,20,.65)", 7);
  ring(ctx, origin, reach, GOLD, 3.5);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (angle ?? 0) + TAU * i / 10;
    const across = angle != null && Math.cos(a - angle) > 0.6;
    const length = across ? event.advanced ? 20 : 4 : i % 2 ? 7 : 12;
    const r = reach + 4, end = r + length * (1 - t);
    ctx.moveTo(origin.x + Math.cos(a) * r, origin.y + Math.sin(a) * r);
    ctx.lineTo(origin.x + Math.cos(a) * end, origin.y + Math.sin(a) * end);
  }
  outline(ctx, "#7b4524", 4);
  outline(ctx, BONE, 2);
  ctx.restore();
};

// Send one short pulse along each recorded approach. The accent comes
// from the actual counter, including a displaced stack, never a reserve.
// Different contact groups break in sequence within the same game day.
const exchange = (ctx, box, origin, t, incoming) => {
  const phase = incoming ? t / 0.48 : (t - 0.27) / 0.36;
  if (phase <= 0 || phase >= 1) return;
  const dx = origin.x - box.x, dy = origin.y - box.y;
  const length = Math.hypot(dx, dy);
  if (length <= box.height / 2 + 6) return;
  const head = 1 - (1 - phase) ** 2, tail = Math.max(0, head - Math.min(0.35, 29 / length));
  ctx.save();
  ctx.globalAlpha = Math.sin(Math.PI * phase);
  ctx.beginPath();
  ctx.moveTo(box.x + dx * tail, box.y + dy * tail);
  ctx.lineTo(box.x + dx * head, box.y + dy * head);
  outline(ctx, INK, 6);
  outline(ctx, box.friendly ? "#9deaff" : "#ff9b72", 3.5);
  outline(ctx, BONE, 1.4);
  ctx.restore();
};

export const paintBattleLinks = (ctx, contacts, counters, t) => {
  const roles = new Map();
  for (const [i, contact] of contacts.entries()) {
    const { pin, focused, attack, defence } = contact;
    const delay = focused ? 0 : 0.34 * (i + 1) / contacts.length;
    const phase = Math.max(0, Math.min(1, (t - delay) / (1 - delay)));
    if (focused && attack) threads(ctx, contact, counters, phase, roles);
    if (attack) {
      for (const box of counters) {
        const matches = row => row.side === box.side && row.owner === box.owner && box.indices.includes(row.index);
        const incoming = attack.some(matches);
        if (!incoming && !defence.some(matches)) continue;
        if (!roles.has(box)) roles.set(box, incoming ? "advancing" : "opposing");
        if (phase < 1) exchange(ctx, box, pin.origin, phase, incoming);
      }
    }
    if (phase < 1 && (focused || phase > 0)) impact(ctx, contact, phase);
    if (Math.hypot(pin.x - pin.origin.x, pin.y - pin.origin.y) <= pin.radius) continue;
    ctx.beginPath();
    ctx.moveTo(pin.origin.x, pin.origin.y);
    ctx.lineTo(pin.x, pin.y);
    outline(ctx, INK, 4);
    outline(ctx, GOLD, 2);
    ring(ctx, pin.origin, 3, INK, 4);
    ring(ctx, pin.origin, 3, GOLD, 2);
  }
  return roles;
};

const emblem = (ctx, advanced, angle) => {
  ctx.beginPath();
  if (angle != null) {
    ctx.rotate(angle);
    const tip = advanced ? 8 : 3;
    ctx.moveTo(-8, 0); ctx.lineTo(tip, 0);
    ctx.moveTo(tip - 6, -6); ctx.lineTo(tip, 0); ctx.lineTo(tip - 6, 6);
    if (!advanced) { ctx.moveTo(8, -7); ctx.lineTo(8, 7); }
  } else if (advanced) {
    // No reliable geographic axis. Keep the historical crossed blades.
    for (const s of [-1, 1]) {
      ctx.moveTo(-7 * s, 7); ctx.lineTo(7 * s, -7);
      ctx.moveTo(-2 * s, 7); ctx.lineTo(-7 * s, 2);
    }
  } else {
    ctx.moveTo(0, -8); ctx.lineTo(7, -6); ctx.lineTo(7, -1);
    ctx.quadraticCurveTo(7, 5, 0, 9); ctx.quadraticCurveTo(-7, 5, -7, -1);
    ctx.lineTo(-7, -6); ctx.closePath();
  }
  outline(ctx, BONE, angle != null ? 3.2 : 2.4);
};

export const paintBattlePins = (ctx, contacts) => {
  const inspecting = contacts.some(c => c.focused);
  for (const { pin, angle, focused } of contacts) {
    ctx.save();
    if (inspecting && !focused) ctx.globalAlpha = 0.72;
    const { event, x, y, radius } = pin;
    const ours = event.ours === "attacker";
    const favorable = ours === event.advanced;
    ctx.beginPath();
    ctx.arc(x, y, radius + 1, 0, TAU);
    ctx.fillStyle = favorable ? "#285f49" : "#8f2619";
    ctx.fill();
    outline(ctx, INK, 4);
    if (angle == null) ring(ctx, pin, radius, favorable ? "#d6c68b" : "#e2aa91", 2);
    else {
      const arc = Math.PI / 2 - 0.13;
      ring(ctx, pin, radius, ours ? ENEMY : FRIEND, 3, angle - arc, angle + arc);
      ring(ctx, pin, radius, ours ? FRIEND : ENEMY, 3, angle + Math.PI - arc, angle + Math.PI + arc);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(radius / 15, radius / 15);
    emblem(ctx, event.advanced, angle);
    ctx.restore();
    if (focused) {
      for (let i = 0; i < 4; i++) {
        const a = i * TAU / 4;
        ring(ctx, pin, radius + 5, INK, 5, a + 0.22, a + 1.35);
        ring(ctx, pin, radius + 5, GOLD, 2.5, a + 0.22, a + 1.35);
      }
    }
    ctx.restore();
  }
};
