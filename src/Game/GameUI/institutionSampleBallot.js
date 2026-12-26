/*! erafield | Dry run of the scenario's ordinary vote. AGPL-3.0-or-later. */
import { institutionEligibleVoters, institutionVoteWeight, institutionVetoHolder, tallyInstitutionBallot } from "../../runtime/institutionalGovernance.js";

export function sampleBallot(institution, choices = new Map()) {
  const rule = institution?.charter?.votingRule;
  if (!rule || rule.type === "unspecified") return null;
  const eligibleVoters = institutionEligibleVoters(institution,rule);
  if (!eligibleVoters.length) return null;
  const weighted = rule.type === "weighted";
  const rows = eligibleVoters.map(polity => {
    const veto = institutionVetoHolder(institution,rule,polity);
    const weight = weighted ? institutionVoteWeight(rule,polity) : 1;
    const value = choices.get(polity);
    const choice = ["yes","no","abstain","absent"].includes(value) || (value==="veto" && veto) ? value : "yes";
    return {polity,veto,weight,choice};
  });
  const ballots = Object.fromEntries(rows.filter(row=>row.choice!=="absent").map(({polity,choice})=>[polity,{polity,choice}]));
  const tally = tallyInstitutionBallot({institution,proposal:{voting:{rule,eligibleVoters,ballots}}});
  return {rows,weighted,tally,total:weighted?tally.eligibleWeight:tally.eligible};
}
