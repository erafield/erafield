/*! erafield | GM review regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { decodeGameMasterTransportPayload } from "./gameplaySchemas.js";

import { gmUnitQuestions, gmAskUnits, gmResumeUnits, gmContentError } from "./gameMasterPending.js";
import { applyGameMasterPreviewEdits, decodeGmPreviewEdits, gmLocalEdit, gmReviewedChanges, validateGameMasterEditResponse } from "./gameMasterPreviewEdit.js";

const event = { title: "Treaty", description: "An agreement." };
const edit = (path, value) => ({ op: "replace", path, valueJson: JSON.stringify(value) });

test("GM mixed transport retains every family in both directions", () => {
  const agreement = { op: "create", eventIndexes: [0] };
  for (const source of [
    { events: [event], agreementUpdatesJson: JSON.stringify([agreement]) },
    { eventsJson: [event], agreementUpdates: [agreement] },
  ]) {
    const { error, payload } = decodeGameMasterTransportPayload(source);
    assert.equal(error, "");
    assert.deepEqual(payload.events, [event]);
    assert.deepEqual(payload.agreementUpdates, [agreement]);
  }
});
test("conflicting duplicate families never pick a winner", () => {
  const result = decodeGameMasterTransportPayload({ eventsJson: "[]", events: [event] });
  assert.match(result.error, /conflict/i);
  assert.equal(result.payload, null);
  assert.deepEqual(decodeGameMasterTransportPayload({ eventsJson: [event], events: [event] }).payload.events, [event]);
});
test("changing only the explanation does not count as a successful revision", () => {
  const base = { summary: "Old", events: [event] };
  assert.throws(() => applyGameMasterPreviewEdits(base, { edits: [edit("/summary","New")] }), /did not change/);
  assert.equal(base.summary, "Old");
});

test("empty or event-bearing OOC corrections are refused", () => {
  assert.match(gmContentError({ summary: "Done" }), /without any changes/);
  assert.match(gmContentError({ events: [event] }, true), /OOC/);
  assert.equal(gmContentError({ countryStatPatches: [{}] }, true), "");
  assert.equal(gmContentError({ events: [event] }), "");
});
const world = { units: ["A", "B"].map(id => ({ id, name: "Guard", ownerCode: "Latvia" })) };
const base = { events: [{...event, impacts: { unitOps: [{op:"move", unitId:"Guard", at:"city: Riga", regionId:"Riga", posture:"transit"}] }}], agreementUpdates:[{id:"pact"}], summary:"Treaty and move" };
test("unit ambiguity pauses an entire compound draft, including a removal", () => {
  for (const op of ["move", "remove"]) {
    const payload = structuredClone(base);
    payload.events[0].impacts.unitOps[0].op = op;
    const questions = gmUnitQuestions(payload, world);
    assert.equal(questions.length, 1);
    const basis = {request:"Order", selectedMode:"auto", baseFingerprint:"abc", correctionOnly:false};
    const handle = gmAskUnits(questions, basis, { payload });
    assert.equal(handle.transaction, undefined);
    const answers = { "0/0":"B" };
    assert.throws(() => gmResumeUnits(handle,basis,{"0/0":"C"},world));
    assert.throws(() => gmResumeUnits({...handle},basis,answers,world));
    assert.throws(() => gmResumeUnits(handle,{...basis,baseFingerprint:"old"},answers,world));
    const result = gmResumeUnits(handle,basis,answers,world).payload;
    assert.equal(result.events[0].impacts.unitOps[0].unitId, "B");
    assert.equal(gmUnitQuestions(result,world).length,0);
    assert.deepEqual(result.agreementUpdates, base.agreementUpdates);
    assert.equal(payload.events[0].impacts.unitOps[0].unitId,"Guard");
  }
});
test("editing a move replaces only the destination and clears competing location hints", () => {
  const path = "/events/0/impacts/unitOps/0";
  const patch = gmLocalEdit(base,path,{ lng:23.72, lat:56.65 });
  const result = applyGameMasterPreviewEdits(base,patch);
  assert.deepEqual(result.events[0].impacts.unitOps,[{ op:"move",unitId:"Guard",posture:"transit",toLng:23.72,toLat:56.65 }]);
  assert.deepEqual(result.agreementUpdates,base.agreementUpdates);
  assert.equal(base.events[0].impacts.unitOps[0].at,"city: Riga");
  assert.throws(() => gmLocalEdit(base,path,{lng:0,lat:91}));
  assert.throws(() => gmLocalEdit(base,"/id","other"));
  assert.equal(applyGameMasterPreviewEdits(base,gmLocalEdit(base,"/events/0/title","New")).events[0].title,"New");
});

test("standard patch values survive wire conversion and still face the same pointer restrictions", () => {
  const change = { op:"replace", path:"/events/0/title", value:'A "new" title' };
  const decoded = decodeGmPreviewEdits({ edits: JSON.stringify([change]) });
  assert.equal(applyGameMasterPreviewEdits(base,decoded).events[0].title, change.value);
  for (const bad of [{...change,valueJson:'"different"'},{...change,extra:true}]) {
    assert.equal(validateGameMasterEditResponse(decodeGmPreviewEdits({edits:[bad]})).valid,false);
  }
  assert.throws(() => applyGameMasterPreviewEdits(base,decodeGmPreviewEdits({edits:[{...change,path:"/mode"}]})));
});
test("an uncertain application needs an exact audit record", () => {
  const preview = { id:"x", transaction:base };
  const audit = { id:"r", transactionId:"x", source:"gm-console", status:"applied", transaction:structuredClone(base) };
  assert.equal(gmReviewedChanges(preview,[audit]).applied,true);
  for (const mismatch of [{transactionId:"y"},{status:"failed"},{source:"other"},{transaction:{...base,events:[]}}]) {
    assert.equal(gmReviewedChanges(preview,[{...audit,...mismatch}]),null);
  }
});

test("compact GM review shows the changed value after a long shared prefix", async () => {
    const { gmDiffExcerpt } = await import("./gmReview.js");
    const prefix = "A joint exercise in Riga. ".repeat(9) + "Daugava Guard strength ";
    const tail = " Both formations remain in place.".repeat(7);
    const before = prefix + "70" + tail, after = prefix + "62" + tail;
    assert.match(gmDiffExcerpt(before, after), /70/);
    assert.match(gmDiffExcerpt(after, before), /62/);
    assert.ok(gmDiffExcerpt(after, before).length <= 122);
    assert.equal(gmDiffExcerpt(0, 62), "0");
    assert.equal(gmDiffExcerpt(undefined, null), "—");
    assert.equal(gmDiffExcerpt(null, undefined), "null");
    assert.doesNotMatch(gmDiffExcerpt("📍".repeat(150), "short"), /[�-�]/u);
});

test("provider prose in a replacement summary needs no retry and cannot change patch semantics", () => {
  const title = { op: "replace", path: "/events/0/title", valueJson: '"Baltic pledge"' };
  const prose = 'One event, "Baltic pledge", records the pact.';
  const wire = (valueJson, overrides = {}) => ({ edits: [title, { op: "replace", path: "/summary", valueJson, ...overrides }] });
  for (const summary of [prose, "Līgums ir parakstīts.", JSON.stringify(prose)]) {
    const raw = wire(summary);
    const changed = applyGameMasterPreviewEdits(base, decodeGmPreviewEdits(raw));
    assert.equal(changed.summary, summary.startsWith('"') ? prose : summary);
    assert.equal(changed.events[0].title, "Baltic pledge");
    assert.equal(raw.edits[1].valueJson, summary);
  }
  for (const bad of [wire(prose, { path: "/events/0/title" }), wire(prose, { op: "add" }),
    wire(prose, { value: "extra" }), wire("{invalid"), wire('"partial'), wire("[1,"), wire(""),
    wire("null"), wire("true"), wire("42"), wire("null trailing")]) {
    assert.throws(() => applyGameMasterPreviewEdits(base, decodeGmPreviewEdits(bad)));
  }
});

test("re-reading undated scenario units keeps the GM fingerprint stable while real edits invalidate it", async () => {
    const { normalizeUnitEntry, normalizeWorldState } = await import("../../runtime/gameState.js");
    const { gameMasterStateFingerprint } = await import("./gameMasterValidation.js");
    const unit = { id: "guard", name: "Guard", ownerCode: "Latvia", source: "scenario",
        type: "infantry", strength: 70, lng: 24.11, lat: 56.95 };
    const read = changes => normalizeWorldState({ units: [{ ...unit, ...changes }] });
    const first = read({});
    const fingerprint = world => gameMasterStateFingerprint({ world });
    const before = fingerprint(first);
    await new Promise(resolve => setTimeout(resolve, 12));
    assert.equal(fingerprint(read({})), before);
    assert.equal(fingerprint(normalizeWorldState(first)), before);
    assert.equal(first.units[0].createdAt, "");
    assert.equal(first.units[0].updatedAt, "");
    for (const changes of [{ strength: 71 }, { ownerCode: "Estonia" }, { lng: 25 },
        { createdAt: "2026-01-01T10:00:00Z" }, { updatedAt: "2026-01-01T11:00:00Z" }]) {
        assert.notEqual(fingerprint(read(changes)), before);
    }
    const created = normalizeUnitEntry(unit);
    assert.ok(Date.parse(created.createdAt));
    assert.equal(created.createdAt, created.updatedAt);
    assert.equal(read(created).units[0].updatedAt, created.updatedAt);
});
