/*! erafield | Read-only World Designer projections. AGPL-3.0-or-later. */
import {sampleBallot} from "./institutionSampleBallot.js";

// Ask the native tally for the first passing split. With automatic vetoes,
// veto holders must be among the Yes votes. Weighted totals depend on who votes.
export function profileVote(institution) {
  const vote = sampleBallot(institution);
  if (!vote) return null;
  const {rows,weighted,tally} = vote;
  const holders = rows.filter(row => row.veto);
  let needed = null;
  if (!weighted && tally.status === "passed") {
    const order = [...holders,...rows.filter(row => !row.veto)];
    let lo = 0, hi = order.length;
    while (lo < hi) {
      const mid = Math.floor((lo+hi)/2);
      const choices = new Map(order.slice(mid).map(row => [row.polity,"no"]));
      if (sampleBallot(institution,choices).tally.status === "passed") hi = mid;
      else lo = mid + 1;
    }
    needed = lo;
  }
  return {rows,holders,weighted,needed,attendance:tally.quorumRequired,total:vote.total};
}

export function lacksAdmissionRule(charter) {
  const {lifecycle,proposalRules,votingRule} = charter;
  const rule = proposalRules.accession ?? votingRule;
  return lifecycle.accession.mode === "approval" && rule.type === "unspecified"
    && lifecycle.approvalRule.type === "unspecified";
}
