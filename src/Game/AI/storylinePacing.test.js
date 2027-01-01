import test from "node:test";
import assert from "node:assert/strict";
import {
  applyWorldStorylineUpdates, buildPregameStorylineBaselineRecord, buildWorldInitiativeContext,
  recommendedReviewDays, storylineNeedsAttentionWithin, stripQuietDeferredStorylineUpdates,
} from "./nativeWorldDirector.js";
import { addGameDays } from "../../runtime/gameDates.js";

const start = "2040-01-01";
const quiet = (extra = {}) => ({
  id: "process-a", title: "Canal access", kind: "diplomacy", participants: ["Aster", "Beryl"],
  state: "Local administrations disagree.", status: "active", startedDate: "1980-05-01",
  lastUpdatedDate: start, accountedThroughDate: start, pressure: 5, momentum: 5, ...extra,
});
const inspect = (story, days, from = 0, wars = []) => buildWorldInitiativeContext({
  game: { country: "Aster", startDate: start, gameDate: addGameDays(start, from) },
  world: { storylines: [story], wars }, events: [],
}, { targetDate: addGameDays(start, days) });

test("quiet processes wait from the campaign observation, not the historical start or the latest skip", () => {
  const {record, error} = buildPregameStorylineBaselineRecord({
    ...quiet(), processKind: "diplomacy", observedDate: start,
  });
  assert.equal(error, "");
  const interval = recommendedReviewDays(5, 5, "active");
  for (const prior of [record, quiet({ kind: "world", title: "Island fishery" }),
    quiet({kind: "politics", pressure: 0, momentum: 0, title: "District autonomy"}),
    quiet({kind: "crisis", lastUpdatedDate: "", accountedThroughDate: ""})]) {
    const {analysis, text} = inspect(prior, 14);
    assert.equal(analysis.attentionCount, 0);
    assert.equal(analysis.deferredCount, 1);
    assert.ok(!text.includes(prior.title));
    assert.equal(inspect(prior, interval - 1, 80).analysis.attentionCount, 0);
    assert.equal(inspect(prior, interval, interval - 1).analysis.attentionCount, 1);
  }
});

test("explicit dates, real wars and urgent developments keep their own review schedule", () => {
  assert.equal(inspect(quiet({nextReviewDate: "2040-01-04"}), 3).analysis.attentionCount, 1);
  for (const change of [{pressure: 85}, {momentum: 90}])
    assert.equal(inspect(quiet(change), 7).analysis.attentionCount, 1);
  const war = {id:"z", status:"active", sideA:["Aster"], sideB:["Beryl"]};
  assert.equal(inspect(quiet({id:"storyline-z",kind:"war"}), 21, 0, [war]).analysis.attentionCount, 1);
  assert.equal(storylineNeedsAttentionWithin(quiet({status:"resolved"}), start, "2042-01-01"), false);
});

test("the slow review band ends as soon as either indicator reaches 30", () => {
  for (const days of [1,3,7,14,30,90])
    assert.equal(inspect(quiet({pressure:29, momentum:29}), days).analysis.attentionCount, 0);
  for (const change of [{pressure:30}, {momentum:30}])
    assert.equal(inspect(quiet(change), 7).analysis.attentionCount, 1);
});

test("a deferred low-pressure, low-momentum story cannot bootstrap escalation from its own importance rating", () => {
  for (const evidence of [{}, {impacts:{actionIds:["order-1"]}}, {scriptedBeat:"beat-1"},
    {impacts:{unitOps:[{op:"move",unitId:"fleet"}]}}, {ledger:true}]) {
    const story = quiet();
    const event = {id:"ev", date:"2040-01-03", notable:true, importance:"major",
      storylineIds:[story.id], ...evidence};
    const candidate = {events:[event], storylineUpdates:[{...story, pressure:74, momentum:82, eventIndexes:[0]}],
      relationUpdates:evidence.ledger?[{a:"Aster",b:"Beryl",score:-60,eventIds:["ev"]}]:[]};
    const blocked = Object.keys(evidence).length === 0;
    stripQuietDeferredStorylineUpdates(candidate, [story]);
    assert.equal(candidate.storylineUpdates.length, blocked?0:1);
    assert.deepEqual(event.storylineIds, blocked?[]:[story.id]);
    assert.equal(candidate.events.length, 1);
  }
});

test("a reviewed storyline keeps its next review after persistence and reload", () => {
  const {world} = applyWorldStorylineUpdates({world:{storylines:[quiet()]},
    updates:[quiet()], events:[], stopDate:"2040-01-10",round:2});
  const [story] = JSON.parse(JSON.stringify(world.storylines));
  assert.equal(story.nextReviewDate, addGameDays("2040-01-10",180));
  assert.equal(inspect(story,180,120).analysis.attentionCount,0);
});
