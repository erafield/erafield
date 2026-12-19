/*! Open Historia Continuum — pure canonical institutional proposition projection.
 * Derives a complete, non-mutating view of the current legal proposition.
 * Accepted free-text amendments are supplementary legal clauses, NOT a
 * fabricated rewrite of the operative summary or executable consequences.
 */
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLocaleLowerCase();
const list = (value) => Array.isArray(value) ? value : [];

export const INSTITUTION_BALLOT_TERMS_MAX_CHARS = 4000;

// A common source for the AI's legal ballot dossier and the final decision
// record. No canonical state is backfilled or mutated by this projection.
export const projectInstitutionProposition = (proposal = {}) => ({
  title: clean(proposal?.title || proposal?.id),
  baseSummary: clean(proposal?.summary || proposal?.description),
  implementationMode: clean(proposal?.implementationMode) || "unspecified",
  consequences: list(proposal?.consequences),
  acceptedAmendments: list(proposal?.amendments)
    .filter((entry) => lower(entry?.status) === "accepted")
    .map((entry) => ({
      id: clean(entry?.id),
      text: clean(entry?.text),
      revisionApplied: entry?.revisionApplied === true,
    })),
});

// Vote requests must carry every adopted clause and the complete operative
// fields, or no AI ballot is requested. Historical display can still show the
// entire legal record even when this bounded request cannot fit it.
export const institutionBallotTermsForProposal = (proposal = {}) => {
  const amendments = list(proposal?.amendments);
  if (amendments.length > 64 || list(proposal?.consequences).length > 64
    || amendments.some((entry) => lower(entry?.status || "proposed") === "proposed")) return null;
  const terms = projectInstitutionProposition(proposal);
  if (!terms.title || terms.acceptedAmendments.some((entry) => !entry.id || !entry.text)) return null;
  const encoded = JSON.stringify(terms);
  return encoded.length <= INSTITUTION_BALLOT_TERMS_MAX_CHARS ? encoded : null;
};
