// The generated claim ledger is transient. Only capture the exact citations
// present at admission, before curation can add further associations.
import {declaredPoliticalClaimRows, scriptedPoliticalClaimRowsForEvent} from "./politicalImpactCompleteness.js";

export function annotateOrderClaim(event, issue, context, authored = false) {
  if (!event || event.politicalOutcomeIncomplete || issue?.kind !== "government" ||
      authored || event.scriptedBeat || scriptedPoliticalClaimRowsForEvent(event).length ||
      context?.discarded || context?.error || context?.mode !== "structured") return;
  const rows = declaredPoliticalClaimRows(context,event);
  if (rows.length !== 1) return;
  const [{polityKey,effects}] = rows;
  if (!effects.includes("government") || effects.some(effect => effect !== "government" && effect !== "strategy")) return;
  const impacts = event.impacts;
  if (!Array.isArray(impacts?.actionIds) || !impacts.actionIds.length || impacts.polityChanges?.length ||
      impacts.regionTransfers?.length || impacts.institutionLifecycleOps?.length) return;
  // A change of priority is a separate, admitted operation. It grants no
  // government power. Never extend this to a refused write or an election.
  const ops = impacts.politicalActorOps;
  if (!Array.isArray(ops) || !ops.length || !ops.every(row => row?.op === "set-strategy" && row.polityKey === polityKey)) return;
  event.orderClaimEvidence = {polityKey, actionIds:[...impacts.actionIds]};
}

// Fixed counts only. Avoid player text, prompts, event names and provider errors.
export function orderDiagnostics(actions, events, filed) {
  const pending = new Set(actions.filter(a=>a.status==="planned" && a.overdue).map(a=>a.id));
  const result = {political:0, refused:0, uncited:0};
  for (const event of events) if (event.politicalOutcomeIncomplete ||
      event.politicalOutcomes?.some(row => row.status === "pending" || row.status === "partial"))
    for (const id of event.impacts?.actionIds ?? []) if (pending.delete(id)) result.political++;
  for (const card of filed ?? [])
    for (const id of card.actionIds ?? []) if (pending.delete(id)) result.refused++;
  result.uncited = pending.size;
  return result;
}
