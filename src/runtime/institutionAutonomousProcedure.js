/*! OpenHistoria ? native, source-fenced NPC Council procedure in the ordinary time skip.
 *
 * Reconciles A23/A24/A29's sponsor, member-amendment and review boundaries
 * against the canonical source-linked proposal ledger. The provider receives
 * ONE optional decision in jumpForward; native authority remains decisive.
 */
import { diffGameDays, parseGameDate } from "./gameDates.js";
import { humanCountriesOf } from "./humanPolities.js";
import { mutateCanonicalTurnState } from "./gameState.js";
import { normalizeInstitutions, validInstitutionSourceIssueRef } from "./institutions.js";
import { resolveCanonicalInstitutionIssue, institutionIssueDiscussionScope } from "./institutionIssueRouting.js";
import { institutionBallotTermsForProposal } from "./institutionProposition.js";
import {
  applyInstitutionGovernanceCommand,
  institutionCanTableProposal,
  institutionCanProposeAmendment,
  institutionVotingRuleForProposal,
} from "./institutionalGovernance.js";

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const lower = (v) => clean(v).toLocaleLowerCase();
const list = (v) => Array.isArray(v) ? v : [];
const DEBATE_DAYS = 7;
const MAX_REVIEW_ATTEMPTS = 3;
const ACTOR_LIMIT = 12;
const refDate = (value) => parseGameDate(value) ? clean(value) : "";
const ageOf = (start, end) => diffGameDays(start, end);

const sourceReceipt = (world, institution, proposal, date, humans) => list(institution?.agendaConsiderations).find((record) => {
  if (clean(record?.proposalId) !== clean(proposal?.id)) return false;
  const sources = list(proposal?.sourceEventIds).map(clean).filter(Boolean);
  const issueRef = record?.sourceIssueRef || "";
  if (issueRef) {
    // Standing-source proposals begin ONLY after an actual Council exchange.
    // Member-stake discussion never creates operational or treaty authority.
    if (!validInstitutionSourceIssueRef(issueRef) || clean(record?.sourceEventId)
      || proposal.sourceIssueRef !== issueRef || sources.length
      || proposal.type !== "declaration" || proposal.implementationMode !== "declaratory"
      || list(proposal.consequences).length) return false;
    const issue = resolveCanonicalInstitutionIssue({ world, date, issueRef });
    if (!issue || !institutionIssueDiscussionScope(world, institution, issue, humans)) return false;
  } else if (!clean(record?.sourceEventId) || proposal.sourceIssueRef
    || sources.length !== 1 || sources[0] !== clean(record.sourceEventId)) return false;
  const direct = record.decision === "proposed"
    && clean(record.actorPolity) === clean(proposal.createdBy)
    && clean(record.date) === clean(proposal.createdDate);
  const deliberated = record.decision === "discussed"
    && record.dialogueStatus === "closed"
    && Number(record.dialogueTurns) >= 1 && Number(record.dialogueTurns) <= 3
    && clean(record.dialogueLastDate) === clean(proposal.createdDate)
    && clean(record.dialogueProposalSponsor) === clean(proposal.createdBy);
  return (!issueRef && direct) || deliberated;
}) || null;

const memberAmenders = (institution, proposal, humans) => {
  const sponsorKeys = new Set([proposal.createdBy, ...list(proposal.sponsorPolities)].map(lower));
  return list(institution.members).map((m) => clean(m.polity))
    .filter((actor, i, names) => actor && names.indexOf(actor) === i
      && !humans.has(lower(actor)) && !sponsorKeys.has(lower(actor))
      && institutionCanProposeAmendment(institution, actor, proposal))
    .slice(0, ACTOR_LIMIT);
};

const validOffer = (proposal) => {
  const offer = proposal?.autonomousAmendmentOpportunity;
  if (!offer) return true;
  if (!["offered", "declined", "refused", "amended", "expired"].includes(offer.status)
    || !refDate(offer.offeredDate) || (offer.status === "offered" && offer.resolvedDate)
    || (offer.status !== "offered" && !refDate(offer.resolvedDate))
    || (offer.resolvedDate && ageOf(offer.offeredDate, offer.resolvedDate) < 0)) return false;
  if (offer.status === "amended") return Boolean(offer.actorName && offer.amendmentId
    && list(proposal.amendments).some((m) => clean(m.id) === clean(offer.amendmentId)
      && lower(m.proposedBy) === lower(offer.actorName)));
  return !offer.amendmentId && !offer.actorName;
};

const reviewContext = (proposal, amendment) => {
  // Do not truncate authored legal terms or a structured consequence rewrite.
  // An incomplete dossier is never grounds for an autonomous legal decision.
  if (Array.isArray(amendment?.revision?.consequences)) return "";
  const text = JSON.stringify({
    title: proposal.title, type: proposal.type, summary: proposal.summary,
    implementationMode: proposal.implementationMode,
    consequences: proposal.consequences,
    acceptedAmendments: list(proposal.amendments).filter((m) => m.status === "accepted"),
    amendment: { id: amendment.id, proposedBy: amendment.proposedBy,
      text: amendment.text, revision: amendment.revision || null },
  });
  return text.length <= 6000 ? text : "";
};

export const collectAutonomousInstitutionProcedure = ({
  world = {}, date = "", playerCountry = "", humanCountries = [],
  maxMotions = 128,
} = {}) => {
  if (!refDate(date) || maxMotions < 1) return null;
  const humans = new Set([playerCountry, ...list(humanCountries)].map(lower).filter(Boolean));
  const candidates = [];
  const institutions = Object.values(world?.institutions?.byId || {})
    .filter((inst) => inst?.id && lower(inst.status || "active") === "active");
  for (const institution of institutions) for (const proposal of Object.values(institution.proposals || {})) {
    if (!proposal?.id || !["debate", "amendment"].includes(lower(proposal.status))) continue;
    const receipt = sourceReceipt(world, institution, proposal, date, humans);
    if (!receipt || !clean(proposal.createdBy) || humans.has(lower(proposal.createdBy))) continue;
    if (!institutionCanTableProposal(institution, proposal.createdBy, proposal)) continue;
    if (institutionVotingRuleForProposal(institution, proposal).type === "unspecified") continue;
    const days = ageOf(proposal.createdDate, date);
    if (days === null || days < DEBATE_DAYS) continue;
    if (!validOffer(proposal)) continue;
    if (refDate(proposal.autonomousSubmissionDeclinedDate)) continue;
    const base = {
      institutionId: clean(institution.id), institutionName: clean(institution.name),
      proposalId: clean(proposal.id), proposalTitle: clean(proposal.title),
      ...(receipt.sourceIssueRef
        ? { sourceIssueRef: receipt.sourceIssueRef } : { sourceEventId: clean(receipt.sourceEventId) }),
      sponsor: clean(proposal.createdBy), proposalCreatedDate: clean(proposal.createdDate),
    };
    const pending = list(proposal.amendments)
      .filter((amendment) => lower(amendment.status || "proposed") === "proposed");
    if (pending.length) {
      const sponsor = [proposal.createdBy, ...list(proposal.sponsorPolities)].map(clean)
        .find((actor) => actor && !humans.has(lower(actor)) && institutionCanTableProposal(institution, actor, proposal));
      if (!sponsor) continue;
      for (const amendment of pending) {
        const attempts = Number(amendment.autonomousReviewAttempts) || 0;
        const legalTerms = reviewContext(proposal, amendment);
        if (attempts >= MAX_REVIEW_ATTEMPTS || !legalTerms
          || ageOf(amendment.proposedDate, date) < 1) continue;
        candidates.push({
          ...base, kind: "sponsor-review", amendmentId: clean(amendment.id),
          amendmentDate: clean(amendment.proposedDate), amendmentProposer: clean(amendment.proposedBy),
          legalTerms, reviewAttempts: attempts, eligibleActors: [sponsor],
        });
      }
      continue;
    }
    if (lower(proposal.status) !== "debate") continue;
    // A sponsor must not submit the instant an amendment is resolved. Native
    // completion of sponsor review is its own procedural decision, and another
    // full Council turn must pass before the sponsor can authorize the ballot.
    if (list(proposal.amendments).some((amendment) => amendment.resolvedDate
      && (ageOf(amendment.resolvedDate, date) === null
        || ageOf(amendment.resolvedDate, date) < 1))) continue;
    const legalTerms = institutionBallotTermsForProposal(proposal);
    if (!legalTerms) continue;
    const actors = memberAmenders(institution, proposal, humans);
    if (actors.length && !proposal.autonomousAmendmentOpportunity) {
      candidates.push({ ...base, kind: "member-amendment", legalTerms, eligibleActors: actors });
      continue;
    }
    const offer = proposal.autonomousAmendmentOpportunity;
    // Even an imported "expired" receipt must respect the constitutional
    // separation between member opportunity and sponsor submission. Its
    // resolvedDate cannot be now or in the future, and an invalid game date
    // is never implicit permission for a vote.
    if (offer) {
      const offeredAge = ageOf(offer.offeredDate, date);
      const resolvedAge = offer.resolvedDate ? ageOf(offer.resolvedDate, date) : offeredAge;
      if (offeredAge === null || offeredAge < 1
        || resolvedAge === null || resolvedAge < 1) continue;
    }
    candidates.push({
      ...base, kind: "sponsor-submit", legalTerms,
      eligibleActors: [clean(proposal.createdBy)],
    });
  }
  const order = { "sponsor-review": 0, "member-amendment": 1, "sponsor-submit": 2 };
  return candidates
    .sort((a, b) => order[a.kind] - order[b.kind]
      || a.proposalCreatedDate.localeCompare(b.proposalCreatedDate)
      || a.institutionId.localeCompare(b.institutionId)
      || a.proposalId.localeCompare(b.proposalId))
    .slice(0, maxMotions)[0] || null;
};

const recordOffer = (world, candidate, date, status = "offered", extra = {}) => {
  const institutions = normalizeInstitutions(world.institutions, world);
  const proposal = institutions.byId[candidate.institutionId]?.proposals?.[candidate.proposalId];
  if (!proposal || proposal.autonomousAmendmentOpportunity) return null;
  proposal.autonomousAmendmentOpportunity = {
    status, offeredDate: date,
    ...(status !== "offered" ? { resolvedDate: date } : {}),
    ...extra,
  };
  institutions.byId[candidate.institutionId].lastUpdatedDate = date;
  return { ...world, institutions };
};

export const applyAutonomousInstitutionProcedure = ({
  world: worldInput = {}, chats: chatsInput = [], events: eventsInput = [],
  date = "", sourceCheckedDate = "", playerCountry = "", humanCountries = [],
  candidate = null, action = null,
} = {}) => {
  if (!candidate?.kind || !refDate(date) || !refDate(sourceCheckedDate)
    || ageOf(sourceCheckedDate, date) === null || ageOf(sourceCheckedDate, date) < 0)
    return { changed: false, reason: "No valid institution procedural opportunity and date." };
  const current = collectAutonomousInstitutionProcedure({
    world: worldInput, date: sourceCheckedDate, playerCountry, humanCountries,
  });
  if (!current || JSON.stringify(current) !== JSON.stringify(candidate))
    return { changed: false, reason: "The exact source, sponsor, amendment rights or legal proposition changed." };
  const type = clean(action?.type);
  const actor = clean(action?.actorName);
  let world = worldInput;
  let chats = chatsInput;
  let events = eventsInput;
  let decision = "";
  let proposal = null;
  let amendment = null;
  if (candidate.kind === "member-amendment") {
    if (type === "institution_amendment"
      && clean(action.proposalId) === current.proposalId
      && current.eligibleActors.some((name) => lower(name) === lower(actor))
      && clean(action.amendmentText) && clean(action.amendmentText).length <= 4000) {
      try {
        const applied = applyInstitutionGovernanceCommand({
          world, chats, events, date, institutionId: current.institutionId, playerCountry,
          command: { type: "amendment", proposalId: current.proposalId,
            proposer: actor, amendment: { text: clean(action.amendmentText) } },
        });
        ({ world, chats, events, proposal, amendment } = applied);
        decision = "amended";
      } catch {
        decision = "refused";
      }
    } else decision = type ? "refused" : "declined";
    // An independently offered member-amendment right is not approval:
    // a failed or missing decision leaves only a procedural consideration.
    const written = recordOffer(world, current, date, decision, amendment
      ? { actorName: actor, amendmentId: clean(amendment.id) } : {});
    if (!written) return { changed: false, reason: "Amendment consideration was already recorded." };
    world = written;
  } else if (candidate.kind === "sponsor-review") {
    const choice = type === "institution_resolve_amendment"
      && clean(action.proposalId) === current.proposalId
      && clean(action.amendmentId) === current.amendmentId
      && current.eligibleActors.some((name) => lower(name) === lower(actor))
      && ["accepted", "rejected"].includes(lower(action.amendmentStatus))
      ? lower(action.amendmentStatus) : "";
    if (choice) {
      try {
        const applied = applyInstitutionGovernanceCommand({
          world, chats, events, date, institutionId: current.institutionId, playerCountry,
          command: { type: "amendment-status", proposalId: current.proposalId,
            amendmentId: current.amendmentId, requester: actor, status: choice },
        });
        ({ world, chats, events, proposal, amendment } = applied);
        decision = choice;
      } catch {
        decision = "unanswered";
      }
    } else decision = "unanswered";
    if (decision === "unanswered") {
      const institutions = normalizeInstitutions(world.institutions, world);
      const target = institutions.byId[current.institutionId]?.proposals?.[current.proposalId];
      const pending = list(target?.amendments).find((item) => clean(item.id) === current.amendmentId
        && lower(item.status) === "proposed");
      if (!pending) return { changed: false, reason: "Review target is no longer a pending amendment." };
      pending.autonomousReviewAttempts = Math.min(MAX_REVIEW_ATTEMPTS, current.reviewAttempts + 1);
      world = { ...world, institutions };
    }
  } else if (candidate.kind === "sponsor-submit") {
    if (type === "institution_submit_proposal"
      && clean(action.proposalId) === current.proposalId
      && lower(actor) === lower(current.sponsor)) {
      try {
        const applied = applyInstitutionGovernanceCommand({
          world, chats, events, date, institutionId: current.institutionId, playerCountry,
          command: { type: "submit-for-vote", proposalId: current.proposalId, requester: actor },
        });
        ({ world, chats, events, proposal } = applied);
        decision = "submitted";
        const offer = world.institutions?.byId?.[current.institutionId]?.proposals?.[current.proposalId]?.autonomousAmendmentOpportunity;
        if (offer?.status === "offered") {
          const institutions = normalizeInstitutions(world.institutions, world);
          institutions.byId[current.institutionId].proposals[current.proposalId].autonomousAmendmentOpportunity =
            { ...offer, status: "expired", resolvedDate: date };
          world = { ...world, institutions };
        }
      } catch {
        return { changed: false, reason: "Charter or amendment rules rejected sponsor submission." };
      }
    } else if (!type && lower(actor) === lower(current.sponsor)) {
      // An explicitly named sponsor's decline is not a provider failure.
      const institutions = normalizeInstitutions(world.institutions, world);
      const target = institutions.byId[current.institutionId]?.proposals?.[current.proposalId];
      if (!target) return { changed: false, reason: "Proposal disappeared." };
      target.autonomousSubmissionDeclinedDate = date;
      world = { ...world, institutions };
      decision = "declined";
    } else return { changed: false, reason: "Only this proposal's eligible sponsor can submit it for voting." };
  } else return { changed: false, reason: "Unknown native procedural stage." };
  return {
    changed: true, world, chats, events, decision, proposal, amendment,
    institutionId: current.institutionId, proposalId: current.proposalId,
  };
};

// For a model/provider failure, record that the independent member had an
// opportunity presented on this skip, NOT that it consented or declined.
// After at least one later game day, the sponsor may make its own decision.
export const applyUnansweredMemberAmendmentOffer = (options = {}) => {
  if (options.candidate?.kind !== "member-amendment") return { changed: false };
  const current = collectAutonomousInstitutionProcedure({
    world: options.world, date: options.sourceCheckedDate,
    playerCountry: options.playerCountry, humanCountries: options.humanCountries,
  });
  if (!current || JSON.stringify(current) !== JSON.stringify(options.candidate)
    || ageOf(options.sourceCheckedDate, options.date) < 0) return { changed: false };
  const world = recordOffer(options.world, current, options.date, "offered");
  return world ? { changed: true, world, chats: options.chats, events: options.events, decision: "offered" }
    : { changed: false };
};

export const commitAutonomousInstitutionProcedure = async ({
  date = "", sourceCheckedDate = "", sourceGameRound = null,
  playerCountry = "", expectedGameId = "", candidate = null,
  action = null, offerOnly = false,
} = {}) => {
  let result = null;
  const committed = await mutateCanonicalTurnState(({ world, chats, events, game }) => {
    const before = Number(sourceGameRound);
    const after = Number(game?.round);
    if (!refDate(date) || clean(game?.gameDate) !== clean(date)
      || clean(game?.country) !== clean(playerCountry)
      || !refDate(sourceCheckedDate)
      || sourceGameRound == null || !Number.isInteger(before) || !Number.isInteger(after)
      || after !== before + 1) return null;
    const input = { world, chats, events, date, sourceCheckedDate,
      playerCountry, humanCountries: humanCountriesOf(game), candidate, action };
    result = offerOnly ? applyUnansweredMemberAmendmentOffer(input)
      : applyAutonomousInstitutionProcedure(input);
    return result.changed ? { world: result.world, chats: result.chats, events: result.events } : null;
  }, { expectedGameId });
  return {
    committed: Boolean(result?.changed && !committed?.skipped),
    canonical: committed?.published === false ? null : committed,
    decision: result?.decision || "", reason: result?.reason || "",
    institutionId: result?.institutionId || "", proposalId: result?.proposalId || "",
  };
};
