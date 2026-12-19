/*! Open Historia - bounded NPC government decision on one grounded institutional agenda. */

export const institutionalAgendaDirective = (candidate) => [
  "INDEPENDENT INSTITUTIONAL AGENDA — ONE EVENT, ONE COUNCIL",
  `Institution: ${candidate.institutionName} (id ${candidate.institutionId})`,
  `Canon event: ${candidate.eventTitle} (${candidate.eventDate}; id ${candidate.sourceEventId})`,
  `Evidence: ${candidate.eventSummary}`,
  `Explicitly matched institutional issue topics: ${candidate.topics.join(", ") || "institution directly named"}`,
  `Eligible AI government sponsors: ${candidate.eligibleActors.join(", ")}`,
  "Decide whether this event warrants an initial Council discussion, a formal proposal, or no new business. Silence is valid; do not manufacture urgency or repeat an already considered issue.",
  "For a discussion without a formal motion, return exactly ONE send_message action with actorName copied from the eligible list and content (up to 1400 characters). The government should raise a specific concern, question or position grounded in the cited public event. This becomes an ordinary message in the permanent Council conversation, NOT a motion, collective institutional position or vote.",
  "Only if an eligible government has a concrete formal measure ready to table, return exactly ONE institution_lodge_proposal action with actorName from the eligible list, a concise title and summary, and proposalType EXACTLY 'declaration' or 'operational-mandate'. The latter is an authorization only: it never creates a project, spends funds or deploys units, and remains blocked without an independently authorized implementation plan.",
  "Return at most ONE action: send_message OR institution_lodge_proposal, never both. No polls, votes, lifecycle changes, member changes or other action types in this agenda pass. Return {actions: []} for silence. Only NPC governments may act, never the human player.",
].join("\n");
