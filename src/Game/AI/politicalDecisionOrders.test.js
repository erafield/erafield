import test from "node:test";
import assert from "node:assert/strict";
import { resolveGovernmentDecision, normalizePoliticalOutcomes } from "../../runtime/politicalDecisionRecords.js";
import { settleOrders } from "./playerFocus.js";
import { orderDiagnostics } from "./orderOutcomes.js";
import { collectPlayerTurnFailures, buildPlayerEventRetryDirective, restrictToRetriedOrders } from "./playerTurnFailures.js";

const polityKey = "Coastal Republic", date = "1923-01-05", actionId = "order-a";
const game = { country: polityKey };
const world = { politicalActors: { byPolity: { [polityKey]: {} } } };
const actions = [actionId, "order-b"].map(id =>
  ({ id, kind: "action", status: "planned", text: "Adopt a harbour maintenance policy.", overdue: true }));
const proposal = { kind: "decision", decisionType: "policy", disposition: "enacted",
  scope: "national", name: "harbour maintenance policy", polityKey, actionId };
const settle = (events, orders = actions) => settleOrders(orders, events, { game, round: 7 });

function fixture(patch = {}) {
  const event = {
    id: "local-1", date, politicalOutcomeIncomplete: true,
    impacts: { actionIds: [actionId, "order-b"], politicalActorOps: [] },
    agency: { principal: polityKey, principalKind: "polity", sovereignPolity: polityKey,
      authority: "player-order", authorityRef: actionId },
  };
  const receipt = resolveGovernmentDecision(world, { ...proposal, ...patch }, { event, actions, game, date });
  event.politicalOutcomes = normalizePoliticalOutcomes([
    { ...receipt, kind: "decision", eventId: event.id, date, polityKey, actionId },
    { id: "secondary", kind: "party-policy", eventId: event.id, date, polityKey, status: "pending" },
  ]);
  return JSON.parse(JSON.stringify(event));
}

test("unrelated pending reaction does not undo a primary government decision or answer a co-citation", () => {
  const event = fixture();
  const settled = settle([event]);
  assert.deepEqual(settled.map(row => row.status), ["resolved", "planned"]);
  assert.equal(settled[0].resolvedRound, 7);
  assert.equal(settled[0].overdue, undefined);
  assert.deepEqual(settle([event], settled), settled);
  assert.deepEqual(orderDiagnostics(settled, [event], []), { political: 1, refused: 0, uncited: 0 });
  assert.equal(settle([{ ...event, politicalOutcomeIncomplete: false }])[1].overdue, true);
});

test("advisory party claim, refused decision, stale event or changed order alone never prove adoption", () => {
  const event = fixture();
  for (const patch of [
    { politicalOutcomes: [] }, { id: "moved" }, { date: "1923-01-09" }, { agency: null },
    { impacts: { actionIds: ["order-b"] } }, { agency: { ...event.agency, authorityRef: "order-b" } },
    { politicalOutcomes: [{ ...event.politicalOutcomes[0], actionId: "order-b" }] },
  ]) assert.ok(settle([{ ...event, ...patch }]).every(row => row.overdue));
  for (const patch of [{ text: "Withdraw it." }, { ownerCode: "Somewhere else" }])
    assert.equal(settle([event], [{ ...actions[0], ...patch }])[0].overdue, true);
  const pending = fixture({ disposition: "proposed" });
  assert.equal(settle([pending, { impacts: { actionIds: [actionId] } }])[0].overdue, true);
  assert.equal(settle([pending, event])[0].status, "resolved");
});

test("held retry requests only the missing consequence; replay cannot resolve a different order", () => {
  const event = fixture({ scope: "local" });
  const failures = collectPlayerTurnFailures({ actions: settle([event]).slice(0, 1), events: [event] });
  assert.deepEqual(failures.orders[0].missing, [{ id: event.politicalOutcomes[0].id, kind: "decision" }]);
  const directive = buildPlayerEventRetryDirective(failures);
  assert.match(directive, /only the missing consequences/);
  assert.doesNotMatch(directive, /secondary|party-policy/);
  assert.doesNotMatch(buildPlayerEventRetryDirective(failures, { wholeSkip: true }), /only the missing/);
  assert.deepEqual(restrictToRetriedOrders([fixture()], ["order-b"]), []);
  const amendment = restrictToRetriedOrders([fixture()], [actionId]);
  assert.deepEqual(amendment[0].impacts.actionIds, [actionId]);
  const after = settle([event, ...amendment]);
  assert.equal(after[0].status, "resolved");
  assert.equal(after[1].overdue, true);
  assert.deepEqual(collectPlayerTurnFailures({ actions: after.slice(0, 1), events: [event, ...amendment] }).orders, []);
});

test("an unresolved saved decision cannot be closed by replaying the story in a later skip", () => {
  const pending = fixture({ disposition: "proposed" });
  const saved = { politicalRecords: pending.politicalOutcomes };
  const narrated = { id: "local-2", impacts: { actionIds: [actionId] } };
  const options = { game, world: saved, round: 8 };
  const [unanswered] = settleOrders(actions, [narrated], options);
  assert.equal(unanswered.overdue, true);
  const retry = collectPlayerTurnFailures({ actions: [unanswered], world: saved });
  assert.equal(retry.orders[0].missing[0].id, saved.politicalRecords[0].id);
  const [resolved] = settleOrders(actions, [fixture()], options);
  assert.equal(resolved.resolvedRound, 8);
  assert.equal(resolved.status, "resolved");
});
