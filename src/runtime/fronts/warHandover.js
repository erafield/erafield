/*! erafield | Front command delegation. AGPL-3.0-or-later (see LICENSE). */
import { chosenOrdersOf, ownTroopsOf, releaseTroops } from "./command.js";

export const DELEGATED_MARK = "delegated";
const automatic = mode => mode === "generals" || mode === "hybrid";
const fold = name => typeof name === "string" ? name.trim().toLowerCase() : "";
const memberOf = (record, side, player) => (side === 0 || side === 1) && fold(player)
  && record?.sides?.[side]?.find(name => fold(name) === fold(player));

// Members can leave a coalition or change their place in it. Persist the
// owner, never the transient troop owner index. Missing data means manual.
export const readDelegation = (value, sides) => [0, 1].map(side => {
  const entries = Array.isArray(value?.[side]) ? value[side] : [];
  return (sides?.[side] ?? []).flatMap(by => {
    const row = entries.find(entry => entry?.by === by && automatic(entry.mode));
    return row ? [{ by, mode: row.mode, pending: row.pending === true }] : [];
  });
});

const policyOf = (record, side, by) =>
  readDelegation(record?.brief?.carry?.delegation, record?.sides)[side]?.find(entry => entry.by === by);

export const personalTroopsOf = (record, side, player) => {
  const by = memberOf(record, side, player);
  if (!by) return [];
  const personal = new Set();
  for (const order of chosenOrdersOf(record, side)) {
    if ((!order.mark || order.mark === "frontage") && (!order.by || fold(order.by) === fold(by))) {
      for (const index of order.troops) personal.add(index);
    }
  }
  const manual = record.brief?.carry?.manual?.[side];
  return ownTroopsOf(record, side, by).filter(index => manual?.[index] === true || personal.has(index));
};

export const delegationOf = (record, side, player) => {
  const by = memberOf(record, side, player);
  const policy = by && policyOf(record, side, by);
  if (!policy) return "manual";
  return policy.mode === "generals" && personalTroopsOf(record, side, by).length ? "hybrid" : policy.mode;
};

// A personal instruction on an automated front reserves those troops even
// after arrival or entrenchment. Legacy fronts retain their old behaviour.
export const reservePersonal = (record, side, player, troops) => {
  const by = memberOf(record, side, player);
  if (!by || !policyOf(record, side, by) || !troops.length) return record;
  const carry = record.brief.carry;
  const manual = [0, 1].map(s => Array.isArray(carry.manual?.[s]) ? carry.manual[s].slice() : []);
  for (const i of troops) manual[side][i] = true;
  return { ...record, brief: { ...record.brief, carry: { ...carry, manual } } };
};

export const setDelegation = (record, side, player, mode) => {
  const by = memberOf(record, side, player);
  if (!by || record.status !== "active" || record.home || (!automatic(mode) && mode !== "manual")) {
    return { error: "Choose a command mode on an active front." };
  }
  const personal = personalTroopsOf(record, side, by);
  const next = mode === "generals" && personal.length
    ? releaseTroops(record, { side, troops: personal, rejoin: true }) : record;
  const carry = { ...next.brief?.carry };
  const delegation = readDelegation(carry.delegation, next.sides);
  delegation[side] = delegation[side].filter(entry => entry.by !== by);
  if (automatic(mode)) delegation[side].push({ by, mode, pending: true });
  if (delegation.some(entries => entries.length)) carry.delegation = delegation;
  else delete carry.delegation;
  const updated = { ...next, brief: { ...next.brief, carry } };
  return { record: mode === "hybrid" ? reservePersonal(updated, side, by, personal) : updated };
};

export const reviewAfterRelease = (record, side, player) => {
  const carry = record.brief.carry;
  const delegation = readDelegation(carry.delegation, record.sides);
  const policy = delegation[side].find(entry => entry.by === memberOf(record, side, player));
  if (!policy) return record;
  policy.pending = true;
  return { ...record, brief: { ...record.brief, carry: { ...carry, delegation } } };
};
