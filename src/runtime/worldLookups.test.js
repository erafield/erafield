// Run: node --test src/runtime/worldLookups.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { lookedUp, readingWorld } from "./worldLookups.js";
import { getPoliticalProfile } from "./politicalActors.js";
import { buildPolityIdentityIndex } from "./polityIdentity.js";
import { buildBoundedPoliticalDecisionContextSet } from "../Game/AI/politicalDecisionContext.js";

const counter = () => {
  let calls = 0;
  return { work: () => { calls += 1; return { calls }; }, calls: () => calls };
};

test("outside a read nothing is kept", () => {
  const world = {};
  const { work, calls } = counter();
  lookedUp(world, "q", work);
  lookedUp(world, "q", work);
  assert.equal(calls(), 2);
});

test("inside a read each answer is worked out once and is the same object", () => {
  const world = {};
  const { work, calls } = counter();
  readingWorld(world, () => {
    assert.equal(lookedUp(world, "q", work), lookedUp(world, "q", work));
  });
  assert.equal(calls(), 1);
});

test("questions and keys are told apart, and undefined and null are keys like any other", () => {
  const world = {};
  const { work, calls } = counter();
  readingWorld(world, () => {
    for (const key of ["a", "b", undefined, null, 0, ""]) {
      lookedUp(world, "q", work, key);
      lookedUp(world, "q", work, key);
    }
    lookedUp(world, "other", work, "a");
  });
  assert.equal(calls(), 7);
});

test("an answer of nothing is kept too", () => {
  const world = {};
  for (const answer of [null, undefined, false, 0, ""]) {
    let calls = 0;
    readingWorld(world, () => {
      lookedUp(world, "q", () => { calls += 1; return answer; });
      lookedUp(world, "q", () => { calls += 1; return answer; });
    });
    assert.equal(calls, 1, String(answer));
  }
});

test("another world is never answered from this one's", () => {
  const world = {};
  const other = {};
  const { work, calls } = counter();
  readingWorld(world, () => {
    lookedUp(world, "q", work);
    lookedUp(other, "q", work);
    lookedUp(other, "q", work);
  });
  assert.equal(calls(), 3);
});

// gameState.js edits worlds in place, so nothing may outlive the read that asked.
test("a world edited between reads gets a fresh answer", () => {
  const world = { owner: "a" };
  const ask = () => readingWorld(world, () => lookedUp(world, "q", () => world.owner));
  assert.equal(ask(), "a");
  world.owner = "b";
  assert.equal(ask(), "b");
});

test("a read inside a read stays one read", () => {
  const world = {};
  const { work, calls } = counter();
  readingWorld(world, () => {
    lookedUp(world, "q", work);
    readingWorld(world, () => lookedUp(world, "q", work));
    lookedUp(world, "q", work);
  });
  assert.equal(calls(), 1);
});

test("a read that throws ends, and gives back what it returned otherwise", () => {
  const world = {};
  assert.throws(() => readingWorld(world, () => { throw new Error("no"); }));
  const { work, calls } = counter();
  lookedUp(world, "q", work);
  lookedUp(world, "q", work);
  assert.equal(calls(), 2);
  assert.equal(readingWorld(world, () => 5), 5);
});

test("with no world there is no read, and the work is still done", () => {
  assert.equal(readingWorld(null, () => 1), 1);
  assert.equal(readingWorld(undefined, () => 2), 2);
  assert.equal(lookedUp(null, "q", () => 3), 3);
  assert.equal(lookedUp(undefined, "q", () => 4), 4);
});

// Callers leave the world out: the map before a game opens, a flag with no world to hand.
test("a world left out is no world, not the read in progress", () => {
  assert.equal(getPoliticalProfile(undefined, "France"), null);
  assert.doesNotThrow(() => buildPolityIdentityIndex(undefined));
  assert.equal(readingWorld({}, () => lookedUp(undefined, "q", () => 5)), 5);
});

const worldOf = (count) => {
  const byPolity = {};
  const polityOverrides = {};
  const regionOwnershipOverrides = {};
  for (let index = 0; index < count; index += 1) {
    const name = `Polity ${index}`;
    byPolity[name] = { name, polityKey: name };
    polityOverrides[name] = { name };
    for (let region = 0; region < 20; region += 1) regionOwnershipOverrides[`r${index}-${region}`] = name;
  }
  return {
    politicalActors: { byPolity },
    polityOverrides,
    regionOwnershipOverrides,
    relations: Array.from({ length: count }, (_, index) => ({ a: `Polity ${index}`, b: "Polity 0", score: 10 })),
    agreements: [],
  };
};

// A Proxy counts each walk of every region's owner, the scan this exists to stop repeating.
const countingRegionWalks = (world) => {
  const walks = { count: 0 };
  world.regionOwnershipOverrides = new Proxy(world.regionOwnershipOverrides, {
    ownKeys(target) {
      walks.count += 1;
      return Reflect.ownKeys(target);
    },
  });
  return walks;
};

test("region owners are walked no more often for 20 governments than for 2", () => {
  const walksFor = (actors) => {
    const world = worldOf(24);
    const walks = countingRegionWalks(world);
    buildBoundedPoliticalDecisionContextSet(world, {
      actorPolities: Array.from({ length: actors }, (_, index) => `Polity ${index}`),
      maxActors: actors,
    });
    return walks.count;
  };
  const few = walksFor(2);
  const many = walksFor(20);
  assert.ok(few > 0, "the fixture reaches the scan");
  assert.ok(many <= few + 2, `${few} walks for 2 governments, ${many} for 20`);
});

test("the answers inside a read are the answers outside one", () => {
  const world = worldOf(6);
  for (const name of ["Polity 1", "polity 2", "Nowhere", "", null]) {
    const outside = getPoliticalProfile(world, name);
    const inside = readingWorld(world, () => getPoliticalProfile(world, name));
    assert.equal(inside, outside, String(name));
  }
  assert.deepEqual(readingWorld(world, () => buildPolityIdentityIndex(world)), buildPolityIdentityIndex(world));
});

test("a build leaves the world as it found it, and gives the same text twice", () => {
  const world = worldOf(6);
  const before = JSON.stringify(world);
  const options = { actorPolities: ["Polity 1", "Polity 2"], maxActors: 2 };
  const first = buildBoundedPoliticalDecisionContextSet(world, options);
  const second = buildBoundedPoliticalDecisionContextSet(world, options);
  assert.equal(first.text, second.text);
  assert.equal(JSON.stringify(world), before);
});

test("an edit between two builds is seen by the second", () => {
  const world = worldOf(3);
  const options = { actorPolities: ["Polity 1"], maxActors: 1, counterpartByActor: { "Polity 1": "Polity 0" } };
  const before = buildBoundedPoliticalDecisionContextSet(world, options);
  world.relations[1].score = -90;
  world.relations[1].status = "hostile";
  const after = buildBoundedPoliticalDecisionContextSet(world, options);
  assert.notEqual(after.text, before.text);
});

test("election attention scans the map once and sees later changes in the same world", async () => {
  const { planElectionAttention } = await import("./electionObligations.js");
  const world = worldOf(24);
  for (const actor of Object.values(world.politicalActors.byPolity)) actor.government = { nextElection: "2026-03-05" };
  const options = { originDate: "2026-03-01", targetDate: "2026-03-08", people: ["Polity 3"] };
  const walks = countingRegionWalks(world);
  const first = planElectionAttention(world, options);
  assert.equal(first.total, 24);
  assert.ok(first.selected.some(row => row.polity === "Polity 3" && row.player));
  assert.equal(walks.count, 1);
  world.polityOverrides["Polity 3"].status = "dissolved";
  const second = planElectionAttention(world, options);
  assert.equal(second.total, 23);
  assert.ok(!second.selected.some(row => row.polity === "Polity 3"));
  assert.equal(walks.count, 2);
});

test("applying more relations does not repeatedly scan all region owners", async () => {
  const { applyRelationUpdates } = await import("../Game/AI/nativeDiplomaticDirector.js");
  const runs = count => {
    const world = worldOf(24);
    world.relations = world.relations.slice(1, count + 1);
    // Normalization creates a new ownership object, so a proxy on the raw
    // input alone misses all the scans while indexing the canonical ledger.
    let walks = 0;
    const values = Object.values;
    let result;
    try {
      Object.values = value => {
        if (value?.["r23-19"] === "Polity 23") walks++;
        return values(value);
      };
      result = applyRelationUpdates({ world, updates: "Polity 0~Polity 1~45~cordial~~Changed" });
    } finally {
      Object.values = values;
    }
    assert.equal(result.relations.length, count);
    assert.equal(result.relations[0].score, 45);
    assert.equal(world.relations[0].score, 10);
    return walks;
  };
  const few = runs(2), many = runs(22);
  assert.ok(few > 0);
  assert.equal(many, few);
});

test("a later diplomatic pass sees renamed parties without reusing the old index", async () => {
  const { applyRelationUpdates, buildBoundedDiplomaticContext } = await import("../Game/AI/nativeDiplomaticDirector.js");
  const world = worldOf(3);
  world.polityOverrides["Polity 1"].name = "Northern Republic";
  const merge = () => applyRelationUpdates({ world, updates: "Polity 0~Northern Republic~45~cordial~~Changed" });
  assert.equal(merge().relations[0].b, "Polity 1");
  world.polityOverrides["Polity 1"].name = "Former Republic";
  world.polityOverrides["Polity 2"].name = "Northern Republic";
  const after = merge();
  assert.equal(after.relations[0].b, "Polity 2");
  const slice = buildBoundedDiplomaticContext(after.world, { playerPolity: "Polity 0", focusActors: ["Northern Republic"] });
  assert.equal(slice.relations[0].score, 45);
  assert.deepEqual(slice.actors, ["Polity 0", "Polity 2"]);
});

test("history reads preserve the consolidation boundary without scanning unrelated regions", async () => {
  const { getUnconsolidatedEvents, buildConsolidatedHistoryText, buildPromptContext } = await import("../Game/AI/promptContext.js");
  const { planHistoryConsolidation, buildHistoryDocumentDirective } = await import("../Game/AI/historyConsolidation.js");
  const world = worldOf(6);
  world.consolidatedHistory = [
    { summary: "First talks", throughEventId: "removed", throughDate: "2026-03-03", chatIds: ["old"] },
    { summary: "", throughEventId: "later" },
  ];
  world.historyDocument = { text: "No further commitments.", revision: 3 };
  const events = [{ id: "early", date: "2026-03-01", title: "Early" }, { id: "later", date: "2026-03-04", title: "Later" }];
  const chats = ["old", "new"].map(id => ({ id, countries: ["France"], status: "closed", messages: [
    { role: "leader", speaker: "France", text: id + " correspondence" },
  ] }));
  const bundle = { world, events, chats, game: { country: "France", round: 2, gameDate: "2026-03-05" } };
  const walks = countingRegionWalks(world);
  assert.deepEqual(getUnconsolidatedEvents(events, world).map(e => e.id), ["later"]);
  assert.deepEqual(planHistoryConsolidation(bundle).closedChats.map(c => c.id), ["new"]);
  assert.match(buildHistoryDocumentDirective(world), /No further commitments/);
  assert.match(buildConsolidatedHistoryText(world), /No further commitments/);
  const view = await buildPromptContext(bundle, { requiredKeys: ["chatHistoryLong"], taskKey: "jumpForward" });
  assert.match(view.chatHistoryLong, /new correspondence/);
  assert.doesNotMatch(view.chatHistoryLong, /old correspondence/);
  assert.equal(walks.count, 0);
  world.consolidatedHistory[0].throughEventId = "later";
  assert.deepEqual(getUnconsolidatedEvents(events, world), []);
});

test("war context and active IDs read the canonical ledger without rebuilding unrelated governments", async () => {
  const { activeWarIdsForPolity, buildCanonicalWarContext } = await import("../Game/AI/nativeWarLedger.js");
  const { normalizeWorldState } = await import("./gameState.js");
  const world = worldOf(6);
  const conflict = { id: "river", status: "active", sideA: ["Polity 1"], sideB: ["Polity 2"], startedDate: "2026-03-01" };
  world.wars = [null, conflict, { ...conflict, note: "The bridges are closed." }];
  const canonical = normalizeWorldState(world);
  const walks = countingRegionWalks(world);
  assert.deepEqual(activeWarIdsForPolity(world, "Polity 1"), ["river"]);
  assert.equal(buildCanonicalWarContext(world), buildCanonicalWarContext(canonical));
  assert.match(buildCanonicalWarContext(world), /bridges are closed/);
  world.wars[2].status = "ceasefire";
  assert.deepEqual(activeWarIdsForPolity(world, "Polity 1"), []);
  assert.match(buildCanonicalWarContext(world), /CEASEFIRE/);
  assert.equal(walks.count, 0);
});

test("narrow turn reads match load-time history, legacy scenes and retained war references", async () => {
  const { normalizeWorldState, normalizeSimulationHistory, normalizeWorldWars, activeSceneOf } = await import("./gameState.js");
  const { MAX_ENDED_WARS } = await import("./warRecord.js");
  const world = {
    activeCatalyst: { name: "The meeting", text: "Open the session." },
    simulationHistory: [null, { round: "2", startDate: "2026-03-01", eventIds: ["event-a"], receipt: "invalid" },
      { round: 1, actions: [], interactive: { title: "obsolete" } }],
    wars: Array.from({ length: MAX_ENDED_WARS + 4 }, (_, n) => ({
      id: "war-" + n, status: "ended", sideA: ["East"], sideB: ["West"], lastUpdatedRound: n + 1,
    })),
  };
  const unreferenced = normalizeWorldState(world).wars;
  const lost = world.wars.find(w => !unreferenced.some(row => row.id === w.id));
  assert.ok(lost);
  world.peaceTreaties = [{ warId: lost.id }];
  const full = normalizeWorldState(world);
  assert.ok(full.wars.some(row => row.id === lost.id));
  assert.deepEqual(normalizeWorldWars(world), full.wars);
  assert.deepEqual(normalizeSimulationHistory(world.simulationHistory), full.simulationHistory);
  assert.deepEqual(activeSceneOf(world), full.activeInteractive);
  assert.equal(activeSceneOf(world).title, "The meeting");
  world.activeInteractive = { title: "Replacement" };
  assert.equal(activeSceneOf(world).title, "Replacement");
  world.simulationHistory[1].eventIds.push("event-b");
  assert.deepEqual(normalizeSimulationHistory(world.simulationHistory)[0].eventIds, ["event-a", "event-b"]);
  assert.deepEqual(full.simulationHistory[0].eventIds, ["event-a"]);
});

test("agreement checks defer world reads and share one ledger only for the current pass", async () => {
  const { salvageDiplomaticLedgerPayload, validateDiplomaticLedgerPayload } = await import("../Game/AI/nativeDiplomaticDirector.js");
  const world = worldOf(4);
  const walks = countingRegionWalks(world);
  const candidate = { events: [], agreementUpdates: [], relationUpdates: [] };
  assert.deepEqual(salvageDiplomaticLedgerPayload(candidate, { world }), []);
  assert.equal(validateDiplomaticLedgerPayload(candidate, { world, authority: "skip" }), "");
  assert.equal(walks.count, 0);
  let reads = 0;
  let rows = [];
  Object.defineProperty(world, "agreements", { enumerable: true, get: () => { reads++; return rows; } });
  const update = () => ({ events: [{ id: "ev", date: "2026-03-05", title: "Pact ends", description: "The parties ended the pact." }],
    agreementUpdates: [{ id: "pact", op: "end", eventIndexes: [0] }] });
  const missing = update();
  salvageDiplomaticLedgerPayload(missing, { world });
  assert.equal(reads, 1);
  assert.equal(missing.agreementUpdates.length, 0);
  rows = [{ id: "pact", title: "The pact", type: "alliance", parties: ["Polity 1", "Polity 2"], status: "active" }];
  const valid = update();
  salvageDiplomaticLedgerPayload(valid, { world });
  assert.equal(reads, 2);
  assert.equal(valid.agreementUpdates.length, 1);
  assert.equal(validateDiplomaticLedgerPayload(valid, { world, authority: "skip" }), "");
  assert.equal(reads, 3);
  rows = [];
  assert.match(validateDiplomaticLedgerPayload(update(), { world, authority: "gm" }), /agreement/i);
});
