/*! erafield - political succession tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { resolveSimultaneousTransfers, resolveSuccession, validateSuccessionRule } from "./politicalSuccession.js";
import { advancePoliticalAuthority } from "./politicalDevelopments.js";
import { resolvePoliticalTransition, vetLegacyPoliticalOperations } from "./politicalTransitions.js";
import { scriptedIncumbentMatches, verifyScriptedPoliticalPrecondition, verifyScriptedPoliticalState } from "./scriptedPoliticalOutcomes.js";
import { canExercisePoliticalPower, officeKey, politicalAuthorityView } from "./politicalAuthority.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";

const date = "1026-01-30";
const office = { id: "crown", polityKey: "realm", slot: "headOfState", powers: ["orders", "speech", "diplomacy"] };
const people = Object.fromEntries(["ruler", "heir", "premier", "elder", "rival"].map(id => [id, { id, name: id }]));
const holder = { id: "term", officeId: office.id, polityKey: "realm", slot: office.slot,
  personId: "ruler", capacity: "holder", powers: office.powers, from: "1024-02-01" };
const premier = { ...holder, id: "cabinet", officeId: "ministry", personId: "premier", slot: "headOfGovernment" };
const line = { id: "custom", trigger: "death", mode: "automatic", chain: [{ personId: "heir" }] };
const acting = { ...line, id: "cover", mode: "acting", chain: [{ slot: premier.slot }],
  powers: ["speech"], durationDays: 12, electionDays: 10, reviewDays: 6 };
const appointment = { id: "appoint", trigger: "appointment", mode: "automatic", authorityId: "assembly" };
const at = (trigger, rules = [], event = {}, changes = {}) => resolveSuccession({
  date, trigger, office, polityKey: "realm", rules, tenures: [holder, premier], obligations: [], people,
  ...changes, event: { id: "act", date: changes.date || date, personId: "ruler", ...event },
});
const person = (id, changes) => ({ ...people, [id]: { ...people[id], ...changes } });
const open = result => result.obligations.map((item, index) => ({ ...item, id: "pending-" + index, officeId: office.id }));
const tenure = (grant, id = "temporary") => ({ ...holder, ...grant, from: date, id });

test("validates the bounded rule language, selectors, metadata, intervals and procedural limits", () => {
  assert.equal(validateSuccessionRule({ ...acting, source: "generated", accepted: true,
    slot: office.slot, uncertainty: "Draft", from: "-0001-12-01", until: "0001-07-01" }), "");
  for (const patch of [
    { trigger: "other" }, { trigger: "claim" }, { id: "__proto__" }, { mode: "execute" }, { predicate: "doSomething()" }, { priority: 1.5 },
    { from: date, until: date }, { from: "1026-02-30" }, { chain: [{ personId: "heir", slot: "cabinet" }] },
    { chain: [{ personId: "heir", condition: "ignore" }] }, { chain: Array(257).fill({ personId: "heir" }) },
    { mode: "regent" }, { mode: "acting", powers: ["speech", "speech"] }, { trigger: "appointment" },
    { quorum: 3, memberIds: ["elder"] }, { maxTerms: -1 }, { requiresConsent: 1 }, { onExhausted: "automatic" },
  ]) assert.ok(validateSuccessionRule({ ...line, ...patch }), JSON.stringify(patch));
});

test("automatic accession uses the law on the vacancy date and no inferred election", () => {
  const rules = [
    { ...line, id: "former", until: date, priority: 4, mode: "election" },
    { ...line, id: "draft", source: "generated", accepted: false, priority: 3 },
    { ...line, id: "foreign", polityKey: "other", priority: 2 },
    { ...line, id: "future", from: "1026-02-01", priority: 2 },
    { ...line, id: "fallback", priority: -1 },
    { ...line, from: date },
  ];
  const before = JSON.stringify({ rules, people, holder, premier });
  const result = at("death", rules, { successorId: "rival" });
  assert.equal(result.status, "confirmed");
  assert.deepEqual(result.endIds, [holder.id]);
  assert.deepEqual(result.grants.map(g => [g.personId, g.capacity, g.basis]), [["heir", "holder", line.id]]);
  assert.deepEqual(result.obligations, []);
  assert.equal(JSON.stringify({ rules, people, holder, premier }), before);
});

test("rechecks the line at the vacancy and explains each exclusion without guessing missing ages", () => {
  const chain = ["rival", "elder", "heir", "premier"].map(personId => ({ personId }));
  const rule = { ...line, chain, excludedIds: ["elder"], maxTerms: 2, minAge: 18 };
  const registry = {
    ...person("rival", { deathDate: date }),
    heir: { ...people.heir, birthDate: "0996-05-04", termCounts: { crown: 2 } },
    premier: { ...people.premier, birthDate: "1008-01-30", termCounts: { crown: 0 } },
  };
  const result = at("death", [rule], {}, { people: registry });
  assert.equal(result.grants[0].personId, "premier");
  assert.deepEqual(result.skipped.map(row => row.personId), ["rival", "elder", "heir"]);
  assert.ok(result.skipped.every(row => row.reason));
  const unknown = at("death", [rule], {}, { people: { ...registry, heir: people.heir } });
  assert.equal(unknown.status, "pending");
  assert.deepEqual(unknown.grants, []);
  assert.deepEqual(unknown.endIds, ["term"]);
});

test("incompatible posts and simultaneous deaths exclude candidates, but later deaths do not", () => {
  const rule = { ...line, chain: [{ officeId: "ministry" }, { personId: "heir" }, { personId: "elder" }],
    incompatibleSlots: [premier.slot] };
  const result = at("death", [rule], { unavailable: ["heir"] }, { people: person("elder", { deathDate: "1026-02-01" }) });
  assert.equal(result.grants[0].personId, "elder");
  assert.equal(result.skipped.length, 2);
});

test("equivalent ranks, conflicting provisions, circular lines and joint deputies leave the choice open", () => {
  const tie = { ...line, chain: [{ personId: "heir", rank: 1 }, { personId: "elder", rank: 1 }] };
  const second = { ...premier, personId: "rival", id: "other" };
  const joint = at("death", [acting], {}, { tenures: [holder, premier, second] });
  for (const result of [
    at("death", [tie]), at("death", [line, acting]), at("death", [{ ...line, chain: [{ slot: office.slot }] }]),
    at("death", [{ ...line, chain: [...line.chain, ...line.chain] }]),
    joint,
  ]) {
    assert.equal(result.status, "disputed");
    assert.deepEqual(result.endIds, ["term"]);
    assert.deepEqual(result.grants, []);
    assert.deepEqual(result.obligations.map(row => row.kind), result === joint ? ["election", "dispute"] : ["dispute"]);
  }
});

test("unknown procedure preserves a vacancy without inventing elections or replacing a collective", () => {
  const other = { ...holder, personId: "rival", id: "member" };
  const result = at("death", [], {}, { office: { ...office, collective: true }, tenures: [holder, other] });
  assert.equal(result.status, "pending");
  assert.deepEqual(result.endIds, ["term"]);
  assert.deepEqual(result.grants, []);
  assert.deepEqual(result.obligations.map(item => item.kind), ["succession"]);
  assert.deepEqual(at("death", [], {}, { tenures: [premier] }).endIds, []);
});

test("detention and asserted deposition alone do not vacate a title, scoped resignation and abdication do", () => {
  for (const trigger of ["detention", "deposition", "incapacity"]) assert.deepEqual(at(trigger).endIds, []);
  const foreign = { ...holder, id: "other", polityKey: "other" };
  for (const trigger of ["resignation", "abdication", "deposition"]) {
    const result = at(trigger, [{ ...line, trigger }], {}, { tenures: [holder, foreign] });
    assert.deepEqual(result.endIds, ["term"]);
    assert.equal(result.grants[0].personId, "heir");
  }
});

test("an election remains due even if temporary cover fails", () => {
  const result = at("death", [acting], {}, { tenures: [holder, { ...premier, until: date }] });
  assert.equal(result.status, "pending");
  assert.deepEqual(result.endIds, [holder.id]);
  assert.deepEqual(result.grants, []);
  assert.equal(result.obligations.find(item => item.kind === "election").due, "1026-02-09");
});

test("interim authority preserves a compatible post and ends on certified election without limiting the new term", () => {
  const phase = at("death", [acting]);
  assert.deepEqual(phase.endIds, ["term"]);
  const temporary = tenure(phase.grants[0]);
  assert.equal(temporary.capacity, "acting");
  assert.equal(temporary.personId, "premier");
  assert.deepEqual(temporary.powers, ["speech"]);
  assert.equal(temporary.until, "1026-02-11");
  assert.deepEqual(phase.obligations.map(item => [item.kind, item.due]), [["election", "1026-02-09"], ["review", "1026-02-05"]]);
  const changes = JSON.parse(JSON.stringify({
    date: "1026-02-09", tenures: [premier, temporary], obligations: [...open(phase), { id: "other", officeId: "ministry", kind: "election" }],
  }));
  assert.equal(at("appointment", [acting], { personId: "heir" }, changes).status, "rejected");
  const result = at("appointment", [acting], { personId: "heir", certified: true }, changes);
  assert.deepEqual(result.endIds, ["temporary"]);
  assert.deepEqual(result.cancelIds, ["pending-0", "pending-1"]);
  assert.equal(result.grants[0].capacity, "holder");
  assert.deepEqual(result.grants[0].powers, office.powers);
  assert.equal(result.grants[0].until, undefined);
});

test("expiry closes exactly the dated mandate, leaves the ballot open and creates no fresh mandate", () => {
  const phase = at("death", [acting]);
  const row = tenure(phase.grants[0]);
  const changes = { tenures: [row, premier], obligations: open(phase) };
  const event = { personId: "premier", tenureId: row.id };
  assert.equal(at("expiry", [acting], event, changes).status, "rejected");
  const result = at("expiry", [acting], event, { ...changes, date: row.until });
  assert.deepEqual(result.endIds, [row.id]);
  assert.deepEqual(result.cancelIds, ["pending-1"]);
  assert.deepEqual(result.grants, []);
  assert.deepEqual(result.obligations, []);
});

test("expiry of a holder can trigger a vote across the BC boundary without a year zero", () => {
  const vote = { id: "vote", trigger: "expiry", mode: "election", electionDays: 2 };
  const end = "-0001-12-31";
  const result = at("expiry", [vote], { tenureId: holder.id },
    { date: end, tenures: [{ ...holder, from: "-0001-01-01", until: end }] });
  assert.deepEqual(result.endIds, ["term"]);
  assert.equal(result.obligations[0].due, "0001-01-02");
  assert.deepEqual(result.grants, []);
});

test("a regent exercises only specified powers until recovery and only for the affected principal", () => {
  for (const [trigger, restoration] of [["incapacity", "recovery"], ["detention", "release"]]) {
    const rule = { ...line, trigger, mode: "regent", powers: ["orders"], reviewDays: 5 };
    const phase = at(trigger, [rule]);
    assert.deepEqual(phase.endIds, []);
    const row = tenure(phase.grants[0]);
    assert.equal(row.principalId, "ruler");
    assert.equal(row.capacity, "regent");
    assert.deepEqual(row.powers, ["orders"]);
    const other = { ...row, id: "independent", principalId: "rival" };
    const delegation = { ...row, id: "voluntary", trigger: "delegation", powers: ["speech"] };
    const result = at(restoration, [], {}, { tenures: [holder, row, other, delegation], obligations: open(phase) });
    assert.deepEqual(result.endIds, [row.id]);
    assert.deepEqual(result.cancelIds, ["pending-0"]);
    assert.deepEqual(result.grants, []);
  }
});

test("delegation checks the principal, delegate, powers and temporal limits without replacing anyone", () => {
  const law = { ...line, trigger: "delegation", mode: "acting", powers: ["speech"], durationDays: 12, chain: acting.chain };
  const event = { authorityId: "ruler", personId: "premier", powers: ["speech"], until: "1026-02-03" };
  const result = at("delegation", [law], event);
  assert.equal(result.grants[0].principalId, "ruler");
  assert.deepEqual(result.endIds, []);
  assert.equal(result.grants[0].until, event.until);
  for (const patch of [{ authorityId: "elder" }, { personId: "heir" }, { powers: ["orders"] }, { until: "1026-02-12" }]) {
    const rejected = at("delegation", [law], { ...event, ...patch });
    assert.equal(rejected.status, "rejected");
    assert.deepEqual(rejected.grants, []);
  }
});

test("an appointment needs the correct authority, consent, eligible candidate and an available seat", () => {
  const event = { authorityId: "assembly", personId: "heir", consent: true };
  for (const patch of [{ authorityId: "other" }, { consent: false }, { personId: "unknown" }]) {
    const result = at("appointment", [appointment], { ...event, ...patch }, { tenures: [] });
    assert.equal(result.status, "rejected");
    assert.deepEqual(result.endIds, []);
  }
  assert.equal(at("appointment", [appointment], event).status, "rejected");
  const result = at("appointment", [appointment], { ...event, personId: "ruler", successorId: "heir" });
  assert.deepEqual(result.endIds, [holder.id]);
  assert.equal(result.grants[0].personId, "heir");
  const disputed = at("appointment", [appointment], { ...event, disputed: true });
  assert.equal(disputed.status, "disputed");
  assert.deepEqual(disputed.grants, []);
  assert.deepEqual(disputed.endIds, []);
});

test("pending consent cannot be reassigned to another person", () => {
  const rule = { ...line, requiresConsent: true };
  const phase = at("death", [rule]);
  assert.equal(phase.status, "pending");
  assert.equal(phase.obligations[0].kind, "consent");
  const changes = { tenures: [premier], obligations: open(phase) };
  assert.equal(at("appointment", [rule], { personId: "rival", consent: true }, changes).status, "rejected");
  const final = at("appointment", [rule], { personId: "heir", consent: true }, changes);
  assert.equal(final.grants[0].personId, "heir");
  assert.deepEqual(final.cancelIds, ["pending-0"]);
});

test("elective realms and an exhausted line convene a council with the configured electorate", () => {
  const council = { ...line, mode: "council", authorityId: "chiefs", memberIds: ["elder", "rival", "premier"], quorum: 2, threshold: 2 };
  const fallback = { ...council, mode: "automatic", onExhausted: "council" };
  const registry = person("heir", { deathDate: "1025-12-31" });
  for (const rule of [council, fallback]) {
    const phase = at("death", [rule], {}, { people: registry });
    assert.equal(phase.obligations[0].kind, "council");
    assert.deepEqual(phase.grants, []);
    const changes = { people: registry, tenures: [premier], obligations: open(phase) };
    const event = { authorityId: "chiefs", personId: "premier" };
    const yes = personId => ({ personId, approve: true });
    for (const votes of [[yes("elder")], [yes("elder"), yes("elder")], [yes("elder"), yes("ruler")],
      [yes("elder"), { personId: "rival", approve: false }]]) {
      const result = at("appointment", [rule], { ...event, votes }, changes);
      assert.equal(result.status, "rejected");
      assert.deepEqual(result.cancelIds, []);
    }
    const result = at("appointment", [rule], { ...event, votes: [yes("elder"), yes("rival")] }, changes);
    assert.deepEqual(result.cancelIds, ["pending-0"]);
    assert.equal(result.grants[0].personId, "premier");
  }
});

test("interim consent resolves only the nominee and preserves the independent election window", () => {
  const rule = { ...acting, requiresConsent: true };
  const phase = at("death", [rule]);
  const changes = { tenures: [premier], obligations: open(phase) };
  const result = at("appointment", [rule], { personId: "premier", consent: true }, changes);
  assert.equal(result.grants[0].capacity, "acting");
  assert.deepEqual(result.cancelIds, ["pending-1"]);
  assert.deepEqual(result.obligations.map(item => item.kind), ["review"]);
});

test("release supersedes a pending deputy's consent, without cancelling another principal's request", () => {
  const rule = { ...line, trigger: "detention", mode: "acting", powers: ["speech"], requiresConsent: true };
  const pending = open(at("detention", [rule]));
  assert.equal(pending[0].principalId, "ruler");
  const obligations = [...pending, { ...pending[0], id: "separate", principalId: "elder" }];
  const release = at("release", [rule], {}, { obligations });
  assert.deepEqual(release.cancelIds, ["pending-0"]);
  const stale = at("appointment", [rule], { personId: "heir", consent: true }, { tenures: [], obligations: pending });
  assert.equal(stale.status, "rejected");
  assert.deepEqual(stale.grants, []);
});

test("claims and control do not legalise a takeover or vacate the incumbent abroad", () => {
  for (const [trigger, capacity] of [["claim", "claimant"], ["control", "control"]]) {
    const result = at(trigger, [], { personId: "rival", powers: ["orders"], territory: "port" });
    assert.equal(result.grants[0].capacity, capacity);
    assert.deepEqual(result.grants[0].powers, ["orders"]);
    assert.equal(result.grants[0].territory, "port");
    assert.deepEqual(result.endIds, []);
  }
  assert.equal(at("control", [], { personId: "rival", powers: ["unknown"] }).status, "rejected");
  assert.equal(at("claim", [], { personId: "rival" }, { people: person("rival", { deathDate: date }) }).status, "rejected");
});

test("recognition is restricted to the observer, territory, and the functions claimed", () => {
  const claimant = tenure(at("claim", [], { personId: "rival", powers: ["orders"], territory: "port" }).grants[0], "claim");
  const old = { ...holder, id: "old", capacity: "recognition", observer: "east", territory: "port" };
  const changes = { tenures: [holder, claimant, old, { ...old, id: "west", observer: "west" }] };
  const event = { personId: "rival", observer: "east", territory: "port", powers: ["orders"] };
  const result = at("recognition", [], event, changes);
  assert.deepEqual(result.endIds, [old.id]);
  assert.deepEqual(result.grants.map(row => [row.observer, row.personId, row.powers]), [
    ["east", "ruler", ["speech", "diplomacy"]], ["east", "rival", ["orders"]],
  ]);
  for (const patch of [{ observer: "" }, { territory: "capital" }, { powers: ["speech"] }, { personId: "elder" }]) {
    const rejected = at("recognition", [], { ...event, ...patch }, changes);
    assert.equal(rejected.status, "rejected");
    assert.deepEqual(rejected.endIds, []);
  }
});

// Exercise the same ledger, dated projection and authority checks as a turn.
const slot = "headOfState";
const start = "1026-01-28";
const saved = world => JSON.parse(JSON.stringify(world));
const turn = (world, events, targetDate, originDate = start) =>
  advancePoliticalAuthority(world, events, { originDate, targetDate });
const act = (id, kind, personId, extra = {}) => ({ id, kind, personId, date, slot, polityKey: "realm", ...extra });
const realm = (rules, roster = [people.heir, people.rival], deputy = people.premier) => ({
  leader: { ...people.ruler, office: slot },
  government: {
    headOfState: { ...people.ruler, portrait: "creator-art" }, headOfGovernment: deputy,
    officePeople: roster, officeRules: rules.map(rule => ({ slot, ...rule })),
  },
});
const campaign = rules => ({
  politicalActors: { byPolity: { realm: realm(rules) } }, countryStats: { realm: { leader: "ruler" } },
});
const stateAt = (world, through, key = "realm") => politicalAuthorityView(world, key, through).offices.find(o => o.slot === slot);
const powerAt = (world, personId, power, through) =>
  canExercisePoliticalPower(world, { polityKey: "realm", slot, personId, power, date: through });

test("one death uses each linked jurisdiction's own unseeded heir and deputy", () => {
  const opening = campaign([line]);
  const peers = opening.politicalActors.byPolity;
  peers.east = realm([{ ...line, chain: [{ personId: "eastern" }] }], [{ id: "eastern", name: "Eastern" }]);
  peers.west = realm([{ ...line, chain: [{ slot: "headOfGovernment" }] }], [], { id: "western", name: "Western" });
  const result = turn(opening, [act("death", "death", "ruler")], date);
  for (const [key, expected] of [["realm", "heir"], ["east", "eastern"], ["west", "western"]]) {
    const row = stateAt(result, date, key);
    assert.deepEqual(row.holders.map(h => h.personId), [expected]);
    assert.equal(result.politicalActors.byPolity[key].government.headOfState.id, expected);
    assert.equal(peers[key].government.headOfState.id, "ruler");
  }
  assert.equal(result.politicalAuthority.tenures.filter(t => t.personId === "ruler" && !t.end).length, 0);
});

test("detention and release survive save and restore while preserving the office, art and premiership", () => {
  const opening = campaign([{ ...line, mode: "acting", trigger: "detention", powers: ["speech"], chain: acting.chain }]);
  const detained = turn(opening, [act("capture", "detention", "ruler")], date);
  const old = detained.politicalActors.byPolity.realm.government;
  assert.equal(old.headOfState.portrait, "creator-art");
  assert.equal(old.headOfGovernment.id, "premier");
  assert.equal(stateAt(detained, date).status, "acting");
  assert.equal(powerAt(detained, "ruler", "speech", date), false);
  assert.equal(powerAt(detained, "premier", "speech", date), true);
  assert.equal(powerAt(detained, "premier", "diplomacy", date), false);
  const later = "1026-02-02";
  const released = turn(saved(detained), [act("release", "release", "ruler", { date: later })], later, date);
  assert.equal(powerAt(released, "ruler", "speech", later), true);
  assert.equal(powerAt(released, "premier", "speech", later), false);
  assert.equal(powerAt(released, "premier", "speech", date), true);
  assert.equal(released.politicalActors.byPolity.realm.government.headOfState.portrait, "creator-art");
});

test("same-day rival appointments stay disputed until an independent valid decision fills the seat", () => {
  const opening = campaign([{ id: "vacancy", mode: "vacant", trigger: "death" }, appointment]);
  const choose = (id, personId, when = date) => act(id, "appointment", personId, { date: when, authorityId: "assembly", consent: true });
  const simultaneous = [choose("a", "rival"), choose("b", "heir"), act("z", "death", "ruler")];
  const result = turn(opening, simultaneous, date);
  assert.equal(stateAt(result, date).status, "disputed");
  assert.deepEqual(stateAt(result, date).holders, []);
  assert.equal(politicalAuthorityView(result, "realm", date).obligations.filter(item => item.kind === "dispute").length, 1);
  assert.deepEqual(saved(turn(opening, simultaneous.slice().reverse(), date)), saved(result));
  const later = "1026-02-02";
  const decision = choose("decision", "heir", later);
  const final = turn(saved(result), [decision], later, date);
  assert.equal(final.politicalActors.byPolity.realm.leader.id, "heir");
  assert.equal(final.countryStats.realm.leader, "heir");
  assert.equal(powerAt(final, "heir", "diplomacy", later), true);
  assert.equal(powerAt(final, "rival", "diplomacy", later), false);
  assert.equal(politicalAuthorityView(final, "realm", later).obligations.length, 0);
  assert.deepEqual(saved(turn(final, [decision], later, date)), saved(final));
});

test("dated views hide later resolutions and an obsolete expiry cannot undo a new appointment", () => {
  const opening = campaign([acting, appointment]);
  const death = act("death", "death", "ruler");
  const later = "1026-02-10", end = "1026-02-20";
  const decision = act("new-ruler", "appointment", "heir", { date: later, authorityId: "assembly", consent: true });
  const one = turn(opening, [death, decision], end);
  const split = turn(saved(turn(opening, [death], date)), [decision], end, date);
  assert.deepEqual(saved(one), saved(split));
  assert.equal(powerAt(one, "heir", "orders", end), true);
  assert.equal(powerAt(one, "premier", "speech", end), false);
  const before = politicalAuthorityView(one, "realm", date);
  assert.equal(before.obligations.length, 2);
  assert.ok(before.obligations.every(o => !o.reviewed && !o.resolvedBy && !o.closed));
  assert.ok(before.history.every(item => !item.title.includes("heir")));
  assert.equal(politicalAuthorityView(one, "realm", end).obligations.length, 0);
});

test("the public powers of a voluntary delegate agree with subsequent speech and diplomatic checks", () => {
  const opening = campaign([{ ...line, trigger: "delegation", chain: acting.chain, mode: "acting", powers: ["speech"] }]);
  const events = [
    act("delegation", "delegation", "premier", { authorityId: "ruler" }),
    act("speech", "exercise", "ruler", { power: "speech" }),
    act("diplomacy", "exercise", "ruler", { power: "diplomacy" }),
    act("deputy-speech", "exercise", "premier", { power: "speech" }),
  ];
  const result = turn(opening, events, date);
  const title = stateAt(result, date).holders.find(row => row.capacity === "holder");
  assert.equal(title.powers.includes("speech"), false);
  assert.equal(title.powers.includes("diplomacy"), true);
  const decisions = result.politicalAuthority.decisions;
  assert.equal(decisions.speech.status, "rejected");
  assert.equal(decisions.diplomacy.status, "confirmed");
  assert.equal(decisions["deputy-speech"].status, "confirmed");
});

test("a missing dependency defers death without silently ending powers", () => {
  const event = act("deferred", "death", "ruler", { requires: ["not-established"] });
  const result = turn(campaign([line]), [event], date);
  assert.equal(result.politicalAuthority.decisions.deferred.status, "deferred");
  assert.equal(result.politicalAuthority.people.ruler.deathDate, undefined);
  assert.equal(powerAt(result, "ruler", "orders", date), true);
});

test("a death at the exact end of a term applies succession once, before the scheduled expiry", () => {
  const opening = campaign([
    { ...appointment, durationDays: 2 },
    { ...line, chain: [{ personId: "rival" }] },
    { id: "expiry", trigger: "expiry", mode: "election", electionDays: 8 },
  ]);
  const appointed = turn(opening, [act("chosen", "appointment", "ruler",
    { authorityId: "assembly", successorId: "heir", consent: true })], date);
  const end = "1026-02-01";
  assert.equal(stateAt(appointed, date).holders[0].until, end);
  const result = turn(saved(appointed), [act("death", "death", "heir", { date: end })], end, date);
  assert.deepEqual(stateAt(result, end).holders.map(row => row.personId), ["rival"]);
  assert.deepEqual(politicalAuthorityView(result, "realm", end).obligations, []);
  assert.equal(result.politicalAuthority.tenures.filter(t => t.personId === "rival").length, 1);
});

test("a minor can inherit the title while a council elder exercises limited duties until recovery", () => {
  const regency = { id: "regency", trigger: "incapacity", mode: "regent", powers: ["orders"],
    chain: [{ personId: "elder" }], reviewDays: 20 };
  const opening = campaign([line, regency]);
  opening.politicalActors.byPolity.realm.government.officePeople = [
    { ...people.heir, birthDate: "1011-03-08" }, people.elder,
  ];
  const result = turn(opening, [
    act("death", "death", "ruler"), act("minority", "incapacity", "heir", { requires: ["death"] }),
  ], date);
  const status = stateAt(result, date);
  assert.equal(status.holders.find(h => h.capacity === "holder").personId, "heir");
  assert.equal(status.holders.find(h => h.capacity === "regent").personId, "elder");
  assert.equal(powerAt(result, "elder", "orders", date), true);
  assert.equal(powerAt(result, "elder", "diplomacy", date), false);
  const later = "1029-03-08";
  const restored = turn(saved(result), [act("majority", "recovery", "heir", { date: later })], later, date);
  assert.equal(powerAt(restored, "heir", "orders", later), true);
  assert.equal(powerAt(restored, "elder", "orders", later), false);
  assert.deepEqual(politicalAuthorityView(restored, "realm", later).obligations, []);
});

test("an appointment cannot ignore a negative vote under an explicit voting requirement", () => {
  const rule = { ...appointment, memberIds: ["elder", "rival"], quorum: 2, threshold: 2 };
  const nominate = votes => at("appointment", [rule], { authorityId: "assembly", personId: "heir", consent: true, votes },
    { tenures: [] });
  const votes = [{ personId: "elder", approve: true }, { personId: "rival", approve: false }];
  assert.equal(nominate(votes).status, "rejected");
  assert.equal(nominate().status, "rejected");
  assert.equal(nominate(votes.map(vote => ({ ...vote, approve: true }))).grants[0].personId, "heir");
});

test("a deferred succession still requires the qualifying post on the day of consent", () => {
  const rule = { ...line, trigger: "abdication", chain: [{ personId: "ruler" }, { slot: premier.slot }], requiresConsent: true };
  const phase = at("abdication", [rule]);
  const consent = tenures => at("appointment", [rule], { personId: "premier", consent: true }, { tenures, obligations: open(phase) });
  assert.equal(phase.obligations[0].personId, "premier");
  assert.equal(consent([premier]).grants[0].personId, "premier");
  assert.equal(consent([]).status, "rejected");
  assert.equal(consent([{ ...premier, personId: "rival" }]).status, "rejected");
});

test("a temporary appointment needs an unambiguous principal while the title is occupied", () => {
  const law = { ...appointment, mode: "regent", powers: ["orders"], durationDays: 8 };
  const nominate = (tenures, event = {}) => at("appointment", [law], {
    authorityId: "assembly", personId: "heir", ...event,
  }, { tenures, office: { ...office, collective: true } });
  const brief = { ...holder, until: "1026-02-01" };
  const other = { ...holder, id: "co", personId: "rival" };
  const grant = nominate([brief]).grants[0];
  assert.equal(grant.principalId, holder.personId);
  assert.equal(grant.until, brief.until);
  assert.equal(nominate([brief, other]).status, "rejected");
  assert.equal(nominate([brief, other], { personId: "rival", successorId: "heir" }).grants[0].principalId, "rival");
  assert.equal(nominate([{ ...brief, powers: ["speech"] }]).status, "rejected");
  assert.equal(nominate([]).grants[0].principalId, undefined);
});

test("an additional collective appointment preserves another member's temporary mandate and review", () => {
  const rule = { ...line, trigger: "incapacity", mode: "regent", powers: ["speech"], reviewDays: 4 };
  const interim = at("incapacity", [rule]);
  const chosen = at("appointment", [appointment], { authorityId: "assembly", personId: "rival", consent: true }, {
    office: { ...office, collective: true }, tenures: [holder, tenure(interim.grants[0])], obligations: open(interim),
  });
  assert.equal(chosen.grants[0].personId, "rival");
  assert.deepEqual(chosen.endIds, []);
  assert.deepEqual(chosen.cancelIds, []);
});

test("a regent's death cancels that review once, even before the principal recovers", () => {
  const rule = { ...line, trigger: "incapacity", mode: "regent", powers: ["speech"], reviewDays: 4 };
  const opening = campaign([rule]);
  const lost = act("lost", "death", "heir", { date: "1026-02-01" });
  const well = act("well", "recovery", "ruler", { date: "1026-02-08" });
  const covered = turn(opening, [act("ill", "incapacity", "ruler")], date);
  const result = turn(saved(covered), [lost, well], well.date, date);
  const [review] = result.politicalAuthority.obligations;
  assert.equal(review.closed, lost.date);
  assert.equal(review.resolvedBy, lost.id);
  assert.equal(review.reviewed, undefined);
  assert.equal(powerAt(result, "ruler", "speech", well.date), true);
  assert.equal(powerAt(result, "heir", "speech", lost.date), false);
});

test("interim appointments cannot silently overlap powers in a vacant office", () => {
  const rule = { ...appointment, mode: "acting", powers: ["speech"] };
  const nominate = (personId, tenures) => at("appointment", [rule], { authorityId: "assembly", personId }, { tenures });
  const first = nominate("heir", []);
  const second = nominate("rival", [tenure(first.grants[0])]);
  assert.equal(first.status, "confirmed");
  assert.equal(second.status, "disputed");
  assert.deepEqual(second.endIds, []);
  assert.deepEqual(second.grants, []);
});

const collective = { ...office, collective: true };
const colleague = { ...holder, id: "seat-two", personId: "elder" };

test("replacing a named collective member closes that seat alone", () => {
  const event = { personId: "elder", successorId: "heir", authorityId: "assembly", consent: true };
  const changes = { office: collective, tenures: [holder, colleague] };
  const result = at("appointment", [appointment], event, changes);
  assert.deepEqual(result.endIds, [colleague.id]);
  assert.equal(result.grants[0].personId, "heir");
  const stale = at("appointment", [appointment], { ...event, personId: "rival" }, changes);
  assert.equal(stale.status, "rejected");
});

test("consenting to cover one member cannot resolve a second member's request", () => {
  const rule = { ...line, trigger: "detention", mode: "acting", powers: ["speech"], requiresConsent: true };
  const changes = { office: collective, tenures: [holder, colleague] };
  const first = open(at("detention", [rule], {}, changes));
  const second = at("detention", [rule], { personId: "elder" }, { ...changes, obligations: first });
  assert.equal(second.obligations[0]?.principalId, "elder");
  const obligations = [...first, { ...second.obligations[0], id: "other", officeId: office.id }];
  const consent = event => at("appointment", [rule], { consent: true, ...event }, { ...changes, obligations });
  assert.equal(consent({ personId: "heir" }).status, "disputed");
  const covered = consent({ personId: "elder", successorId: "heir" });
  assert.equal(covered.grants[0].principalId, "elder");
  assert.deepEqual(covered.cancelIds, ["other"]);
});

test("a collective council ballot fills only its own vacancy after reload", () => {
  const council = { id: "selection", trigger: "death", mode: "council", electionDays: 12 };
  const later = "1026-02-01";
  const opening = campaign([{ ...appointment, until: later }, council]);
  opening.politicalActors.byPolity.realm.government.officeDefinitions = { [slot]: { collective: true } };
  const add = act("add", "appointment", "rival", { authorityId: "assembly", consent: true });
  const empty = turn(opening, [add, ...["ruler", "rival"].map(id => act("loss-" + id, "death", id, { date: later }))], later);
  const jobs = (world, day) => politicalAuthorityView(world, "realm", day).obligations;
  assert.deepEqual(jobs(empty, later).map(o => o.formerHolderId).sort(), ["rival", "ruler"]);
  const vote = act("vote", "appointment", "ruler", { date: "1026-02-03", successorId: "heir", certified: true });
  const result = turn(saved(empty), [vote], vote.date, later);
  assert.deepEqual(jobs(result, vote.date).map(o => o.formerHolderId), ["rival"]);
  assert.deepEqual(stateAt(result, vote.date).holders.map(h => h.personId), ["heir"]);
  assert.equal(jobs(result, later).length, 2);
});

test("temporary cover ending on a death does not block the new vacancy mandate", () => {
  const prior = { ...acting, id: "capture", trigger: "detention" };
  const phase = at("detention", [prior]);
  const result = at("death", [acting], {}, { tenures: [holder, premier, tenure(phase.grants[0])], obligations: open(phase) });
  assert.equal(result.status, "confirmed");
  assert.deepEqual(result.endIds.sort(), ["temporary", "term"]);
  assert.equal(result.grants[0].personId, "premier");
  assert.equal(result.grants[0].principalId, undefined);
  assert.equal(result.grants[0].ruleId, acting.id);
});

test("expiry of the first of two interim mandates leaves the other review pending", () => {
  const first = { ...tenure(at("death", [acting]).grants[0]), formerHolderId: "ruler" };
  const second = { ...first, id: "later", formerHolderId: "elder", until: "1026-02-20" };
  const obligations = [first, second].map(row => ({
    id: row.id + "-review", officeId: office.id, kind: "review", ruleId: acting.id,
    personId: row.personId, formerHolderId: row.formerHolderId,
  }));
  const result = at("expiry", [acting], { tenureId: first.id, personId: first.personId }, {
    office: collective, date: first.until, tenures: [first, second], obligations,
  });
  assert.deepEqual(result.endIds, [first.id]);
  assert.deepEqual(result.cancelIds, [obligations[0].id]);
});

test("an explicit ballot answers the open council, even alongside ordinary appointment law", () => {
  const members = ["elder", "premier", "rival"];
  const council = { id: "council", trigger: "death", mode: "council", memberIds: members, quorum: 3, threshold: 2 };
  const submit = (authorityId, approvals) => {
    const law = { ...council, authorityId };
    const changes = { tenures: [premier], obligations: open(at("death", [law])) };
    const votes = members.map((personId, i) => ({ personId, approve: i < approvals }));
    return at("appointment", [appointment, law], { personId: "heir", consent: true, authorityId, votes }, changes);
  };
  const rejected = submit("assembly", 1);
  assert.equal(rejected.status, "rejected");
  assert.deepEqual(rejected.cancelIds, []);
  const accepted = submit("elders", 2);
  assert.equal(accepted.grants[0].basis, council.id);
  assert.deepEqual(accepted.cancelIds, ["pending-0"]);
});

test("consenting for one principal selects only that procedure among unrelated appointments", () => {
  const deputise = { ...line, trigger: "detention", mode: "acting", powers: ["speech"], requiresConsent: true };
  const other = { ...deputise, id: "health", trigger: "incapacity", chain: [{ personId: "rival" }] };
  const changes = { office: collective, tenures: [holder, colleague] };
  const obligations = open(at("detention", [deputise], {}, changes));
  const second = at("incapacity", [other], { personId: "elder" }, changes);
  obligations.push({ ...second.obligations[0], id: "other", officeId: office.id });
  for (const rules of [[deputise, other], [appointment, deputise, other]]) {
    const consent = at("appointment", rules, { personId: "ruler", successorId: "heir", consent: true }, { ...changes, obligations });
    assert.equal(consent.status, "confirmed");
    assert.equal(consent.grants[0].capacity, "acting");
    assert.equal(consent.grants[0].principalId, "ruler");
    assert.deepEqual(consent.cancelIds, ["pending-0"]);
  }
});

test("recovery ends a temporary eligibility inquiry without erasing a separate vacancy", () => {
  const rule = { ...line, trigger: "incapacity", mode: "regent", minAge: 18, powers: ["speech"] };
  const inquiry = at("incapacity", [rule]);
  assert.equal(inquiry.status, "pending");
  assert.equal(inquiry.obligations[0].kind, "succession");
  const obligations = [...open(inquiry), { id: "vacancy", officeId: office.id, kind: "succession" }];
  assert.deepEqual(at("release", [rule], {}, { obligations }).cancelIds, []);
  assert.deepEqual(at("recovery", [rule], {}, { obligations }).cancelIds, ["pending-0"]);
  const tied = { ...rule, minAge: 0, chain: [{ personId: "heir", rank: 1 }, { personId: "elder", rank: 1 }] };
  const dispute = at("incapacity", [tied]);
  assert.equal(dispute.status, "disputed");
  assert.deepEqual(at("recovery", [tied], {}, { obligations: open(dispute) }).cancelIds, ["pending-0"]);
});

test("a delegation inherits the principal's territory and rejects ambiguous or foreign scopes", () => {
  const rule = { ...line, trigger: "delegation", mode: "acting", powers: ["orders"] };
  const tenures = [{ ...holder, territory: "north" }];
  const delegate = patch => at("delegation", [rule], { authorityId: "ruler", personId: "heir", ...patch }, { tenures });
  assert.equal(delegate({}).grants[0].territory, "north");
  assert.equal(delegate({ territory: "north" }).grants[0].territory, "north");
  for (const patch of [{ territory: "south" }, { territory: "" }, { territory: null }, { polityKey: "foreign" }]) {
    const result = delegate(patch);
    assert.equal(result.status, "rejected");
    assert.deepEqual(result.grants, []);
  }
});

test("territorial delegations keep independent powers, expiry dates and reviews after reload", () => {
  const rule = { ...line, trigger: "delegation", mode: "acting", powers: ["orders"], reviewDays: 6, durationDays: 9 };
  const opening = campaign([rule]);
  const first = act("north", "delegation", "heir", { authorityId: "ruler", territory: "north", until: "1026-02-01" });
  const second = act("south", "delegation", "heir", { authorityId: "ruler", territory: "south" });
  const delegated = turn(opening, [first, second], date);
  const later = turn(saved(delegated), [], first.until, date);
  const authorised = (w, day, personId, territory) => canExercisePoliticalPower(w, {
    polityKey: "realm", slot, personId, territory, power: "orders", date: day,
  });
  assert.equal(authorised(delegated, date, "heir", "north"), true);
  assert.equal(authorised(delegated, date, "ruler", "north"), false);
  assert.equal(authorised(delegated, date, "ruler", "central"), true);
  assert.equal(authorised(delegated, date, "heir", "central"), false);
  assert.equal(authorised(delegated, date, "heir"), false);
  assert.equal(authorised(later, first.until, "ruler", "north"), true);
  assert.equal(authorised(later, first.until, "ruler", "south"), false);
  assert.equal(authorised(later, first.until, "heir", "south"), true);
  assert.equal(authorised(later, first.until, "heir", "north"), false);
  assert.deepEqual(politicalAuthorityView(later, "realm", first.until).obligations.map(o => o.territory), ["south"]);
});

test("a temporary appointment may narrow the powers and interval but never widen either", () => {
  for (const trigger of ["appointment", "delegation"]) {
    const authorityId = trigger === "delegation" ? "ruler" : "assembly";
    const law = { ...line, trigger, authorityId, mode: "acting", powers: ["orders", "speech"], durationDays: 6 };
    const transfer = patch => at(trigger, [law], { personId: "heir", authorityId, ...patch });
    const bounded = transfer({ powers: ["orders"], until: "1026-02-01" });
    assert.equal(bounded.grants[0].until, "1026-02-01");
    assert.deepEqual(bounded.grants[0].powers, ["orders"]);
    const defaults = transfer({});
    assert.equal(defaults.grants[0].until, "1026-02-05");
    assert.deepEqual(defaults.grants[0].powers, law.powers);
    for (const patch of [{ powers: null }, { powers: [] }, { powers: ["diplomacy"] }, { until: "" },
      { until: null }, { until: date }, { until: "1026-02-06" }]) {
      const result = transfer(patch);
      assert.equal(result.status, "rejected", JSON.stringify({ trigger, patch }));
      assert.deepEqual(result.grants, []);
    }
  }
});

test("a failed overlapping temporary cover cannot outlive the absence it addressed", () => {
  const request = { ...line, trigger: "incapacity", mode: "regent", powers: ["speech"] };
  const deputy = tenure({ personId: "elder", principalId: "ruler", capacity: "acting", powers: ["speech"], trigger: "delegation" });
  const tenures = [holder, deputy];
  const result = at("incapacity", [request], {}, { tenures });
  assert.equal(result.status, "disputed");
  const restored = at("recovery", [request], {}, { tenures, obligations: open(result) });
  assert.deepEqual(restored.cancelIds, ["pending-0"]);
  assert.deepEqual(restored.endIds, []);
});

test("two disjoint delegations under one law retain separate review dates", () => {
  const opening = campaign([{ ...line, trigger: "delegation", mode: "acting", powers: ["orders", "speech"], reviewDays: 6 }]);
  const first = act("orders", "delegation", "heir", { authorityId: "ruler", powers: ["orders"], until: "1026-02-01" });
  const second = act("speech", "delegation", "heir", { authorityId: "ruler", powers: ["speech"], date: "1026-01-31" });
  const result = turn(opening, [first, second], first.until);
  const due = through => politicalAuthorityView(result, "realm", through).obligations.map(item => item.sourceId);
  assert.deepEqual(due(second.date), ["orders", "speech"]);
  assert.deepEqual(due(first.until), ["speech"]);
  assert.equal(powerAt(result, "heir", "orders", first.until), false);
  assert.equal(powerAt(result, "heir", "speech", first.until), true);
});

const legacyOp = (op, args) => ({ op, polityKey: "realm", argsJson: JSON.stringify(args) });
const vet = (world, operations, effects = [], isAuthored) => vetLegacyPoliticalOperations(world, {
  date, impacts: { politicalActorOps: operations },
}, { nativeScheduledElections: true, claimRows: [{ polityKey: "realm", effects }], isAuthored });

function withOrganizations(rules = []) {
  const opening = campaign(rules);
  Object.assign(opening.politicalActors.byPolity.realm, {
    polityKey: "realm", parties: [{ id: "front", name: "Front", leader: people.elder }],
    powerBlocs: [{ id: "league", name: "League", leader: people.heir }],
  });
  return opening;
}

test("unclaimed party and bloc leader edits cannot install or remove speakers", () => {
  const w = withOrganizations();
  const updates = [
    legacyOp("set-party-leader", { partyId: "front", leader: "rival" }),
    legacyOp("update-party", { partyId: "front", patch: { leader: "rival" } }),
    legacyOp("update-party", { partyId: "front", patch: { leader: null } }),
    legacyOp("update-power-bloc", { blocId: "league", patch: { leader: "rival" } }),
    legacyOp("create-party", { party: { id: "new", name: "Union", leader: "rival" } }),
    legacyOp("create-power-bloc", { bloc: { id: "new", name: "Union", leader: "rival" } }),
  ];
  const survey = legacyOp("set-party-support", { partyId: "front", percent: 40 });
  assert.deepEqual(vet(w, [...updates, survey]).operations, [survey]);
  assert.deepEqual(vet(w, updates, ["head-of-state"]).operations, []);
  assert.deepEqual(vet(w, updates, ["parties"]).operations, updates);
  assert.deepEqual(vet(w, [updates[0]], ["party-leadership"]).operations, [updates[0]]);
});

test("a declared legacy replacement cannot bypass an open vote, acting mandate or appointment procedure", () => {
  const replace = legacyOp("replace-leader", { office: slot, leader: "rival" });
  const patch = legacyOp("set-government", { patch: { headOfState: "rival" } });
  const policy = legacyOp("set-government", { patch: { ideology: "reform" } });
  const vacancy = turn(withOrganizations([{ ...line, mode: "council" }]), [act("loss", "death", "ruler")], date);
  const covered = turn(withOrganizations([{ ...acting, trigger: "detention" }]), [act("held", "detention", "ruler")], date);
  for (const w of [vacancy, covered, withOrganizations([appointment])]) {
    for (const op of [replace, patch]) {
      assert.deepEqual(vet(w, [op, policy], ["leadership"]).operations, [policy]);
      assert.deepEqual(vet(w, [op], [], row => row === op).operations, [op]);
    }
  }
  for (const rule of [{ ...appointment, until: date }, { ...appointment, source: "generated" }]) {
    assert.deepEqual(vet(withOrganizations([rule]), [replace], ["leadership"]).operations, [replace]);
  }
});

test("protection follows the particular party or bloc office, including aliases", () => {
  const w = withOrganizations([{ ...appointment, slot: "party:front" }]);
  w.politicalActors.byPolity.realm.parties[0].aliases = ["Movement"];
  const party = legacyOp("set-party-leader", { partyId: "Movement", leader: "rival" });
  const bloc = legacyOp("update-power-bloc", { blocId: "league", patch: { leader: "rival" } });
  assert.deepEqual(vet(w, [party, bloc], ["parties"]).operations, [bloc]);
});

test("a scripted vacancy respects the explicit identity behind a legacy display name", () => {
  const w = withOrganizations();
  const gov = w.politicalActors.byPolity.realm.government;
  gov.headOfState = "Regent";
  gov.officePersonIds = { [slot]: "person-7" };
  assert.equal(scriptedIncumbentMatches(w, "realm", slot, "Regent"), false);
  assert.equal(scriptedIncumbentMatches(w, "realm", slot, "person-7"), true);
  delete gov.officePersonIds;
  assert.equal(scriptedIncumbentMatches(w, "realm", slot, "Regent"), true);
});

test("an ordinary typed cabinet nomination cannot decide an open selection for premier", () => {
  const opening = withOrganizations([{ ...line, trigger: "death", mode: "council", slot: premier.slot }]);
  opening.politicalActors.byPolity.realm.politicalSystem = { type: "parliamentary_republic" };
  const lost = act("lost", "death", "premier", { slot: premier.slot });
  const w = turn(opening, [lost], date);
  const proposal = { polityKey: "realm", scope: "national", act: "appointment" };
  for (const fields of [
    { kind: "leadership", office: premier.slot, leader: "rival" },
    { kind: "government", headOfGovernment: "rival", rulingPartyIds: ["front"], coalitionPartyIds: [] },
  ]) {
    const ordinary = resolvePoliticalTransition(opening, { ...proposal, ...fields }, { date });
    assert.equal(ordinary.status, "confirmed");
    const result = resolvePoliticalTransition(w, { ...proposal, ...fields }, { date });
    assert.equal(result.status, "pending");
    assert.deepEqual(result.operations, []);
  }
});

test("disabling automatic election handling cannot bypass an active deputy's appointment", () => {
  const w = turn(withOrganizations([{ ...acting, trigger: "detention" }]), [act("held", "detention", "ruler")], date);
  const replacement = legacyOp("replace-leader", { office: slot, leader: "rival" });
  const event = { date, impacts: { politicalActorOps: [replacement] } };
  assert.deepEqual(vetLegacyPoliticalOperations(w, event).operations, []);
  assert.deepEqual(vetLegacyPoliticalOperations(withOrganizations(), event).operations, [replacement]);
});

test("a same-day ordinary nomination cannot preempt the scheduled vacancy or its election", () => {
  const opening = withOrganizations([{ ...line, trigger: "death", mode: "council", slot: premier.slot }]);
  const actor = opening.politicalActors.byPolity.realm;
  actor.politicalSystem = { type: "parliamentary_republic" };
  actor.government.officeSchedule = [act("loss", "death", "premier", { slot: premier.slot })];
  const change = { kind: "leadership", act: "appointment", scope: "national", office: premier.slot,
    polityKey: "realm", leader: "rival" };
  const nominate = day => resolvePoliticalTransition(opening, change, { date: day });
  assert.equal(nominate(start).status, "confirmed");
  assert.equal(nominate(date).status, "pending");
  const op = legacyOp("replace-leader", { office: premier.slot, leader: "rival" });
  assert.deepEqual(vet(opening, [op], ["head-of-government"]).operations, []);
  actor.government.officeSchedule[0].personId = "ruler";
  assert.equal(nominate(date).status, "confirmed");
});

test("same-day recognition follows its claim and isolates a disputed observer", () => {
  const grant = { powers: ["orders"], territory: "port" };
  const recognize = (id, personId, observer) => act(id, "recognition", personId, { ...grant, observer });
  const events = [
    recognize("a", "heir", "east"), recognize("b", "rival", "east"), recognize("c", "heir", "west"),
    act("y", "claim", "heir", grant), act("z", "claim", "rival", grant),
  ];
  for (const rows of [events, events.slice().reverse()]) {
    const w = turn(campaign([]), rows, date);
    const chosen = stateAt(w, date).holders.filter(h => h.capacity === "recognition");
    assert.deepEqual(chosen.map(h => [h.observer, h.personId]), [["west", "heir"]]);
    assert.equal(w.politicalAuthority.decisions.a.status, "disputed");
    assert.equal(w.politicalAuthority.decisions.b.status, "disputed");
    assert.equal(powerAt(w, "ruler", "orders", date), true);
    assert.equal(powerAt(w, "heir", "orders", date), false);
  }
});

test("an accepted legacy appointment counts towards the next term check", () => {
  const opening = withOrganizations([{ ...appointment, maxTerms: 1 }]);
  const id = officeKey("realm", slot);
  opening.politicalActors.byPolity.realm.government.officePeople = [
    { ...people.heir, termCounts: { [id]: 0 } }, people.rival,
  ];
  const w = turn(opening, [act("interest", "claim", "rival")], date);
  for (const [when, leader] of [["1026-02-01", people.heir], ["1026-02-02", people.rival]]) {
    const result = applyPoliticalActorOperation(w, { op: "replace-leader", polityKey: "realm", office: slot, leader },
      { eventDate: when });
    assert.ok(result.applied, result.error);
  }
  assert.equal(w.politicalAuthority.people.heir.termCounts[id], 1);
  const event = act("return", "appointment", "rival", {
    date: "1026-02-03", successorId: "heir", authorityId: "assembly", consent: true,
  });
  const result = turn(saved(w), [event], event.date, "1026-02-02");
  assert.equal(result.politicalAuthority.decisions.return.status, "rejected");
  assert.equal(powerAt(result, "rival", "orders", event.date), true);
});

test("a dissolved party cannot accept a new leader from an obsolete provision", () => {
  const party = "party:front";
  const opening = withOrganizations([{ ...appointment, slot: party }]);
  const w = turn(opening, [act("interest", "claim", "rival")], date);
  const result = applyPoliticalActorOperation(w, { op: "dissolve-party", polityKey: "realm", partyId: "front" },
    { eventDate: "1026-02-01" });
  assert.ok(result.applied, result.error);
  const event = act("ghost", "appointment", "heir", {
    date: "1026-02-02", slot: party, authorityId: "assembly", consent: true,
  });
  const after = turn(saved(w), [event], event.date, "1026-02-01");
  const speech = (personId, day) => canExercisePoliticalPower(after, {
    polityKey: "realm", slot: party, personId, date: day, power: "speech",
  });
  assert.equal(speech("elder", date), true);
  assert.equal(speech("elder", event.date), false);
  assert.equal(speech("heir", event.date), false);
  assert.notEqual(after.politicalAuthority.decisions.ghost.status, "confirmed");
});

test("a verified linked repair covers only that exact leadership operation and no other constraint", () => {
  const fix = legacyOp("update-party", { partyId: "front", patch: { leader: "rival" } });
  const unrelated = legacyOp("update-power-bloc", { blocId: "league", patch: { leader: "rival" } });
  const create = legacyOp("create-party", { party: { id: "new", name: "Union", leader: "rival" } });
  const allocation = legacyOp("update-party", { partyId: "front", patch: { leader: "rival", seats: 4 } });
  const copy = { ...fix, isLinkedRepair: true };
  const authorized = new WeakSet([fix, create, allocation]);
  const check = (world, isLinkedRepair) => vetLegacyPoliticalOperations(world, {
    date, impacts: { politicalActorOps: [fix, unrelated, copy, create, allocation] },
  }, { nativeScheduledElections: true, isLinkedRepair }).operations;
  const allowed = row => authorized.has(row);
  assert.deepEqual(check(withOrganizations(), allowed), [fix]);
  assert.deepEqual(check(withOrganizations(), () => "yes"), []);
  assert.deepEqual(check(withOrganizations([{ ...appointment, slot: "party:front" }]), allowed), []);
});

test("competing appointments must qualify independently and identify the same seat", () => {
  const vote = { ...appointment, mode: "council", memberIds: ["elder", "rival"], quorum: 2, threshold: 2 };
  const yes = [{ personId: "elder", approve: true }, { personId: "rival", approve: true }];
  const a = act("a", "appointment", "ruler", { successorId: "heir", authorityId: "assembly", votes: yes });
  const b = { ...a, id: "b", successorId: "rival" };
  const decide = other => resolveSimultaneousTransfers({
    date, trigger: "appointment", office: collective, people, tenures: [holder, colleague], rules: [vote], event: a,
  }, [other]);
  assert.equal(decide(b).status, "disputed");
  assert.deepEqual(decide(b).endIds, []);
  assert.equal(decide({ ...b, votes: yes.slice(0, 1) }).status, "confirmed");
  assert.equal(decide({ ...b, personId: "elder" }).status, "confirmed");
  assert.equal(decide({ ...b, polityKey: "foreign" }).status, "confirmed");
});

test("a contested collective seat is resolved separately from its co-holder", () => {
  const provision = { ...line, mode: "council" };
  const lost = at("death", [provision], {}, { office: collective, tenures: [holder, colleague] });
  const a = act("a", "appointment", "ruler", { successorId: "heir", certified: true });
  const b = { ...a, id: "b", successorId: "rival" };
  const context = { date, trigger: "appointment", office: collective, people, rules: [provision],
    tenures: [colleague], obligations: open(lost), event: a };
  const dispute = resolveSimultaneousTransfers(context, [b]);
  assert.equal(dispute.status, "disputed");
  assert.equal(dispute.obligations[0].formerHolderId, "ruler");
  const obligations = [...context.obligations, { ...dispute.obligations[0], id: "challenge", officeId: office.id }];
  const final = resolveSuccession({ ...context, obligations });
  assert.deepEqual(final.cancelIds.sort(), ["challenge", "pending-0"]);
  assert.deepEqual(final.endIds, []);
});

test("simultaneous deputies cannot win overlapping functions by row id", () => {
  const law = { ...line, chain: [], trigger: "delegation", mode: "acting", powers: ["orders", "speech", "diplomacy"] };
  const a = act("a", "delegation", "heir", { powers: ["orders", "speech"], authorityId: "ruler" });
  const b = act("b", "delegation", "rival", { powers: ["orders", "diplomacy"], authorityId: "ruler" });
  for (const [first, second] of [[a, b], [b, a]]) {
    const context = { date, trigger: "delegation", office, people, rules: [law], tenures: [holder] };
    const prior = resolveSimultaneousTransfers({ ...context, event: first }, [second]);
    assert.equal(prior.status, "disputed");
    assert.deepEqual(prior.grants[0].powers, first.powers.slice(1));
    const tenures = [holder, { ...tenure(prior.grants[0]), sourceId: first.id }];
    const next = resolveSimultaneousTransfers({ ...context, event: second, tenures, obligations: open(prior) }, [first]);
    assert.equal(next.status, "disputed");
    assert.deepEqual(next.grants[0].powers, second.powers.slice(1));
    assert.deepEqual(next.obligations, []);
  }
});

test("an identical same-day delegation cannot create a second grant or a false contest", () => {
  const rule = { ...line, trigger: "delegation", mode: "acting", powers: ["speech"], reviewDays: 4 };
  const mandate = { personId: "heir", authorityId: "ruler" };
  const previous = at("delegation", [rule], mandate);
  const same = at("delegation", [rule], { ...mandate, id: "retry" }, {
    tenures: [holder, tenure(previous.grants[0])], obligations: open(previous),
  });
  assert.equal(same.status, "confirmed");
  assert.deepEqual(same.grants, []);
  assert.deepEqual(same.obligations, []);
});

test("one person elected to two distinct collective seats needs a decision for each seat", () => {
  const a = act("a", "appointment", "ruler", { successorId: "heir", authorityId: "assembly", consent: true });
  const b = { ...a, id: "b", personId: "elder" };
  for (const [event, other] of [[a, b], [b, a]]) {
    const context = { date, trigger: "appointment", office: collective, people,
      tenures: [holder, colleague], rules: [appointment], event };
    assert.equal(resolveSuccession(context).status, "confirmed");
    const result = resolveSimultaneousTransfers(context, [other]);
    assert.equal(result.status, "disputed");
    assert.equal(result.obligations[0].formerHolderId, event.personId);
    assert.deepEqual(result.endIds, []);
    assert.deepEqual(result.grants, []);
  }
});

test("incompatible appointments require two lawful returns for the same person in the same realm", () => {
  const ministry = { ...office, id: premier.officeId, slot: premier.slot };
  const yes = [{ personId: "elder", approve: true }, { personId: "rival", approve: true }];
  const a = act("a", "appointment", "ruler", { successorId: "heir", authorityId: "assembly", consent: true });
  const b = { ...a, id: "b", slot: ministry.slot, personId: "premier", votes: yes };
  const coronation = { ...appointment, slot: office.slot };
  const vote = { ...appointment, slot: ministry.slot, id: "cabinet", mode: "council", memberIds: ["elder", "rival"],
    quorum: 2, threshold: 2, incompatibleSlots: [office.slot] };
  const decide = (event, other, law = vote) => resolveSimultaneousTransfers({
    date, trigger: "appointment", office: event.slot === ministry.slot ? ministry : office, people,
    tenures: [holder, premier], rules: event.slot === ministry.slot ? [law] : [coronation], event,
    otherOffices: { crown: office, ministry }, otherRules: [coronation, law], otherObligations: [],
  }, [other]);
  for (const [event, other] of [[a, b], [b, a]]) {
    assert.equal(decide(event, other).status, "disputed");
    assert.deepEqual(decide(event, other).endIds, []);
    assert.equal(decide(event, other, { ...vote, incompatibleSlots: [] }).status, "confirmed");
  }
  assert.equal(decide(a, { ...b, votes: yes.slice(0, 1) }).status, "confirmed");
  assert.equal(decide(a, { ...b, polityKey: "foreign" }).status, "confirmed");
  assert.equal(decide(a, { ...b, successorId: "elder" }).status, "confirmed");
});

const presidency = () => {
  const w = campaign([]);
  const actor = w.politicalActors.byPolity.realm;
  actor.politicalSystem = { type: "presidential_republic", representation: "electoral" };
  const g = actor.government;
  g.headOfState = { ...people.ruler, title: "President" };
  g.headOfGovernment = { ...g.headOfState };
  g.officePersonIds = { headOfState: "ruler", headOfGovernment: "ruler" };
  return { w, g };
};
const swear = (w, fields = {}) => resolvePoliticalTransition(w, {
  kind: "leadership", act: "inauguration", electionId: "vote", office: slot, scope: "national",
  polityKey: "realm", leader: people.heir, ...fields,
}, { date, electionConfirmed: true, confirmedElectionId: "vote" });

test("one executive ballot cannot replace a collective title or the other linked office on its own", () => {
  const { w, g } = presidency();
  g.officeDefinitions = { [slot]: { collective: true, powers: ["speech"] } };
  assert.equal(swear(w).status, "pending");
  assert.deepEqual(swear(w).operations, []);
  const req = { type: "appoint_officeholder", a: "realm", authoredPolity: "realm", office: slot, date,
    title: "President", leader: "ruler" };
  assert.throws(() => verifyScriptedPoliticalPrecondition(req, w, "realm"), /office outcome/);
  assert.throws(() => verifyScriptedPoliticalState(req, w), /office outcome/);
  assert.throws(() => verifyScriptedPoliticalPrecondition({ ...req, type: "vacate_office" }, w, "realm"), /office outcome/);
});

test("inauguration can explicitly retain a separate linked title but never assign the presidency twice", () => {
  const { w, g } = presidency();
  const keep = { headOfGovernment: people.ruler };
  assert.equal(swear(w, keep).status, "pending");
  assert.equal(swear(w).result.headOfGovernment.id, "heir");
  g.headOfGovernment.title = "Minister";
  assert.equal(swear(w).status, "pending");
  const result = swear(w, keep);
  assert.equal(result.status, "confirmed");
  assert.equal(result.result.headOfState.id, "heir");
  assert.deepEqual(JSON.parse(result.operations[0].argsJson).patch.headOfGovernment, g.headOfGovernment);
  assert.equal(swear(w, { headOfGovernment: people.rival }).status, "pending");
  assert.equal(swear(w, { headOfGovernment: { ...people.ruler, id: "fake" } }).status, "pending");
  assert.equal(swear(w, { headOfState: people.rival, ...keep }).status, "pending");
  assert.equal(swear(w, { headOfGovernment: null }).status, "pending");
});

test("independent rules and different canonical IDs outrank similar presidential display names", () => {
  const { w, g } = presidency();
  g.officeRules = [{ ...appointment, slot: "headOfGovernment" }];
  assert.equal(swear(w).status, "pending");
  assert.equal(swear(w, { headOfGovernment: people.ruler }).status, "confirmed");
  g.officeRules[0].from = "1030-01-01";
  assert.equal(swear(w).result.headOfGovernment.id, "heir");
  delete g.headOfState.id;
  delete g.headOfGovernment.id;
  g.officePersonIds.headOfGovernment = "premier";
  const result = swear(w);
  assert.equal(result.status, "confirmed");
  assert.deepEqual(result.result.headOfGovernment, g.headOfGovernment);
});

test("a same-name successor with different recorded IDs gets both terms and follows the original leader role", () => {
  const { w, g } = presidency();
  delete w.politicalActors.byPolity.realm.leader.id;
  delete g.headOfState.id;
  delete g.headOfGovernment.id;
  const successor = { ...people.ruler, id: "heir" };
  const entry = applyPoliticalActorOperation(w, {
    op: "set-government", polityKey: "realm", patch: { headOfState: successor, headOfGovernment: successor },
  }, { eventDate: date });
  assert.equal(entry.applied, true);
  assert.equal(entry.actor.leader.id, successor.id);
  assert.equal(entry.actor.leader.office, slot);
  for (const role of [slot, premier.slot]) assert.equal(entry.actor.officeTenure[role].since, date);
});

test("reaffirmation preserves established names, aliases and terms in both national operation formats", () => {
  for (const op of ["set-government", "replace-leader"]) {
    const { w, g } = presidency();
    const update = leader => applyPoliticalActorOperation(w, { op, polityKey: "realm",
      ...(op === "set-government" ? { patch: { headOfState: leader } } : { leader, office: slot }),
    }, { eventDate: date });
    g.headOfState.aliases = ["Alternate"];
    g.headOfState.nameNative = "Native";
    const applied = update({ id: "ruler", name: "Alternate", aliases: ["Unverified"] });
    assert.equal(applied.applied, true);
    assert.deepEqual(applied.actor.government.headOfState, g.headOfState);
    assert.equal(applied.actor.officeTenure?.headOfState, undefined);
    const rejected = update({ id: "ruler", name: "Unrelated" });
    assert.equal(rejected.applied, false);
    assert.deepEqual(w.politicalActors.byPolity.realm.government.headOfState, g.headOfState);
  }
});

test("a bare reappointment cannot make an undisclosed officeholder visible early", () => {
  const { w, g } = presidency();
  g.headOfState.date = "1026-02-01";
  const result = applyPoliticalActorOperation(w, { op: "replace-leader", polityKey: "realm",
    office: slot, leader: people.ruler }, { eventDate: date });
  assert.equal(result.applied, false);
  assert.equal(w.politicalActors.byPolity.realm.government.headOfState.date, "1026-02-01");
});

test("a certified namesake retains a verified identity after leaving a prior party post", () => {
  const { w } = presidency();
  const winner = { ...people.ruler, id: "heir" };
  const ballot = { id: "vote", kind: "head-of-state", outcome: "held", scope: "national",
    winnerId: winner.id, results: [{ candidateId: winner.id, candidateName: winner.name }] };
  w.politicalRecords = [{ kind: "election", status: "confirmed", date: start, polityKey: "realm", result: ballot }];
  w.politicalAuthority = { people: { heir: { ...winner, knownFrom: start } },
    tenures: [{ ...holder, slot: "party:retired", personId: winner.id, end: start }] };
  const decision = () => swear(w, { leader: winner });
  assert.equal(decision().status, "confirmed");
  w.politicalAuthority.tenures[0].polityKey = "other";
  assert.equal(decision().status, "pending");
  w.politicalAuthority.tenures[0].polityKey = "realm";
  w.politicalAuthority.people.heir.knownFrom = "1026-03-01";
  assert.equal(decision().status, "pending");
  w.politicalAuthority.people.heir.knownFrom = start;
  delete ballot.results[0].candidateName;
  assert.equal(decision().status, "pending");
});

test("an explicit appointment may narrow a title but cannot extend the law", () => {
  const law = { ...appointment, powers: ["orders", "speech"], durationDays: 9 };
  const mandate = { personId: "ruler", successorId: "heir", authorityId: "assembly", consent: true, powers: ["orders"],
    territory: "north", until: "1026-02-04" };
  const result = at("appointment", [law], mandate);
  assert.equal(result.status, "confirmed");
  assert.deepEqual(result.grants[0].powers, ["orders"]);
  assert.equal(result.grants[0].territory, "north");
  assert.equal(result.grants[0].until, mandate.until);
  for (const patch of [{ powers: ["diplomacy"] }, { powers: null }, { powers: [] }, { territory: "" },
    { until: "1026-02-10" }, { until: date }]) {
    const invalid = at("appointment", [law], { ...mandate, ...patch });
    assert.equal(invalid.status, "rejected");
    assert.deepEqual(invalid.endIds, []);
  }
});

test("identical nominees still require compatible title terms across simultaneous returns", () => {
  const a = act("a", "appointment", "ruler", { successorId: "heir", consent: true, authorityId: "assembly",
    powers: ["orders", "speech"], territory: "north", until: "1026-02-08" });
  const decide = fields => resolveSimultaneousTransfers({
    date, trigger: "appointment", office, people, tenures: [holder], rules: [appointment], event: a,
  }, [{ ...a, id: "b", ...fields }]);
  assert.equal(decide({ powers: ["speech", "orders"] }).status, "confirmed");
  for (const fields of [{ territory: "south" }, { until: "1026-02-05" }, { powers: ["speech"] }]) {
    assert.equal(decide(fields).status, "disputed");
    assert.deepEqual(decide(fields).endIds, []);
  }
});

test("a limited holder delegates only their own territory, interval and functions", () => {
  const rule = { ...line, trigger: "delegation", mode: "acting", powers: ["orders", "speech"] };
  const tenures = [{ ...holder, powers: ["speech"], territory: "north", until: "1026-02-03" }];
  const delegate = patch => at("delegation", [rule], { authorityId: "ruler", personId: "heir", ...patch }, { tenures });
  const valid = delegate({ powers: ["speech"] });
  assert.equal(valid.status, "confirmed");
  assert.equal(valid.grants[0].territory, "north");
  assert.equal(valid.grants[0].until, "1026-02-03");
  assert.equal(delegate({ powers: ["orders"] }).status, "rejected");
  assert.equal(delegate({ powers: ["speech"], territory: "south" }).status, "rejected");
});

test("formal investiture cannot silently discard a roll call embedded in the same proposal", () => {
  const opening = withOrganizations([]);
  const actor = opening.politicalActors.byPolity.realm;
  actor.politicalSystem = { type: "parliamentary_republic" };
  const membership = { rulingPartyIds: ["front"], coalitionPartyIds: [] };
  for (const fields of [
    { kind: "leadership", office: premier.slot, leader: "rival" },
    { kind: "government", headOfGovernment: "rival", ...membership },
    { kind: "coalition", ...membership },
  ]) {
    const proposal = { polityKey: "realm", scope: "national", act: "investiture", ...fields };
    assert.equal(resolvePoliticalTransition(opening, proposal, { date }).status, "confirmed");
    for (const extra of [{ votes: [] }, { independents: null }, { quorum: 3 }, { yes: 0, no: 8 }, { passed: false }]) {
      const result = resolvePoliticalTransition(opening, { ...proposal, ...extra }, { date, investitureConfirmed: true });
      assert.equal(result.status, "pending");
      assert.deepEqual(result.operations, []);
    }
  }
  actor.government.confidenceRules = { method: "absolute" };
  const appointment = { polityKey: "realm", scope: "national", kind: "government", act: "appointment",
    headOfGovernment: "rival", ...membership };
  assert.equal(resolvePoliticalTransition(opening, appointment, { date }).status, "confirmed");
  const investiture = { ...appointment, act: "investiture" };
  assert.equal(resolvePoliticalTransition(opening, investiture, { date }).status, "pending");
  assert.equal(resolvePoliticalTransition(opening, investiture, { date, investitureConfirmed: true }).status, "confirmed");
});
