/*! Open Historia — stock/scenario region authority tests © 2026 Open Historia contributors, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { hasExactRegionTileIdentity } from "./regionTileAuthority.js";

import { NATIVE_GEOGRAPHY } from "../../../runtime/nativeGeography.js";

test("handoff requires complete identical source and archive identities", () => {
  const records = Array.from({length:NATIVE_GEOGRAPHY.regionCount},(_,i)=>({id:String(i),authored:false}));
  const ids = new Set(records.map(r=>r.id));
  const digest = NATIVE_GEOGRAPHY.sourceSha256;
  assert.equal(hasExactRegionTileIdentity(records,ids,digest),true);
  assert.equal(hasExactRegionTileIdentity(records,ids),false);
  assert.equal(hasExactRegionTileIdentity(records,ids,"wrong"),false);
  assert.equal(hasExactRegionTileIdentity(records.slice(1),ids,digest),false);
  assert.equal(hasExactRegionTileIdentity(records,new Set([...ids].slice(1)),digest),false);
  assert.equal(hasExactRegionTileIdentity([records[1],...records.slice(1)],ids,digest),false);
  assert.equal(hasExactRegionTileIdentity([{...records[0],authored:true},...records.slice(1)],ids,digest),false);
});
