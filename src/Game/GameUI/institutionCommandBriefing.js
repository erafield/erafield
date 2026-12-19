/* Living Institutions briefing is a read-only projection.
 * The world pulse can show an external institution's activity/status, but
 * never exposes its private agenda source, focus, rationale or speaker.
 * Member agenda remains sourced only from native, player-readable views.
 */
import { diffGameDays } from "../../runtime/gameDates.js";
import { isPendingInstitutionAgenda, institutionAgendaSourceKey, consideredInstitutionAgenda, isActiveInstitutionProposal } from "../../runtime/institutionAgendaLedger.js";

const text = (value) => String(value ?? "").trim();
const list = (value) => Array.isArray(value) ? value : [];
const active = (issue) => isPendingInstitutionAgenda(issue) && Boolean(institutionAgendaSourceKey(issue));
const liveDiscussion = (receipt, gameDate) => {
  // Only real native source-linked, currently open Council conversations count.
  // A private chat's words, speaker and event rationale are NEVER projected
  // into the non-member world pulse.
  if (receipt?.decision !== "discussed" || receipt.dialogueStatus !== "open"
    || !institutionAgendaSourceKey(receipt) || !text(gameDate)) return false;
  const age = diffGameDays(receipt.dialogueLastDate || receipt.date, gameDate);
  return age !== null && age >= 0 && age <= 90;
};

// Mirror the player response control, not the broader list of cases they can
// monitor, negotiate, retract or cancel. Those are not required responses.
export const isActionableInstitutionLifecycleCase = (entry, playerCountry) => {
  const lifecycleCase = entry?.case || entry;
  const player = text(playerCountry).toLowerCase();
  return Boolean(player)
    && text(lifecycleCase?.polity).toLowerCase() === player
    && ["invitation", "founding-invitation"].includes(text(lifecycleCase?.kind).toLowerCase())
    && ["pending", "negotiating"].includes(text(lifecycleCase?.status).toLowerCase());
};

const activeMatters = (institution, gameDate) => {
  if (text(institution?.status).toLowerCase() === "dissolved") return { queued: [], discussion: null, proposals: [] };
  const queued = list(institution?.agendaConsiderations).filter(active);
  const proposals = Object.values(institution?.proposals || {}).filter(proposal => text(proposal?.id) && isActiveInstitutionProposal(proposal));
  const current = consideredInstitutionAgenda(institution).at(-1);
  const discussion = liveDiscussion(current, gameDate) && !proposals.some(proposal => proposal.id === current.proposalId) ? current : null;
  return { queued, discussion, proposals };
};
export const activeInstitutionAgendaCount = (institution, gameDate) => {
  const {queued, discussion, proposals} = activeMatters(institution,gameDate);
  return queued.length + Number(Boolean(discussion)) + proposals.length;
};

const publicPulse = (row, gameDate) => {
  const source = row?.institution || {};
  const {queued, discussion, proposals} = activeMatters(source,gameDate);
  const issueCount = queued.length + Number(Boolean(discussion)) + proposals.length;
  if (!issueCount) return null;
  return {
    id: text(source.id),
    name: text(source.name || source.id),
    shortName: text(source.shortName),
    kind: text(source.kind),
    member: Boolean(row.member),
    issueCount,
    status: discussion ? "raised" : proposals.length ? "formal" : "queued",
    logoUrl: source.logoUrl,
    logo: source.logo,
    emblemUrl: source.emblemUrl,
    emblem: source.emblem,
    logoAsset: source.logoAsset,
    badgeKey: source.badgeKey,
  };
};

export const buildInstitutionCommandBriefing = ({
  allRows = [], memberRows = [], votingAttention = [], pendingLifecycleCases = [], playerCountry = "",
  gameDate = "", unseen,
} = {}) => {
  const readable = list(memberRows);
  const ownAgenda = readable.flatMap((row) => {
    const {queued, discussion, proposals} = activeMatters(row?.institution, gameDate);
    return [
    ...queued.filter(issue => !issue.sourceEventId || !unseen?.has(issue.sourceEventId)).map((issue) => ({
      institutionId: text(row?.institution?.id),
      institutionName: text(row?.institution?.name || row?.institution?.id),
      issueRef: institutionAgendaSourceKey(issue),
      focus: text(issue.focus) || "Agenda matter",
      status: text(issue.status).toLowerCase(),
      actorPolity: text(issue.actorPolity),
      date: text(issue.createdDate),
      destination: "agenda",
    })),
    ...(discussion ? [discussion] : []).map((entry) => ({
        institutionId: text(row?.institution?.id),
        institutionName: text(row?.institution?.name || row?.institution?.id),
        issueRef: text(entry.sourceIssueRef || entry.sourceEventId),
        sourceRef: text(entry.sourceIssueRef) || (entry.sourceEventId ? "event:" + text(entry.sourceEventId) : ""),
        focus: "Council discussion",
        status: "raised",
        actorPolity: text(entry.actorPolity),
        date: text(entry.dialogueLastDate || entry.date),
        destination: "council",
      })),
    ...proposals.map((proposal) => ({
      institutionId: text(row?.institution?.id),
      institutionName: text(row?.institution?.name || row?.institution?.id),
      issueRef: "proposal:" + text(proposal.id),
      focus: text(proposal.title) || "Formal matter",
      status: "formal",
      proposalStatus: text(proposal.status),
      actorPolity: text(proposal.createdBy),
      date: text(proposal.lastUpdatedDate || proposal.createdDate),
      destination: "agenda",
    })),
  ]; })
    .sort((a, b) => b.date.localeCompare(a.date)
      || a.institutionName.localeCompare(b.institutionName));
  const worldPulse = list(allRows).map((row) => publicPulse(row, gameDate)).filter(Boolean)
    .sort((a, b) => (b.status !== "queued") - (a.status !== "queued")
      || b.issueCount - a.issueCount || a.name.localeCompare(b.name));
  const lifecycleResponses = list(pendingLifecycleCases)
    .filter((entry) => isActionableInstitutionLifecycleCase(entry, playerCountry)
      && text(entry?.institution?.id))
    .map((entry) => ({
      institutionId: text(entry.institution.id),
      institutionName: text(entry.institution.name || entry.institution.id),
      caseId: text(entry.case.id),
      kind: text(entry.case.kind).toLowerCase(),
    }));
  const pendingActions = readable.reduce((sum, row) => sum
    + Number(row?.playerPendingBallotCount || 0)
    + Number(row?.playerPendingAmendmentReviewCount || 0), 0)
    + lifecycleResponses.length;

  return {
    worldPulse,
    ownAgenda,
    lifecycleResponses,
    votingAttention: list(votingAttention),
    memberships: readable.length,
    activeForums: worldPulse.length,
    discussionsUnderway: worldPulse.filter((entry) => entry.status === "raised").length,
    pendingActions,
  };
};
export function topicsForInstitution(briefing, institutionId, selectedRef) {
  const topics = list(briefing?.ownAgenda).filter(item => item.institutionId === institutionId && item.status === "queued");
  const index = topics.findIndex(item => item.issueRef === selectedRef);
  if (index > 0) topics.unshift(...topics.splice(index, 1));
  return topics;
}
