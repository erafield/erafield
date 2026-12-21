/*! Open Historia Continuum - formal institutional actions carried by Beta's one-request chat turn. */

export const INSTITUTION_CHAT_ACTION_KINDS = Object.freeze([
  "institution_lodge_proposal",
  "institution_submit_proposal",
  "institution_amendment",
  "institution_resolve_amendment",
  "institution_vote",
]);

const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => text(value).toLocaleLowerCase();
const clip = (value, max) => text(value).slice(0, max);


const institutionActionType = (entry) => lower(entry?.type ?? entry?.action ?? entry?.op);

// Only use a proposal's own fields. An empty optional summary sometimes
// accompanies a complete content field. Never borrow another speech or title.
const proposalText = (...values) => values.find(value => typeof value === "string" && value.trim()) || "";
const proposalTitle = entry => clip(proposalText(entry.title, entry.proposalTitle), 240);
const proposalSummary = entry => clip(proposalText(entry.summary, entry.content, entry.text), 2400);

// Use the normal task correction budget. On the final pass keep independent
// actions and let governance reject any remaining incomplete proposals.
export function checkCouncilProposals(payload, { finalAttempt }) {
  if (finalAttempt || !Array.isArray(payload?.actions)) return "";
  for (const action of payload.actions) {
    if (institutionActionType(action) !== "institution_lodge_proposal") continue;
    const reason = institutionChatActionValidationError(action);
    if (reason) return reason + " Keep the other actions unchanged. Each proposal needs its own title and a non-empty summary of what members would decide.";
  }
  return "";
}

export const institutionChatActionValidationError = (entry) => {
  const type = institutionActionType(entry);
  if (!INSTITUTION_CHAT_ACTION_KINDS.includes(type)) return "";
  const actorName = text(entry?.actorName ?? entry?.actor ?? entry?.speaker);
  if (!actorName) return `${type} requires actorName.`;
  if (type === "institution_lodge_proposal") {
    if (!proposalTitle(entry)) return "institution_lodge_proposal requires title.";
    if (!proposalSummary(entry)) return "institution_lodge_proposal requires summary.";
    return "";
  }
  const proposalId = clip(entry?.proposalId ?? entry?.proposal ?? entry?.targetProposalId, 160);
  if (!proposalId) return `${type} requires proposalId.`;
  if (type === "institution_amendment" && !clip(entry?.amendmentText ?? entry?.text ?? entry?.content, 4000)) return "institution_amendment requires amendmentText.";
  if (type === "institution_resolve_amendment") {
    if (!clip(entry?.amendmentId ?? entry?.amendment, 160)) return "institution_resolve_amendment requires amendmentId copied from the canonical proposal.";
    const status = lower(entry?.amendmentStatus ?? entry?.status);
    if (!["accepted", "rejected", "withdrawn"].includes(status)) return "institution_resolve_amendment requires amendmentStatus accepted, rejected, or withdrawn.";
  }
  if (type === "institution_vote") {
    const vote = lower(entry?.voteChoice ?? entry?.choice ?? entry?.optionRef);
    if (!["yes", "no", "abstain", "veto"].includes(vote)) return "institution_vote requires voteChoice yes, no, abstain, or veto.";
  }
  return "";
};

export const normalizeInstitutionChatAction = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  const type = lower(entry.type ?? entry.action ?? entry.op);
  if (!INSTITUTION_CHAT_ACTION_KINDS.includes(type)) return null;
  const actorName = text(entry.actorName ?? entry.actor ?? entry.speaker);
  if (!actorName) return null;
  const base = { type, actorName };

  if (type === "institution_lodge_proposal") {
    const title = proposalTitle(entry);
    const summary = proposalSummary(entry);
    if (!title || !summary) return null;
    return {
      ...base,
      title,
      summary,
      proposalType: clip(entry.proposalType ?? entry.kind ?? "resolution", 120) || "resolution",
    };
  }

  const proposalId = clip(entry.proposalId ?? entry.proposal ?? entry.targetProposalId, 160);
  if (!proposalId) return null;

  if (type === "institution_submit_proposal") return { ...base, proposalId };

  if (type === "institution_amendment") {
    const amendmentText = clip(entry.amendmentText ?? entry.text ?? entry.content, 4000);
    return amendmentText ? { ...base, proposalId, amendmentText } : null;
  }

  if (type === "institution_resolve_amendment") {
    const amendmentId = clip(entry.amendmentId ?? entry.amendment, 160);
    const amendmentStatus = lower(entry.amendmentStatus ?? entry.status);
    if (!amendmentId || !["accepted", "rejected", "withdrawn"].includes(amendmentStatus)) return null;
    return { ...base, proposalId, amendmentId, amendmentStatus };
  }

  const voteChoice = lower(entry.voteChoice ?? entry.choice ?? entry.optionRef);
  if (!["yes", "no", "abstain", "veto"].includes(voteChoice)) return null;
  return {
    ...base,
    proposalId,
    voteChoice,
    ...(text(entry.reason) ? { reason: clip(entry.reason, 1200) } : {}),
  };
};

export const partitionInstitutionChatActions = (actions) => {
  const formal = [];
  const conversational = [];
  for (const entry of Array.isArray(actions) ? actions : []) {
    const normalized = normalizeInstitutionChatAction(entry);
    if (normalized) { formal.push(normalized); continue; }
    const rawType = institutionActionType(entry);
    if (INSTITUTION_CHAT_ACTION_KINDS.includes(rawType)) {
      // Keep the harmless identity fields from a malformed formal action. Native
      // governance may be able to repair transport-only omissions when the
      // canonical target is unambiguous (for example a sponsor accepting the
      // only unresolved amendment but omitting amendmentId). The invalid marker
      // remains fail-closed authority: no repair is allowed without proving one
      // exact canonical target and the normal governance command still validates
      // the actor's authority.
      formal.push({
        type: "institution_invalid",
        rawType,
        actorName: text(entry?.actorName ?? entry?.actor ?? entry?.speaker),
        proposalId: clip(entry?.proposalId ?? entry?.proposal ?? entry?.targetProposalId, 160),
        amendmentId: clip(entry?.amendmentId ?? entry?.amendment, 160),
        amendmentStatus: lower(entry?.amendmentStatus ?? entry?.status),
        validationError: institutionChatActionValidationError(entry) || `${rawType} is malformed.`,
      });
      continue;
    }
    conversational.push(entry);
  }
  return { formal, conversational };
};
