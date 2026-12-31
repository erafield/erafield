/*! erafield - visible-day Dispatch handoff. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { runFronts } from "../../runtime/fronts/engine.js";
import { frontInput, syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { battlefieldOn } from "../../runtime/fronts/testKit.js";
import { latestCampaignContact, publishCampaignDays, readCampaignDays, watchCampaignDays } from "./frontCampaignReport.js";

const world = syntheticMap({ layout: ["AABB", "AABB"], legend: { A: "Aland", B: "Borduria" }, west: 10, north: 50 });
const field = battlefieldOn(world, {
  troops: [[{ lng: 11.92, lat: 49 }], [{ lng: 12.08, lat: 49 }]],
  orders: ["advance", "dig in"].map((order, s) => ({ s, sector: "all", order, since: "2024-02-25" })),
});
const record = runFronts(frontInput(world, { battlefields: [field], days: 2, steering: { even: true, wander: 0 } })).battlefields[0];
const entries = day => [{ day, target: { record } }];

test("the campaign report reads only completed days, clears on exit and ignores redraws", () => {
  let count = 0;
  const off = watchCampaignDays(() => count++);
  const shown = () => latestCampaignContact(readCampaignDays(), [record], [record], "Aland", "2024-03-03");
  try {
    publishCampaignDays(entries(0.9));
    assert.equal(shown(), null);
    publishCampaignDays(entries(1));
    publishCampaignDays(entries(1.9));
    assert.equal(count, 2);
    assert.equal(shown().event.date, "2024-03-02");
    publishCampaignDays(entries(2));
    assert.equal(shown().event.date, "2024-03-03");
    publishCampaignDays([]);
    assert.equal(shown(), null);
  } finally { off(); publishCampaignDays([]); }
});

test("old fronts, third parties and reports absent in a restored save have no handoff", () => {
  const view = (country, date, data = record) =>
    latestCampaignContact([{ record, day: 2 }], [data], [data], country, date);
  assert.equal(view("Borduria", "2024-03-02").event.ours, "defender");
  assert.equal(view("Aland", "2024-03-02").event.day, 1);
  assert.equal(view("Aland", "2024-03-01"), null);
  assert.equal(view("Other", "2024-03-03"), null);
  for (const change of [{ warId: "another" }, { engagements: [] }, { status: "ended" }, { replay: null }]) {
    assert.equal(view("Aland", "2024-03-03", { ...record, ...change }), null);
  }
});
