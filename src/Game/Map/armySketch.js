/*! erafield | Army plan drawing. AGPL-3.0-or-later (see LICENSE). */
import { previewArmyPlan } from "../../runtime/fronts/armyPlans.js";
import { planningArea, snapFront, validateStroke } from "../../runtime/fronts/armyGeometry.js";
import { unwrapLng } from "../../runtime/fronts/frame.js";

// A slip off the border or across an inlet should not throw away the
// rest of a drag. Keep one continuous run of actual pointer samples. Never
// connect across a rejected leg, or turn a failed drag into a full-front click.
function usableRun(record,side,kind,way) {
  if (way.length < 3 || way.length > 10000) return null;
  const area = planningArea(record,side);
  let start=0, length=0, best=0, range=null, country="";
  for (let i=1;i<way.length;i++) {
    const pair = [way[i-1],way[i]];
    const result = kind==="front" ? snapFront(area,pair) : validateStroke(area,pair,kind==="fallback");
    if (!result || result.error) {
      start=i;
      length=0;
      continue;
    }
    const name = result.country || result.neighbor;
    if (name && country && name!==country) return null;
    if (name) country=name;
    const [x,y]=area.place.toCell(...pair[0]),[u,v]=area.place.toCell(...pair[1]);
    length+=Math.hypot(u-x,v-y)*area.place.kmAt((y+v)/2);
    if (length>best) {
      best=length;
      range=[start,i+1];
    }
  }
  return range && range[1]-range[0]<way.length ? way.slice(...range) : null;
}

// Keep the stroke geographic, including the first rejected stretch. A map
// move after release must not leave the warning pinned to its old pixel.
export function checkArmyStroke(record, side, country, tool, way) {
  // Legacy tools without a slot must pass the same ambiguity check as
  // any other order. Only an explicit selection can edit one of many.
  const {kind,command,slot,create,troops} = tool;
  const op = {op:"armyPlan",battlefield:record.name,kind,command,slot,way,
    ...(create ? {create:true,troops} : {})};
  const {plan,error,invalid} = previewArmyPlan(record,side,country,op);
  if (plan) return {plan,op,basis:record};
  if (invalid?.length && ["front","fallback","offensive","spearhead"].includes(tool.kind)) {
    const kept=usableRun(record,side,tool.kind,way);
    if (kept) {
      const clipped={...op,way:kept};
      // Recheck the exact order we would submit, including saved precision.
      const review=previewArmyPlan(record,side,country,clipped);
      if (review.plan) return {plan:review.plan,op:clipped,basis:record,trimmed:true};
    }
  }
  return {op,error,invalid:invalid?.length ? invalid : way,basis:record};
}

// Only successful validation puts down the tool. A preview is never an
// executable order and doesn't replace the standing plan in the record.
export function armyStrokeResult(stroke) {
  return stroke.plan
    ? {tool:"pan",planPreview:stroke,planFailure:null,planTool:null}
    : {planFailure:stroke,planPreview:null};
}

// A long curved front can wrap around half a country. The connector starts
// on the assigned line nearest the actual objective, independent of zoom.
export function attackConnector(front,path) {
  if (!front.length || !path.length) return [];
  const target=path[Math.floor(path.length/2)];
  const [lng,lat]=target, scale=Math.cos(lat*Math.PI/180);
  let best=Infinity, start=front[0];
  for (const point of front) {
    const distance=Math.hypot((unwrapLng(point[0],lng)-lng)*scale, point[1]-lat);
    if (distance<best) { best=distance; start=point; }
  }
  return [start,target];
}

// A review shadows only its own slot. Compute connectors and stable map
// labels once per change of orders, outside the camera repaint loop.
export function armyPlanLayers(plans, proposal) {
  const visible = proposal ? plans.filter(p => p.command !== proposal.command ||
    (p.slot ?? 0) !== (proposal.slot ?? 0)).concat(proposal) : plans;
  return visible.map(plan => {
    const {command,slot=0}=plan;
    const label=[command+1,slot+1].join(".");
    const connector=attackConnector(plan.way,plan.attack?.way ?? []);
    return {plan,connector,label,preview:plan===proposal};
  });
}

// Prefer a free point along the arrow. Coincident lines at low zoom
// still need separate labels, even if both targets project to one pixel.
export function armyBadgePosition(base,target,half,placed,counters=[]) {
  const free=(x,y)=>!placed.some(b=>Math.abs(y-b.y)<21 && Math.abs(x-b.x)<half+b.half+3)
    && !counters.some(b=>Math.abs(y-b.y)<12+b.height/2 && Math.abs(x-b.x)<half+b.width/2+3);
  if (target) {
    for (const fraction of [.65,.4,.8,.2]) {
      const x=base.x+(target.x-base.x)*fraction, y=base.y+(target.y-base.y)*fraction;
      if (free(x,y)) return {x,y,half};
    }
  }
  for (const dy of [0,-22,22,-44,44]) {
    if (free(base.x,base.y+dy)) return {x:base.x,y:base.y+dy,half};
  }
  return {x:base.x,y:base.y,half};
}

export function armyStrokePaths(stroke) {
  const path = stroke.plan?.attack?.way ?? stroke.plan?.way ?? stroke.op.way;
  const front = stroke.plan?.attack ? stroke.plan.way : [];
  const join = attackConnector(front,path);
  return {path,front,join,invalid:stroke.invalid ?? []};
}

export function projectArmyStroke(map,stroke) {
  const centre = map.getCenter().lng;
  const project = ([x,y]) => {
    const p = map.project([unwrapLng(x,centre),y]);
    return [p.x,p.y];
  };
  const {path,front,join,invalid} = armyStrokePaths(stroke);
  return {path:path.map(project),front:front.map(project),join:join.map(project),
    invalid:invalid.map(project),anchor:project(stroke.op.way.at(-1))};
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

// MapLibre updates the camera inside its own frame. Paint the SVG in the
// very same render as the counters, without a second React or RAF pass.
export function bindArmyTrace(map,stroke,cover,layers) {
  let dirty = true;
  const invalidate = () => { dirty = true; };
  const paint = () => {
    if (!dirty) return;
    dirty = false;
    const projected = projectArmyStroke(map,stroke);
    const {clientWidth,clientHeight} = map.getContainer();
    for (const key of ["front","join","path","invalid"]) {
      const node = layers[key], points = projected[key];
      if (!node || !points.length) continue;
      if (points.length === 1) {
        node.setAttribute("cx",points[0][0]);
        node.setAttribute("cy",points[0][1]);
      } else {
        const path = points.map(pair=>pair.join(",")).join(" ");
        for (const line of node.children) line.setAttribute("points",path);
      }
    }
    const first = projected.invalid[0];
    if (first && layers.marker) layers.marker.setAttribute("transform","translate("+first.join(",")+")");
    if (layers.tip) {
      const pos = armyTipPosition(projected.anchor,clientWidth,clientHeight,cover);
      for (const key of ["left","top","maxWidth"]) layers.tip.style[key] = pos[key]+"px";
    }
  };
  paint();
  map.on("move",invalidate);
  map.on("moveend",invalidate);
  map.on("resize",invalidate);
  map.on("render",paint);
  return () => {
    map.off("move",invalidate);
    map.off("moveend",invalidate);
    map.off("resize",invalidate);
    map.off("render",paint);
  };
}
