import { snapshot, toCouncil } from "./recipientFixture.js";
import { baltic, moscow, neutral } from "./conversationFixture.js";

// Synthetic daily branch only. Each disclosure is an independent assumption.
export function situation(day, mode = "pair") {
  const x = snapshot(day, mode === "observer" ? neutral : moscow, "idle");
  const { pin, battlefield, audience } = x;
  const grant = { ...pin, caller: "idle", listener: baltic, threadId: audience.threadId,
    regionId: battlefield.scope.regionId, state: "active" };
  x.profile = { ...grant, form: "Republic" };
  if (day === 6) {
    x.order = { ...grant, kind: "halt-ordered", actor: baltic };
    x.contact = { ...grant, kind: "fighting-observed" };
  }
  if (mode === "late") {
    const [report] = battlefield.reports;
    const source = battlefield.history.at(-2);
    Object.assign(report, { receipt: source.receipt, revision: source.revision,
      sourceId: "exercise-" + source.revision + "-controller", observedOn: source.date,
      deliveryReceipt: pin.receipt, value: baltic });
  }
  return mode === "council" ? toCouncil(x) : x;
}

export const cases = [
  ["Occupation", 4], ["Delayed reply to A", 5], ["Halt and combat", 6],
  ["Recapture", 7], ["Delayed observation", 7, "late"],
  ["Observer", 6, "observer"], ["Council reroute", 6, "council"],
];
