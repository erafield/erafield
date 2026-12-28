// E009/1 offline assembly of the overlapping military slots only.
// The owner pins caller, canonical viewer, reveal horizon and active history.
// The ordinary caller still owns the authorized transcript and reply routing.
import { describeTerritoryFor } from "../../Game/AI/standingContext.js";
import { compareGameDates, isCanonicalGameDate } from "../gameDates.js";
import { battlefieldContext } from "./battlefield.js";

function activeReceipts(scope, history) {
  if (!Array.isArray(history) || !history.length) return null;
  const receipts = new Map();
  let prior = null;
  for (const entry of history) {
    if (!Number.isSafeInteger(entry?.revision) || entry.revision < 0
      || typeof entry.date !== "string" || !isCanonicalGameDate(entry.date)
      || typeof entry.receipt !== "string" || !entry.receipt.trim() || receipts.has(entry.receipt)
      || (prior && (entry.revision <= prior.revision || compareGameDates(entry.date, prior.date) < 0))) return null;
    receipts.set(entry.receipt, entry);
    prior = entry;
  }
  return prior.revision === scope.revision && prior.date === scope.date ? receipts : null;
}

// Never request a catalog default. Only a fully observed pair may enter the
// native territory formatter. Unknown or old facts remain in the dated summary.
function territory(scope, { controller, sovereign }) {
  if (controller.status !== "fresh" || sovereign.status !== "fresh") return "";
  const { regionId, label, viewer, subject } = scope;
  return describeTerritoryFor({
    regionOwnershipOverrides: { [regionId]: controller.value },
    regionSovereigntyOverrides: { [regionId]: sovereign.value },
  }, [{ id: regionId, name: label, country: sovereign.value }], [viewer, subject]);
}

export function conversationMilitaryText({ caller, scope, history, reports } = {}) {
  const batch = caller === "runChatActionBatch";
  if ((!batch && caller !== "buildDiplomaticSystemPrompt") || scope?.shared !== batch) return "";
  const receipts = activeReceipts(scope, history);
  if (!receipts) return "";
  const active = Array.isArray(reports) ? reports.filter(row => {
    const source = receipts.get(row?.receipt);
    if (!source || source.revision !== row.revision || source.date !== row.observedOn) return false;
    // A grant can be undone while its underlying observation survives.
    // Omission means disclosure in the observation commit itself.
    const delivery = row.deliveryReceipt === undefined ? source : receipts.get(row.deliveryReceipt);
    return delivery && delivery.revision >= source.revision && delivery.date === row.knownOn;
  }) : [];
  const projection = battlefieldContext(scope, active);
  if (!projection) return "";
  const text = [territory(scope, projection.facts), projection.summary].filter(Boolean).join("\n");
  // No global war statistics, inferred peace advice or unbound open terms.
  return text.length <= (batch ? 2400 : 1800) ? text : "";
}
