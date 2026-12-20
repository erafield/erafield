/*! erafield | Human-readable explanations of native rules and recorded results. AGPL-3.0-or-later. */
const number = n => Number(n.toPrecision(10));
export const percent = n => Number((n*100).toFixed(2))+"%";
export const ruleNames = {
  "simple-majority":"Simple majority", "qualified-majority":"Custom majority",
  "two-thirds":"Two-thirds majority", weighted:"Weighted vote", unanimity:"Unanimous approval",
  consensus:"Consensus", unspecified:"No formal rule",
};
export const procedureNames = {
  approval:"Approval required", direct:"Join on application", unilateral:"Leave immediately",
  notice:"Give notice", "not-permitted":"Not allowed",
};

export function ruleText(rule) {
  const x = number((rule.threshold ?? 0)*100)+"%";
  switch(rule.type){
    case "simple-majority": return "More than "+x+" of counted votes must be in favour.";
    case "qualified-majority": return "At least "+x+" of counted votes must be in favour.";
    case "two-thirds": return "At least two thirds of counted votes must be in favour.";
    case "weighted": return "More than "+x+" of counted voting points must be in favour.";
    case "unanimity": return "Every eligible country must vote Yes. An absence or abstention stops the proposal.";
    case "consensus": return "At least one country must vote Yes and none may object. Abstentions are allowed.";
    default: return "No formal voting rule has been set.";
  }
}

export function vetoText(rule) {
  if (rule.negativeVoteIsVeto) return "A No from a veto holder automatically blocks the proposal.";
  return ["consensus","unanimity"].includes(rule.type)
    ? "One No already defeats this proposal, even without a formal veto."
    : "A No counts against the proposal. To use the veto, choose Veto instead.";
}

// Historical decisions must use the recorded figures, never today's roster or charter.
export function decisionText(rule, t) {
  if (!rule || !t) return "";
  if (t.status==="vetoed" || t.reason==="veto-exercised") {
    const names = Array.isArray(t.vetoPolities) ? t.vetoPolities.join(", ") : "";
    return (names ? names+" blocked the proposal." : "A veto blocked the proposal.")
      + (rule.negativeVoteIsVeto ? " "+vetoText(rule) : "");
  }
  if (t.quorumMet===false && [t.participating,t.eligible,t.quorumRequired].every(Number.isFinite))
    return "Only "+t.participating+" of "+t.eligible+" took part. At least "+t.quorumRequired+" had to participate.";
  if (!Number.isFinite(t.yes) || !Number.isFinite(t.no)) return "";
  if (rule.type==="unanimity" && Number.isFinite(t.eligible))
    return t.yes+" of "+t.eligible+" eligible countries voted Yes. All must agree.";
  if (rule.type==="consensus") return t.no ? "A No vote breaks consensus."
    : t.yes ? "At least one Yes and no objections." : "Consensus needs at least one Yes.";
  const weighted = rule.type==="weighted";
  const yes = weighted ? t.yesWeight : t.yes;
  const no = weighted ? t.noWeight : t.no;
  const abstain = rule.abstentionPolicy==="count-against" ? (weighted ? t.abstainWeight : t.abstain) : 0;
  if (![yes,no,abstain].every(Number.isFinite)) return "";
  const total = yes+no+abstain;
  if (!total) return "No votes counted towards support.";
  return number(yes)+" of "+number(total)+(weighted ? " voting points" : " counted votes")+" in favour ("+percent(yes/total)+").";
}

// The native outcome counts every No, including those which exercised a veto.
// Use only the historical veto list. Current officeholders can differ.
export function decisionCounts(outcome, ballots=[]) {
  const lower = value => String(value??"").trim().toLocaleLowerCase();
  const vetoes = new Set((Array.isArray(outcome?.vetoPolities)?outcome.vetoPolities:[]).map(lower));
  const count = choice => {
    const saved=outcome?.[choice];
    return Number.isInteger(saved) && saved>=0 ? saved : ballots.filter(b=>lower(b.choice)===choice).length;
  };
  const automatic = ballots.filter(b=>lower(b.choice)==="no" && vetoes.has(lower(b.polity))).length;
  return {
    yes:count("yes"), no:Math.max(0,count("no")-automatic),
    abstain:count("abstain"), veto:Math.max(count("veto"),vetoes.size),
  };
}
