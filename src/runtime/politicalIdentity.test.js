import test from "node:test";
import assert from "node:assert/strict";
import { normalizePoliticalActors, resolvePoliticalParty, resolvePoliticalPowerBloc, sameOfficeholder } from "./politicalActors.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { resolvePoliticalIdentity, politicalMember, politicalOfficeholder, classifyPartyCreation } from "./politicalIdentity.js";

const makeWorld = () => ({ politicalActors: normalizePoliticalActors({ byPolity: {
  East: {
    name: "Eastland", aliases: ["Central"],
    government: { rulingParties: ["Ambiguous"], coalitionPartyIds: ["b"] },
    parties: [
      { id: "a", name: "Labour", nameNative: "労働党", shortNameNative: "労", aliases: ["Ambiguous"], leader: { id: "one", name: "Min" } },
      { id: "b", name: "Alliance", aliases: ["Ambiguous", "a"], role: "opposition", leader: { id: "two", name: "Min", nameNative: "民" } },
    ],
    powerBlocs: [{ id: "guild", name: "Guild", nameNative: "工会", aliases: ["G"] }, { id: "guard", name: "Guard", aliases: ["G"] }],
  },
  West: { aliases: ["Central"] },
} }) });

test("exact campaign ids precede aliases, ambiguous references remain unresolved on reload", () => {
  const world = makeWorld();
  const actor = world.politicalActors.byPolity.East;
  assert.equal(resolvePoliticalIdentity(world, "Central"), null);
  assert.equal(resolvePoliticalIdentity(world, "Eastland").actor, actor);
  assert.equal(resolvePoliticalParty(actor, "a").id, "a");
  assert.equal(resolvePoliticalParty(actor, "労働党").id, "a");
  assert.equal(resolvePoliticalParty(actor, "労").id, "a");
  assert.equal(resolvePoliticalParty(actor, "Ambiguous"), null);
  assert.equal(resolvePoliticalPowerBloc(actor, "G"), null);
  assert.equal(politicalMember(actor, "工会", "bloc").id, "guild");
  assert.deepEqual(normalizePoliticalActors(world.politicalActors).byPolity.East.government.rulingPartyIds, []);
  assert.equal(actor.parties[1].role, "coalition");
  const result = applyPoliticalActorOperation(world, { op: "set-party-support", polityKey: "East", partyId: "Ambiguous", percent: 52 });
  assert.match(result.error, /ambiguous/i);
});

test("homonyms require a person id, incumbents keep their identity across scripts and roles", () => {
  const actor = makeWorld().politicalActors.byPolity.East;
  assert.equal(politicalOfficeholder(actor, "Min"), null);
  assert.equal(politicalOfficeholder(actor, "民").id, "two");
  assert.equal(politicalOfficeholder(actor, { name: "Min", id: "one" }).id, "one");
  assert.equal(politicalOfficeholder(actor, { name: "New Person", id: "one" }), null);
  assert.equal(sameOfficeholder(actor.parties[0].leader, actor.parties[1].leader), false);
  assert.equal(politicalOfficeholder(actor, "New Person").id, politicalOfficeholder(actor, "New-Person").id);
});

test("an existing party can be reused only if every reference agrees and supplies no new facts", () => {
  const actor = makeWorld().politicalActors.byPolity.East;
  const party = { id: "a", name: "Labour", nameNative: "労働党" };
  assert.deepEqual(classifyPartyCreation(actor, party), { status: "reuse", partyId: "a" });
  for (const patch of [{ id: "fresh" }, { name: "Alliance" }, { name: "Ambiguous" }, { seats: 4 }, { aliases: ["new"] }]) {
    assert.equal(classifyPartyCreation(actor, { ...party, ...patch }).status, "conflict");
  }
  assert.equal(classifyPartyCreation(actor, { name: "New" }).status, "new");
});

test("a projected name matching another id cannot add a ruler on reload, and a rename retains native references", () => {
  const w = makeWorld();
  const row = w.politicalActors.byPolity.East;
  row.parties[1].name = "a";
  row.government = { rulingPartyIds: ["b"], coalitionPartyIds: [] };
  w.politicalActors = normalizePoliticalActors(normalizePoliticalActors(w.politicalActors));
  assert.deepEqual(w.politicalActors.byPolity.East.government.rulingPartyIds, ["b"]);
  const changed = applyPoliticalActorOperation(w, { op: "update-party", polityKey: "East", partyId: "a", patch: { nameNative: "社会党" } });
  assert.equal(changed.applied, true);
  assert.equal(resolvePoliticalParty(changed.actor, "労働党").id, "a");
});
