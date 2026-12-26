import test from "node:test";
import assert from "node:assert/strict";
import {
  institutionalAgendaTopics,
  collectInstitutionAgendaOpportunities,
} from "./institutionalAgendaOpportunities.js";
import { applyInstitutionAgendaDecision } from "./institutionAgendaDecision.js";
import { normalizeInstitutions } from "./institutions.js";

const DATE = "2026-02-03";
const SOURCE = {
  id: "border-incident-07",
  date: "2026-02-02",
  title: "Border surveillance disrupted by drones",
  description: "Drone incursions disrupted border patrols along the eastern corridor.",
  importance: "major",
  tags: ["Security", "Military"],
  source: "simulation",
};
const fixture = () => ({
  world: {
    institutions: {
      schemaVersion: 1, byId: {
        border: {
          id: "border", name: "Eastern Border Coordination Council", status: "active",
          charter: {
            votingRule: {
              type: "simple-majority", quorum: 0.5, eligibleStatuses: ["member"],
            },
            lifecycle: { purpose: ["Border surveillance and regional security"] },
          },
          members: [
            { polity: "Humania", status: "member" },
            { polity: "Borderland", status: "member" },
            { polity: "Eastmark", status: "member" },
          ],
          leaders: ["Borderland"],
          proposals: {},
          agendaConsiderations: [],
        },
      },
    },
  },
  events: [SOURCE],
  chats: [],
});
const collect = ({ world, events } = fixture(), extras = {}) => collectInstitutionAgendaOpportunities({
  world, events, playerCountry: "Humania", date: DATE, ...extras,
});
const apply = (value, actions = [], extras = {}) => applyInstitutionAgendaDecision({
  ...value, playerCountry: "Humania", date: DATE, candidate: collect(value)[0],
  actions, ...extras,
});
const action = (kind = "declaration") => [{
  type: "institution_lodge_proposal", actorName: "Borderland",
  proposalType: kind, title: "Joint drone coordination initiative",
  summary: "Members should debate enhanced drone monitoring and coordinated responses.",
}];

test("native collector requires a real dated public major event, legal institution purpose and eligible NPC", () => {
  const base = fixture();
  const items = collect(base);
  assert.equal(items.length, 1);
  assert.equal(items[0].institutionId, "border");
  assert.equal(items[0].sourceEventId, SOURCE.id);
  assert.ok(items[0].topics.includes("border"));
  assert.ok(items[0].topics.includes("surveillance"));
  assert.deepEqual(items[0].eligibleActors, ["Borderland", "Eastmark"]);
  assert.deepEqual(collect(base, { humanCountries: ["Humania", "Borderland"] })[0].eligibleActors, ["Eastmark"]);

  for (const changed of [
    { importance: "minor", notable: false },
    { date: "2025-11-01" },
    { date: "2026-02-05" },
    { audience: ["Humania"] },
    { source: "institutional-governance" },
    { id: "" },
  ]) {
    const invalid = { ...base, events: [{ ...SOURCE, ...changed }] };
    assert.equal(collect(invalid).length, 0, JSON.stringify(changed));
  }
  assert.equal(collect(base, { date: "-0001-01-01" }).length, 0, "BC dates are handled through the game date domain");
  assert.equal(collect(base, { maxInstitutions: 0 }).length, 0);
});

test("no relevant charter jurisdiction, too many open motions, or no eligible NPC means silence", () => {
  const base = fixture();
  base.world.institutions.byId.border.charter.lifecycle.purpose = ["International fisheries tariffs"];
  assert.equal(collect(base).length, 0);
  base.world.institutions.byId.border.charter.lifecycle.purpose = ["Border surveillance"];
  for (let i = 0; i < 3; i += 1) {
    base.world.institutions.byId.border.proposals[`p-${i}`] = { id: `p-${i}`, status: "debate", title: "On hold" };
  }
  assert.equal(collect(base).length, 0);
  base.world.institutions.byId.border.proposals = {};
  assert.equal(collect(base, { humanCountries: ["Humania", "Borderland", "Eastmark"] }).length, 0);
  assert.ok(institutionalAgendaTopics(base.world.institutions.byId.border).includes("border"));
});

test("membership baseline metadata never grants unrelated institutions an institutional agenda", () => {
  const base = fixture();
  const council = base.world.institutions.byId.border;
  council.name = "African Union";
  council.shortName = "AU";
  council.note = "Generated exact-date institutional membership baseline.";
  council.charter.lifecycle = { purpose: [], agendaTopics: [] };
  const sanctions = {
    ...SOURCE, id: "eu-sanctions-brief", title: "Regulatory Compliance Gateway Operationalized as Baseline for EU Sanctions Review",
    description: "A target date for an EU sanctions review is reached. The verification gateway is ready.",
  };
  assert.deepEqual(institutionalAgendaTopics(council), [], "a membership note is not jurisdiction");
  assert.equal(collect({ ...base, events: [sanctions] }).length, 0, "baseline/date overlap cannot open an African Union agenda");
  council.name = "European Union";
  council.shortName = "EU";
  assert.equal(collect({ ...base, events: [sanctions] }).length, 1, "an exact authored EU acronym is a direct event reference");
  assert.deepEqual(collect({ ...base, events: [sanctions] })[0].topics, [], "no jurisdiction tokens were fabricated");
});

test("institution names match on complete words and exact short acronyms, not substrings", () => {
  const base = fixture();
  const council = base.world.institutions.byId.border;
  council.name = "African Union";
  council.shortName = "AU";
  council.charter.lifecycle = {};
  council.note = "";
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Australia announces trade policy", description: "Regional talks continue." }] }).length, 0);
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "AU ministers convene", description: "Delegations arrive." }] }).length, 1);
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Au ministers convene", description: "Delegations arrive." }] }).length, 0, "short acronyms require exact uppercase");
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "African Union ministers convene", description: "Delegations arrive." }] }).length, 1);
});

test("long technical mandate prose requires substantive phrases, not accidental word collisions", () => {
  const base = fixture();
  const council = base.world.institutions.byId.border;
  council.name = "Global Nuclear Crisis Communications Network";
  council.shortName = "GNCCN";
  council.charter.lifecycle = {
    purpose: [
      "To prevent accidental nuclear escalation",
      "strategic miscalculation",
      "and catastrophic communication failures between nuclear-armed states by maintaining a permanent",
      "neutral",
      "Swiss-hosted emergency communications network.",
      "Operating under the Bern Protocol",
      "the GNCCN provides secure",
      "encrypted",
      "and exists exclusively for nuclear risk reduction.",
    ],
  };
  const audit = { ...SOURCE, title: "Joint Audit Commission Reports Degradation of Cobasna Stockpile",
    description: "Accidental catastrophic deterioration provides a security risk to the ammunition stockpile." };
  const medical = { ...SOURCE, title: "Neutral Review Panel Handles Clinical Breach",
    description: "Swiss observers acted under the Bern-Muscat Protocol after a medical incident." };
  assert.equal(collect({ ...base, events: [audit, medical] }).length, 0, "separate isolated words and a different protocol do not establish nuclear scope");
  const escalation = { ...SOURCE, title: "Accidental nuclear escalation risk raises alarm",
    description: "Nuclear-armed states seek a secure communications network." };
  assert.equal(collect({ ...base, events: [escalation] }).length, 1, "a substantive nuclear escalation phrase satisfies the charter");
  assert.ok(collect({ ...base, events: [escalation] })[0].topics.includes("nuclear"));
  const named = { ...SOURCE, title: "GNCCN Technical Architecture Finalized",
    description: "Independent auditors certified the network's routing system." };
  assert.equal(collect({ ...base, events: [named] }).length, 1, "an expressly named institution can consider its own events");
});

test("global agenda capacity chooses distinct institutions instead of multiple events from one council", () => {
  const base = fixture();
  const original = base.world.institutions.byId.border;
  base.world.institutions.byId.maritime = {
    ...structuredClone(original),
    id: "maritime",
    name: "Maritime Safety Council",
    charter: { ...original.charter, lifecycle: { purpose: ["Port inspection"] } },
  };
  const borderAgain = { ...SOURCE, id: "border-incident-08", title: "Border surveillance damaged again" };
  const maritime = { ...SOURCE, id: "port-incident-07", title: "Port inspection disrupted by storms",
    description: "Port inspection procedures must be reviewed." };
  const candidates = collect({ ...base, events: [SOURCE, borderAgain, maritime] }, { maxInstitutions: 2 });
  assert.deepEqual(candidates.map((entry) => entry.institutionId), ["border", "maritime"]);
  assert.equal(new Set(candidates.map((entry) => entry.institutionId)).size, 2);
  assert.equal(collect({ ...base, events: [SOURCE, borderAgain, maritime] }, { maxInstitutions: 0 }).length, 0);
});

test("explicit authored agenda topics support precisely scoped single words and multiword phrases", () => {
  const base = fixture();
  const council = base.world.institutions.byId.border;
  council.name = "Coastal Migration Council";
  council.charter.lifecycle = { purpose: [], agendaTopics: ["migration coordination", "resettlement"] };
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Regional migration strategy", description: "Ministers discussed coordination." }] }).length, 0,
    "disconnected words must not accidentally complete one authored phrase");
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Regional migration coordination strategy", description: "Ministers met." }] }).length, 1);
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Resettlement initiative announced", description: "Governments request advice." }] }).length, 1);
  const roundtripped = {
    ...base,
    world: { ...base.world, institutions: normalizeInstitutions(base.world.institutions, base.world) },
    events: [{ ...SOURCE, title: "Resettlement initiative announced", description: "Governments request advice." }],
  };
  assert.equal(collect(roundtripped).length, 1, "explicit scenario agenda topics remain usable after canonical normalization");
  council.charter.lifecycle = { purpose: ["Border surveillance"], agendaTopics: [] };
  assert.equal(collect({ ...base, events: [{ ...SOURCE, title: "Drone warning", description: "A separate inspection has begun.", tags: ["border", "surveillance"] }] }).length, 0,
    "two separate event tags cannot manufacture one adjacent purpose phrase");
});

test("an NPC-created declaration is legally tabled with event provenance without being treated as an operation", () => {
  const original = fixture();
  const result = apply(original, action());
  assert.equal(result.changed, true);
  assert.equal(result.decision, "proposed");
  assert.equal(result.proposal.createdBy, "Borderland");
  assert.equal(result.proposal.implementationMode, "declaratory");
  assert.equal(result.proposal.status, "debate");
  assert.deepEqual(result.proposal.sourceEventIds, [SOURCE.id]);
  assert.equal(result.world.institutions.byId.border.agendaConsiderations.length, 1);
  assert.equal(result.world.institutions.byId.border.agendaConsiderations[0].proposalId, result.proposal.id);
  assert.deepEqual(result.world.projects, undefined);
  assert.deepEqual(original.world.institutions.byId.border.proposals, {}, "caller world stays immutable");
  assert.equal(collect({ world: result.world, events: result.events }).length, 0, "receipt prevents repeat");
  assert.equal(apply({ world: result.world, events: result.events, chats: result.chats }, action(), {
    candidate: collect(original)[0],
  }).changed, false, "stale candidate cannot bypass receipt");
});

test("an NPC operational mandate is an authorization awaiting separate execution after voting", () => {
  const result = apply(fixture(), action("operational-mandate"));
  assert.equal(result.changed, true);
  assert.equal(result.proposal.implementationMode, "operational");
  assert.equal(result.proposal.implementation, null);
  assert.deepEqual(result.world.projects, undefined);
  assert.deepEqual(result.proposal.consequences, []);
});

test("a public event can start a substantive NPC Council discussion without manufacturing a resolution", () => {
  const original = fixture();
  const speech = [{ type: "send_message", actorName: "Borderland",
    content: "The border drone disruption needs collective attention. Can members share their assessment of surveillance gaps?" }];
  const result = apply(original, speech);
  assert.equal(result.changed, true);
  assert.equal(result.decision, "discussed");
  assert.equal(result.proposal, null);
  assert.deepEqual(result.world.institutions.byId.border.proposals, {});
  const receipt = result.world.institutions.byId.border.agendaConsiderations[0];
  assert.equal(receipt.sourceEventId, SOURCE.id);
  assert.equal(receipt.decision, "discussed");
  assert.equal(receipt.actorPolity, "Borderland");
  assert.equal(result.world.institutions.byId.border.channelId, "institution-channel-border");
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].institutionId, "border");
  assert.ok(result.chats[0].messages.some((entry) => (
    entry.speaker === "Borderland" && entry.text.includes("surveillance gaps")
  )));
  assert.equal(collect({ world: result.world, events: result.events }).length, 0, "same public source cannot spawn repeat business");
  const reloaded = normalizeInstitutions(result.world.institutions, result.world);
  assert.equal(reloaded.byId.border.agendaConsiderations[0].decision, "discussed", "discussion survives canonical normalization");
  assert.deepEqual(original.chats, [], "caller channels stay untouched");
});

test("an NPC discussion starter cannot impersonate the player, use an outsider, or smuggle other actions", () => {
  const base = fixture();
  const good = { type: "send_message", actorName: "Borderland", content: "We should consult the Council." };
  for (const invalid of [
    { ...good, actorName: "Humania" },
    { ...good, actorName: "Outsider" },
    { ...good, content: "" },
    { ...good, content: "x".repeat(1401) },
  ]) {
    const result = apply(base, [invalid]);
    assert.equal(result.decision, "refused");
    assert.deepEqual(result.chats, []);
    assert.deepEqual(result.world.institutions.byId.border.proposals, {});
  }
  const mixed = apply(base, [good, ...action()]);
  assert.equal(mixed.decision, "refused");
  assert.deepEqual(mixed.chats, []);
  const expired = fixture();
  expired.events[0] = { ...SOURCE, audience: ["private"] };
  assert.equal(apply(expired, [good], { candidate: collect(base)[0] }).changed, false);
});

test("silence is recorded once, cooldown and source replay are native", () => {
  const original = fixture();
  const result = apply(original, []);
  assert.equal(result.decision, "declined");
  assert.equal(result.proposal, null);
  assert.equal(result.world.institutions.byId.border.agendaConsiderations[0].decision, "declined");
  assert.equal(collect({ world: result.world, events: result.events }).length, 0);
  const newEvent = { ...SOURCE, id: "border-incident-08", date: "2026-02-03" };
  assert.equal(collect({ world: result.world, events: [SOURCE, newEvent] }).length, 0, "cooldown resists repeated issue spam");
  assert.equal(collect({ world: result.world, events: [SOURCE, newEvent] }, { date: "2026-02-20" }).length, 1, "new issues after cooldown can be considered");
  const persisted = { ...result.world, institutions: normalizeInstitutions(result.world.institutions, result.world) };
  assert.equal(collect({ world: persisted, events: [SOURCE] }).length, 0, "normalization survives save reload");
});

test("model cannot table for human, outsider, duplicate, or wrong decision type", () => {
  const base = fixture();
  for (const invalid of [
    [{ ...action()[0], actorName: "Humania" }],
    [{ ...action()[0], actorName: "Outsider" }],
    [{ ...action()[0], proposalType: "unknown" }],
    [{ ...action()[0], title: "" }],
    [...action(), ...action()],
    [...action(), { type: "institution_vote", actorName: "Borderland", proposalId: "p", voteChoice: "yes" }],
    [{ type: "send_message", actorName: "Outsider", content: "We need to meet." }],
  ]) {
    const result = apply(base, invalid);
    assert.equal(result.changed, true);
    assert.equal(result.decision, "refused");
    assert.equal(result.proposal, null);
    assert.deepEqual(result.world.institutions.byId.border.proposals, {});
  }
  const forged = apply(base, action(), { candidate: { ...collect(base)[0], sourceEventId: "invented" } });
  assert.equal(forged.changed, false);
});

test("stale jurisdiction, membership or source event is rejected at mutation time", () => {
  const base = fixture();
  const candidate = collect(base)[0];
  const amended = fixture();
  amended.world.institutions.byId.border.charter.lifecycle.purpose = ["Agriculture financing"];
  assert.equal(apply(amended, action(), { candidate }).changed, false);
  const revoked = fixture();
  revoked.world.institutions.byId.border.members[1].status = "suspended";
  const refused = apply(revoked, action(), { candidate });
  assert.equal(refused.decision, "refused");
  assert.equal(refused.proposal, null);
  const missing = fixture();
  missing.events = [];
  assert.equal(apply(missing, action(), { candidate }).changed, false);
});


test("explicitly named public minor business remains eligible but cannot create an operational mandate", () => {
  const f = fixture();
  f.events[0] = { ...SOURCE, importance: "minor", notable: false,
    title: "Eastern Border Coordination Council receives a new consultation request" };
  const [candidate] = collect(f);
  assert.ok(candidate, "specific named Council business cannot be hidden by timeline importance");
  assert.equal(candidate.declaratoryOnly, true);
  const blocked = apply(f, action("operational-mandate"));
  assert.equal(blocked.proposal, null);
  assert.notEqual(blocked.decision, "proposed");
  const posted = apply(f, [{type:"send_message",actorName:"Borderland",content:"We should consult."}]);
  assert.equal(posted.changed, true, posted.reason);
  assert.equal(posted.decision, "discussed");
  for (const restricted of [{private:true},{secret:true},{visibility:"private"},{visibleTo:["Borderland"]}]) {
    assert.equal(collect({...f,events:[{...f.events[0],...restricted}]}).length,0);
  }
});

test("post-skip event revalidation uses the exact original source, not the current shortlist", () => {
  const f = fixture();
  const candidate = collect(f)[0];
  const newer = { ...SOURCE, id: "newer", date: DATE, importance: "critical" };
  const filler = Array.from({length:70},(_,i)=>({...SOURCE,id:"filler-"+i,date:"2026-02-05"}));
  const after = apply(f,[{type:"send_message",actorName:"Borderland",content:"Discuss the original incident."}],{
    candidate, events:[SOURCE,newer,...filler], sourceCheckedDate: DATE,date:"2026-02-17",
  });
  assert.equal(after.changed,true,after.reason);
  assert.equal(after.world.institutions.byId.border.agendaConsiderations[0].sourceEventId,SOURCE.id);
  const duplicate = apply(f,[],{candidate,events:[SOURCE,SOURCE]});
  assert.equal(duplicate.changed,false,"ambiguous source identities must fail closed");
});

test("a native pending event matter is replaced by one actual decision and retains its creation date", () => {
  const f=fixture();
  f.world.institutions.byId.border.agendaConsiderations=[{status:"queued",sourceEventId:SOURCE.id,createdDate:"2026-02-02",focus:SOURCE.title}];
  const candidate=collect(f)[0];
  assert.ok(candidate,"queued is not a completed consideration");
  const result=apply(f,[{type:"send_message",actorName:"Borderland",content:"Consult."}],{candidate});
  assert.equal(result.changed,true,result.reason);
  const records=result.world.institutions.byId.border.agendaConsiderations;
  assert.equal(records.length,1);
  assert.equal(records[0].decision,"discussed");
  assert.equal(records[0].createdDate,"2026-02-02");
  assert.equal(records[0].status,undefined);
});
