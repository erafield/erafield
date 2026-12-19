import test from "node:test";
import assert from "node:assert/strict";
import {
  projectInstitutionProposition,
  institutionBallotTermsForProposal,
  INSTITUTION_BALLOT_TERMS_MAX_CHARS,
} from "./institutionProposition.js";
import {
  institutionBallotTermsForProposal as aiBallotTerms,
} from "../Game/AI/institutionAutonomy.js";

test("final proposition uses one full canonical source for historical view and AI ballot dossier", () => {
  const longClause = "Accepted condition: " + "limited civilian access ".repeat(105);
  const input = {
    id: "joint-motion", title: "Joint observer framework",
    summary: "Original civilian protection text.", implementationMode: "operational",
    consequences: [{
      id: "observer-project-link", kind: "shared-project",
      payload: { id: "original-project", op: "link", ownerPolity: "Member B" },
    }],
    amendments: [
      { id: "accepted-text", status: "accepted", text: longClause, revisionApplied: false },
      { id: "accepted-structured", status: "accepted", text: "New review clause.", revisionApplied: true },
      { id: "rejected-text", status: "rejected", text: "Authorize armed troops." },
      { id: "withdrawn-text", status: "withdrawn", text: "Cancel the entire charter." },
    ],
  };
  const snapshot = structuredClone(input);
  const full = projectInstitutionProposition(input);
  assert.equal(full.acceptedAmendments.length, 2);
  assert.equal(full.acceptedAmendments[0].text, longClause.trim());
  assert.equal(full.acceptedAmendments[0].revisionApplied, false);
  assert.equal(full.acceptedAmendments[1].revisionApplied, true);
  assert.deepEqual(JSON.parse(institutionBallotTermsForProposal(input)), full);
  assert.equal(aiBallotTerms(input), institutionBallotTermsForProposal(input));
  assert.equal(full.consequences[0].payload.id, "original-project");
  assert.equal(JSON.stringify(full).includes("Authorize armed troops"), false);
  assert.deepEqual(input, snapshot, "reading the historical legal wording cannot mutate canonical state");
});

test("too-long complete terms still exist for history but are not truncated into an AI ballot", () => {
  const input = {
    id: "large-motion", title: "Full legal record",
    summary: "Long but canonical: " + "A".repeat(INSTITUTION_BALLOT_TERMS_MAX_CHARS),
    amendments: [{ id: "a1", status: "accepted", text: "Accepted amendment remains visible to a reader." }],
  };
  const view = projectInstitutionProposition(input);
  assert.equal(view.acceptedAmendments[0].text, "Accepted amendment remains visible to a reader.");
  assert.equal(view.baseSummary.length > INSTITUTION_BALLOT_TERMS_MAX_CHARS, true);
  assert.equal(institutionBallotTermsForProposal(input), null,
    "complete legal wording must not be silently cut to meet the model request budget");
  input.summary = "Shortened for the control case.";
  input.amendments[0].status = "proposed";
  assert.equal(institutionBallotTermsForProposal(input), null,
    "an unresolved amendment may not be treated as approved");
});
