/*! erafield | Bilateral commitments across chat, saves, the scenario editor and war admission. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defenceError, defenceRights, guaranteedDefenders, normalizeDefence, treatyReplyState, DEFENCE_TYPES } from "./defenceAgreements.js";
import { normalizeWorldState } from "./gameState.js";
import { readTreaty, describeTreatyTalk, treatyAgreement } from "../Game/AI/treatyTalk.js";
import { answerTreaty, recordDraftedTreaty, withTurnTreatyOffers } from "./treatyOffers.js";
import { canonicalizeAgreementEffects } from "./agreementEffects.js";
import { parseDiplomaticEnvelope } from "./diplomaticEnvelope.js";
import { breakAgreement, settleAgreementStarts } from "../Game/AI/agreementEngine.js";
import { applyWarUpdates, decodeWarUpdates } from "../Game/AI/nativeWarLedger.js";
import { canonicalDiplomaticPolity } from "../Game/AI/nativeDiplomaticDirector.js";
import { toCountryName } from "./ownerNames.js";
import { missingDiplomaticMandate } from "./politicalDiplomaticAuthority.js";
import { groupPartyKey, hasChatDiplomaticAuthority } from "./groupParties.js";
import { compilePregameBootstrapCandidate } from "../Game/AI/pregameBootstrapCompiler.js";
import { editScenarioCanonicalAgreement, validateScenarioCanonicalAgreementEdits } from "./scenarioCanonicalAgreements.js";

const date = "2026-01-01", player = "Poland", speaker = "Latvia", attacker = "Russia";
const world = { ownerCodes: [player, speaker, attacker, "Ukraine", "Germany"],
  regionOwnershipOverrides: { a: player, b: speaker, c: attacker, d: "Ukraine", e: "Germany" },
  agreements: [], wars: [] };
const requested = { type: "guarantee", title: "Baltic agreement", parties: [player, speaker],
  effects: { defence: { guarantee: true, posting: 2, air: true, naval: true, transit: true } } };
const signed = { ...requested, status: "active", startedDate: date, id: "pact" };
const inbound = { id: "invasion", status: "active", startedDate: date, sideA: [attacker], sideB: [speaker] };
const rights = (w, when = date) => defenceRights(w, player, speaker, when);

// Use the two native chat writers with isolated in-memory campaign I/O, just as
// diplomacyBoundary.test.js exercises the request side. No provider or profile.
const source = readFileSync(new URL("../Game/AI/gameplay.js", import.meta.url), "utf8");
const native = source.slice(source.indexOf("const resolveTreatyParty ="), source.indexOf("// The treaties a group chat's governments agreed"))
  .replaceAll("export const", "const");
test("a treaty commitment needs current authority but a refusal or a request for revisions can still be heard", async () => {
  const h = harness();
  const treaty = { type: "trade_economic", parties: [speaker,player], title: "Access", terms: "Grain" };
  const propose = verdict => h.reply({ answer: verdict, ...treaty }, { requested: null, proposal: "Grain" });
  h.state().politicalActors = {byPolity:{[speaker]:{polityKey:speaker,government:{
    headOfGovernment:{name:"Acting premier"},officeDefinitions:{headOfGovernment:{powers:["speech"]}}
  }}}};
  assert.deepEqual(await propose("accept"), {outcome:"",reason:"diplomatic-authority",blockedParty:speaker,attempted:"sign"});
  assert.equal(h.state().agreements.length,0);
  assert.equal((await propose("counter")).outcome,"countered");
  assert.deepEqual(await h.act("sign"),{ok:false,reason:"diplomatic-authority"});
  assert.equal(h.state().agreements.length,0);
  assert.equal(h.state().treatyOffers.at(-1).status,"open");
  assert.equal((await h.act("decline")).ok,true);
});

function harness(initial = world) {
  let state = normalizeWorldState(initial);
  const noop = () => {}, actor = { round: 1 }, game = { country: player, gameDate: date, round: 1 };
  const yes = () => true;
  const deps = { missingDiplomaticMandate, canonicalizeAgreementEffects, canonicalDiplomaticPolity, toCountryName, groupPartyKey, hasChatDiplomaticAuthority,
    readTreaty, treatyAgreement, answerTreaty, recordDraftedTreaty, breakAgreement, settleAgreementStarts,
    DEFENCE_TYPES, defenceError, treatyReplyState, frontsOn: yes, naviesOn: yes, airOn: yes,
    hostingSharedGame: () => false, activeCampaignId: () => "test",
    readGameData: async () => game, readWorldState: async () => state, treatyRegions: async () => [],
    normalizeArray: x => Array.isArray(x) ? x : [], normalizeString: x => String(x ?? "").trim(),
    logDebugEvent: noop, actorStamp: () => actor, assertActorStamp: current => assert.equal(current, actor),
    mutateWorldState: async (fn, lock) => {
      assert.equal(lock.expectedGameId, "test");
      assert.equal(lock.expectedActor, actor);
      const next = fn(state);
      if (next) state = normalizeWorldState(JSON.parse(JSON.stringify(next)));
    },
  };
  const { answerTreatyInChat, playerTreaty } = new Function(...Object.keys(deps), native + "\nreturn { answerTreatyInChat, playerTreaty };")(...Object.values(deps));
  return {
    state: () => state,
    reply: (answer, args = {}) => answerTreatyInChat({ speaker, requested, proposal: "We offer two brigades.", chatId: "private",
      line: parseDiplomaticEnvelope("Our response.\nTREATY:" + JSON.stringify(answer)).treaty, expectedGameId: "test",
      expectedTerms: treatyReplyState(state, speaker, player), replyActor: actor, ...args }),
    act: (op, ref = state.treatyOffers.at(-1)?.id) => playerTreaty({ op, ref, expectedCountry: player }),
  };
}

test("structured offer, exact AI consent, player confirmation, save and termination", async () => {
  const h = harness();
  const prompt = describeTreatyTalk({ world: h.state(), speaker, player, proposal: requested });
  assert.match(prompt, /"posting":2/);
  assert.match(prompt, /TREATY:{"answer":"accept"}/);
  const token = treatyReplyState(h.state(), speaker, player);
  assert.equal((await h.reply({ answer: "accept" })).outcome, "countered");
  assert.equal(rights(h.state()).posting, false);
  assert.equal(h.state().treatyOffers.at(-1).chatId, "private");
  assert.equal((await h.reply({ answer: "accept" }, { expectedTerms: token })).reason, "stale-offer");
  assert.deepEqual(await h.act("sign"), { ok: true, reason: "" });
  assert.equal((await h.act("sign")).ok, false);
  assert.equal(rights(h.state()).divisions, 2);
  assert.equal(rights(h.state()).guarantee, true);
  assert.equal(rights(h.state()).strikes, false);
  assert.equal(rights(h.state()).airAgreementId, h.state().agreements[0].id);
  assert.equal(defenceRights(h.state(), speaker, player).posting, false);
  assert.equal((await h.act("end", h.state().agreements[0].id)).ok, true);
  assert.equal(rights(h.state()).posting, false);
});

test("refusal, spoofed agreement, foreign party, counterfeit actor and captured campaign all fail closed", async () => {
  const h = harness();
  assert.equal((await h.reply({ answer: "refuse" })).outcome, "refused");
  assert.equal((await h.reply({ answer: "accept", ...requested, effects: { defence: { posting: 10 } } })).reason, "unread");
  assert.equal((await h.reply({ answer: "counter", ...requested, parties: ["Germany", speaker] })).reason, "parties");
  assert.equal((await h.reply({ answer: "accept" }, { expectedGameId: "other" })).reason, "stale-actor");
  assert.equal((await h.reply({ answer: "accept" }, { replyActor: {} })).reason, "stale-actor");
  assert.equal((await h.reply({ answer: "counter", ...requested, effects: { defence: { posting: 1 }, onSign: [{}] } })).reason, "unread");
  assert.equal(h.state().agreements.length + h.state().treatyOffers.length, 0);
  assert.equal((await h.reply({ answer: "counter", ...requested, effects: { defence: { posting: 1, guarantee: true } } })).outcome, "countered");
  assert.equal((await h.act("decline")).ok, true);
  assert.equal(rights(h.state()).guarantee, false);
});

test("ordinary chat also drafts reviewable grants, with no transfer of command", async () => {
  const h = harness();
  assert.equal((await h.reply({ answer: "accept", ...requested }, { requested: null, proposal: "" })).outcome, "countered");
  assert.equal(h.state().agreements.length, 0);
  assert.equal((await h.act("sign")).ok, true);
  assert.equal(rights(h.state()).divisions, 2);
});

test("a fresh attack includes the guarantor on defence only, with no cascade or conflicting commitment", () => {
  const state = { ...world, agreements: [signed, { ...signed, id: "other", parties: ["Germany", player] }] };
  const merge = applyWarUpdates({ world: state, updates: decodeWarUpdates("invasion~start~Russia~Latvia~1~An attack"),
    events: [{ id: "e1", date, title: "An attack", kind: "diplomacy", warId: "invasion" }], stopDate: date, round: 1 });
  assert.deepEqual(merge.wars[0].sideB, [speaker, player]);
  assert.deepEqual(guaranteedDefenders(state, [speaker], [attacker], date), [attacker]);
  assert.deepEqual(guaranteedDefenders({ ...state, agreements: [...state.agreements, { ...signed, id: "both", parties: [player, attacker] }] },
    [attacker], [speaker], date), [speaker]);
  assert.deepEqual(guaranteedDefenders(state, [attacker], [speaker], "2025-12-31"), [speaker]);
});

test("conflict, end date, volunteer scope and force ceilings are checked again at use", () => {
  const volunteers = { ...signed, type: "military_cooperation", effects: { months: 1, defence: { volunteers: 3, warId: "invasion" } } };
  const active = { ...world, wars: [inbound], agreements: [volunteers, { ...volunteers, id: "duplicate" }] };
  assert.equal(rights(active).volunteers, 3);
  assert.equal(rights(active, "2026-01-31").volunteers, 0);
  assert.equal(rights({ ...active, wars: [{ ...inbound, status: "ended" }] }).volunteers, 0);
  assert.equal(rights({ ...active, wars: [{ ...inbound, sideB: [speaker, player] }] }).volunteers, 0);
  assert.equal(defenceError(world, volunteers), "defence-war");
  const enemies = { ...world, wars: [{ ...inbound, sideA: [player] }] };
  assert.equal(defenceError(enemies, signed), "at-war");
  assert.equal(defenceError(enemies, { ...volunteers, effects: { defence: { passage: true, liftBlockade: true } } }), "");
  for (const grant of [{ volunteers: 4, warId: "invasion" }, { posting: 1.5 }, { guarantee: "true" }, { strikes: true }, { command: true }]) {
    assert.equal(normalizeDefence(grant), null);
  }
});

test("day-one grants require authoring, survive a canonical edit and retain event metadata", () => {
  const candidate = { contractVersion: 1, facts: [{ ref: "one", kind: "agreement", type: "military_cooperation",
    title: "Cooperation", parties: [player, speaker], terms: "Airfields", defence: { air: true } }] };
  const opts = { candidate, world, startDate: date };
  assert.equal(compilePregameBootstrapCandidate(opts).ok, false);
  const made = compilePregameBootstrapCandidate({ ...opts, authored: true });
  assert.equal(made.ok, true, made.error);
  assert.equal(rights(made.projectedWorld).air, true);
  const original = made.projectedWorld.agreements;
  const draft = editScenarioCanonicalAgreement(original, original[0].id, { defence: { air: true, posting: 2 } });
  const result = validateScenarioCanonicalAgreementEdits({ original, draft, world, startDate: date });
  assert.deepEqual(result.errors, []);
  assert.equal(rights({ agreements: result.agreements }).divisions, 2);
  assert.deepEqual(result.agreements[0].sourceEventIds, original[0].sourceEventIds);
});

test("Poland and Ukraine can consent to two volunteer brigades, never by plain assent, duplicate lines or a fabricated war", async () => {
  const war = { ...inbound, sideB: ["Ukraine"] };
  const h = harness({ ...world, wars: [war] });
  const offer = { type: "military_cooperation", parties: [player, "Ukraine"], title: "Volunteer assistance",
    effects: { defence: { volunteers: 2, warId: war.id } } };
  const req = () => ({ requested: offer, speaker: "Ukraine", proposal: "We can send two volunteer brigades.",
    expectedTerms: treatyReplyState(h.state(), "Ukraine", player) });
  const against = () => defenceRights(h.state(), player, "Ukraine", date);
  assert.match(describeTreatyTalk({ world: h.state(), speaker: "Ukraine", player, proposal: offer }), /"volunteers":2/);
  assert.equal((await h.reply({}, { ...req(), line: parseDiplomaticEnvelope("Agreed.").treaty })).reason, "unread");
  assert.equal((await h.reply({}, { ...req(), line: '{"answer":"accept"' })).reason, "unread");
  assert.throws(() => parseDiplomaticEnvelope('Agreed.\nTREATY:{"answer":"refuse"}\nTREATY:{"answer":"accept"}'), /Conflicting/);
  assert.equal((await h.reply({ answer: "counter", ...offer, effects: { defence: { volunteers: 2, warId: "another" } } }, req())).reason, "defence-war");
  assert.equal((await h.reply({ answer: "accept" }, req())).outcome, "countered");
  assert.equal(against().volunteers, 0);
  assert.equal((await h.act("sign")).ok, true);
  assert.equal(against().volunteers, 2);
  assert.equal(against().posting, false);
  assert.deepEqual(h.state().wars[0].sideB, ["Ukraine"]);
  const revoked = await h.reply({ answer: "break", title: offer.title }, { ...req(), proposal: "", requested: null });
  assert.equal(revoked.outcome, "broken");
  assert.equal(against().volunteers, 0);
});

test("custom volunteer ceiling survives chat, signing, a turn, save/load and scenario authoring",async()=>{
  const configured = { ...world, wars:[inbound],warSettings:{volunteerLimit:6} };
  const defence = {volunteers:6,warId:inbound.id};
  const offer = {type:"military_cooperation",parties:[player,speaker],title:"Volunteer assistance",effects:{defence}};
  assert.equal(normalizeDefence(defence),null);
  assert.deepEqual(normalizeDefence(defence,configured),defence);
  assert.equal(normalizeDefence({...defence,volunteers:65},{warSettings:{volunteerLimit:64}}),null);
  const h=harness(configured);
  assert.match(describeTreatyTalk({world:h.state(),speaker,player}),/volunteers = 1-6/);
  assert.equal((await h.reply({answer:"accept"},{requested:offer})).outcome,"countered");
  assert.equal(rights(h.state()).volunteers,0);
  const state=h.state();
  const after=withTurnTreatyOffers(state.treatyOffers,{wars:state.wars,round:2,warSettings:state.warSettings});
  assert.equal(after.at(-1).status,"open");
  assert.equal(withTurnTreatyOffers(after,{wars:state.wars,round:2}).at(-1).status,"lapsed");
  assert.equal(answerTreaty({...state,warSettings:{volunteerLimit:0}},
    {op:"sign",country:player,date,round:2,ref:after.at(-1).id}).error,"volunteer-limit");
  assert.equal((await h.act("sign")).ok,true);
  const saved=normalizeWorldState(JSON.parse(JSON.stringify(h.state())));
  assert.equal(rights(saved).volunteers,6);
  assert.equal(rights({...saved,warSettings:{volunteerLimit:0}}).volunteers,0);

  const fact={ref:"one",kind:"agreement",type:offer.type,title:offer.title,
    parties:offer.parties,terms:"Six divisions",defence};
  const request = {candidate:{contractVersion:1,facts:[fact]},authored:true,world:configured,startDate:date};
  const made=compilePregameBootstrapCandidate(request);
  assert.equal(made.ok,true,made.error);
  assert.equal(rights(made.projectedWorld).volunteers,6);
  assert.equal(compilePregameBootstrapCandidate({...request,world:{...configured,warSettings:null}}).ok,false);
});

test("zero volunteers blocks new agreements and AI counters but still permits ordinary posting",async()=>{
  const configured = {...world,wars:[inbound],warSettings:{volunteerLimit:0}};
  const h=harness(configured);
  const defence={volunteers:1,warId:inbound.id};
  const offer={type:"military_cooperation",parties:[player,speaker],title:"One division",effects:{defence}};
  const prompt=describeTreatyTalk({world:h.state(),speaker,player});
  assert.match(prompt,/disables volunteers/);
  assert.doesNotMatch(prompt,/volunteers = 1-/);
  assert.equal((await h.reply({answer:"counter",...offer})).reason,"volunteer-limit");
  assert.equal(h.state().treatyOffers?.length??0,0);
  assert.equal(defenceError(configured,{...offer,effects:{defence:{posting:4}}}),"");
});
