import test from "node:test";
import assert from "node:assert/strict";
import { normalizeEvents, normalizeWorldState, applyEventImpactsToWorld } from "./gameState.js";
import { normalizePoliticalActors } from "./politicalActors.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { admittedCabinetChanges, resolvePoliticalTransition, vetLegacyPoliticalOperations } from "./politicalTransitions.js";

const date = "2030-01-05", polityKey = "East";
const world = (type = "parliamentary_republic", linked = false) => ({
  politicalActors: normalizePoliticalActors({ byPolity: { East: {
    government: {
      headOfState: "Jan", headOfGovernment: linked ? "Jan" : "Kim", form: "Original system",
      legislatureSeats: 100, rulingPartyIds: ["a"], coalitionPartyIds: ["b"], nextElection: "2030-01",
    },
    politicalSystem: { type, representation: "electoral" },
    parties: [
      { id: "a", name: "Labour", seats: 35 },
      { id: "b", name: "Alliance", seats: 25, role: "opposition" },
      { id: "c", name: "Union", seats: 40, role: "opposition", leader: { id: "lee", name: "Lee" } },
    ],
  } } }),
});
const actor = w => w.politicalActors.byPolity.East;
const compile = (w, proposal, options) => resolvePoliticalTransition(w, { polityKey, scope: "national", ...proposal }, { date, ...options });
const pack = (op, args) => ({ op, polityKey, argsJson: JSON.stringify(args) });
const vet = (w, operations, effects = [], options) => vetLegacyPoliticalOperations(w, {
  date, impacts: { politicalActorOps: operations },
}, { claimRows: [{ polityKey, effects }], ...options });
const apply = (w, trial, eventDate = date) => {
  assert.equal(trial.status, "confirmed", trial.reason);
  for (const { op, polityKey, argsJson } of trial.operations) {
    const row = applyPoliticalActorOperation(w, { op, polityKey, ...JSON.parse(argsJson) }, { eventDate, strictElectionTransitions: true });
    assert.equal(row.applied, true, row.error);
  }
  return actor(w);
};
const blocked = trial => {
  assert.equal(trial.status, "pending");
  assert.ok(trial.reason);
  assert.deepEqual(trial.operations, []);
};

test("a confirmed cabinet with its own premier ends caretaker status, a reshuffle does not", () => {
  const w = world();
  actor(w).government.status="caretaker";
  const accepted=compile(w,{ ...formation, kind:"coalition" });
  assert.equal(accepted.status,"confirmed",accepted.reason);
  const next=apply(w,accepted);
  assert.notEqual(next.government.status,"caretaker");
  const old=world();
  actor(old).government.status="caretaker";
  const reshuffle=compile(old,{kind:"coalition",act:"reshuffle",rulingPartyIds:["c"],coalitionPartyIds:["b"]});
  assert.equal(apply(old,reshuffle).government.status,"caretaker");
});
test("legacy installed cabinet evidence requires both successful writes in one event", () => {
  const w=world();
  actor(w).government.status="caretaker";
  const premier=pack("replace-leader",{office:"headOfGovernment",leader:"Lee"});
  const cabinet=pack("form-coalition",{rulingPartyIds:["c"],coalitionPartyIds:["b"]});
  const run=operations=>{
    const copy=structuredClone(w);
    apply(copy,{operations,status:"confirmed"});
    return {world:copy,operations,refused:[]};
  };
  const full=run([cabinet,premier]);
  const [change]=admittedCabinetChanges(w,full);
  assert.equal(change.polityKey,"East");
  assert.equal(change.release,true);
  assert.deepEqual(change.result.rulingPartyIds,["c"]);
  assert.deepEqual(admittedCabinetChanges(w,run([premier])),[]);
  assert.deepEqual(admittedCabinetChanges(w,run([cabinet])),[]);
  assert.deepEqual(admittedCabinetChanges(w,{...full,refused:[{polityKey}]}),[]);
  assert.deepEqual(admittedCabinetChanges(w,run([cabinet,premier,pack("set-government",{patch:{status:"caretaker"}})])),[]);
});

const formation = { kind: "government", act: "investiture", headOfGovernment: "Lee", rulingPartyIds: ["Union"], coalitionPartyIds: ["b"] };

test("a plurality, planned coalition, local appointment or unsupported result does not confer power", () => {
  const w = world(), before = structuredClone(w);
  for (const patch of [
    { act: "plurality" }, { act: "formation" }, { scope: "municipal" }, { electionId: "unheld" },
    { rulingPartyIds: ["x"] }, { rulingPartyIds: ["a"] }, { coalitionPartyIds: ["Union"] },
    { form: "New system" }, { successful: false }, { date: "2030-01-04" },
  ]) blocked(compile(w, { ...formation, ...patch }));
  assert.deepEqual(w, before);
});

test("investiture commits one cabinet with canonical roles, seats unchanged and durable tenure", () => {
  const w = world(), before = structuredClone(w);
  const trial = compile(w, { ...formation, electionId: "held" }, { confirmedElectionId: "held" });
  assert.deepEqual(w, before);
  assert.equal(trial.operations.length, 1);
  const row = apply(w, trial);
  assert.equal(row.government.headOfGovernment.id, "lee");
  assert.equal(row.government.headOfState, "Jan");
  assert.equal(row.government.form, "Original system");
  assert.deepEqual(row.government.rulingPartyIds, ["c"]);
  assert.deepEqual(row.parties.map(p => p.role), ["opposition", "coalition", "governing"]);
  assert.deepEqual(row.parties.map(p => p.seats), [35, 25, 40]);
  w.politicalActors = normalizePoliticalActors(JSON.parse(JSON.stringify(w.politicalActors)));
  assert.equal(actor(w).officeTenure.headOfGovernment.since, date);
  const later = "2030-02-01";
  apply(w, compile(w, formation, { date: later }), later);
  assert.equal(actor(w).officeTenure.headOfGovernment.since, date);
  blocked(compile(w, formation, { date: "2029-01-01" }));
});

test("only a certified national inauguration updates linked presidential offices", () => {
  const w = world("presidential_republic", true);
  const win = { kind: "leadership", office: "headOfState", leader: { id: "new", name: "Ada" }, act: "inauguration" };
  blocked(compile(w, { ...win, electionConfirmed: true }));
  blocked(compile(w, { ...win, scope: "local" }, { electionConfirmed: true }));
  const row = apply(w, compile(w, win, { electionConfirmed: true }));
  assert.equal(row.government.headOfState.id, "new");
  assert.equal(row.government.headOfGovernment.id, "new");
  assert.equal(row.leader.id, "new");
  assert.equal(row.officeTenure.headOfState.since, date);
  const reelected = apply(w, compile(w, win, { electionConfirmed: true, date: "2034-01-01" }), "2034-01-01");
  assert.equal(reelected.officeTenure.headOfState.since, date);
  blocked(compile(world("constitutional_monarchy"), win, { electionConfirmed: true }));
});

test("a hereditary accession leaves the premier and governing parties in place", () => {
  const succession = { kind: "succession", act: "accession", office: "headOfState", leader: "Sam" };
  blocked(compile(world(), succession));
  const w = world("constitutional_monarchy");
  const row = apply(w, compile(w, succession));
  assert.equal(row.government.headOfState.name, "Sam");
  assert.equal(row.government.headOfGovernment, "Kim");
  assert.deepEqual(row.government.rulingPartyIds, ["a"]);
});

test("constitutional and exceptional acts need a complete, explicit settlement", () => {
  const w = world("constitutional_monarchy");
  const takeover = { kind: "constitution", act: "coup", form: "Military council", systemType: "military_regime",
    headOfState: "General", headOfGovernment: "Commander", rulingPartyIds: [], coalitionPartyIds: [] };
  blocked(compile(w, takeover));
  blocked(compile(w, { ...takeover, successful: true, headOfGovernment: null }));
  const row = apply(w, compile(w, { ...takeover, successful: true }));
  assert.equal(row.politicalSystem.type, "military_regime");
  assert.equal(row.politicalSystem.representation, "military_factions");
  assert.equal(row.government.form, "Military council");
  assert.deepEqual(row.government.rulingPartyIds, []);
  assert.equal(row.government.headOfGovernment.name, "Commander");
});

test("a party policy and public support do not grant office, seats or national action", () => {
  const w = world();
  const original = structuredClone(actor(w).government);
  const policy = { kind: "party-policy", scope: "party", act: "adoption", publicForeignPolicy: ["Promote trade"], partyId: "Union" };
  apply(w, compile(w, policy));
  assert.deepEqual(actor(w).parties[2].publicForeignPolicy, ["Promote trade"]);
  const poll = { kind: "support", scope: "party", act: "poll", partyId: "c", percent: 21 };
  apply(w, compile(w, poll));
  assert.equal(actor(w).parties[2].support.percent, 21);
  assert.equal(actor(w).parties[2].seats, 40);
  assert.deepEqual(actor(w).government, original);
  blocked(compile(w, { ...poll, percent: 101 }));
  blocked(compile(w, { ...policy, scope: "district" }));
});

test("legacy election effects keep independent support and refuse a form change or premature cabinet", () => {
  const w = world("constitutional_monarchy"), before = structuredClone(w);
  const duplicate = pack("create-party", { party: { id: "c", name: "Union" } });
  const poll = pack("set-party-support", { partyId: "c", percent: 21 });
  const cabinet = pack("form-coalition", { rulingPartyIds: ["c"], coalitionPartyIds: ["b"] });
  const premier = pack("replace-leader", { office: "headOfGovernment", leader: "Lee" });
  const form = pack("set-government", { patch: { form: "Republic" } });
  const result = vet(w, [duplicate, poll, cabinet, premier, form], ["election"]);
  assert.deepEqual(result.operations, [poll]);
  assert.equal(result.reused[0].partyId, "c");
  assert.equal(result.refused.length, 3);
  assert.deepEqual(w, before);
  assert.deepEqual(vet(w, [form], ["election"], { isAuthored: item => item === form }).operations, [form]);
  assert.deepEqual(vet(w, [cabinet, premier]).operations, [cabinet, premier]);
});

test("one bad linked write cannot leave a partial presidency or discard an unrelated effect", () => {
  const w = world("presidential_republic", true);
  const state = pack("replace-leader", { office: "headOfState", leader: "Ada" });
  const premier = pack("replace-leader", { office: "headOfGovernment", leader: "Ada" });
  const other = pack("set-party-leader", { partyId: "a", leader: "Bob" });
  assert.deepEqual(vet(w, [other, state]).operations, [other]);
  assert.deepEqual(vet(w, [other, state, { ...premier, argsJson: "{" }]).operations, [other]);
  assert.deepEqual(vet(w, [state, premier]).operations, [state, premier]);
});

test("production application and replay preserve dated office tenure and scenario election rules", () => {
  const opening = world();
  const rules = { system: "plurality" };
  const calendar = [{ scope: "local", kind: "head-of-government", earliestDate: date, latestDate: date, contestId: "city" }];
  Object.assign(actor(opening).government, { electionCalendar: calendar, electionRules: rules });
  const base = normalizeWorldState({ ...opening, customRegions: true, ownerCodes: [polityKey],
    polityOverrides: { East: { code: polityKey, name: polityKey, status: "active" } } });
  const event = { id: "cabinet", date, title: "New cabinet", description: "Investiture",
    impacts: { politicalActorOps: compile(base, formation).operations } };
  const review = pack("set-government", { patch: { approval: 53 } });
  const events = normalizeEvents([event, { ...event, id: "review", date: "2030-01-06", impacts: { politicalActorOps: [review] } }]);
  const replay = () => applyEventImpactsToWorld({ world: base, events: JSON.parse(JSON.stringify(events)), requirePoliticalActorOps: true }).world;
  const saved = normalizeWorldState(JSON.parse(JSON.stringify(replay())));
  assert.equal(actor(saved).officeTenure.headOfGovernment.since, date);
  assert.deepEqual(actor(saved).officeTenure, actor(replay()).officeTenure);
  assert.deepEqual(actor(saved).government.electionCalendar, calendar);
  assert.deepEqual(actor(saved).government.electionRules, rules);
  assert.equal(actor(saved).government.approval, 53);
  assert.equal(actor(base).officeTenure, undefined);
});

test("legacy patches cannot smuggle rules, bypass local scope or settle a same-day partial vote", () => {
  const w = world();
  const office = pack("replace-leader", { office: "headOfGovernment", leader: "Alex" });
  const approval = pack("set-government", { patch: { approval: 50 } });
  const cases = ["electionRules", "electionCalendar", "nextElectionKind", "headOfStateId", "headOfGovernmentId"]
    .map(field => pack("set-government", { patch: { [field]: "injected" } }));
  assert.deepEqual(vet(w, [...cases, approval]).operations, [approval]);
  assert.equal(vet(w, [pack("set-government", { patch: { scope: "local", headOfState: "Mayor" } })]).operations.length, 0);
  w.politicalElectionCalendar = { records: [{ polityKey, scope: "national", status: "partial", date }] };
  assert.deepEqual(vet(w, [office, approval]).operations, [approval]);
  w.politicalElectionCalendar.records[0].scope = "local";
  assert.deepEqual(vet(w, [office, approval]).operations, [office, approval]);
});

test("an incumbent's party and bloc posts require explicit dispositions in one transaction", () => {
  const w = world();
  actor(w).parties[0].leader = "Kim";
  actor(w).powerBlocs = [{ id: "council", name: "Council", leader: "Kim" }];
  blocked(compile(w, formation));
  const partyLeaders = [{ partyId: "a", leader: "Kim" }];
  blocked(compile(w, { ...formation, partyLeaders }));
  const blocLeaders = [{ blocId: "council", leader: null }];
  blocked(compile(w, { ...formation, partyLeaders: [{ partyId: "b", leader: "Kim" }], blocLeaders }));
  const row = apply(w, compile(w, { ...formation, partyLeaders, blocLeaders }));
  assert.equal(row.government.headOfGovernment.name, "Lee");
  assert.equal(row.parties[0].leader, "Kim");
  assert.equal(row.powerBlocs[0].leader, undefined);
});

test("inauguration handles a distinct party successor without transferring that post to the president", () => {
  const w = world("presidential_republic", true);
  actor(w).parties[0].leader = "Jan";
  const win = { kind: "leadership", office: "headOfState", leader: { id: "new", name: "Ada" }, act: "inauguration" };
  blocked(compile(w, win, { electionConfirmed: true }));
  const partyLeaders = [{ partyId: "a", leader: "Sam" }];
  const row = apply(w, compile(w, { ...win, partyLeaders }, { electionConfirmed: true }));
  assert.equal(row.government.headOfState.id, "new");
  assert.equal(row.parties[0].leader.name, "Sam");
});

test("native jumps reject undeclared legacy seat, office and rule writes without dropping a poll", () => {
  const opening = world();
  const options = {nativeScheduledElections:true};
  const appointment = pack("replace-leader", {office:"headOfGovernment",leader:"Alex"});
  const survey = pack("set-party-support", {partyId:"a",percent:49});
  const operations = [
    appointment,
    pack(" set-government ", {patch:{headOfState:"Alex"}}),
    pack("set-government", {patch:{electionSettings:{reference:"injected"}}}),
    pack("set-government", {patch:{legislatureSeats:150}}),
    pack("form-coalition", {rulingPartyIds:["c"]}),
    pack("create-party", {party:{id:"d",name:"New",seats:8}}),
    pack("update-party", {partyId:"a",patch:{seats:75}}),
    pack("dissolve-party", {partyId:"c"}),
    survey,
  ];
  assert.deepEqual(vet(opening,operations,[],options).operations,[survey]);
  assert.deepEqual(vet(opening,[appointment],["head-of-state"],options).operations,[]);
  assert.deepEqual(vet(opening,[appointment],["head-of-government"],options).operations,[appointment]);
  assert.deepEqual(vet(opening,[appointment],["head-of-government","election"],options).operations,[]);
  assert.deepEqual(vet(opening,operations,[],{...options,isAuthored:op=>op===appointment}).operations,[appointment,survey]);
});

test("deadline and overdue leader or seat writes cannot bypass a missing result", () => {
  const opening = world("presidential_republic", true);
  actor(opening).government.nextElection = date;
  const state = pack("replace-leader", { office: "headOfState", leader: "Ada" });
  const premier = pack("replace-leader", { office: "headOfGovernment", leader: "Ada" });
  const seats = pack("update-party", { partyId:"a", patch:{seats:75} });
  const survey = pack("set-party-support", {partyId:"a", percent:49});
  const operations = [state,premier,seats,survey];
  assert.deepEqual(vet(opening,operations).operations,[survey]);
  actor(opening).government.nextElection = "2030-01-02";
  assert.deepEqual(vet(opening,operations).operations,[survey]);
  assert.deepEqual(vet(opening,operations,[],{isAuthored:()=>true}).operations,operations);
  delete actor(opening).government.nextElection;
  actor(opening).government.electionCalendar = [{kind:"legislative",scope:"local",earliestDate:date,latestDate:date}];
  assert.deepEqual(vet(opening,operations).operations,[survey]);
});
