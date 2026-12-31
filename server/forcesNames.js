// Canonical Forces owner rekey, shared by the packaged server and client.
// Operates on both compact formation rows and hydrated records without
// normalizing, minting IDs, rewriting prose or recalculating the battlefield.
import { sameName } from "./nameKey.js";

// These are the existing save codec bounds, shared with the normalizer
// so a rename cannot publish data that the next read would discard.
export const FORCES_SHARE_SCALE = 10000;
export const FORCES_SPOTS_MOST = 4;
export const FEINTS_PER_OWNER_MOST = 6;
export const FORCES_RETURNED_SCALE = 100;

export const FORCES_COUNCIL_TALK = "council";
export const FORCES_COUNCIL_PREFIX = FORCES_COUNCIL_TALK + ":";
export const forceCouncilTalkKey = player => typeof player === "string" && player.trim() && player.length <= 200
  ? FORCES_COUNCIL_PREFIX + player : "";

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const rows = (value, map) => Array.isArray(value) ? value.map(map) : value;
const entries = (value, map) => record(value) ? Object.fromEntries(Object.entries(value).map(map)) : value;

// Conversation identity changes with the canonical polity, never by merging two histories.
export const renameForcesCouncilTalk = (talks, from, to) => {
  if (!record(talks)) return talks;
  const oldKey = forceCouncilTalkKey(from), nextKey = forceCouncilTalkKey(to);
  if (!oldKey || !Object.hasOwn(talks, oldKey) || oldKey === nextKey) return talks;
  if (!nextKey || Object.hasOwn(talks, nextKey)) throw new Error("Cannot safely rekey the military council conversation.");
  return Object.fromEntries(Object.entries(talks).map(([key, lines]) => [key === oldKey ? nextKey : key, lines]));
};

export const renameForcesOwners = (forces, from, to) => {
  if (!record(forces) || !sameName(from, from) || !sameName(to, to)) return forces;
  const is = value => sameName(value, from);
  const name = value => is(value) ? to : value;
  const names = value => {
    if (!Array.isArray(value) || !value.some(is)) return value;
    // The new canonical name wins over another spelling of that same name,
    // otherwise a saved lower-case muster marker could shadow it on reopen.
    return [...new Set(value.map(entry => is(entry) || sameName(entry, to) ? to : entry))];
  };
  const swap = (row, field) => record(row) && is(row[field]) ? { ...row, [field]: to } : row;
  const owned = row => swap(row, "owner");
  const targeted = row => swap(owned(row), "target");
  const order = row => {
    const next = targeted(row);
    return record(next) && Array.isArray(next.against)
      ? { ...next, against: names(next.against) } : next;
  };
  // FORMATION_ROW in forces/state.js: [id, owner, ...]. Never expand rows
  // on the server: a large campaign uses this compact wire format.
  const formation = row => Array.isArray(row)
    ? is(row[1]) ? [row[0], to, ...row.slice(2)] : row
    : owned(row);
  const band = row => {
    if (!Array.isArray(row)) return row;
    const next = is(row[0]) ? [to, ...row.slice(1)] : row;
    return next[1] === "fill" && Array.isArray(next[3])
      ? [...next.slice(0, 3), names(next[3]), ...next.slice(4)] : next;
  };
  // Ground fractions and sample points must be conserved when two spellings
  // of the same owner coalesce, just as in the original Forces rekey.
  const split = (value, combine) => {
    if (!record(value)) return value;
    const out = new Map();
    for (const [owner, amount] of Object.entries(value)) {
      const key = name(owner);
      out.set(key, out.has(key) ? combine(out.get(key), amount) : amount);
    }
    return Object.fromEntries(out);
  };
  const shares = (a, b) => {
    const total = Math.round((a + b) * FORCES_SHARE_SCALE) / FORCES_SHARE_SCALE;
    if (!Number.isFinite(a) || !Number.isFinite(b) || !(total > 0) || total > 1) {
      throw new Error("Cannot rename conflicting Forces ground shares.");
    }
    return total;
  };
  const spots = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length + b.length > FORCES_SPOTS_MOST) {
      throw new Error("Cannot rename conflicting Forces ground sample points.");
    }
    return [...a, ...b];
  };
  // Each country may have dated waves for the same troop type. Only a
  // collision of the codec identity (type and date) is ambiguous.
  const cleanField = (value, most) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
  const callups = rows(forces.callups, owned);
  if (Array.isArray(forces.callups) && forces.callups.some(row => is(row?.owner))) {
    const types = new Set();
    for (const row of callups) {
      if (!sameName(row?.owner, to)) continue;
      const type = JSON.stringify([cleanField(row.unitType, 60), cleanField(row.since, 40)]);
      if (types.has(type)) throw new Error("Cannot rename conflicting Forces call-ups.");
      types.add(type);
    }
  }
  const feints = rows(forces.feints, owned);
  if (Array.isArray(forces.feints) && forces.feints.some(row => is(row?.owner))
    && feints.filter(row => sameName(row?.owner, to)).length > FEINTS_PER_OWNER_MOST) {
    throw new Error("Cannot rename conflicting Forces diversions.");
  }
  // Postures supersede legacy stances in the current codec. Two competing
  // explicit postures/withdrawals must not be resolved by array ordering.
  const standing = (value, keyOf, label) => {
    const changed = rows(value, owned);
    if (!Array.isArray(value) || !value.some(row => is(row?.owner))) return changed;
    const keys = new Set();
    for (const row of changed) {
      if (!sameName(row?.owner, to)) continue;
      const key = keyOf(row);
      if (keys.has(key)) throw new Error("Cannot rename conflicting Forces " + label + ".");
      keys.add(key);
    }
    return changed;
  };
  const returned = value => {
    if (!Array.isArray(value) || !value.some(row => is(row?.owner))) return value;
    // This field is a sum of strengths, not a set of independently minted IDs.
    // Use the codec's precision so the men sent home survive reopening.
    let combined = null;
    const result = [];
    for (const row of value) {
      if (!is(row?.owner) && !sameName(row?.owner, to)) {
        result.push(row);
        continue;
      }
      if (!Number.isFinite(row.strength) || row.strength <= 0) throw new Error("Cannot rename invalid Forces returned strength.");
      if (combined === null) {
        combined = {...row, owner: to};
        result.push(combined);
      } else {
        combined.strength = Math.round((combined.strength + row.strength) * FORCES_RETURNED_SCALE) / FORCES_RETURNED_SCALE;
        if (!Number.isFinite(combined.strength)) throw new Error("Cannot rename invalid Forces returned strength.");
      }
    }
    return result;
  };
  const stance = (a, b) => {
    if (a !== b) throw new Error("Cannot rename conflicting Forces stances.");
    return a;
  };
  const era = value => Array.isArray(value)
    ? [value[0], name(value[1]), rows(value[2], pair => Array.isArray(pair)
      ? [pair[0], band(pair[1]), ...pair.slice(2)] : pair), ...value.slice(3)] : value;
  const next = { ...forces };
  const put = (key, value) => {
    if (Object.hasOwn(forces, key)) next[key] = value;
  };
  put("formations", rows(forces.formations, formation));
  put("armies", rows(forces.armies, owned));
  put("orders", rows(forces.orders, order));
  put("callups", callups);
  put("parts", rows(forces.parts, row => {
    const next = owned(row);
    return record(next) && record(next.order) && is(next.order.target)
      ? { ...next, order: swap(next.order, "target") } : next;
  }));
  // Staff fingerprints are sorted comparison keys, not independent rosters.
  // Keep the cadence, mobilization and other memory; rekey exact tokens only.
  const staffKey = value => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const oldStaffKey = staffKey(from), newStaffKey = staffKey(to);
  const staffFingerprint = value => {
    if (typeof value !== "string" || oldStaffKey === newStaffKey
      || oldStaffKey.includes("|") || newStaffKey.includes("|")) return value;
    const tokens = value.split("|");
    if (!tokens.includes(oldStaffKey)) return value;
    const next = [...new Set(tokens.map(token => token === oldStaffKey ? newStaffKey : token))].sort().join("|");
    // A changed fingerprint beyond the codec limit must be recomputed by staff.
    return next.length <= 2000 ? next : "";
  };
  put("staffs", rows(standing(forces.staffs, () => "", "staffs"), row => {
    if (!record(row)) return row;
    const next = { ...row };
    for (const field of ["foes", "struck"]) {
      if (Object.hasOwn(row, field)) next[field] = staffFingerprint(row[field]);
    }
    return next;
  }));
  put("claims", entries(forces.claims, ([region, bands]) => [region, rows(bands, band)]));
  put("gone", entries(forces.gone, ([region, eras]) => [region, rows(eras, era)]));
  put("bases", entries(forces.bases, ([region, owner]) => [region, name(owner)]));
  put("shares", entries(forces.shares, ([region, value]) => [region, split(value, shares)]));
  put("spots", entries(forces.spots, ([region, value]) => [region, split(value, spots)]));
  put("mustered", names(forces.mustered));
  put("guessed", names(forces.guessed));
  put("filled", rows(forces.filled, row => swap(swap(row, "from"), "to")));
  put("stances", split(forces.stances, stance));
  put("postures", standing(forces.postures, () => "", "postures"));
  put("holdOff", standing(forces.holdOff, row => row.regionId, "withdrawals"));
  put("returned", returned(forces.returned));
  put("feints", feints);
  put("known", rows(forces.known, targeted));
  // Naval forces are hydrated records on disk as well. Fleet and cargo ids
  // are stable references; only the polity identity and its target change.
  put("fleets", rows(forces.fleets, row => {
    const next = owned(row);
    return record(next) && record(next.order) && is(next.order.against)
      ? { ...next, order: swap(next.order, "against") } : next;
  }));
  put("navies", names(forces.navies));
  put("yards", rows(forces.yards, owned));
  const ownerRow = row => Array.isArray(row) && is(row[0]) ? [to, ...row.slice(1)] : row;
  put("skies", rows(forces.skies, ownerRow));
  // Last-run map/replay records still refer to canonical countries, not
  // immutable event prose. Keep battle ids, loss figures, display names and
  // positions exactly; rekey only their structured polity references.
  if (record(forces.seas)) {
    const seas = { ...forces.seas };
    if (Object.hasOwn(seas, "command")) seas.command = rows(seas.command, ownerRow);
    if (Object.hasOwn(seas, "blockades")) {
      seas.blockades = rows(seas.blockades, row => {
        if (!record(row)) return row;
        const next = swap(row, "country");
        return Array.isArray(next.by) ? { ...next, by: names(next.by) } : next;
      });
      if (Array.isArray(forces.seas.blockades) && forces.seas.blockades.some(row => is(row?.country))
        && seas.blockades.filter(row => sameName(row?.country, to)).length > 1) {
        throw new Error("Cannot rename conflicting Forces blockades.");
      }
    }
    if (Object.hasOwn(seas, "battles")) seas.battles = rows(seas.battles, battle => {
      if (!record(battle)) return battle;
      const next = { ...battle };
      if (Array.isArray(next.sides)) next.sides = rows(next.sides, names);
      if (Array.isArray(next.fleets)) next.fleets = rows(next.fleets, side => rows(side, owned));
      return next;
    });
    put("seas", seas);
  }
  // Hydrated Forces has a non-enumerable codec that serializes this object
  // through its own formation rows. Keep it when called in the renderer;
  // plain disk JSON has no such property.
  const codec = Object.getOwnPropertyDescriptor(forces, "toJSON");
  if (typeof codec?.value === "function" && !codec.enumerable) Object.defineProperty(next, "toJSON", codec);
  return next;
};
