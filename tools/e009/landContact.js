// E009 QA only. Fictional testMap cells, no historical geography or live orders.
import { worldOf } from "../../src/runtime/forces/testKit.js";
import { normalizeForces } from "../../src/runtime/forces/state.js";
import { addGameDays } from "../../src/runtime/gameDates.js";
import { battlefieldContext } from "../../src/runtime/warDiplomacy/battlefield.js";
import { idleSituation } from "../../src/runtime/warDiplomacy/idleSituation.js";
import { recipientInput } from "../../src/runtime/warDiplomacy/recipientInput.js";
import { runtimeAssetEtag } from "../../server/runtimeAssetEtags.js";
import { CANONICAL_TURN_ASSETS } from "../../server/canonicalTurnSourceIfMatch.js";

export function contactOpening(sample) {
  return makeOpening(sample, false);
}

// Separate exercise and history. Reserve IDs precede all enemy IDs.
export function groupOpening(sample) {
  return makeOpening(sample, true);
}

function makeOpening(sample, group) {
  const { viewer, army, region, war, campaignId, formations, date } = sample;
  const enemy = region.sovereign;
  const w = worldOf({ layout: Array(7).fill("AAAAABBBBBBBB"), step: 0.15,
    legend: { A: viewer, B: enemy }, wars: [war] });
  const a = w.stand(viewer, 2, 2, { mode: "conquer", name: formations[0].name });
  const b = w.stand(viewer, 4, 2, { mode: "conquer", name: formations[1].name });
  const reserves = group ? [1, 5].map(row => {
    const unit = w.stand(viewer, row, 0, { mode: "conquer", name: "Reserve " + row });
    return { unit, row };
  }) : [];
  w.stand(enemy, 2, 6, { mode: "defend" });
  const guard = w.stand(enemy, 1, 8, { mode: "conquer" });
  w.order({ owner: enemy, units: [guard.id], kind: "take", regions: [w.id(2, 2)] });
  for (const [t, r] of [[a, 2], [b, 4]]) {
    w.order({ owner: viewer, units: [t.id], kind: "move", to: w.place(r, 3) });
  }
  if (group) {
    w.stand(enemy, 5, 9, { mode: "defend" });
    for (const { unit, row } of reserves) {
      w.order({ owner: viewer, units: [unit.id], kind: "move", to: w.place(row, 1) });
    }
  }
  w.forces.armies = [army];
  for (const f of w.forces.formations) if (f.owner === viewer) f.army = army.id;
  for (const o of w.forces.orders) o.issued = date;
  const city = w.id(4, 5);
  const regions = w.map.regions.map(r => r.id === city ? { ...r, id: region.id, name: region.label } : r);
  const control = Object.fromEntries([...w.map.owners].map(([id, owner]) => [id === city ? region.id : id, owner]));
  return JSON.parse(JSON.stringify({ campaignId, start: date, seed: group ? "E009-group" : "E009-contact", era: 2, regions, control,
    sovereignty: { ...control }, manpower: { [viewer]: 100000, [enemy]: 100000 }, forces: w.forces, wars: [war] }));
}

// Owner-only read boundary. The source tag and full position never go to
// either the page or the recipient. Undo can restore an older receipt at a
// new canonical revision. A grant for that old view must not follow it.
function check(ok) {
  if (!ok) throw new Error("Unverified contact view");
}
export function contactPin(state) {
  const { game, world } = state;
  const { landProof, ...surface } = world;
  const { positionTag, ...position } = landProof;
  const { opening, receipts } = position;
  const latest = receipts.at(-1);
  const date = game.gameDate;
  const revision = game.canonicalCommitRevision;
  const days = world.forces.clock - opening.forces.clock;
  check(["E009-contact", "E009-group"].includes(opening.seed) && Number.isSafeInteger(days) && days >= 0 && days <= 7
    && addGameDays(opening.start, days) === date && Number.isSafeInteger(revision)
    && (latest ? latest.through === date && latest.revision <= revision
      && positionTag === runtimeAssetEtag([position, surface]) : days === 0));
  const source = runtimeAssetEtag(CANONICAL_TURN_ASSETS.map(k => state[k]));
  const receipt = runtimeAssetEtag([opening.campaignId, date, revision, opening.seed, latest?.commandId ?? "opening"]);
  return { date, revision, receipt, source };
}

function center(regions, id) {
  const r = regions.find(item => item.id === id);
  const [a, , b] = r.geometry.coordinates[0];
  return a.map((n, k) => Number(((n + b[k]) / 2).toFixed(5)));
}

// Explicit exercise assumption. The two commands can exchange a confirmed
// control report when the owner grants it on this read. Only title is public.
// No sight of a unit is inferred from control or from a battle in its region.
export function readContact(state, sample, pin, { viewer, shared = false, observed = false }) {
  const { date, revision, receipt, source } = contactPin(state);
  check(pin?.source === source && pin.date === date && pin.revision === revision && pin.receipt === receipt);
  const { contract, campaignId, war, region, parties, viewer: subject } = sample;
  const { world } = state;
  const { opening } = world.landProof;
  const sides = [...war.sideA, ...war.sideB];
  const id = region.id;
  const sovereign = opening.sovereignty[id];
  check(campaignId === opening.campaignId && parties.includes(viewer)
    && typeof shared === "boolean" && typeof observed === "boolean"
    && world.wars.length === 1 && world.wars[0].id === war.id && sides.includes(sovereign)
    && world.sovereignty[id] === sovereign);
  let holder = opening.control[id];
  let last = opening.start;
  for (const flip of world.flips) {
    if (flip.regionId !== id) continue;
    check(flip.kind === "control" && flip.from === holder && flip.date >= last && flip.date < date);
    holder = flip.to;
    last = flip.date;
  }
  check(sides.includes(holder) && world.control[id] === holder);
  const privateView = !shared && sides.includes(viewer);
  const scope = { contract, campaignId, warId: war.id, regionId: id, label: region.label, viewer,
    revision, date, parties, subject, shared: !privateView };
  const observations = [{ field: "sovereign", value: sovereign, audience: "public" }];
  if (privateView && observed) observations.push({ field: "controller", value: holder, audience: sides });
  const reports = observations.map(r => ({ ...r, campaignId, warId: war.id, regionId: id, revision, receipt,
    observedOn: date, knownOn: date, sourceId: "contact-" + revision + "-" + r.field }));
  const { facts } = battlefieldContext(scope, reports);
  const listener = privateView ? sides.find(p => p !== viewer) : null;
  const threadId = privateView ? "exercise-pair" : null;
  const binding = { campaignId, warId: war.id, date, revision, receipt, roleEpoch: state.game.playerControl.revision, viewer };
  const snapshot = { pin: binding,
    audience: { viewer, caller: privateView ? "direct" : "council", bilateralOnly: privateView,
      threadId, listeners: listener ? [listener] : [] },
    owner: { ...binding, listener, threadId, war: world.wars[0] },
    battlefield: { scope, reports, history: [{ date, revision, receipt }] } };
  const context = recipientInput(snapshot);
  // A war relationship can be public to the belligerents without any grant
  // for orders or contact. A battle elsewhere on this map is not evidence
  // of fighting in this city. Rebuild whenever the final audience changes.
  const idle = idleSituation({ ...snapshot,
    audience: { ...snapshot.audience, caller: privateView ? "idle" : "council" },
    profile: privateView ? { ...binding, state: "active", caller: "idle", listener, threadId, regionId: id } : null,
  });
  check(context && idle);
  const report = { date, revision, receipt, objective: { label: region.label, at: center(opening.regions, id),
    controller: facts.controller.value ?? null, sovereign: facts.sovereign.value },
    war: world.wars[0].status, contacts: null, losses: null, units: null };
  if (privateView) {
    // Battle locations are coarse cell centers from the last resolved day.
    // The personnel total covers all operations since opening, including
    // attrition. Do not assign it to a particular encounter or calendar day.
    const previous = addGameDays(date, -1);
    report.contacts = world.battles.filter(b => b.toDate === previous
      && b.sides.some(s => s.owner === viewer)).map(b => ({
      at: center(opening.regions, b.regionId), from: b.fromDate, through: b.toDate,
    }));
    report.losses = world.losses.find(l => l.owner === viewer)?.men ?? 0;
    const { formations } = normalizeForces(world.forces);
    report.units = formations.filter(t => t.owner === viewer).map(t => ({ unit: t.id, state: t.state }));
  }
  return { report, context, idle };
}
