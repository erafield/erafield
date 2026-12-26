import test from "node:test";
import assert from "node:assert/strict";
import {checkCredentialFields} from "../validation/cloudSaveManifest.mjs";

test("credential scanning visits nested and sparse coordinates and named array properties", () => {
  const values = [[0, 0], [1, 1], null];
  values[64000] = [{properties:{}}];
  assert.doesNotThrow(() => checkCredentialFields({values}));
  for (const key of ["apiKey","API_KEY","provider-credentials","session Token","client_secret"]) {
    for (const parent of [values, values[64000][0].properties, values[1]]) {
      parent[key] = "synthetic";
      assert.throws(() => checkCredentialFields({values}), {code:"CLOUD_CREDENTIAL_FIELD"});
      delete parent[key];
    }
  }
  values.extra = [{password:"synthetic"}];
  assert.throws(() => checkCredentialFields(values), {code:"CLOUD_CREDENTIAL_FIELD"});
});

test("unsafe names are rejected even deep in arrays with numeric property names", () => {
  for (const key of ["__proto__","prototype","constructor"]) {
    const nested = [{0: [[{[key]:null}]]}];
    assert.throws(() => checkCredentialFields(nested), {code:"INVALID_CLOUD_KEY"});
    const named = [null];
    Object.defineProperty(named,key,{value:0, enumerable:true});
    assert.throws(() => checkCredentialFields(named), {code:"INVALID_CLOUD_KEY"});
  }
});
