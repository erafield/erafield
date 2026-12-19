import test from "node:test";
import assert from "node:assert/strict";


import { NOTICE_UPDATES, UPDATES } from "./notes.js";
import { pendingUpdates, previewedUpdates } from "./updateNotices.js";

test("the erafield institutions notice is previewable and dismissible in the current chain",()=>{
  const id="2026-12-living-institutions";
  const index=NOTICE_UPDATES.findIndex(entry=>entry.id===id);
  assert.ok(index>=0);
  assert.equal(NOTICE_UPDATES.filter(entry=>entry.id===id).length,1);
  assert.equal(previewedUpdates("?updateNotice=latest")[0].id,UPDATES[0].id);
  assert.equal(previewedUpdates("?updateNotice="+id)[0].banners[0].theme,"council");
  const updates=NOTICE_UPDATES.slice(index);
  assert.deepEqual(pendingUpdates({updates,seen:updates[1].id,keeps:true}),[updates[0]]);
  assert.deepEqual(pendingUpdates({updates,seen:id,keeps:true}),[]);
});
