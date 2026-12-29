/*! erafield - War Room contact reports for the most recent land replay. AGPL-3.0-or-later (see LICENSE). */
// Private to the replay. Never add these to the log, brief, staff's copy,
// news or model context. A troop number is meaningful only on this run.
// On disk: [day, attacking side, longitude, latitude, region id, place,
//           longest contested advance (km), effects, attackers, defenders].
// Each force: [count, mean strength at contact, mean at close, member indices,
//              [troop index, strength at contact, strength at close, ...], casualties?].
import { cleanMateriel } from "./materiel.js";
import { groundDayOf } from "./groundEquipment.js";
import { menOf } from "./manpower.js";
import { addGameDays, diffGameDays } from "../gameDates.js";
import { decodeTroops, troopLayoutOf } from "./codec.js";
import { MAX_SIDE_MEMBERS, MAX_TROOPS_PER_SIDE, TROOP_KINDS } from "./constants.js";

const PER_DAY = 6;
const MAX_REPORTS = 180;
const MAX_REPORT_CHARS = 24000;
const PER_FORCE = 6;
const TERRAIN = 1;
const WORKS = 2;
const WALL = 4;
const FLANK = 8;
const fold = (name) => typeof name === "string" ? name.trim().toLowerCase() : "";
const strength = (value) => Math.min(100, Math.max(0, Math.round(value * 10) / 10));
const coordinate = (value) => Math.round(value * 10000) / 10000;
const label = (name) => typeof name === "string" ? name.trim().slice(0, 100) : "";
const reports = new WeakMap();

// One report for each direction of attack in a local stretch of a region.
// Keep a real contact point, not the centroid of a possibly curved coast.
// An attacker counts once even when the day takes many substeps. Only the
// actual receivers of the return fire and assault are included, never
// reserves, all nearby troops, or men walking through undefended ground.
export const engagementDay = (battle, day, players, run) => {
  // A troop may fight in more than one group. Sum only the damage charged
  // by each contact, then apply its actual shelter and overkill cap before
  // replacement. Never duplicate a formation's entire day across contacts.
  const factors = new Map();
  const writes = new Map();
  const groups = new Map();
  const { field, place, arena } = battle;
  return {
    equipment(troop, lost) { if (lost) writes.set(troop,lost); },
    cost(troop, exposure) {
      factors.set(troop, exposure);
    },
    attack(entry, x, y, terrain, wall, loss) {
      const { side, troop, length } = entry;
      if (!(x >= 0 && x < field.cols && y >= 0 && y < field.rows && field.play[Math.floor(y) * field.cols + Math.floor(x)])) {
        x = troop.x;
        y = troop.y;
      }
      const region = arena.region[Math.floor(y) * field.cols + Math.floor(x)] || 0;
      const span = Math.max(1, 36 / battle.frame.km);
      const key = [side, region, Math.floor(x / span), Math.floor(y / span)].join("/");
      let group = groups.get(key);
      if (!group) {
        const [lng, lat] = place.toLngLat(x, y);
        group = { side, region, lng, lat, flags: 0, km: 0, attack: new Map(), defence: new Map() };
        groups.set(key, group);
      }
      if (terrain) group.flags |= TERRAIN;
      if (wall) group.flags |= WALL;
      const advance = group.attack.get(troop) ?? { before: troop.strength, km: 0, loss: 0 };
      advance.loss += loss;
      advance.km += length * place.kmAt(troop.y);
      group.km = Math.max(group.km, advance.km);
      group.attack.set(troop, advance);
      return group;
    },
    defend(group, troop, front, loss) {
      const row = group.defence.get(troop) ?? { before: troop.strength, loss: 0 };
      row.loss += loss;
      group.defence.set(troop, row);
      if (front && (troop.dug || troop.dig > 0)) group.flags |= WORKS;
      if (troop.walled > 0) group.flags |= WALL;
      if (troop.flank < 1) group.flags |= FLANK;
    },
    close() {
      if (!groups.size) return;
      const ranks = new Map();
      const people = new Set((Array.isArray(players) ? players : []).map(fold));
      battle.troops.forEach((list, side) => list.forEach((troop, index) => {
        const owner = battle.sides[side][troop.owner];
        const perPoint = run ? (troop.personnel ?? menOf(run, owner)) / 100 : NaN;
        ranks.set(troop, { index, player: people.has(fold(owner)), cost: (factors.get(troop) ?? 0) * perPoint });
      }));
      // Prioritise a player's contacts on a busy front. Prefer larger fights,
      // with stable order for ties. Never infer a fight from strength changes.
      const list = [...groups.values()].filter((group) => group.defence.size);
      for (const group of list) {
        group.player = [group.attack, group.defence].some((force) => {
          for (const troop of force.keys()) if (ranks.get(troop)?.player) return true;
          return false;
        });
      }
      list.sort((a, b) => b.player - a.player || b.attack.size + b.defence.size - a.attack.size - a.defence.size);
      // Divide the *actual* transfers and losses between simultaneous
      // engagements. Resolve remainders deterministically before limiting
      // the feed. A unit appearing twice never duplicates its whole day.
      const visits = new Map();
      for (const group of list) for (const force of [group.attack,group.defence]) {
        for (const [troop,row] of force) {
          if (!visits.has(troop)) visits.set(troop,[]);
          visits.get(troop).push(row);
        }
      }
      for (const [troop,entries] of visits) {
        const sum = entries.reduce((a,r) => a+r.loss,0);
        const distribute = (n,write) => {
          let prior = 0, pos = 0;
          for (const row of entries) {
            pos += sum ? row.loss/sum : 1/entries.length;
            const target = Math.round(pos*n);
            write(row,target-prior);
            prior = target;
          }
        };
        if (run) distribute(troop.replaced ?? 0,(r,n)=>{ r.received=n; });
        for (const [kind,lost] of Object.entries(writes.get(troop) ?? {}))
          distribute(lost,(r,n)=>{ (r.gear ??= {})[kind] = n; });
      }
      const today = groundDayOf(battle);
      const history = reports.get(battle) ?? [];
      // For simultaneous contacts, put the main one last. The drawer opens
      // the last report and the map can draw its marker on top.
      for (const group of list.slice(0, PER_DAY).reverse()) {
        const { side, lng, lat, region, km, flags, attack, defence } = group;
        const id = label(arena.ids[region]);
        const name = label(arena.names[region]);
        history.push([day, side, coordinate(lng), coordinate(lat), id, name === id ? "" : name,
          km > 0 ? Math.max(0.01, Math.round(km * 100) / 100) : 0, flags, forceOf(attack, ranks, today[side]), forceOf(defence, ranks, today[1-side])]);
      }
      if (history.length > MAX_REPORTS) history.splice(0, history.length - MAX_REPORTS);
      reports.set(battle, history);
    },
  };
};

const forceOf = (force, ranks, report) => {
  const members = new Set();
  const troops = [...force.keys()];
  let before = 0;
  let after = 0;
  let losses = 0;
  for (const troop of troops) {
    before += force.get(troop).before;
    after += troop.strength;
    losses += force.get(troop).loss * ranks.get(troop).cost;
    members.add(troop.owner);
  }
  const score = (troop) => (troop.named ? 2 : 0) + (ranks.get(troop)?.player ? 1 : 0);
  troops.sort((a, b) => score(b) - score(a) || ranks.get(a).index - ranks.get(b).index);
  const units = troops.slice(0, PER_FORCE).flatMap((troop) => [ranks.get(troop).index, strength(force.get(troop).before), strength(troop.strength)]);
  const row = [troops.length, strength(before / troops.length), strength(after / troops.length), [...members], units];
  if (Number.isFinite(losses)) {
    row.push(Math.round(losses));
    const allocations = [...force.values()];
    if (allocations.some(r=>r.received !== undefined)) {
      const replacements = allocations.reduce((n,r)=>n+(r.received??0),0);
      const destroyed = Object.fromEntries(Object.keys(report?.destroyed ?? {}).map(k =>
        [k,allocations.reduce((n,r)=>n+(r.gear?.[k]??0),0)]));
      row.push(cleanMateriel({replacements,destroyed}));
    }
  }
  return row;
};

// Long names and large coalitions can outweigh hundreds of small contacts.
// Bound their total cost in world saves as well as the number of reports.
const fitReports = (rows) => {
  let length = 2;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    length += JSON.stringify(rows[i]).length + 1;
    if (length > MAX_REPORT_CHARS) return rows.slice(i + 1);
  }
  return rows;
};

// The record compresses each side after members go home. Remap surviving
// members and omit a report whose participants can no longer be identified.
export const saveEngagements = (battle, record, owners) => {
  if (!record.replay?.e || !record.replay.d || battle.home || record.status === "standing") return;
  const rows = [];
  for (const source of reports.get(battle) ?? []) {
    const row = source.slice();
    const side = row[1];
    if (row[0] < record.replay.s || row[0] > record.replay.e) continue;
    if (row[8][3].some((i) => battle.gone[side].has(i)) || row[9][3].some((i) => battle.gone[1 - side].has(i))) continue;
    for (const slot of [8, 9]) {
      const [count, before, after, members, units] = source[slot];
      row[slot] = [count, before, after, members.map((i) => owners[slot === 8 ? side : 1 - side][i]), units.slice(), ...source[slot].slice(5)];
    }
    rows.push(row);
  }
  record.engagements = fitReports(rows);
};

const inRange = (n, low, high) => Number.isFinite(n) && low <= n && n <= high;
const indexOf = (n, length) => Number.isInteger(n) && n >= 0 && n < length;
const bounded = (text) => typeof text === "string" && text.length <= 100;
const troopCount = (text) => {
  if (typeof text !== "string") return 0;
  const { letters, from } = troopLayoutOf(text);
  return Math.min(MAX_TROOPS_PER_SIDE, Math.floor((text.length - from) / letters));
};
const validForce = (force, members, troops) => {
  if (!Array.isArray(force) || (force.length < 5 || force.length > 7)) return false;
  if (force.length === 7 && !cleanMateriel(force[6])) return false;
  if (force.length >= 6 && (!Number.isSafeInteger(force[5]) || force[5] < 0)) return false;
  const [count, before, after, owners, samples] = force;
  if (!Number.isInteger(count) || count < 1 || count > troops || !inRange(before, 0, 100) || !inRange(after, 0, 100)) return false;
  if (!Array.isArray(owners) || !owners.length || owners.length > Math.min(count, members, MAX_SIDE_MEMBERS)
    || new Set(owners).size !== owners.length) return false;
  for (const owner of owners) if (!indexOf(owner, members)) return false;
  if (!Array.isArray(samples) || samples.length !== Math.min(PER_FORCE, count) * 3) return false;
  const seen = new Set();
  for (let at = 0; at < samples.length; at += 3) {
    if (!indexOf(samples[at], troops) || seen.has(samples[at])
      || !inRange(samples[at + 1], 0, 100) || !inRange(samples[at + 2], 0, 100)) return false;
    seen.add(samples[at]);
  }
  return true;
};

// Bound both the input inspected and the result, including after a partial
// replay is saved and reloaded. Do not retain arbitrary nested save fields.
export const readEngagements = (raw, record) => {
  const replay = record.replay;
  if (!Array.isArray(raw) || !replay?.e || !replay.d || record.home || record.status === "standing") return undefined;
  const asOf = record.asOf ? diffGameDays(replay.d, record.asOf) : replay.e;
  if (!Number.isFinite(asOf)) return undefined;
  const until = Math.min(replay.e, asOf, Number.isFinite(replay.until) ? replay.until : replay.e);
  const troops = record.troops.map(troopCount);
  const kept = [];
  let previous = -1;
  let count = 0;
  for (const row of raw.slice(-MAX_REPORTS)) {
    if (!Array.isArray(row) || row.length !== 10) continue;
    const [day, side, lng, lat, region, name, km, flags, attack, defence] = row;
    if (!Number.isInteger(day) || day < Math.max(previous, replay.s, 1) || day > until || !indexOf(side, 2)
      || !inRange(lng, -540, 540) || !inRange(lat, -90, 90) || !bounded(region) || !bounded(name)
      || !inRange(km, 0, 2000) || !indexOf(flags, 16)
      || !validForce(attack, record.sides[side].length, troops[side])
      || !validForce(defence, record.sides[1 - side].length, troops[1 - side])) continue;
    if (day > previous) count = 0;
    previous = day;
    if (++count > PER_DAY) continue;
    const copy = ([n, before, after, owners, samples, ...cost]) => [n, before, after, owners.slice(), samples.slice(), ...cost.slice(0,1), ...(cost.length > 1 ? [cleanMateriel(cost[1])] : [])];
    kept.push([day, side, lng, lat, region, name, km, flags, copy(attack), copy(defence)]);
  }
  return fitReports(kept);
};

const forceView = (raw, side, record, troops) => {
  const [count, before, after, owners, samples] = raw;
  const members = owners.map((index) => record.sides[side][index]);
  const units = [];
  for (let at = 0; at < samples.length; at += 3) {
    const index = samples[at];
    const troop = troops[side][index];
    if (!troop || !owners.includes(troop.owner)) return null;
    const named = troop.named && Array.isArray(record.named) && record.named.find((item) => item?.i === index && item.s === side);
    units.push({ index, owner: record.sides[side][troop.owner], name: label(named?.name),
      kind: TROOP_KINDS[troop.kind], before: samples[at + 1], strength: samples[at + 2] });
  }
  return { members, count, before, strength: after, units, ...(raw.length >= 6 ? { casualties: raw[5] } : {}), ...(raw[6] ? { materiel: raw[6] } : {}) };
};

// A country sees only its own ground contacts. Reveal neither staff orders
// nor anything about distant troops, future days or other members' battles.
export const frontEngagements = (record, country, until = Infinity, date = undefined) => {
  const member = fold(country);
  if (!member || !Array.isArray(record?.engagements) || !record.replay?.e || !Array.isArray(record.troops) || record.troops.length !== 2
    || !Array.isArray(record.sides) || !Array.isArray(record.sides[0]) || !Array.isArray(record.sides[1])
    || !record.sides.some((list) => list.some((name) => fold(name) === member))) return [];
  const elapsed = date === undefined ? record.replay.e : diffGameDays(record.replay.d, date);
  if (!Number.isFinite(elapsed) || elapsed < 1) return [];
  const rows = readEngagements(record.engagements, record);
  if (!rows?.length) return [];
  const cutoff = Math.min(elapsed, until === null || until === Infinity ? record.replay.e : Number.isFinite(until) ? until : 0);
  const result = [];
  let troops;
  rows.forEach(([day, side, lng, lat, regionId, place, km, flags, attack, defence], index) => {
    if (day > cutoff) return;
    const present = (force, s) => force[3].some((i) => fold(record.sides[s][i]) === member);
    const ours = present(attack, side) ? "attacker" : present(defence, 1 - side) ? "defender" : "";
    if (!ours) return;
    const date = addGameDays(record.replay.d, day);
    if (!date) return;
    troops ??= record.troops.map(decodeTroops);
    const attacker = forceView(attack, side, record, troops);
    const defender = forceView(defence, 1 - side, record, troops);
    if (!attacker || !defender) return;
    result.push({ id: [date, side, lng, lat, index].join("/"), day, date, lng, lat, regionId, place, attacker, defender,
      ours, km, advanced: km > 0, terrain: Boolean(flags & TERRAIN), works: Boolean(flags & WORKS),
      wall: Boolean(flags & WALL), flanked: Boolean(flags & FLANK) });
  });
  return result;
};
