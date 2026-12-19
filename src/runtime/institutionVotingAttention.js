/*! OpenHistoria - read-only member ballot desk, from CURRENT native proposal views.
 *
 * The compact institution directory row is a count-only projection. Never
 * assume it carries individual ballots; query the same authoritative
 * institution view used by the real Agenda and Council UI. This version does
 * not invent deadline or missed-vote behavior absent from current Beta.
 */
import { buildInstitutionDiplomacyView } from "./institutionalDiplomacyView.js";

const clean = (value) => String(value ?? "").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];

export const collectInstitutionVotingAttention = ({
  world = {}, playerCountry = "", memberRows = [],
} = {}) => {
  if (!clean(playerCountry)) return [];
  const items = [];
  const seen = new Set();
  for (const row of list(memberRows)) {
    if (!row?.member || lower(row.member.status || "member") === "suspended") continue;
    const institutionId = clean(row?.institution?.id);
    if (!institutionId) continue;
    const view = buildInstitutionDiplomacyView({ world, institutionId, playerCountry });
    if (!view?.member || lower(view.member.status || "member") === "suspended") continue;
    for (const proposal of list(view.openBallots)) {
      const proposalId = clean(proposal?.id);
      if (!proposalId || lower(proposal.status) !== "voting"
        || !proposal.playerEligible || proposal.playerBallot) continue;
      const id = institutionId + ":" + proposalId;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({
        id, institutionId, institutionName: clean(view.institution.name || institutionId),
        proposalId, proposalTitle: clean(proposal.title || proposalId),
        kind: "open", destination: "agenda", deadlineDate: "",
      });
    }
  }
  return items.sort((a,b) => a.institutionName.localeCompare(b.institutionName)
    || a.proposalTitle.localeCompare(b.proposalTitle) || a.id.localeCompare(b.id));
};
