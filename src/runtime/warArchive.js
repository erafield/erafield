/*! erafield | Saved war overviews and strategic replay. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, compareGameDates, diffGameDays } from "./gameDates.js";
import { cleanWarId, warDate, warMembers, warPolityKey, WAR_STATUSES } from "./warRecord.js";
import { normalizeSeaBattle } from "./naval/record.js";
import { readTraffic } from "./naval/maritimeRules.js";
import { normalizeAirStrike } from "./fronts/airStrike.js";
import { foldBattlefieldName, normalizeBattlefields } from "./fronts/record.js";
import { cleanMateriel } from "./fronts/materiel.js";
import { archiveMap, MAX_GROUND, MAX_LINES, MAX_MARKERS, MAX_VERTICES } from "./warArchiveMap.js";

// Keep compact, dated display data apart from short-lived battle records.
// The war ledger owns identity, including renewals with the same belligerents.
// A long war keeps its opening and most recent days at higher resolution.
const FRAME_LIMIT = 128;
const TURN_LIMIT = 48;
const MOST_FRONTS = 16;
const WAR_LIMIT = 400;
const list = value => Array.isArray(value) ? value : [];
const text = s => typeof s === "string" ? s.trim().slice(0, 120) : "";
const earlier = (a, b) => compareGameDates(a, b) < 0;
const pair = fn => [fn(0), fn(1)];
const validNumber = v => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const count = n => validNumber(n) ? Math.round(n) : null;
const area = n => validNumber(n) ? Math.round(n * 1000) / 1000 : null;
const point = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 540 && Math.abs(p[1]) <= 90 ? [p[0], p[1]] : null;
const points = (values, size) => list(values).slice(0, size).map(point).filter(Boolean);
const personnel = row => {
  const materiel = cleanMateriel(row?.materiel);
  return {
    committed: count(row?.committed), current: count(row?.current), casualties: count(row?.casualties),
    ...(materiel ? { materiel } : {}),
  };
};
function readLines(raw, left, closed = false) {
  const lines = [];
  for (const chain of list(raw).slice(0, MAX_LINES)) {
    const line = points(chain, left);
    if (line.length >= 2 && (!closed || (line.length >= 4 && line[0][0] === line.at(-1)[0] && line[0][1] === line.at(-1)[1]))) {
      lines.push(line);
      left -= line.length;
    }
  }
  return lines;
}
function readFront(raw) {
  const name = text(raw?.name);
  if (!name) return null;
  return {
    name, lines: readLines(raw.lines, MAX_VERTICES),
    ground: pair(i => readLines(raw.ground?.[i], MAX_GROUND, true)),
    points: pair(i => points(raw.points?.[i], MAX_MARKERS)),
    battles: list(raw.battles).slice(0, 6).filter(b => point(b?.point))
      .map(b => ({ point: point(b.point), name: text(b.name) })),
    personnel: pair(i => personnel(raw.personnel?.[i])),
  };
}

// On normal commits old frames are reused as-is. Revalidate every field on
// deserialization, but avoid repeatedly copying years of unchanged maps.
// Keep only the public outcome of an operation. Neither a staging base,
// a fleet path nor a unit identifier belongs in the history of the war.
const opposing = (sides, a, b) => sides.some((s, i) =>
  s.members.some(n => warPolityKey(n) === warPolityKey(a)) &&
  sides[1 - i].members.some(n => warPolityKey(n) === warPolityKey(b)));
function operations(raw, sides, warId, date) {
  const ops = {};
  const lanes = readTraffic({ date, lanes: raw?.lanes })?.lanes ?? [];
  const relevant = lanes.filter(lane => lane.warIds.includes(warId)).slice(0, 12).map(lane => ({
    name: lane.name, lng: lane.lng, lat: lane.lat, flow: lane.flow, diverted: lane.diverted,
    restricted: lane.restricted, protected: lane.protected, warIds: [warId],
  }));
  if (relevant.length) ops.lanes = relevant;
  const blockades = [];
  for (const b of list(raw?.blockades).slice(0, 64)) {
    const country = text(b?.country);
    if (!country || !Number.isFinite(b.pressure) || !(b.pressure > 0 && b.pressure <= 1)) continue;
    const by = warMembers(b.by).filter(n => opposing(sides, country, n));
    if (by.length) blockades.push({ country, by, pressure: b.pressure });
  }
  if (blockades.length) ops.blockades = blockades;
  const strikes = [];
  for (const rawStrike of list(raw?.strikes).slice(0, 40)) {
    const s = normalizeAirStrike(rawStrike);
    if (!s || s.date !== date || !opposing(sides, s.owner, s.country) ||
        ["out of reach", "gone"].includes(s.outcome) || !point([s.lng, s.lat])) continue;
    strikes.push({ id: s.id, date, owner: s.owner, country: s.country, kind: s.kind, outcome: s.outcome,
      lng: s.lng, lat: s.lat, sorties: count(rawStrike.sorties), down: count(rawStrike.down) });
  }
  if (strikes.length) ops.strikes = strikes;
  return ops;
}

// Match only a unique war on the day of a strike. National sortie totals
// are not war-specific. Blockade pressure is also a national observation.
function operationDays(world, { trafficDays, blockadeDays, maritimeFromDate, fromDate }) {
  const days = new Map(), index = day => {
    if (!days.has(day)) days.set(day, { lanes: [], blockades: [], strikes: [] });
    return days.get(day);
  };
  for (const row of [...list(trafficDays), { report: world.maritimeTraffic }]) {
    const report = readTraffic(row?.report);
    if (report) index(report.date).lanes = report.lanes;
  }
  const start = warDate(maritimeFromDate) || warDate(fromDate);
  if (start) list(blockadeDays).forEach((rows, i) => { index(addGameDays(start, i + 1)).blockades = list(rows); });
  for (const strike of list(world.airStrikes).slice(-40)) {
    if (!warDate(strike?.date)) continue;
    const matches = list(world.wars).filter(w => w?.id && (!w.startedDate || !earlier(strike.date, w.startedDate))
      && (!w.endedDate || !earlier(w.endedDate, strike.date))
      && opposing([{ members: list(w.sideA) }, { members: list(w.sideB) }], strike.owner, strike.country));
    if (matches.length === 1) index(strike.date).strikes.push({ ...strike, warId: matches[0].id });
  }
  return (war) => {
    const result = new Map();
    const sides = [{ members: war.sideA }, { members: war.sideB }];
    for (const [date, raw] of days) {
      const row = operations({ ...raw, strikes: raw.strikes.filter(s => s.warId === war.id) }, sides, war.id, date);
      if (Object.keys(row).length) result.set(date, row);
    }
    return result;
  };
}

const validated = new WeakSet();
function readFrame(raw, warId) {
  if (validated.has(raw)) return raw.warId === warId ? raw : null;
  const date = warDate(raw?.date);
  if (!date || raw?.warId !== warId || !WAR_STATUSES.includes(raw.status)) return null;
  const sides = pair(i => {
    const row = raw.sides?.[i];
    return { members: warMembers(row?.members), ...personnel(row),
      gainedKm2: area(row?.gainedKm2), lostKm2: area(row?.lostKm2) };
  });
  if (sides.some(s => !s.members.length)) return null;
  const seaBattles = list(raw.seaBattles).slice(0, 24).map(normalizeSeaBattle)
    .filter(b => b && b.warId === warId && b.date === date);
  const frame = { warId, date, status: raw.status, sides, ...operations(raw, sides, warId, date),
    fronts: list(raw.fronts).slice(0, MOST_FRONTS).map(readFront).filter(Boolean), seaBattles };
  validated.add(frame);
  return frame;
}

const known = new WeakMap();
function bounded(frames) {
  while (frames.length > FRAME_LIMIT) {
    const middle = Math.floor(frames.length * .75);
    // Thin quiet days before engagements. Preserve naval reports as long
    // as possible because their source ledger expires after two rounds.
    for (const priority of [0, 1, 2]) {
      let eligible = 0;
      const reduced = frames.filter((frame, i) => {
        if (i === 0 || i >= middle) return true;
        const rank = frame.seaBattles.length || frame.strikes?.length ? 2 :
          frame.lanes?.length || frame.blockades?.length || frame.fronts.some(f => f.battles.length) ? 1 : 0;
        return rank !== priority || ++eligible % 2 === 0;
      });
      if (reduced.length < frames.length) {
        frames = reduced;
        break;
      }
    }
  }
  return frames;
}

export function normalizeWarArchive(raw) {
  if (!Array.isArray(raw)) return [];
  if (known.has(raw)) return known.get(raw);
  const archives = new Map();
  for (const item of raw.slice(0, WAR_LIMIT)) {
    const id = cleanWarId(item?.id);
    if (!id || id.length > 200 || archives.has(id)) continue;
    const dates = new Map();
    for (const row of list(item.frames).slice(0, FRAME_LIMIT)) {
      const frame = readFrame(row, id);
      if (frame) dates.set(frame.date, frame);
    }
    const frames = [...dates.values()].sort((a, b) => compareGameDates(a.date, b.date));
    if (frames.length) archives.set(id, { id, frames });
  }
  const value = [...archives.values()];
  known.set(raw, value);
  known.set(value, value);
  return value;
}

// A battlefield's side zero need not be the war ledger's side A.
function reversed(record, war) {
  const a = new Set(war.sideA.map(warPolityKey)), b = new Set(war.sideB.map(warPolityKey));
  return record.sides[0].some(n => b.has(warPolityKey(n))) ||
    (!record.sides[0].some(n => a.has(warPolityKey(n))) && record.sides[1].some(n => a.has(warPolityKey(n))));
}

const total = numbers => numbers.length && numbers.every(validNumber)
  ? numbers.reduce((a, b) => a + b, 0) : null;

// Front totals already include past days. Add each front's change once and
// retain losses on closed fronts. A missing observation or a reset counter
// makes that particular war total unknown, even when other types are known.
function materielAt(fronts, previous, i) {
  const first = fronts[0]?.personnel[i]?.materiel;
  if (!first) return null;
  const prior = new Map(previous?.fronts.map(f => [foldBattlefieldName(f.name), f.personnel[i]]));
  const last = previous?.sides[i]?.materiel;
  const sum = read => {
    let n = prior.size ? read(last) : 0;
    if (!Number.isSafeInteger(n)) return null;
    for (const f of fronts) {
      const current = read(f.personnel[i].materiel);
      const priorFront = prior.get(foldBattlefieldName(f.name));
      const old = priorFront ? read(priorFront.materiel) : 0;
      if (!Number.isSafeInteger(current) || !Number.isSafeInteger(old) || current < old) return null;
      n += current - old;
      if (!Number.isSafeInteger(n)) return null;
    }
    return n;
  };
  const result = {};
  for (const key of ["replacements", "missilesExpended"]) {
    if (first[key] == null) continue;
    const value = sum(m => m?.[key]);
    if (value !== null) result[key] = value;
  }
  for (const key of ["destroyed", "repaired", "delivered"]) {
    for (const type of Object.keys(first[key] ?? {})) {
      const value = sum(m => m?.[key]?.[type]);
      if (value !== null) (result[key] ??= {})[type] = value;
    }
  }
  return cleanMateriel(result);
}

function numbersAt(rows, previous, i) {
  // A closed battlefield can disappear while fighting elsewhere continues.
  // Carry its losses forward, without counting its returning troops twice.
  const fronts = rows.map(r => r.front);
  const last = previous?.sides[i];
  const current = total(fronts.map(f => f.personnel[i].current));
  const recent = new Map(previous?.fronts.map(f => [f.name, f.personnel[i].casualties]));
  const changes = total(fronts.map(f => {
    const n = f.personnel[i].casualties;
    return n === null ? null : Math.max(0, n - (recent.get(f.name) ?? 0));
  }));
  const casualties = changes == null ? null : changes + (last?.casualties ?? 0);
  const materiel = materielAt(fronts, previous, i);
  const gains = side => total(rows.map(r => r.taken?.[side]));
  const plus = (before, n) => n === null ? null : area((before ?? 0) + n);
  return {
    current, committed: total([current, casualties]), casualties,
    ...(materiel ? { materiel } : {}),
    gainedKm2: plus(last?.gainedKm2, gains(i)),
    lostKm2: plus(last?.lostKm2, gains(1 - i)),
  };
}

function timelineDates(records, sea, from, to, reports) {
  const dates = new Set([to]);
  const include = date => {
    if (date && !earlier(date, from) && !earlier(to, date)) dates.add(date);
  };
  include(from);
  const length = diffGameDays(from, to);
  const stride = Math.max(1, Math.ceil(length / TURN_LIMIT));
  for (let d = stride; d < length; d += stride) include(addGameDays(from, d));
  for (const r of records) {
    include(warDate(r.openedDate));
    include(warDate(r.closedDate));
    for (const row of list(r.engagements)) include(addGameDays(r.replay?.d, row[0]));
  }
  for (const b of sea) include(b.date);
  for (const date of reports.keys()) include(date);
  return [...dates].sort(compareGameDates);
}

// Read members as they were known on the day shown. A narration-only change
// with no individual timestamp first appears on the commit date.
function membersOn(i, war, prior, joins, date, until) {
  const key = i ? "sideB" : "sideA";
  if (date === until) return war[key];
  const changes = joins.filter(j => j.warId === war.id && j.side === i && warDate(j.date));
  const before = prior?.[key] ?? war[key].filter(name => !changes.some(j => j.name === name));
  return warMembers([...before, ...changes.filter(j => !earlier(date, j.date)).map(j => j.name)]);
}

function appendWar(war, records, sea, saved, { fromDate, date, joins, prior, reports = new Map() }) {
  const end = war.status === "ended" ? warDate(war.endedDate) || date : date;
  if (!end || (war.startedDate && earlier(end, war.startedDate))) return saved;
  const frames = saved.filter(f => !earlier(end, f.date));
  const tail = frames.at(-1);
  if (tail?.date === end) {
    // A treaty can be signed without advancing the day.
    frames[frames.length - 1] = { ...tail, ...reports.get(end), status: war.status, sides: pair(i =>
      ({ ...tail.sides[i], members: i ? war.sideB : war.sideA })) };
    return frames;
  }
  if (!records.length && !sea.length && !tail && !reports.size) return frames;
  const dates = records.map(r => warDate(r.replay?.d) || warDate(r.asOf)).concat(sea.map(b => b.date), [...reports.keys()]).filter(Boolean);
  let from = tail?.date || warDate(fromDate) || dates.sort(compareGameDates)[0] || end;
  if (war.startedDate && earlier(from, war.startedDate)) from = war.startedDate;
  if (earlier(end, from)) from = end;
  const readers = records.map(r => archiveMap(r, reversed(r, war), from));
  for (const day of timelineDates(records, sea, from, end, reports)) {
    if (tail && !earlier(tail.date, day)) continue;
    const previous = frames.at(-1);
    const rows = readers.map(read => read(day)).filter(Boolean);
    const seaBattles = sea.filter(b => b.date === day).slice(0, 24);
    const sides = pair(i => ({
      ...(rows.length ? numbersAt(rows, previous, i) : previous?.sides[i] ?? numbersAt([], null, i)),
      members: membersOn(i, war, prior, joins, day, end),
    }));
    if (sides.some(s => !s.members.length)) continue;
    const status = day === end ? war.status : prior?.status === "ceasefire" ? "ceasefire" : "active";
    const fronts = rows.length ? rows.map(row => row.front) :
      list(previous?.fronts).map(f => ({ ...f, battles: [] }));
    frames.push({ warId: war.id, date: day, status, sides, fronts, seaBattles, ...reports.get(day) });
  }
  return bounded(frames);
}

// Called only on a real turn commit or treaty, never on a forecast. The
// previous world's archive, rather than a partially-applied result, is the
// input when the turn also settled a peace offer.
export function captureWarHistory(world, { before = world, fromDate = "", date = "", joins = [], only = null, trafficDays, blockadeDays, maritimeFromDate } = {}) {
  const to = warDate(date);
  if (!to || !list(world?.wars).length) return world;
  const past = new Map(normalizeWarArchive(before?.warArchive).map(item => [item.id, item.frames]));
  const oldWars = new Map(list(before?.wars).map(war => [war.id, war]));
  const land = normalizeBattlefields(world.battlefields).filter(b => !b.home && b.warId);
  const old = before === world ? [] : normalizeBattlefields(before?.battlefields);
  const battles = list(world.seaBattles).map(normalizeSeaBattle).filter(b => b && warDate(b.date));
  const reports = operationDays(world, { trafficDays, blockadeDays, maritimeFromDate, fromDate });
  const warArchive = [];
  for (const war of world.wars) {
    if (!war?.id || !war.sideA?.length || !war.sideB?.length) continue;
    const saved = past.get(war.id) ?? [];
    const prior = oldWars.get(war.id);
    let frames = saved;
    if ((!only || only.has(war.id)) && !(war.status === "ended" && saved.at(-1)?.status === "ended")) {
      let records = land.filter(b => b.warId === war.id);
      if (!records.length && war.status === "ended") records = old.filter(b => !b.home && b.warId === war.id);
      const sea = battles.filter(b => b.warId === war.id);
      frames = appendWar(war, records, sea, saved, { fromDate, date: to, joins: list(joins), prior, reports: reports(war) });
    }
    if (frames.length) warArchive.push({ id: war.id, frames });
    if (warArchive.length === WAR_LIMIT) break;
  }
  if (!warArchive.length && !world.warArchive) return world;
  return { ...world, warArchive: normalizeWarArchive(warArchive) };
}

// Archived geometry never comes from today's map. On an older save we can
// honestly show the latest surviving run, not the lost opening of the war.
export function warTimeline(world, war, { date = "", viewer = "" } = {}) {
  if (!war?.id || !war.sideA?.length || !war.sideB?.length) return [];
  const saved = normalizeWarArchive(world?.warArchive).find(item => item.id === war.id)?.frames ?? [];
  const records = normalizeBattlefields(world?.battlefields).filter(b => !b.home && b.warId === war.id);
  const sea = list(world?.seaBattles).map(normalizeSeaBattle).filter(b => b && b.warId === war.id && warDate(b.date));
  const reports = operationDays(world, {})(war);
  const latest = [war.endedDate, war.lastUpdatedDate, ...records.map(r => r.asOf), ...sea.map(b => b.date), ...reports.keys(), saved.at(-1)?.date]
    .map(warDate).filter(Boolean).sort(compareGameDates).at(-1);
  const frames = saved.length && war.status !== "ended" ? saved :
    appendWar(war, records, sea, saved, { date: latest, joins: [], reports });
  // Partial turn views can contain the final save's archive. The visible
  // replay window is an upper bound even without a date from the caller.
  let until = warDate(date);
  if (date && !until) return [];
  for (const { replay } of records) {
    if (!Number.isFinite(replay?.until) || replay.until >= replay.n) continue;
    const visible = addGameDays(replay.d, Math.floor(replay.until));
    if (visible && (!until || earlier(visible, until))) until = visible;
  }
  const who = warPolityKey(viewer);
  return frames.filter(f => !until || !earlier(until, f.date)).map(frame => {
    if (!who) return frame;
    const member = frame.sides.some(s => s.members.some(n => warPolityKey(n) === who));
    return {
      ...frame,
      ...(member ? {} : { lanes: [], blockades: [], strikes: [] }),
      fronts: member ? frame.fronts : frame.fronts.map(f => ({ ...f, battles: [] })),
      seaBattles: frame.seaBattles.filter(b => b.sides.some(side => side.some(n => warPolityKey(n) === who))),
    };
  });
}
