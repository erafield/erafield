import { DELEGATED_MARK } from "../../runtime/fronts/warHandover.js";
import { commandTitle, generalMark } from "../../runtime/fronts/command.js";

// Commands name armies. A formation follows a general only while it serves
// that general's current order, and a personal takeover can outlast its order.
export const summarizeWarRoomControl = ({ selected, ownTroops, manual, orders, generals, player }) => {
  const personalOwner = String(player ?? "").trim().toLowerCase();
  const owned = new Set(ownTroops);
  const serving = new Map(orders.flatMap((order) => order.troops.map((index) => [index, order])));
  const roster = new Map(generals.flatMap((general) => general.troops.map((index) => [index, general])));
  const commanded = new Map();
  let personal = 0;
  let other = 0;
  let standing = 0;

  for (const index of new Set(selected)) {
    if (!owned.has(index)) continue;
    const order = serving.get(index);
    const owner = String(order?.by ?? "").trim().toLowerCase();
    const general = roster.get(index);
    if (manual?.[index] === true || (order && (!order.mark || order.mark === "frontage") && (!owner || owner === personalOwner))) {
      personal++;
    } else if (general && (order?.mark === generalMark(general.command) || order?.mark?.startsWith("army:"+general.command+":") || order?.mark === DELEGATED_MARK) && owner && owner === personalOwner) {
      const current = commanded.get(general.command);
      if (current) current.count++;
      else commanded.set(general.command, { command: general.command, name: general.army || general.name || commandTitle(general.command), count: 1 });
    } else if (order) {
      other++;
    } else {
      standing++;
    }
  }
  return { personal, commanded: [...commanded.values()], other, standing };
};

// The front pool is shared by this side. A masked opponent's numeric zero
// is not a report of depleted reserves. A ceasefire can also leave a
// frozen front with an older briefing.
export const frontReserveWarning = (record, side, player) => {
  if (record?.status !== "active" || (side !== 0 && side !== 1)) return null;
  const member = String(player ?? "").trim().toLowerCase();
  if (!member || !record.sides?.[side]?.some((name) => String(name).trim().toLowerCase() === member)) return null;
  const report = record.brief?.strength?.[side];
  if (!(report?.n > 0)) return null;
  return report.reserves === "thin" || report.reserves === "none" ? report.reserves : null;
};

// The handover panel uses the engine's personal formation IDs. A general's
// standing orders and an ally's troops must never join a selective release.
export function warCommandState({ mode, ownTroops, personal, selected }) {
  const personalIds = new Set(personal);
  const picked = new Set(selected);
  const own = [...new Set(ownTroops)];
  const direct = own.filter(id => personalIds.has(id));
  return {
    mode: mode === "generals" && direct.length ? "hybrid" : mode,
    total: own.length,
    direct,
    returning: direct.filter(id => picked.has(id)),
  };
}

// Confirm exactly the handover the player saw. Replacing the same formation
// indices on a different turn, roster or selection invalidates the question.
export function warCommandAction(state, target) {
  if (!state.total || state.mode === target) return null;
  if (target === "release") {
    return state.mode === "hybrid" && state.returning.length
      ? { target, troops: state.returning } : null;
  }
  if (!["manual", "hybrid", "generals"].includes(target)) return null;
  return { target, troops: target === "generals" ? state.direct : [] };
}
