// Private offline sector driver. No network, campaign handler or extra clock.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { applyForcesOp } from "../../src/runtime/forces/ops.js";
import { contactPin, groupOpening } from "./landContact.js";
import { sectorView } from "./landCommand.js";
import { planLandTurn } from "./landTurn.js";

// Same synthetic army as 010, independently initialized for each exercise.
export function roomOpening(sample) {
  const opening = groupOpening(sample);
  const forces = normalizeForces(opening.forces);
  for (const f of forces.formations) if (["f1","f2","f3"].includes(f.id)) f.kind = "armor";
  const reserve = applyForcesOp(forces, { op:"army", name:"Reserve", units:["f4"] }, {player:sample.viewer});
  if (!reserve.army) throw Error("Reserve missing");
  opening.forces = JSON.parse(JSON.stringify(reserve.forces));
  opening.sector = { armyId:sample.army.id, viewer:sample.viewer, visible:opening.regions.map(r=>r.id) };
  return opening;
}

const keys = (v, names) => v && typeof v === "object" && same(Object.keys(v).sort(),names.split(" ").sort());
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
function validLine(a) {
  return Array.isArray(a.stroke) && a.stroke.length >= 2 && a.stroke.length <= 301 && a.stroke.every(point)
    && Array.isArray(a.refs) && a.refs.length <= 400 && a.refs.every(r=>typeof r==="string" && r.length<=160)
    && Array.isArray(a.goal) && a.goal.length === 2 && a.goal.every(point);
}
function offered(a) {
  if (!a || !Number.isSafeInteger(a.revision)) return false;
  switch (a.kind) {
    case "direct": return keys(a,"kind revision unit destination") && point(a.destination);
    case "take": return keys(a,"kind revision planId unit destination") && point(a.destination);
    case "delegate": return keys(a,"kind revision stroke refs goal") && validLine(a);
    case "revise": return keys(a,"kind revision planId stroke refs goal") && validLine(a);
    case "return": return keys(a,"kind revision planId unit") ||
      (keys(a,"kind revision planId unit redraw") && keys(a.redraw,"stroke refs goal") && validLine(a.redraw));
    default: return false;
  }
}

// The driver alone supplies the session, turn, sender and correspondence.
// Each arm is single-use, even on refusal. A lost acknowledgement requires
// a new read. No command is automatically repeated on a newer position.
export function landRoom(store, morning = () => ({})) {
  const { session, current, advance, publish, undo, read } = store;
  const scope = randomUUID(), used = new Set();
  let active;
  function arm() {
    active = null;
    const s = current(), pin = contactPin(s), frame = sectorView(s,session);
    const viewToken = randomUUID();
    active = { pin, viewToken, frame };
    return { scope, viewToken, frame:structuredClone(frame), date:pin.date, depth:read("snapshots").length };
  }
  function submit(e) {
    const {viewToken,requestId,action} = e ?? {};
    const echo = { scope:e?.scope, viewToken, requestId };
    const refuse = () => ({...echo,status:"rejected"});
    if (!active || scope!==e?.scope || active.viewToken!==viewToken) return refuse();
    const bound = active;
    active = null;
    if (!keys(e,"scope viewToken requestId action") || typeof requestId!=="string" ||
      !/^[A-Za-z0-9._:-]{1,80}$/.test(requestId) || used.has(requestId)) return refuse();
    used.add(requestId);
    const s = current();
    if (!same(bound.pin,contactPin(s)) || !same(bound.frame,sectorView(s,session))
      || bound.frame.revision!==action?.revision) return refuse();
    const control = keys(action,"kind revision") && ["continue","undo"].includes(action.kind);
    if (!control && !offered(action)) return refuse();
    if (action.kind==="undo") {
      if (!read("snapshots").length) return refuse();
      undo(0);
    } else {
      let payload;
      try {
        payload = planLandTurn(s,advance(s,1),session,morning,null,null,null,action);
      } catch (error) {
        if (/^(Sector:|Gesture:|Land (?:plan|stroke|proof):)/.test(error.message)) return refuse();
        throw error;
      }
      // Storage failures are uncertain. Reopen the journal, never claim a refusal.
      publish(payload);
    }
    const next = arm();
    return { ...echo,status:"applied",nextViewToken:next.viewToken,frame:next.frame,date:next.date,depth:next.depth };
  }
  return { arm, submit, close(){active=null} };
}
