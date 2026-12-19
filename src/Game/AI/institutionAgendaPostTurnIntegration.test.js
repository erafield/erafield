import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { collectInstitutionAgendaOpportunities } from "../../runtime/institutionalAgendaOpportunities.js";
import { applyInstitutionAgendaDecision } from "../../runtime/institutionAgendaDecision.js";

const gameplay = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
const council = readFileSync(new URL("./institutionAgendaAfterTurn.js", import.meta.url), "utf8");
const transport = readFileSync(new URL("./institutionAgendaJump.js", import.meta.url), "utf8");
const postStart = gameplay.indexOf("export const runPostTurnInstitutionBallots = async");
const postEnd = gameplay.indexOf("// What an AI's reply does about a demand", postStart);
const post = gameplay.slice(postStart, postEnd);

test("time-skip diplomacy shares the institution decision with ordinary jumpForward, not a competing request", () => {
  assert.ok(postStart > 0 && postEnd > postStart);
  assert.match(gameplay, /await runPostTurnInstitutionBallots\(\{/);
  assert.match(post, /if \(work\.length && !signal\?\.aborted\)/);
  assert.equal((post.match(/runJsonTask\("chatActions",/g) || []).length, 1);
  assert.equal((post.match(/jumpTaskOptions\(requests, "institutionBallots"\)/g) || []).length, 1);
  assert.doesNotMatch(post, /collectInstitutionAgendaOpportunities|commitInstitutionAgendaDecision/);
  assert.match(gameplay, /const institutionAgendaOpportunity = !context\.amend/);
  assert.match(gameplay, /institutionalAgendaJumpDirective\(agendaForSegment\)/);
  assert.match(gameplay, /runJsonTask\(mode === "auto" \? "autoJumpForward" : "jumpForward"/);
  assert.match(gameplay, /agendaTool\(folded \? foldJumpTool\(tool, riders\) : tool\)/);
  assert.match(gameplay, /state\.institutionAgendaDecision = captured\.draft/);
  assert.match(gameplay, /institutionAgendaDecision: state\.institutionAgendaDecision \|\| null/);
  assert.match(gameplay, /collectInstitutionDialogueOpportunities\(\{/);
  assert.match(gameplay, /freshCandidates: prepareInstitutionAgenda\(agendaSourceArgs\)\.candidates/);
  assert.match(gameplay, /applyPostTurnInstitutionAgenda\(applied,/);
  assert.match(council, /const commitCouncilDecision = councilDraft\.candidate\?\.kind === "continuation"/);
  assert.match(council, /\? commitInstitutionDialogueDecision : commitInstitutionAgendaDecision/);
  assert.match(council, /await commitCouncilDecision\(\{/);
});

test("a fallback, a missing subdecision or an unauthorized provider field never creates a Council agenda receipt", () => {
  const accepted = gameplay.indexOf("const captured = captureInstitutionAgendaAnswer(");
  const remove = gameplay.indexOf("delete payload.institutionAgenda", accepted);
  assert.ok(accepted > 0 && remove > accepted);
  const postWrite = council;
  assert.match(postWrite, /const action = procedure\s*\? institutionProcedureActionFromJump\(/);
  assert.match(postWrite, /const agendaActions = procedure \? null\s*: institutionAgendaActionsFromJump\(/);
  assert.match(postWrite, /const commitCouncilDecision = councilDraft\.candidate\?\.kind === "continuation"/);
  assert.match(postWrite, /const result = await commitAutonomousInstitutionProcedure\(/);
  assert.match(postWrite, /offerOnly: true/);
  assert.match(postWrite, /const invalidReview = procedure && councilDraft\.candidate\?\.kind === "sponsor-review" && action === null/);
  assert.match(postWrite, /if \(openingResult !== null \|\| \(procedure && \(action !== null \|\| invalidReview\)\) \|\| \(!procedure && agendaActions !== null\)\)/);
  assert.match(postWrite, /openingResult = councilDraft\.candidate\?\.kind === "opening-issue"/);
  assert.match(postWrite, /await commitInstitutionOpeningIssueDecision\(\{ \.\.\.common, result: openingResult \}\)/);
  assert.match(postWrite, /action: invalidReview \? \{ type: "" \} : action/);
  assert.match(postWrite, /expectedGameId: applyArgs\.campaignId/);
  assert.match(postWrite, /const councilDate = applied\?\.game\?\.gameDate/);
  assert.match(postWrite, /const councilPlayer = applied\?\.game\?\.country/);
  assert.match(gameplay, /if \(isFinalSegment && !context\.amend\) \{\s*state\.institutionAgendaDecision = null;\s*state\.institutionAgendaCandidate = null;/);
  assert.match(transport, /generation\?\.source !== "ai"/);
});

test("NPC member amendment, sponsor review, sponsor submission and new Council conversations all share one jumpForward decision", () => {
  assert.match(gameplay, /collectAutonomousInstitutionProcedure\(\{/);
  assert.match(gameplay, /collectInstitutionDialogueOpportunities\(\{/);
  assert.match(gameplay, /freshCandidates: prepareInstitutionAgenda\(agendaSourceArgs\)\.candidates/);
  assert.match(gameplay, /institutionAgendaCandidate: state\.institutionAgendaCandidate \|\| null/);
  assert.match(council, /const action = procedure\s*\? institutionProcedureActionFromJump\(/);
  assert.match(council, /offerOnly: true/);
  assert.match(gameplay, /includeNpcOnly: true/);
  const accepted = gameplay.indexOf("const captured = captureInstitutionAgendaAnswer(");
  assert.ok(accepted > 0);
  assert.match(gameplay.slice(accepted, accepted + 1200), /delete payload\.institutionAgenda/);
  const after = gameplay.slice(gameplay.indexOf("const afterJumpWritten ="), gameplay.indexOf("reportJumpRequests(requests);"));
  assert.equal((after.match(/runPostTurnInstitutionBallots\(\{/g) || []).length, 1);
  assert.equal((council.match(/commitAutonomousInstitutionProcedure\(\{/g) || []).length, 2);
  assert.doesNotMatch(council, /runJsonTask\(|callAIWithTaskLimit\(/);
  assert.equal((post.match(/runJsonTask\("chatActions",/g) || []).length, 1,
    "procedure may not create a second independent post-turn conversation request");
});

test("only formal constitutional ballots reserve a post-turn provider request", () => {
  const fnStart = gameplay.indexOf("const institutionPostTurnWorkDue =");
  const fnEnd = gameplay.indexOf("const createJumpRequests =", fnStart);
  const due = gameplay.slice(fnStart, fnEnd);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  assert.match(due, /collectAutonomousInstitutionBallotWork/);
  assert.doesNotMatch(due, /collectInstitutionAgendaOpportunities/);
  assert.equal((gameplay.match(/reserveInstitutionBallot: institutionPostTurnWorkDue\(/g) || []).length, 4);
  assert.equal((gameplay.match(/budget\.reserve\("institutionBallots", 1\)/g) || []).length, 1);
});

test("a recent public charter-matching event can start a Council discussion on its own", () => {
  const event = {
    id: "major-drone-incursion", title: "Border surveillance disrupted by drones",
    description: "Security forces report border surveillance gaps.",
    date: "2026-11-20", importance: "major", source: "simulation",
  };
  const council = {
    id: "border", name: "Border Surveillance Council", status: "active",
    charter: { lifecycle: { purpose: ["Border surveillance and regional security"] } },
    members: [
      { polity: "Humania", status: "member" },
      { polity: "Memberland", status: "member" },
    ],
    proposals: {},
  };
  const world = { institutions: { byId: { border: council } } };
  const data = { world, events: [event], chats: [] };
  const [candidate] = collectInstitutionAgendaOpportunities({
    ...data, playerCountry: "Humania", humanCountries: ["Humania"],
    date: "2026-11-23", maxInstitutions: 1,
  });
  assert.ok(candidate);
  assert.deepEqual(candidate.eligibleActors, ["Memberland"]);
  const outcome = applyInstitutionAgendaDecision({
    ...data, playerCountry: "Humania", humanCountries: ["Humania"],
    date: "2026-11-23", candidate,
    actions: [{ type: "send_message", actorName: "Memberland", content: "Members, the surveillance incident warrants our Council's attention." }],
  });
  assert.equal(outcome.changed, true);
  assert.equal(outcome.decision, "discussed");
  assert.equal(outcome.proposal, null);
  assert.ok(outcome.chats.some((chat) => chat.institutionId === "border"));
  assert.equal(outcome.world.institutions.byId.border.agendaConsiderations[0].sourceEventId, event.id);
  const after = collectInstitutionAgendaOpportunities({
    world: outcome.world, events: outcome.events, playerCountry: "Humania", date: "2026-11-23",
  });
  assert.deepEqual(after, [], "the native receipt prevents repeating the same event as new business");
});

test("world events alone cannot create an institutional collective resolution or bypass human control", () => {
  const world = { institutions: { byId: { forum: {
    id: "forum", name: "Multilateral Forum", status: "active",
    members: [{ polity: "Humania", status: "member" }, { polity: "Guest", status: "member" }],
    charter: { lifecycle: { agendaTopics: ["humanitarian coordination"] } },
  } } } };
  const event = {
    id: "coordination-1", date: "2026-11-22", title: "Humanitarian coordination meeting announced",
    importance: "major", source: "simulation", description: "Member states plan consultation.",
  };
  const eligible = collectInstitutionAgendaOpportunities({
    world, events: [event], playerCountry: "Humania", humanCountries: ["Guest"], date: "2026-11-23",
  });
  assert.deepEqual(eligible, [], "no AI member is eligible when every government is human-controlled");
});

test("an entirely NPC-run Council can initiate and file its own agenda while the player is an outsider", () => {
  const event = {
    id: "remote-border-incident", date: "2026-11-22",
    title: "Border surveillance disrupted",
    description: "Security analysts confirm border surveillance failures.",
    importance: "major", source: "simulation",
  };
  const council = {
    id: "regional-forum", name: "Regional Forum", status: "active",
    charter: { lifecycle: { purpose: ["Border surveillance"] } },
    members: [
      { polity: "NPC One", status: "member" },
      { polity: "NPC Two", status: "member" },
    ], proposals: {},
  };
  const base = { world: { institutions: { byId: { "regional-forum": council } } }, events: [event], chats: [] };
  const [candidate] = collectInstitutionAgendaOpportunities({
    world: base.world, events: base.events, date: "2026-11-23",
    playerCountry: "Humania", humanCountries: ["Humania"],
  });
  assert.deepEqual(candidate.eligibleActors, ["NPC One", "NPC Two"]);
  for (const [kind, actions] of [
    ["discussed", [{ type: "send_message", actorName: "NPC One", content: "Let us review the border surveillance failures as a Council." }]],
    ["proposed", [{
      type: "institution_lodge_proposal", actorName: "NPC One",
      proposalType: "declaration", title: "Joint border assurance",
      summary: "Members should establish an independent cross-border surveillance review.",
    }]],
  ]) {
    const result = applyInstitutionAgendaDecision({
      ...base, playerCountry: "Humania", humanCountries: ["Humania"],
      date: "2026-11-23", candidate, actions,
    });
    assert.equal(result.changed, true);
    assert.equal(result.decision, kind);
    assert.equal(result.world.institutions.byId["regional-forum"].agendaConsiderations[0].sourceEventId, event.id);
    assert.ok(result.chats.some((chat) => chat.institutionId === "regional-forum"));
    assert.equal(result.world.institutions.byId["regional-forum"].members.some((member) => member.polity === "Humania"), false);
    assert.equal(kind === "proposed", Boolean(result.proposal));
  }
});

test("month-long time skip retains source-date admission while rechecking present institutions", () => {
  const world = { institutions: { byId: {
    council: {
      id: "council", name: "Regional Border Council", status: "active",
      charter: { lifecycle: { purpose: ["Border surveillance and regional security"] } },
      members: [
        { polity: "Humania", status: "member" },
        { polity: "Memberland", status: "member" },
      ],
      proposals: {},
    },
  } } };
  const events = [{
    id: "border-incident-month", date: "2026-11-20",
    title: "Border surveillance disrupted",
    description: "Border surveillance gaps reported by Memberland.",
    importance: "major", source: "simulation",
  }];
  const candidate = collectInstitutionAgendaOpportunities({
    world, events, date: "2026-11-23", playerCountry: "Humania",
    humanCountries: ["Humania"],
  })[0];
  assert.ok(candidate);
  const actions = [{ type: "send_message", actorName: "Memberland", content: "Members, we must coordinate a security review." }];
  const expiredAtEnd = applyInstitutionAgendaDecision({
    world, events, date: "2026-12-23", candidate, playerCountry: "Humania",
    humanCountries: ["Humania"], actions,
  });
  assert.equal(expiredAtEnd.changed, false, "unbound source is stale at end-of-month");
  const inSameTurn = applyInstitutionAgendaDecision({
    world, events, date: "2026-12-23", sourceCheckedDate: "2026-11-23",
    candidate, playerCountry: "Humania", humanCountries: ["Humania"], actions,
  });
  assert.equal(inSameTurn.changed, true);
  assert.equal(inSameTurn.decision, "discussed");
  assert.equal(inSameTurn.world.institutions.byId.council.agendaConsiderations[0].date, "2026-12-23");
  assert.equal(applyInstitutionAgendaDecision({
    world: inSameTurn.world, events: inSameTurn.events, chats: inSameTurn.chats,
    date: "2026-12-23", sourceCheckedDate: "2026-11-23", candidate,
    playerCountry: "Humania", humanCountries: ["Humania"], actions,
  }).changed, false, "one canonical source cannot be re-initiated in the same or later round");
  assert.equal(applyInstitutionAgendaDecision({
    world, events, date: "2026-11-23", sourceCheckedDate: "2026-12-23", candidate,
    playerCountry: "Humania", humanCountries: ["Humania"], actions,
  }).changed, false, "source-selection date cannot come after the actual decision");
});


test("the one-slot decision has normal diagnostics at selection, tool offer, decoding, acceptance and canonical write", () => {
  for(const stage of ["Native selection.","Provider contract offered.","Provider answer decoded.",
    "Accepted segment result.","Native commit outcome.","Provider decision rejected by source or action decoder."]) {
    assert.ok((gameplay+council).includes("[Council agenda] "+stage),stage);
  }
  assert.match(gameplay,/selectInstitutionCouncilWork\(\{\s*freshCandidates: prepareInstitutionAgenda\(agendaSourceArgs\)\.candidates,/);
  assert.match(gameplay,/institutionAgendaCandidate\?\.sourceGameRound === Number\(baseGame\.round\)/);
  assert.match(gameplay,/nextWorld = prepareInstitutionAgenda\(\{ world: nextWorld, events: canonicalNextEvents,/);
});
