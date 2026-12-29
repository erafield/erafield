// Shared by the mouse sheet and the native touch map. Indices always come
// from this battlefield's live roster, never the counter label or its size.
export const directHand = (tool) => tool === "select" || tool === "pan";

export const canDraftRoute = (room) => room.open && directHand(room.tool) && room.canPlanRoutes
  && room.reviewDay == null && !room.planPreview && !room.commandsLocked && !room.issuingRoutes
  && room.selected.length > 0 && Boolean(room.routeBinding);

// Hit rectangles follow paint order. Even a hostile or allied counter
// occupies its visible space and prevents a click reaching troops beneath.
export const counterHit = (hits, [x, y], padding = 3) => {
  let nearest = null;
  let gap = Infinity;
  for (let i = hits.length - 1; i >= 0; --i) {
    const hit = hits[i];
    const dx = Math.max(0, Math.abs(x - hit.x) - hit.width / 2);
    const dy = Math.max(0, Math.abs(y - hit.y) - hit.height / 2);
    const distance = dx * dx + dy * dy;
    if (distance === 0) return hit;
    if (distance <= padding * padding && distance < gap) {
      nearest = hit;
      gap = distance;
    }
  }
  return nearest;
};

export const ownIndices = (hit, side, own) => hit?.own && hit.side === side
  ? hit.indices.filter((id) => own.has(id)) : [];

export const selectionAfter = (previous, picked, add, box = false) => {
  const result = new Set(add ? previous : []);
  // Shift on a partial stack fills it. Another Shift-click removes the stack.
  const remove = add && !box && picked.every((id) => result.has(id));
  for (const id of picked) {
    if (remove) result.delete(id);
    else result.add(id);
  }
  return [...result].sort((a, b) => a - b);
};

// Retain the presentation fields of the latest owned counter, without
// keeping references to mutable paint geometry or another country's roster.
export const counterSelection = (hit, side, own) => {
  const picked = ownIndices(hit, side, own);
  const stack = picked.length > 1 ? hit.members.filter((member) => own.has(member.index))
    .map(({ index, label, strength, kind }) => ({ index, label, strength, kind })) : [];
  return { picked, stack };
};

export const cycleMember = (picked, selected) => {
  if (picked.length < 2) return picked;
  const previous = selected.length === 1 ? picked.indexOf(selected[0]) : -1;
  return [picked[(previous + 1) % picked.length]];
};

export const editingText = (target) => target?.isContentEditable
  || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT"
  || (target?.tagName === "INPUT" && target.type !== "range");

// A pointer released in another campaign, turn or selection must never
// issue an order, even when both sets of troops have the same indices.
export const currentDrag = (room, held, name) => room.open && room.battlefield === name
  && room.reviewDay == null && !room.commandsLocked && !room.issuingRoutes
  && room.routeBinding === held.binding && room.selected === held.selection && room.tool === held.tool;
