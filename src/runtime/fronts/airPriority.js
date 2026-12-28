/*! erafield - standing air orders. AGPL-3.0-or-later (see LICENSE). */
import { warSideOf } from "../warRecord.js";
import { warSettingsOf } from "../warSettings.js";
import { airReachOf } from "./airStrikeOps.js";
import { AIR_PRIORITIES, normalizeAirCampaign } from "./airCampaign.js";
import { battlefieldSideOf, foldBattlefieldName } from "./record.js";

const fold = (s) => typeof s === "string" ? s.trim().toLowerCase() : "";
const priorities = new Set(AIR_PRIORITIES);

// Ownership and the spelling of both keys come from the live front. Never
// accept a caller's owner, an ambiguous front or a truce not yet painted.
export const applyAirPriority = (world, op, { player, date, enabled = true } = {}) => {
  const name = typeof op?.battlefield === "string" ? op.battlefield.trim() : "";
  if (op?.op !== "airpriority" || !priorities.has(op.priority) || !name || !fold(player))
    return { error: "Choose an air priority and a front." };
  if (!enabled || !warSettingsOf(world).mechanics.air || !(airReachOf(world, date).reach > 0))
    return { error: "Air operations are unavailable in this campaign." };
  const key = foldBattlefieldName(name);
  const fields = (world.battlefields ?? []).filter((b) => foldBattlefieldName(b.name) === key);
  const field = fields[0];
  if (fields.length !== 1 || field.status !== "active" || fold(field.name) !== fold(name))
    return { error: "Choose an active front." };
  const wars = (world.wars ?? []).filter((war) => war.id === field.warId);
  const side = battlefieldSideOf(field, player);
  if (wars.length !== 1 || wars[0].status !== "active" || side < 0 || !warSideOf(wars[0], player))
    return { error: "Only a participant in an active war can direct its aircraft." };
  const owner = field.sides[side].find((c) => fold(c) === fold(player));
  if (!owner) return { error: "The commander has changed. Reopen this front." };
  const state = normalizeAirCampaign(world.airCampaign);
  const kept = state.priorities.filter((p) => fold(p.owner) !== fold(owner) || foldBattlefieldName(p.battlefield) !== key);
  const prior = state.priorities.find(p => fold(p.owner) === fold(owner) && foldBattlefieldName(p.battlefield) === key);
  const order = { owner, battlefield: field.name, priority: op.priority };
  for (const key of ["drones", "missiles"]) {
    if (op[key] !== undefined && typeof op[key] !== "boolean") return { error: "Choose an air priority and a front." };
    if ((op[key] ?? prior?.[key]) === false) order[key] = false;
  }
  if (op.priority !== "auto" || order.drones === false || order.missiles === false) kept.push(order);
  const airCampaign = normalizeAirCampaign({ ...state, priorities: kept });
  if (airCampaign.priorities.length !== kept.length) return { error: "No further air priorities fit in this campaign." };
  return { world: { ...world, airCampaign } };
};
