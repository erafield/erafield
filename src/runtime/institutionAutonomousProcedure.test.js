import test from "node:test";
import assert from "node:assert/strict";
import { collectInstitutionAgendaOpportunities } from "./institutionalAgendaOpportunities.js";
import { applyInstitutionAgendaDecision } from "./institutionAgendaDecision.js";
import { collectInstitutionDialogueOpportunities, applyInstitutionDialogueDecision } from "./institutionalDialogue.js";
import {
  collectAutonomousInstitutionProcedure,
  applyAutonomousInstitutionProcedure,
  applyUnansweredMemberAmendmentOffer,
} from "./institutionAutonomousProcedure.js";
import { applyInstitutionGovernanceCommand } from "./institutionalGovernance.js";
import { normalizeInstitutions } from "./institutions.js";
import { institutionProcedureActionFromJump, institutionalAgendaJumpDirective } from "../Game/AI/institutionAgendaJump.js";

const FIRST = "2026-11-23";
const WEEK = "2026-11-30";
const DAY2 = "2026-12-01";
const DAY3 = "2026-12-02";
const event = {
  id: "source-border-incident", title: "Border drone surveillance incident",
  description: "Border surveillance gaps affected neighboring patrols.",
  date: "2026-11-22", importance: "major", source: "simulation",
};
const fixture = ({ charter = true, members = null } = {}) => ({
  world: { institutions: { byId: { council: {
    id: "council", name: "Continental Security Council", status: "active",
    charter: {
      lifecycle: { purpose: ["Border surveillance"] },
      ...(charter ? { votingRule: { type: "simple-majority", quorum: 0.5, eligibleStatuses: ["member"] } } : {}),
    },
    members: members || [
      { polity: "Humania", status: "member" },
      { polity: "Eastmark", status: "member" },
      { polity: "Westland", status: "member" },
    ],
    proposals: {},
  } } } },
  events: [structuredClone(event)], chats: [],
});
const start = (f = fixture(), sponsor = "Eastmark") => {
  const picked = collectInstitutionAgendaOpportunities({
    world: f.world, events: f.events, date: FIRST,
    playerCountry: "Humania", humanCountries: ["Humania"],
  })[0];
  assert.ok(picked, "real public event is in charter remit");
  const result = applyInstitutionAgendaDecision({
    ...f, date: FIRST, playerCountry: "Humania", humanCountries: ["Humania"],
    candidate: picked, actions: [{
      type: "institution_lodge_proposal", actorName: sponsor,
      proposalType: "declaration", title: "Cross-border drone surveillance review",
      summary: "Members should establish a coordinated and independently auditable drone monitoring framework.",
    }],
  });
  assert.equal(result.changed, true, result.reason);
  assert.ok(result.proposal?.id);
  return result;
};
const select = (input, date = WEEK, humans = ["Humania"]) =>
  collectAutonomousInstitutionProcedure({
    world: input.world, date, playerCountry: "Humania", humanCountries: humans,
  });
const apply = (input, candidate, decision, date = WEEK, humans = ["Humania"]) =>
  applyAutonomousInstitutionProcedure({
    ...input, date, sourceCheckedDate: candidate?.selectedOn || date,
    playerCountry: "Humania", humanCountries: humans, candidate,
    action: decision,
  });
const invoke = (candidate, decision) => institutionProcedureActionFromJump({
  institutionId: candidate.institutionId, sourceEventId: candidate.sourceEventId,
  proposalId: candidate.proposalId, ...decision,
}, candidate);

test("seven-day debate and complete legal dossier precede any autonomous procedure", () => {
  const f = start();
  assert.equal(select(f, FIRST), null);
  assert.equal(select(f, "2026-11-29"), null);
  const slot = select(f);
  assert.equal(slot.kind, "member-amendment");
  assert.equal(slot.sourceEventId, event.id);
  assert.equal(slot.sponsor, "Eastmark");
  assert.deepEqual(slot.eligibleActors, ["Westland"]);
  assert.match(slot.legalTerms, /independently auditable/);
  const prompt = institutionalAgendaJumpDirective(slot);
  assert.match(prompt, /INDEPENDENT|independent/);
  assert.match(prompt, /one independent non-sponsor member/i);
  assert.match(prompt, /source-border-incident/);
  const saved = normalizeInstitutions(f.world.institutions, f.world);
  assert.deepEqual(saved.byId.council.agendaConsiderations[0], f.world.institutions.byId.council.agendaConsiderations[0]);
});

test("full native Council sequence: member amendment, sponsor acceptance, then explicit submission opens an actual human-inclusive ballot", () => {
  let f = start();
  let slot = select(f);
  assert.equal(slot.kind, "member-amendment");
  const amended = apply(f, slot, invoke(slot, {
    decision: "amend", actorName: "Westland",
    amendmentText: "Require civilian oversight and a published quarterly technical audit.",
  }));
  assert.equal(amended.changed, true, amended.reason);
  assert.equal(amended.decision, "amended");
  f = amended;
  let proposal = f.world.institutions.byId.council.proposals[amended.proposal.id];
  assert.equal(proposal.status, "amendment");
  assert.equal(proposal.amendments.length, 1);
  assert.equal(proposal.amendments[0].proposedBy, "Westland");
  assert.equal(proposal.autonomousAmendmentOpportunity.status, "amended");
  assert.equal(proposal.autonomousAmendmentOpportunity.amendmentId, proposal.amendments[0].id);
  assert.equal(select(f, WEEK), null, "newly proposed amendment cannot be reviewed on same day");
  slot = select(f, DAY2);
  assert.equal(slot.kind, "sponsor-review");
  assert.deepEqual(slot.eligibleActors, ["Eastmark"]);
  assert.equal(slot.amendmentId, proposal.amendments[0].id);
  assert.match(institutionalAgendaJumpDirective(slot), /requires the sponsor's actual political decision/);
  const reviewed = apply(f, slot, invoke(slot, {
    decision: "accept-amendment", actorName: "Eastmark", amendmentId: slot.amendmentId,
  }), DAY2);
  assert.equal(reviewed.changed, true, reviewed.reason);
  assert.equal(reviewed.decision, "accepted");
  f = reviewed;
  proposal = f.world.institutions.byId.council.proposals[amended.proposal.id];
  assert.equal(proposal.amendments[0].status, "accepted");
  assert.equal(proposal.status, "debate", "accepted amendment is not automatically submitted");
  assert.equal(select(f, DAY2), null, "no same-day review-to-ballot short circuit");
  slot = select(f, DAY3);
  assert.equal(slot.kind, "sponsor-submit");
  assert.match(slot.legalTerms, /quarterly technical audit/);
  assert.deepEqual(slot.eligibleActors, ["Eastmark"]);
  const sent = apply(f, slot, invoke(slot, {
    decision: "submit", actorName: "Eastmark",
  }), DAY3);
  assert.equal(sent.changed, true, sent.reason);
  assert.equal(sent.decision, "submitted");
  f = sent;
  proposal = f.world.institutions.byId.council.proposals[amended.proposal.id];
  assert.equal(proposal.status, "voting");
  assert.deepEqual(proposal.voting.eligibleVoters, ["Eastmark", "Humania", "Westland"]);
  assert.deepEqual(proposal.voting.ballots, {}, "AI has not fabricated anybody's ballot");
  assert.equal(select(f, DAY3), null, "cannot resubmit the same vote");
  assert.equal(f.chats.length, 1, "Council channel remains singular");
});

test("a declined independent amendment opportunity still requires sponsor authorization at a later date", () => {
  let f = start();
  const slot = select(f);
  const declined = apply(f, slot, invoke(slot, { decision: "decline" }));
  assert.equal(declined.changed, true, declined.reason);
  let proposal = declined.world.institutions.byId.council.proposals[f.proposal.id];
  assert.equal(proposal.autonomousAmendmentOpportunity.status, "declined");
  assert.equal(select(declined, WEEK), null);
  const sponsor = select(declined, DAY2);
  assert.equal(sponsor.kind, "sponsor-submit");
  assert.equal(apply(declined, sponsor, invoke(sponsor, { decision: "decline" }), DAY2).changed, false,
    "a sponsor decline with no verified sponsor cannot bind the government");
  const actual = apply(declined, sponsor, invoke(sponsor, {
    decision: "decline", actorName: "Eastmark",
  }), DAY2);
  assert.equal(actual.changed, true, actual.reason);
  proposal = actual.world.institutions.byId.council.proposals[f.proposal.id];
  assert.equal(proposal.status, "debate");
  assert.equal(proposal.autonomousSubmissionDeclinedDate, DAY2);
  assert.equal(select(actual, DAY3), null, "a named sponsor's refusal is respected, not overridden by a scheduler");
});

test("a missing provider answer records only a native procedural offer; later sponsor still must explicitly submit", () => {
  const f = start();
  const slot = select(f);
  const offered = applyUnansweredMemberAmendmentOffer({
    ...f, date: WEEK, sourceCheckedDate: WEEK,
    playerCountry: "Humania", humanCountries: ["Humania"],
    candidate: slot,
  });
  assert.equal(offered.changed, true);
  const proposal = offered.world.institutions.byId.council.proposals[f.proposal.id];
  assert.equal(proposal.autonomousAmendmentOpportunity.status, "offered");
  assert.equal(proposal.autonomousAmendmentOpportunity.resolvedDate, undefined,
    "no model output must never be mislabeled a decline or consent");
  assert.equal(select(offered, WEEK), null);
  const sponsor = select(offered, DAY2);
  assert.equal(sponsor.kind, "sponsor-submit");
  const submitted = apply(offered, sponsor, invoke(sponsor, {
    decision: "submit", actorName: "Eastmark",
  }), DAY2);
  assert.equal(submitted.changed, true, submitted.reason);
  const updated = submitted.world.institutions.byId.council.proposals[f.proposal.id];
  assert.equal(updated.autonomousAmendmentOpportunity.status, "expired");
  assert.equal(updated.status, "voting");
});

test("legal eligibility rejects human authority, missing charters, suspended sponsors and untrusted provenance", () => {
  const f = start();
  assert.equal(select(f, WEEK, ["Humania", "Westland"])?.kind, "sponsor-submit",
    "human member cannot be chosen as AI amender; native seven-day window still applies");
  const noRule = start(fixture({ charter: false }));
  assert.equal(select(noRule), null, "cannot infer voting rule");
  const suspended = structuredClone(f);
  suspended.world.institutions.byId.council.members.find((m) => m.polity === "Eastmark").status = "suspended";
  assert.equal(select(suspended), null);
  const forged = structuredClone(f);
  forged.world.institutions.byId.council.agendaConsiderations[0].actorPolity = "Otherland";
  assert.equal(select(forged), null);
  const noLink = structuredClone(f);
  noLink.world.institutions.byId.council.proposals[f.proposal.id].sourceEventIds = ["unrelated"];
  assert.equal(select(noLink), null);
  const wrongHuman = start(fixture({
    members: [
      { polity: "Humania", status: "member" },
      { polity: "Eastmark", status: "member" },
    ],
  }));
  assert.equal(select(wrongHuman).kind, "sponsor-submit", "no phantom independent AI member is invented");
  assert.equal(collectAutonomousInstitutionProcedure({
    world: wrongHuman.world, date: WEEK, playerCountry: "Eastmark",
    humanCountries: ["Humania", "Eastmark"],
  }), null, "human sponsor is never submitted by AI");
});

test("forged/oversized amendments and wrong source IDs are refused; the legal proposal stays unchanged", () => {
  const f = start();
  const slot = select(f);
  for (const raw of [
    { decision: "amend", actorName: "Humania", amendmentText: "Illegal human impersonation." },
    { decision: "amend", actorName: "Eastmark", amendmentText: "Sponsor bypass." },
    { decision: "amend", actorName: "Westland", amendmentText: "" },
    { decision: "amend", actorName: "Westland", amendmentText: "x".repeat(4001) },
    { decision: "submit", actorName: "Eastmark" },
  ]) assert.equal(invoke(slot, raw), null);
  assert.equal(institutionProcedureActionFromJump({
    institutionId: "council", sourceEventId: "forged-event", proposalId: slot.proposalId,
    decision: "amend", actorName: "Westland", amendmentText: "Change something.",
  }, slot), null);
  assert.equal(apply(f, { ...slot, proposalId: "forged" }, { type: "" }).changed, false);
  assert.equal(apply(f, slot, { type: "institution_vote", actorName: "Westland" }).changed, true,
    "invalid NPC formal action consumes only the independent-member procedural slot");
  const refused = apply(f, slot, { type: "institution_vote", actorName: "Westland" });
  const proposal = refused.world.institutions.byId.council.proposals[f.proposal.id];
  assert.equal(proposal.status, "debate");
  assert.equal(proposal.amendments.length, 0);
  assert.equal(proposal.autonomousAmendmentOpportunity.status, "refused");
});

test("pending amendment fails closed without eligible sponsor review, including structured consequence rewrites", () => {
  const f = start();
  const amended = apply(f, select(f), invoke(select(f), {
    decision: "amend", actorName: "Westland", amendmentText: "Add independent oversight.",
  }));
  const noSponsor = structuredClone(amended);
  noSponsor.world.institutions.byId.council.members.find((m) => m.polity === "Eastmark").status = "suspended";
  assert.equal(select(noSponsor, DAY2), null, "no sponsor means no autonomous amendment resolution");
  const revision = structuredClone(amended);
  revision.world.institutions.byId.council.proposals[f.proposal.id].amendments[0].revision =
    { consequences: [{ type: "custom", data: { x: 1 } }] };
  assert.equal(select(revision, DAY2), null, "a consequence rewrite requires external supervised review");
  const wrong = select(amended, DAY2);
  assert.equal(apply(amended, wrong, {
    type: "institution_resolve_amendment", actorName: "Humania", proposalId: wrong.proposalId,
    amendmentId: wrong.amendmentId, amendmentStatus: "accepted",
  }, DAY2).decision, "unanswered", "untrusted human decision is never taken as sponsor consent");
  const stuck = apply(amended, wrong, { type: "" }, DAY2);
  assert.equal(stuck.changed, true);
  assert.equal(stuck.world.institutions.byId.council.proposals[f.proposal.id].amendments[0].status, "proposed");
  assert.equal(stuck.world.institutions.byId.council.proposals[f.proposal.id].amendments[0].autonomousReviewAttempts, 1);
  assert.equal(select(stuck, DAY2).reviewAttempts, 1, "same-date review attempts are bounded by native count");
});

test("an explicit sponsor vote never casts or settles the human's vote", () => {
  const f = start(fixture({ members: [
    { polity: "Humania", status: "member" }, { polity: "Eastmark", status: "member" },
  ] }));
  const slot = select(f);
  assert.equal(slot.kind, "sponsor-submit");
  const sent = apply(f, slot, invoke(slot, {
    decision: "submit", actorName: "Eastmark",
  }));
  assert.equal(sent.changed, true, sent.reason);
  const proposal = sent.world.institutions.byId.council.proposals[f.proposal.id];
  assert.deepEqual(proposal.voting.eligibleVoters, ["Eastmark", "Humania"]);
  assert.deepEqual(proposal.voting.ballots, {});
  assert.equal(proposal.status, "voting");
  assert.throws(() => applyInstitutionGovernanceCommand({
    world: sent.world, chats: sent.chats, events: sent.events,
    institutionId: "council", playerCountry: "Humania", date: WEEK,
    command: { type: "vote", proposalId: proposal.id, polity: "Humania", choice: "yes", authority: "npc" },
  }), /cannot cast the player's/i);
});

test("a proposal genuinely negotiated in consecutive NPC Council dialogue retains exact provenance for sponsor procedure", () => {
  const initial = fixture();
  const openedForDiscussion = applyInstitutionAgendaDecision({
    ...initial, date: FIRST, playerCountry: "Humania", humanCountries: ["Humania"],
    candidate: collectInstitutionAgendaOpportunities({
      world: initial.world, events: initial.events, date: FIRST, playerCountry: "Humania",
      humanCountries: ["Humania"],
    })[0],
    actions: [{ type: "send_message", actorName: "Eastmark",
      content: "Our cross-border surveillance cannot remain this fragmented." }],
  });
  assert.equal(openedForDiscussion.changed, true);
  const thread = collectInstitutionDialogueOpportunities({
    world: openedForDiscussion.world, chats: openedForDiscussion.chats, events: openedForDiscussion.events,
    playerCountry: "Humania", humanCountries: ["Humania"], date: "2026-11-24",
  })[0];
  assert.equal(thread.kind, "continuation");
  const filed = applyInstitutionDialogueDecision({
    ...openedForDiscussion, date: "2026-11-24", sourceCheckedDate: "2026-11-24",
    playerCountry: "Humania", humanCountries: ["Humania"], candidate: thread,
    actions: [{ type: "institution_lodge_proposal", actorName: "Westland",
      proposalType: "declaration", title: "Joint incident review",
      summary: "Members must debate a common technical border surveillance reporting standard." }],
  });
  assert.equal(filed.changed, true, filed.reason);
  const root = filed.world.institutions.byId.council.agendaConsiderations[0];
  assert.equal(root.decision, "discussed", "conversation remains conversation, not a voted motion");
  assert.equal(root.dialogueStatus, "closed");
  assert.equal(root.dialogueProposalSponsor, "Westland");
  assert.equal(root.dialogueLastDate, "2026-11-24");
  assert.equal(root.proposalId, filed.proposal.id);
  const selected = select(filed, "2026-12-01");
  assert.equal(selected.kind, "member-amendment");
  assert.equal(selected.sponsor, "Westland");
  assert.deepEqual(selected.eligibleActors, ["Eastmark"]);
  const forged = structuredClone(filed);
  forged.world.institutions.byId.council.agendaConsiderations[0].dialogueProposalSponsor = "Eastmark";
  assert.equal(select(forged, "2026-12-01"), null, "a speaker mismatch cannot become procedural sponsorship");
  const normalized = normalizeInstitutions(filed.world.institutions, filed.world);
  assert.equal(normalized.byId.council.agendaConsiderations[0].dialogueProposalSponsor, "Westland");
});

test("an imported expired consideration cannot bypass the required later sponsor round", () => {
  const source = start();
  const tampered = structuredClone(source);
  tampered.world.institutions.byId.council.proposals[source.proposal.id].autonomousAmendmentOpportunity = {
    status: "expired", offeredDate: WEEK, resolvedDate: WEEK,
  };
  assert.equal(select(tampered, WEEK), null,
    "even valid-shaped expired receipts do not authorize an immediate same-date submission");
  assert.equal(select(tampered, DAY2)?.kind, "sponsor-submit",
    "the sponsor may decide on a later in-game date after the procedural window");
});

test("a saved Council agenda reaches a charter vote across reloads without inventing a human ballot", () => {
  const reload = ({ world, chats, events }) => {
    const saved = JSON.parse(JSON.stringify({ world, chats, events }));
    saved.world.institutions = normalizeInstitutions(saved.world.institutions, saved.world);
    return saved;
  };
  let state = reload(start());
  const channelId = state.chats[0].id;
  for (const [date, choice] of [
    [WEEK, { decision: "amend", actorName: "Westland", amendmentText: "Publish the annual civilian oversight report." }],
    [DAY2, { decision: "accept-amendment", actorName: "Eastmark" }],
    [DAY3, { decision: "submit", actorName: "Eastmark" }],
  ]) {
    const slot = select(state, date);
    assert.ok(slot, date);
    const action = invoke(slot, { ...choice, ...(slot.amendmentId ? { amendmentId: slot.amendmentId } : {}) });
    const result = apply(state, slot, action, date);
    assert.equal(result.changed, true, result.reason);
    state = reload(result);
    assert.equal(apply(state, slot, action, date).changed, false, "replay must be inert");
  }
  const motion = () => Object.values(state.world.institutions.byId.council.proposals)[0];
  const proposalId = motion().id;
  for (const polity of ["Eastmark", "Westland", "Humania"]) {
    assert.equal(motion().status, "voting");
    assert.equal(motion().voting.ballots.Humania, undefined);
    const outcome = applyInstitutionGovernanceCommand({
      ...state, institutionId: "council", playerCountry: "Humania", date: DAY3,
      command: { type: "vote", proposalId, polity, choice: "yes",
        authority: polity === "Humania" ? "player" : "npc", finalizeWhenComplete: true, implementWhenPassed: true },
    });
    if (polity === "Humania") assert.equal(outcome.outcome.status, "passed");
    state = reload(outcome);
  }
  assert.equal(state.chats.length, 1);
  assert.equal(state.chats[0].id, channelId);
  assert.equal(motion().amendments[0].status, "accepted");
  assert.equal(motion().status, "implementation");
  assert.equal(motion().implementation.status, "complete");
  assert.deepEqual(motion().implementation.pending, []);
});
