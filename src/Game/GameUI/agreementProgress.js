/*! erafield | Bilateral commitments, from saved orders only. AGPL-3.0-or-later. */
import { diffGameDays } from "../../runtime/gameDates.js";
import { defenceRights } from "../../runtime/defenceAgreements.js";
const same = (a,b) => !!a && String(a).trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

// Several documents can authorize the same post. There is one contingent
// per country, host, duty and conflict. Never total treaty ceilings.
export function deploymentProgress(world, agreement, date, kind) {
  const [sender,host] = agreement.parties;
  const grant = agreement.effects.defence;
  const volunteer = kind === "volunteers";
  const rights = defenceRights(world,sender,host,date);
  const ceiling = volunteer ? (rights.warId === grant.warId ? rights.volunteers : 0) : rights.divisions;
  const units = [];
  for (const unit of world.units ?? []) {
    const post = unit.frontService?.post;
    if (!same(unit.ownerCode,sender) || !same(post?.host,host) || post.kind !== kind ||
      (volunteer && post.warId !== grant.warId) || unit.status === "defeated" || unit.strength <= 0) continue;
    const ready = unit.frontService.readyOn;
    const training = ready && diffGameDays(date,ready) > 0;
    const state = post.withdraw ? "Withdrawing" : training ? "Training" : post.arrive ? "In transit"
      : unit.committedTo || !volunteer ? "Deployed" : "In host country";
    units.push({id:unit.id,name:unit.name,state,ready:training ? ready : "",arrival:post.arrive});
  }
  const assigned = units.filter(u=>u.state !== "Withdrawing").length;
  return {units,assigned,ceiling,deployed:units.filter(u=>u.state === "Deployed").length,
    waiting:!assigned && date === agreement.startedDate};
}

// Resolve stable region ids first. A name on its own must be unambiguous.
// Suppress incomplete previews instead of displaying only part of a deal.
export function territoryShapes(features, regions) {
  const byId = new Map(), byName = new Map();
  for (const f of features ?? []) {
    const p = f.properties ?? {};
    const id = String(p.id ?? p.GID_1 ?? p.gid_1 ?? p.HASC_1 ?? f.id ?? "").trim();
    const name = String(p.name ?? p.NAME_1 ?? p.name_1 ?? "").trim().toLowerCase();
    if (id) byId.set(id, byId.has(id) ? null : f);
    if (name) byName.set(name, byName.has(name) ? null : f);
  }
  const parts = [];
  let west=Infinity, east=-Infinity, south=Infinity, north=-Infinity, origin;
  for (const region of new Set(regions)) {
    const shape = (byId.has(region) ? byId.get(region) : byName.get(region.toLowerCase()))?.geometry;
    if (!shape || !["Polygon","MultiPolygon"].includes(shape.type)) return null;
    const polygons = shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates;
    for (const polygon of polygons) {
      parts.push(polygon.map(ring=>ring.map(([lon,lat])=>{
        origin ??= lon;
        const x = lon - 360 * Math.round((lon-origin)/360);
        west=Math.min(west,x); east=Math.max(east,x); south=Math.min(south,lat); north=Math.max(north,lat);
        return [x,lat];
      })));
    }
  }
  if (!(east>west && north>south)) return null;
  const aspect = Math.max(.05,Math.cos((south+north)*Math.PI/360));
  const scale = Math.min(290/((east-west)*aspect),122/(north-south));
  return parts.map(rings=>rings.map(ring=>"M"+ring.map(([x,y])=>
    (160+(x-(west+east)/2)*scale*aspect).toFixed(2)+","+(70-(y-(south+north)/2)*scale).toFixed(2)).join("L")+"Z").join(""));
}
