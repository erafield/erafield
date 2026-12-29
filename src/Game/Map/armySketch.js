/*! erafield | Army plan drawing. AGPL-3.0-or-later (see LICENSE). */
import { previewArmyPlan } from "../../runtime/fronts/armyPlans.js";
import { unwrapLng } from "../../runtime/fronts/frame.js";

// Keep the stroke geographic, including the first rejected stretch. A map
// move after release must not leave the warning pinned to its old pixel.
export function checkArmyStroke(record, side, country, tool, way) {
  const op = {op:"armyPlan",battlefield:record.name,kind:tool.kind,command:tool.command,way};
  const {plan,error,invalid} = previewArmyPlan(record,side,country,op);
  if (plan) return {plan,op,basis:record};
  return {op,error,invalid:invalid?.length ? invalid : way,basis:record};
}

// Only successful validation puts down the tool. A preview is never an
// executable order and doesn't replace the standing plan in the record.
export function armyStrokeResult(stroke) {
  return stroke.plan
    ? {tool:"pan",planPreview:stroke,planFailure:null,planTool:null}
    : {planFailure:stroke,planPreview:null};
}

export function projectArmyStroke(map,stroke) {
  const centre = map.getCenter().lng;
  const project = ([x,y]) => {
    const p = map.project([unwrapLng(x,centre),y]);
    return [p.x,p.y];
  };
  const path = (stroke.plan?.attack?.way ?? stroke.plan?.way ?? stroke.op.way).map(project);
  const front = stroke.plan?.attack ? stroke.plan.way.map(project) : [];
  return {path,front,invalid:stroke.invalid?.map(project) ?? [],anchor:project(stroke.op.way.at(-1))};
}

// The drawer covers the right edge, while the tool dock covers the bottom.
// Flip the tip to the free side of the cursor before clamping narrow views.
export function armyTipPosition([x,y], width, height, cover) {
  const right = Math.max(100,width - cover - 12);
  const maxWidth = Math.min(280, right - 12);
  const left = x + maxWidth + 18 > right ? x-maxWidth-18 : x+18;
  return { maxWidth, left:Math.max(12,Math.min(right-maxWidth,left)),
    top:Math.max(84,Math.min(y<185 ? y+22 : y-85,height-215)) };
}
