import assert from "node:assert/strict";
import test from "node:test";
import {
  collectAutonomousInstitutionBallotWork,
  institutionBallotWorkForProposal,
  autonomousInstitutionBallotDirective,
  interactiveInstitutionBallotDirective,
  routeAutonomousBallotVotes,
} from "./institutionAutonomy.js";
import {
  projectInstitutionProposition,
  INSTITUTION_BALLOT_TERMS_MAX_CHARS,
} from "../../runtime/institutionProposition.js";

const sampleCouncil = (id, proposal, members = ["Player", "Lithuania", "Estonia"]) => ({
  id, name: id, status: "active",
  members: members.map((polity) => ({ polity, status: "member" })),
  proposals: { [proposal.id]: proposal },
});
const makeProposal = (id = "joint-pact") => ({
  id, title: "Joint civil security arrangement",
  summary: "Civilian surveillance and coordination",
  implementationMode: "operational",
  consequences: [{
    id: "oversight-1", kind: "shared-project", payload: { op: "link", id: "observer-mission" },
  }],
  amendments: [
    { id: "a-accepted", status: "accepted", text: "An independent review is required before deployment.", revisionApplied: false },
    { id: "a-rejected", status: "rejected", text: "Permit arbitrary detention." },
  ],
  status: "voting",
  voting: { openedDate: "2026-01-08", eligibleVoters: ["Player", "Lithuania", "Estonia"], ballots: {} },
});
const worldWith = (entries) => ({ institutions: { schemaVersion: 1, byId: Object.fromEntries(entries) } });

test("post-turn and immediate voters see the same untruncated legal proposition, not the 600-char summary", () => {
  const proposal = makeProposal();
  const world = worldWith([["baltic", sampleCouncil("baltic", proposal)]]);
  const canonical = structuredClone(world);
  const [post] = collectAutonomousInstitutionBallotWork(world, ["Player"]);
  const immediate = institutionBallotWorkForProposal(world, "baltic", "joint-pact", ["Player"]);
  assert.ok(post && immediate);
  assert.equal(post.proposalTerms, immediate.proposalTerms);
  const dossier = JSON.parse(post.proposalTerms);
  assert.deepEqual(dossier, projectInstitutionProposition(proposal));
  assert.equal(dossier.acceptedAmendments.length, 1);
  assert.equal(dossier.acceptedAmendments[0].revisionApplied, false);
  assert.equal(dossier.consequences[0].payload.id, "observer-mission");
  assert.ok(!post.proposalSummary.includes("independent review"));
  for (const directive of [autonomousInstitutionBallotDirective([post]), interactiveInstitutionBallotDirective(immediate)]) {
    assert.match(directive, /independent review is required before deployment/i);
    assert.match(directive, /observer-mission/);
    assert.doesNotMatch(directive, /Permit arbitrary detention/);
  }
  assert.deepEqual(world, canonical, "pure ballot projection must not alter canonical institution state");
});

test("unfinished amendment or oversized canonical dossier refuses both AI vote routes instead of silently truncating", () => {
  for (const invalidate of [
    (proposal) => { proposal.amendments[0].status = "proposed"; },
    (proposal) => { proposal.summary += " X".repeat(INSTITUTION_BALLOT_TERMS_MAX_CHARS); },
  ]) {
    const proposal = makeProposal(); invalidate(proposal);
    const world = worldWith([["baltic", sampleCouncil("baltic", proposal)]]);
    assert.deepEqual(collectAutonomousInstitutionBallotWork(world, ["Player"]), []);
    assert.equal(institutionBallotWorkForProposal(world, "baltic", "joint-pact", ["Player"]), null);
    assert.equal(interactiveInstitutionBallotDirective({ proposalId: "joint-pact", actors: ["Lithuania"] }), "");
    assert.equal(autonomousInstitutionBallotDirective([{ proposalId: "joint-pact", actors: ["Lithuania"] }]), "");
  }
});

test("two Councils using the same proposal ID cannot send one actor two ambiguous ballot requests", () => {
  const first = makeProposal("shared-id");
  const second = makeProposal("shared-id");
  const world = worldWith([
    ["baltic", sampleCouncil("baltic", first)],
    ["regional", sampleCouncil("regional", second)],
  ]);
  const before = structuredClone(world);
  const work = collectAutonomousInstitutionBallotWork(world, ["Player"]);
  assert.deepEqual(work.map((item) => item.institutionId), ["baltic"]);
  assert.deepEqual(work[0].actors, ["Lithuania", "Estonia"]);
  assert.deepEqual(world, before);

  const ambiguous = [{ ...work[0], institutionId: "regional" }, work[0]];
  const attempted = [{ type: "institution_vote", proposalId: "shared-id", actorName: "Lithuania", voteChoice: "yes" }];
  const rejected = routeAutonomousBallotVotes(ambiguous, attempted);
  assert.deepEqual(rejected.unmatched, attempted);
  assert.equal(rejected.byInstitution.size, 0, "must fail closed, never use the first matching Council");

  const accepted = routeAutonomousBallotVotes(work, attempted);
  assert.deepEqual(accepted.unmatched, []);
  assert.equal(accepted.byInstitution.get("baltic")[0].actorName, "Lithuania");

  const after = structuredClone(world);
  after.institutions.byId.baltic.proposals["shared-id"].voting.ballots = {
    Lithuania: { polity: "Lithuania", choice: "yes" },
    Estonia: { polity: "Estonia", choice: "no" },
  };
  assert.deepEqual(collectAutonomousInstitutionBallotWork(after, ["Player"]).map((item) => item.institutionId), ["regional"]);
});

test("different human seats remain protected when legal ballot terms are required", () => {
  const proposal = makeProposal();
  const world = worldWith([["baltic", sampleCouncil("baltic", proposal)]]);
  const [work] = collectAutonomousInstitutionBallotWork(world, ["Player", "Lithuania"]);
  assert.deepEqual(work.actors, ["Estonia"]);
  assert.ok(work.proposalTerms);
  const asGuest = institutionBallotWorkForProposal(world, "baltic", "joint-pact", ["Lithuania", "Player"]);
  assert.deepEqual(asGuest.actors, ["Estonia"]);
});
