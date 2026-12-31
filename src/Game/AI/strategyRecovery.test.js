/*! erafield (generated strategy recovery regressions) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "../../runtime/politicalActorOps.js";
import { recoverGeneratedStrategy } from "./strategyRecovery.js";

const pack = args => ({op:"set-strategy",polityKey:"A",argsJson:JSON.stringify(args)});
const decode = ({op,polityKey,argsJson}) => ({op,polityKey,...JSON.parse(argsJson)});
const refuse = input => {
  const snapshot = structuredClone(input);
  const {packed,error} = recoverGeneratedStrategy(input);
  assert.ok(error);
  assert.doesNotMatch(error,/secret message/);
  assert.equal(packed,input);
  assert.deepEqual(input,snapshot);
};

test("Generated strategy fields move together into the native patch without changing the source", () => {
  const patch = {goals:['Retain "A: B"'],fears:["Loss"],ambitions:["Expand"],domesticPressures:["Prices"]};
  for (const args of [patch,{strategy:patch},{patch:{strategy:patch}}]) {
    const input = Object.freeze(pack(args));
    assert.ok(validatePoliticalActorOperationShape(decode(input)));
    const recovered = recoverGeneratedStrategy(input);
    assert.equal(recovered.error,"");
    assert.deepEqual(recovered.packed,pack({patch}));
    assert.deepEqual(decode(input),{op:"set-strategy",polityKey:"A",...args});
    assert.ok(!validatePoliticalActorOperationShape(decode(recovered.packed),{allowNativeDerived:false}));
    assert.equal(recoverGeneratedStrategy(recovered.packed).packed,recovered.packed);
  }
});

test("Existing priorities survive a targeted generated write and only an explicit empty list clears a field", () => {
  const world = {politicalActors:{byPolity:{A:{polityKey:"A",goals:["Old"],fears:["Keep"],ambitions:["Clear"]}}}};
  const {packed,error} = recoverGeneratedStrategy(pack({goals:["New"],ambitions:[]}));
  assert.equal(error,"");
  const applied = applyPoliticalActorOperation(world,decode(packed));
  assert.ok(applied.applied,applied.error);
  const actor = world.politicalActors.byPolity.A;
  assert.deepEqual(actor.goals,["New"]);
  assert.deepEqual(actor.fears,["Keep"]);
  assert.equal(actor.ambitions,undefined);
});

test("Canonical JSON remains byte-for-byte intact, and other operations are never read as strategy", () => {
  const canonical = {...pack({}),argsJson:' { "patch": { "goals": [], "domesticPressures": ["X"] } } '};
  for (const input of [canonical,null,{op:"set-traits",argsJson:"{"},{op:"set-government",argsJson:"secret message"}]) {
    const result = recoverGeneratedStrategy(input);
    assert.equal(result.packed,input);
    assert.equal(result.error,"");
  }
});

test("Unknown, contradictory or unsafe fields cannot be recovered in part", () => {
  const goals = ["Keep"];
  for (const args of [
    null,[],{}, {patch:{}},{strategy:"secret message"},{patch:{strategy:{}}},{patch:{patch:{goals}}},
    {polityKey:"B",goals},{goals,patch:{goals}},{strategy:{goals},goals},{patch:{strategy:{goals},fears:[]}},
    {patch:{goals,policy:["secret message"]}},{patch:{goals},electionResolution:{}},{strategy:{goals,leader:"secret message"}},
    {patch:{goals,["__proto__"]:{}}},{goals,constructor:"secret message"},{goals,op:"replace-leader"},
  ]) refuse(pack(args));
  refuse({...pack({goals}),argsJson:'{"goals":[],"go\\u0061ls":["secret message"]}'});
  refuse({...pack({goals}),argsJson:'{"patch":{"goals":[]},"patch":{"fears":[]}}'});
  refuse({...pack({goals}),polityKey:" "});
  refuse({...pack({goals}),patch:{goals}});
});

test("Reject malformed JSON, non-text values and lists the native actor would truncate", () => {
  for (const argsJson of [null,{},"","{secret message",42]) refuse({...pack({}),argsJson});
  for (const fears of ["secret message",null,{},["ok"," "],["ok",4],[{}],[null],Array(33).fill("a")]) {
    refuse(pack({patch:{goals:["Keep"],fears}}));
    refuse(pack({strategy:{fears}}));
  }
});
