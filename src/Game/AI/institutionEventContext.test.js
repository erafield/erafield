import test from "node:test";
import assert from "node:assert/strict";
import { getGameplayTool, validateGameplayPayload, withEventImpacts } from "./gameplaySchemas.js";
import { institutionEventContext, linkInstitutionInvitation, previewInstitutionEvents } from "./institutionEventContext.js";
import { applyInstitutionLifecycleImpactBatchCore } from "../../runtime/institutionLifecycleCore.js";
import { withoutUnseenChats } from "../../runtime/unseenEvents.js";
import { normalizeChats, normalizeEvents, normalizeWorldState } from "../../runtime/gameState.js";
import { resolveInstitutionRecord } from "../../runtime/institutions.js";
import { castInstitutionProposalVote, closeInstitutionProposalVoting, implementInstitutionProposal } from "../../runtime/institutionalGovernance.js";

const us = "United States of America";
const human = "Russian Federation";
const canada = "Canada";
const ukraine = "Ukraine";
const date = "2026-01-02";
const id = "group-of-seven";
const club = world => world.institutions.byId[id];
const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
const fixture = (type = "unanimity") => {
  const members = [us, canada, "Japan", "French Republic", "Italian Republic", "Federal Republic of Germany", "United Kingdom"];
  const names = [...members, ukraine, human];
  return reload({
    ownerCodes: names, polityOverrides: Object.fromEntries(names.map(name => [name, { name, status: "active" }])),
    institutions: { byId: { [id]: {
      id, name: "Group of Seven", shortName: "G7", aliases: ["Seven States"], channelId: "continuity", badgeKey: "original",
      members: [...members.map(polity => ({ polity, status: "member", note: "PRIVATE" })), { polity: ukraine, status: "participant" }],
      charter: { votingRule: { type }, lifecycle: { purpose: ["Economy"], agendaTopics: ["trade"], withdrawal: { mode: "notice", noticeDays: 60 } } },
    } } },
  });
};
const invite = { op: "invite", actorPolity: us, institutionId: id, targetPolity: human, requestedStatus: "member" };
const reform = { op: "reform", actorPolity: us, institutionId: id, name: "Group of Eight", shortName: "G8", purpose: ["Trade", "Energy"] };
const batch = (world, ...ops) => applyInstitutionLifecycleImpactBatchCore({ world, playerCountry: human, date, ops });
const event = ops => ({ date, title: "Summit invitation", description: "The president invites Russia back.", impacts: ops ? { institutionLifecycleOps: ops } : {} });

test("both skips ask for acts on each event, optional to read, and saves preserve the structured proposal", () => {
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const tool = getGameplayTool(task);
    const impacts = t => t.schema.properties.events.items.properties.impacts;
    assert.ok(impacts(withEventImpacts(tool)).required.includes("institutionLifecycleOps"));
    assert.ok(!impacts(tool).required?.includes("institutionLifecycleOps"));
    for (const ops of [[invite, reform], undefined]) {
      const result = validateGameplayPayload(task, { events: [event(ops)], stopDate: date, summary: "News", clearActions: true });
      assert.ok(result.valid, result.error);
    }
  }
  assert.deepEqual(normalizeEvents([event([reform])])[0].impacts.institutionLifecycleOps, [reform]);
});

test("G7: a story alone has no authority, an invitation reaches the human, dissent is not consent", () => {
  const world = fixture("unspecified");
  const article = { ...event([]), title: "Russia accepted and the G8 is restored" };
  assert.equal(previewInstitutionEvents(world, [article], human), world);
  const sent = batch(world, invite);
  assert.deepEqual(sent.rejected, []);
  assert.equal(sent.createdChats.length, 1);
  const inbox = normalizeChats(JSON.parse(JSON.stringify([linkInstitutionInvitation(sent.createdChats[0], "summit")])));
  assert.equal(inbox[0].messages[0].eventId, "summit");
  assert.equal(withoutUnseenChats(inbox, new Set(["summit"])).length, 0);
  assert.equal(withoutUnseenChats(inbox, new Set()).length, 1);
  assert.deepEqual(inbox[0].lifecycleCaseIds, [sent.applied[0].lifecycleCase.id]);
  const pending = sent.applied[0].lifecycleCase;
  assert.equal(pending.status, "pending");
  const after = reload(sent.world);
  const blocked = batch(after, invite, reform, { op: "respond", actorPolity: human, institutionId: id, caseId: pending.id, decision: "accept" });
  assert.equal(blocked.rejected.length, 3);
  assert.equal(club(blocked.world).lifecycleCases[pending.id].status, "pending");
  assert.equal(club(after).name, "Group of Seven");
  assert.deepEqual(club(after).members, club(world).members);
  assert.ok(!institutionEventContext({ world: after, people: [human] }).includes(pending.id));
});

test("a later segment sees a provisional body and the exact invitation, without duplicate commits", () => {
  const world = fixture();
  const found = { op: "found", name: "Maritime Forum", actorPolity: canada, invitees: [us], purpose: ["Shipping"] };
  const draft = previewInstitutionEvents(world, [event([found])], human);
  const forum = resolveInstitutionRecord(draft, "Maritime Forum");
  assert.equal(forum.status, "provisional");
  assert.equal(forum.members.length, 1);
  const [pending] = Object.values(forum.lifecycleCases);
  const context = institutionEventContext({ world: draft, people: [human], events: [event([found])] });
  assert.ok(context.includes(pending.id));
  assert.ok(!institutionEventContext({ world: draft }).includes(pending.id), "no private case without its event");
  assert.ok(!institutionEventContext({ world: draft, events: [event([found])], people: [us] }).includes(pending.id));
  const reply = { op: "respond", institutionId: forum.id, actorPolity: us, caseId: pending.id, decision: "accept" };
  const later = previewInstitutionEvents(reload(draft), [event([reply])], human);
  const committed = batch(world, found, reply);
  assert.deepEqual(committed.rejected, []);
  assert.deepEqual(resolveInstitutionRecord(later, forum.id), resolveInstitutionRecord(committed.world, forum.id));
  assert.equal(resolveInstitutionRecord(later, forum.id).status, "active");
  assert.equal(resolveInstitutionRecord(later, forum.id).members.length, 2);
  assert.equal(resolveInstitutionRecord(world, forum.id), null);
  assert.equal(batch(later, reply).applied.length, 0);
});

const vote = (world, dissent = false) => {
  const [motion] = Object.values(club(world).proposals);
  const args = { institutionId: id, proposalId: motion.id, date };
  for (const polity of motion.voting.eligibleVoters) {
    world = castInstitutionProposalVote({ ...args, world, polity, choice: dissent && polity === canada ? "no" : "yes" }).world;
  }
  return closeInstitutionProposalVoting({ world, ...args });
};
const enact = world => implementInstitutionProposal({ world, institutionId: id, proposalId: Object.keys(club(world).proposals)[0], date });

test("a reform needs the charter vote, survives reload and preserves institution identity and permissions", () => {
  const world = fixture();
  const proposed = batch(world, { ...reform, members: [], charterPatch: { votingRule: "direct" } });
  assert.deepEqual(proposed.rejected, []);
  const waiting = reload(proposed.world);
  assert.equal(club(waiting).name, club(world).name);
  assert.equal(batch(waiting, reform).applied.length, 0);
  assert.throws(() => enact(waiting), /passed/);
  const rejected = vote(waiting, true);
  assert.equal(rejected.outcome.status, "failed");
  assert.throws(() => enact(rejected.world), /passed/);
  const passed = reload(vote(waiting).world);
  const done = enact(passed);
  assert.equal(done.implementation.status, "complete");
  const final = reload(done.world);
  const changed = club(final);
  assert.equal(changed.name, reform.name);
  assert.equal(changed.shortName, reform.shortName);
  for (const old of ["G7", "Group of Seven", "Seven States"]) assert.equal(resolveInstitutionRecord(final, old).id, id);
  for (const key of ["members", "channelId", "badgeKey", "leaders"]) assert.deepEqual(changed[key], club(world)[key]);
  assert.deepEqual(changed.charter.lifecycle, { ...club(world).charter.lifecycle, purpose: reform.purpose });
  assert.deepEqual(club(enact(final).world).aliases, changed.aliases);
  const invalid = reload(passed);
  Object.values(club(invalid).proposals)[0].voting.eligibleVoters = [us];
  assert.equal(enact(invalid).implementation.status, "blocked");
  const stale = reload(passed);
  club(stale).name = "Independent revision";
  assert.equal(enact(stale).implementation.status, "blocked");
  assert.equal(club(stale).name, "Independent revision");
});

test("reforms use the specific charter rule and refuse ineligible actors, identity collisions and phantom invitees", () => {
  const world = fixture();
  club(world).charter.proposalRules["charter-amendment"] = { type: "unspecified" };
  assert.equal(batch(world, reform).applied.length, 0);
  const active = fixture();
  const other = { op: "found", actorPolity: us, name: "Second body", shortName: "G8" };
  const two = batch(active, other).world;
  for (const operation of [
    reform, { ...other, name: "Duplicate", shortName: "Seven States" },
    { ...reform, shortName: "G9", actorPolity: ukraine },
    { ...invite, targetPolity: "Phantom polity" }, { ...invite, institutionId: "G7" },
    { ...other, name: "Another body", shortName: "AB", invitees: ["Phantom polity"] },
    { ...reform, name: "", shortName: "", purpose: [] },
  ]) assert.equal(batch(two, operation).rejected.length, 1, JSON.stringify(operation));
  const guest = applyInstitutionLifecycleImpactBatchCore({ world: active, date, playerCountry: human, people: [human, us], ops: [reform] });
  assert.equal(guest.applied.length, 0);
});

test("bounded directory prioritizes orders, scenario rules and authored events without disclosing private records", () => {
  const world = fixture();
  const record = club(world);
  record.lifecycleCases = { example: { id: "example", kind: "invitation", status: "pending", polity: human, reason: "PRIVATE", terms: "PRIVATE" } };
  record.proposals = { secret: { voting: { ballots: { yes: "PRIVATE" } } } };
  for (let i = 0; i < 50; i++) world.institutions.byId["example-" + i] = {
    ...record, id: "example-" + i, name: "Example " + i, aliases: [], shortName: "", priority: 100,
  };
  for (const options of [{ actions: [{ text: "Discuss G7." }] }, { scriptedBeats: [{ text: "Seven States" }] }, { rules: "Reform the Group of Seven." }]) {
    const text = institutionEventContext({ world: { ...world, simulationRules: options.rules }, people: [human], ...options });
    assert.ok(text.length <= 4200);
    assert.ok(!text.includes("PRIVATE"));
    const first = JSON.parse(text.split("\n")[1]);
    assert.equal(first.institutionId, id);
    assert.ok(first.roll.includes("Ukraine (participant)"));
    assert.equal(first.invitations, undefined);
  }
});
