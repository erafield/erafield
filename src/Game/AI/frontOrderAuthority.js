/*! erafield - human authority for generated battlefield orders. AGPL-3.0-or-later. */
import { createOrderAuthority, createWorldActorResolver } from "./nativeWorldIntegrity.js";
import { isStrikeOrder, isTransportOrder } from "./nativeFrontLedger.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { foldBattlefieldName } from "../../runtime/fronts/record.js";

const rows = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? "").trim();
const fold = value => text(value).toLowerCase();
const defensive = new Set(["hold", "dig in", "withdraw", "fall back", "reinforce"]);

// A border or a known battlefield identifies the opposing side. A convoy
// can land elsewhere, so only its destination counts. A city or place on
// its own cannot establish its holder here. Never infer one from prose.
// [] = unresolved. null = ordinary posture at home without a foreign target.
function targets(order, world, same) {
  const objective = /^country\s*:\s*(.+)$/i.exec(text(order.objective))?.[1];
  if (isTransportOrder(order.order)) return objective ? [objective] : [];
  const field = text(order.battlefield);
  const border = /^border\s*:\s*(.+?)\s*\/\s*(.+)$/i.exec(field);
  const home = /^home\s*:\s*(.+)$/i.exec(field);
  const sidesOf = sides => {
    const mine = sides.findIndex(side => rows(side).some(p => same(order.side,p)));
    if (mine < 0 || !rows(sides[1 - mine]).length) return [];
    const others = sides[1 - mine];
    if (objective && !others.some(p => same(objective,p))) return [];
    return others;
  };
  if (border) return sidesOf([[border[1]],[border[2]]]);
  if (home) {
    if (!same(home[1],order.side) || !defensive.has(order.order)) return [];
    return objective ? [objective] : null;
  }
  const name = foldBattlefieldName(field);
  const open = rows(world.battlefields).filter(b => b.status !== "closed");
  const matches = open.filter(b => foldBattlefieldName(b.name) === name);
  if (matches.length) return matches.length === 1 ? sidesOf(rows(matches[0].sides)) : [];
  const wars = rows(world.wars).filter(w => w.status === "active" && fold(w.id) === name);
  if (wars.length) return wars.length === 1 ? sidesOf([wars[0].sideA,wars[0].sideB]) : [];
  return objective ? [objective] : [];
}

// A scheduled frontOrders line must cite a surviving event and the human's
// current order. The order_troops function is called before events exist.
// Require one matching current order then, and recheck its ID when applied.
export function authorizeFrontOrders(orders, { game = {}, world = {}, actions = [], events = [], given = false } = {}) {
  const kept = [], dropped = [];
  if (!rows(orders).length) return { kept, dropped };
  const humans = humanCountriesOf(game);
  const resolver = createWorldActorResolver(world, game.country, { humans: humans.slice(1) });
  const allowed = createOrderAuthority({ game, world, actions, events });
  const byId = new Map();
  for (const event of rows(events)) {
    const id = text(event?.id);
    if (id) byId.set(id, byId.has(id) ? null : event);
  }
  for (const order of orders) {
    if (!order || typeof order !== "object") continue;
    const human = humans.some(name => resolver.equivalent(name,order.side));
    if (!given && (!human || !order.order || isStrikeOrder(order.order))) {
      kept.push(order);
      continue;
    }
    const parties = targets(order,world,resolver.equivalent);
    if (human && given && order.order && !isTransportOrder(order.order) && !isStrikeOrder(order.order)) {
      const matches = rows(actions).filter(a => a?.id && (!order.actionId || order.actionId === a.id)
        && allowed(order.side,{ impacts:{ actionIds:[a.id] } },parties));
      if (matches.length === 1) {
        kept.push({ ...order, actionId:matches[0].id });
        continue;
      }
    } else if (human && !given) {
      const ids = rows(order.eventIds).filter(id => byId.get(id) && allowed(order.side,byId.get(id),parties));
      if (ids.length) {
        kept.push({ ...order, eventIds:ids, eventIndexes:[] });
        continue;
      }
      if (order.result) kept.push({ ...order, order:"", effort:"" });
    }
    dropped.push({ order, player:true, reason:"No matching current player order for this front and its counterparties" });
  }
  return { kept, dropped };
}
