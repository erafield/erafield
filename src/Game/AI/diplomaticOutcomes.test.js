import test from "node:test";
import assert from "node:assert/strict";
import {getGameplayTool, validateGameplayPayload, withEventImpacts} from "./gameplaySchemas.js";
import {prepareJumpAnswer, unreportedDiplomacy, missingDiplomaticDecisions} from "./jumpAnswerPipeline.js";
import {pinLedgersToEvents} from "./ledgerPins.js";
import {applyDiplomaticUpdates, validateDiplomaticLedgerPayload} from "./nativeDiplomaticDirector.js";
import {normalizeWorldState} from "../../runtime/gameState.js";

const parties = ["West Cape","Dawn Coast"];
const world = {
  polityOverrides: Object.fromEntries(parties.map(name => [name,{code:name,name}])),
  regionOwnershipOverrides: {island:parties[0],bay:parties[1]}, agreements:[], relations:[],
};
const event = {
  id:"accord", date:"2051-01-15", kind:"diplomacy", title:"Port accord",
  description:"The two coastal governments signed a five-year trade pact opening both ports to cargo.",
  concerns:parties, impacts:{actionIds:["order-3"]},
};
const pact = 'ports~start~trade_economic~West Cape,Dawn Coast~~Port access~Both ports open~{"months":60}';
const climate = "West Cape~Dawn Coast~35~~~New trading ties";
const answer = (...events) => ({events, summary:"Port developments.",stopDate:"2051-01-20"});

test("a narrated deal alone grants no rights, and an omission is distinct from an explicit no or a legacy citation", () => {
  for (const [raw, missing] of [
    [answer(event), [0]],
    [answer({...event, relationUpdates:"", agreementUpdates:""}), []],
    [answer({...event, impacts:{...event.impacts,agreementUpdates:pact}}), []],
    [{...answer(event), agreementUpdates:pact.replace("~~","~1~")}, []],
    [answer({...event, impacts:{}}), []],
    [answer({...event, kind:"world"}), []],
  ]) {
    const indexes = unreportedDiplomacy(raw.events);
    const {payload} = prepareJumpAnswer("jumpForward", raw);
    pinLedgersToEvents(payload);
    assert.deepEqual(missingDiplomaticDecisions(payload, indexes), missing);
    if (missing.length) {
      assert.deepEqual(apply(payload).agreements, []);
      assert.deepEqual(apply(payload).relations, []);
    }
  }
});
const apply = candidate => {
  assert.equal(validateDiplomaticLedgerPayload(candidate,{world,authority:"skip"}),"");
  return normalizeWorldState(JSON.parse(JSON.stringify(applyDiplomaticUpdates({...candidate,world,round:2}).world)));
};

test("fixed and auto skips require an explicit agreement and relation decision on each event",()=>{
  for (const task of ["jumpForward","autoJumpForward"]) {
    const sent=withEventImpacts(getGameplayTool(task)).schema;
    for (const key of ["agreementUpdates","relationUpdates"]) {
      assert.equal(sent.properties.events.items.properties[key]?.type,"string");
      assert.ok(sent.properties.events.items.required.includes(key));
      assert.ok(!sent.properties[key]);
    }
    const {payload}=prepareJumpAnswer(task,answer({...event,agreementUpdates:"",relationUpdates:""}));
    assert.equal(validateGameplayPayload(task,payload).valid,true);
    assert.deepEqual(apply(payload).agreements,[]);
    assert.deepEqual(apply(payload).relations,[]);
  }
});

test("local rows cannot be redirected to a different event, including after date sorting and reload",()=>{
  const later={id:"meeting",title:"A meeting",date:"2051-01-19",description:"A delegation met."};
  const {payload}=prepareJumpAnswer("jumpForward",answer(later,{...event,
    agreementUpdates:pact.replace("~~","~1~"),
    relationUpdates:"relation-update-1~West Cape~Dawn Coast~35~~1~New trading ties"}));
  assert.equal(validateGameplayPayload("jumpForward",payload).valid,true);
  pinLedgersToEvents(payload);
  payload.events.reverse();
  const result=apply(payload);
  assert.equal(result.agreements.length,1);
  assert.equal(result.agreements[0].startedDate,event.date);
  assert.equal(result.agreements[0].effects.months,60);
  assert.deepEqual(result.agreements[0].sourceEventIds,[event.id]);
  assert.equal(result.relations[0].score,35);
  assert.deepEqual(result.relations[0].sourceEventIds,[event.id]);
});

test("the same deal reported in both old and new locations is recorded once", () => {
  const raw = {...answer({...event, agreementUpdates:pact, relationUpdates:climate}),
    agreementUpdates:pact.replace("~~","~1~"), relationUpdates:climate.replace("~~~","~~1~")};
  const {payload} = prepareJumpAnswer("autoJumpForward", raw);
  pinLedgersToEvents(payload);
  assert.equal(payload.agreementUpdates.length, 1);
  assert.equal(payload.relationUpdates.length, 1);
  const result = apply(payload);
  assert.equal(result.agreements.length, 1);
  assert.equal(result.relations.length, 1);

  const second = {...event, id:"followup", date:"2051-01-17", relationUpdates:climate};
  const later = prepareJumpAnswer("jumpForward",answer({...event, relationUpdates:climate},second)).payload;
  pinLedgersToEvents(later);
  assert.deepEqual(later.relationUpdates.map(row => row.eventIds), [[event.id], [second.id]]);
});

test("a local agreement and a change of relations are independent decisions", () => {
  for (const [agreementUpdates,relationUpdates] of [[pact,""],["",climate]]) {
    const {payload} = prepareJumpAnswer("autoJumpForward",answer({...event, agreementUpdates, relationUpdates}));
    pinLedgersToEvents(payload);
    const result = apply(payload);
    assert.equal(result.agreements.length, agreementUpdates ? 1 : 0);
    assert.equal(result.relations.length, relationUpdates ? 1 : 0);
  }
});

test("legacy top-level writes and compact lines omitting the event slot keep their full terms",()=>{
  for (const raw of [
    {...answer(event),agreementUpdates:pact.replace("~~","~1~"),relationUpdates:climate.replace("~~~","~~1~")},
    answer({...event,agreementUpdates:pact.replace("~~","~"),relationUpdates:climate.replace("~~~","~~")}),
    answer({...event,agreementUpdates:"ports~start~trade_economic~West Cape,Dawn Coast~Port access~Both ports open"}),
  ]) {
    const {payload}=prepareJumpAnswer("jumpForward",raw);
    pinLedgersToEvents(payload);
    const result=apply(payload);
    assert.equal(result.agreements[0]?.title,"Port access");
    assert.equal(result.agreements[0].terms,"Both ports open");
    assert.deepEqual(result.agreements[0].sourceEventIds,[event.id]);
    if(raw.relationUpdates || raw.events[0].relationUpdates)
      assert.equal(result.relations[0]?.summary,"New trading ties");
  }
});
