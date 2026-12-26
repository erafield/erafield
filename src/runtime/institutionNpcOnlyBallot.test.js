import test from "node:test";
import assert from "node:assert/strict";
import {
  collectAutonomousInstitutionBallotWork,
  routeAutonomousBallotVotes,
} from "../Game/AI/institutionAutonomy.js";
import { applyInstitutionGovernanceCommand, settleInstitutionBallotsCore } from "./institutionalGovernance.js";
import { filterChatsVisibleToPolity } from "./institutionChatVisibility.js";
import { institutionHasHumanStake } from "./institutions.js";

const npcWorld = () => ({ institutions: { byId: {
  "outside-council": {
    id: "outside-council", name: "Neutral States Council", status: "active",
    members: [
      { polity: "Islandia", status: "member" },
      { polity: "Northland", status: "member" },
    ],
    charter: {
      votingRule: { type: "simple-majority", quorum: 1, eligibleStatuses: ["member"] },
    },
    proposals: {
      decision: {
        id: "decision", title: "Council transparency statement",
        type: "declaration", summary: "Publish audited statement.",
        createdBy: "Islandia", sponsorPolities: ["Islandia"],
        status: "formalized", sourceEventIds: ["native-public-event"],
      },
    },
  },
} } });
const open = () => applyInstitutionGovernanceCommand({
  world: npcWorld(), chats: [], events: [],
  institutionId: "outside-council", playerCountry: "Humania", date: "2026-12-01",
  command: { type: "open-voting", proposalId: "decision" },
});

test("NPC-only Council ballot is picked only for autonomous full-world scope, never for an unrelated interactive session", () => {
  const opened = open();
  const institution = opened.world.institutions.byId["outside-council"];
  assert.equal(institutionHasHumanStake(institution, ["Humania"]), false);
  assert.deepEqual(collectAutonomousInstitutionBallotWork(opened.world, ["Humania"]), []);
  const work = collectAutonomousInstitutionBallotWork(opened.world, ["Humania"], { includeNpcOnly: true });
  assert.equal(work.length, 1);
  assert.equal(work[0].institutionId, "outside-council");
  assert.deepEqual(work[0].actors, ["Islandia", "Northland"]);
  assert.equal(work[0].person, "Humania", "host has a canonical write context, but no membership is invented");
  assert.equal(filterChatsVisibleToPolity(opened.chats, opened.world, "Humania").length, 0,
    "NPC-only Council transcript must remain private even when the canonical thread exists");
  assert.equal(routeAutonomousBallotVotes(work, [
    { type: "institution_vote", proposalId: "decision", actorName: "Humania", voteChoice: "yes" },
  ]).unmatched.length, 1, "outsider/human vote must never be routed to the Council");
});

test("human-affiliated ballots keep precedence when autonomous world scope includes NPC-only Councils", () => {
  const outside = open().world.institutions.byId["outside-council"];
  const local = structuredClone(outside);
  local.id = "human-council";
  local.members.push({ polity: "Humania", status: "member" });
  local.proposals.decision.voting.eligibleVoters.push("Humania");
  const world = { institutions: { byId: { "outside-council": outside, "human-council": local } } };
  assert.equal(institutionHasHumanStake(local, ["Humania"]), true);
  const work = collectAutonomousInstitutionBallotWork(world, ["Humania"], {
    includeNpcOnly: true, maxInstitutions: 1,
  });
  assert.equal(work.length, 1);
  assert.equal(work[0].institutionId, "human-council", "bounded request must prioritize player-affiliated ballot");
  assert.deepEqual(work[0].actors, ["Islandia", "Northland"]);
});

test("NPC-only Council ballot settlement closes lawful results with no human vote and no world-scale blanket settlement by default", () => {
  const opened = open();
  const before = settleInstitutionBallotsCore({
    world: opened.world, chats: opened.chats, events: opened.events,
    date: "2026-12-02", playerCountry: "Humania",
  });
  assert.equal(before.closed.length, 0, "ordinary player-facing settlement does not act on remote institutions");

  const withBallots = structuredClone(opened.world);
  withBallots.institutions.byId["outside-council"].proposals.decision.voting.ballots = {
    Islandia: { polity: "Islandia", choice: "yes", date: "2026-12-02" },
    Northland: { polity: "Northland", choice: "yes", date: "2026-12-02" },
  };
  const settled = settleInstitutionBallotsCore({
    world: withBallots, chats: opened.chats, events: opened.events,
    date: "2026-12-02", playerCountry: "Humania",
    includeNpcOnly: true,
  });
  assert.equal(settled.changed, true);
  assert.equal(settled.closed.length, 1);
  assert.equal(settled.closed[0].institutionId, "outside-council");
  assert.equal(settled.closed[0].status, "passed");
  assert.equal(settled.world.institutions.byId["outside-council"].members.some((m) => m.polity === "Humania"), false);
  assert.equal(filterChatsVisibleToPolity(settled.chats, settled.world, "Humania").length, 0);
});

test("an unadmitted human applicant's constitutional ballot is settled without misclassifying the institution as NPC-only", () => {
  const opened = open();
  const world = structuredClone(opened.world);
  const institution = world.institutions.byId["outside-council"];
  institution.lifecycleCases = {
    caseHumania: {
      id: "caseHumania", kind: "application", status: "pending-approval",
      polity: "Humania", initiatedBy: "Humania", proposalId: "decision",
    },
  };
  assert.equal(institution.members.some((m) => m.polity === "Humania"), false);
  assert.equal(institutionHasHumanStake(institution, ["Humania"]), true);
  const work = collectAutonomousInstitutionBallotWork(world, ["Humania"], { includeNpcOnly: true });
  assert.equal(work.length, 1);
  assert.deepEqual(work[0].actors, ["Islandia", "Northland"]);
  assert.equal(work[0].person, "Humania", "applicant context is explicitly preserved");
  institution.proposals.decision.voting.ballots = {
    Islandia: { polity: "Islandia", choice: "yes", date: "2026-12-02" },
    Northland: { polity: "Northland", choice: "yes", date: "2026-12-02" },
  };
  const settled = settleInstitutionBallotsCore({
    world, chats: opened.chats, events: opened.events,
    date: "2026-12-02", playerCountry: "Humania",
    includeNpcOnly: true,
  });
  assert.equal(settled.closed.length, 1, "human-applicant ballot is not abandoned");
  assert.equal(settled.closed[0].status, "passed");
  assert.equal(settled.world.institutions.byId["outside-council"].members.some((m) => m.polity === "Humania"), false,
    "no implicit accession follows a generic declaration ballot");
});
