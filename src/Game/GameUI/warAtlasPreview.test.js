import test from "node:test";
import assert from "node:assert/strict";
import { planRoute } from "./warRoomOrders.js";
import { syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { battlefieldOn } from "../../runtime/fronts/testKit.js";
import { normalizeBattlefield } from "../../runtime/fronts/record.js";
import { chosenOrdersOf } from "../../runtime/fronts/command.js";
import { previewWorld } from "./warAtlasPreview.js";
import { actorStamp } from "../../../server/runtimeActorTransition.js";

const world = syntheticMap({ layout: ["ABBB", "ABBB"], legend: { A: "Aland", B: "Borduria" }, west: 20, north: 51, step: 1, stepLat: 0.65 });
const row = (lng) => Array.from({ length: 20 }, (_, i) => ({ lng, lat: 50 + i * 0.03 }));
const record = normalizeBattlefield(battlefieldOn(world, { troops: [row(20.9), row(21.1)] }));
const options = { player: "Aland", date: "2024-03-01", wars: [{ id: record.warId, status: "active", sideA: ["Aland"], sideB: ["Borduria"] }] };
const direct = { record, options, routes: [], troops: [0, 1, 2], way: [[20.9, 50], [21.3, 50.1]], direct: true };

const game = { country: options.player, gameDate: options.date, round: 1 };
const bundle = { game, world: { battlefields: [record], wars: options.wars } };
const second = planRoute({ ...direct, routes: planRoute(direct).drafts, troops: [2], direct: false,
  way: [[20.9, 50], [21.1, 50.4], [21.2, 50.2]] });
const preview = { gameId: "test", record, routes: second.drafts, stamp: actorStamp(game) };

test("a forecast sees the two planned groups and leaves both the campaign and the drafts intact", () => {
  const before = JSON.stringify({ bundle, preview });
  const result = previewWorld(bundle, preview, "test", false);
  assert.notEqual(result, bundle.world);
  assert.deepEqual(chosenOrdersOf(result.battlefields[0], 0).map(o => o.way), [[[21.3, 50.1]], second.drafts[1].way]);
  assert.equal(JSON.stringify({ bundle, preview }), before);
});

test("draft previews reject a changed clock, actor, front, invalid second route, shared session or different campaign", () => {
  const before = JSON.stringify(bundle);
  for (const change of [{ round: 2 }, { gameDate: "2024-03-02" }, { country: "Borduria" }]) {
    assert.throws(() => previewWorld({ ...bundle, game: { ...game, ...change } }, preview, "test", false));
  }
  assert.throws(() => previewWorld(bundle, preview, "test", true));
  assert.throws(() => previewWorld(bundle, preview, "other", false));
  assert.throws(() => previewWorld(bundle, { ...preview, record: { ...record, status: "frozen" } }, "test", false));
  assert.throws(() => previewWorld(bundle, { ...preview, routes: [second.drafts[0], second.drafts[0]] }, "test", false));
  assert.equal(JSON.stringify(bundle), before);
});
