import test from "node:test";
import assert from "node:assert/strict";

import { ERAFIELD_NOTICE_IDS, NOTICE_UPDATES, UPDATES } from "./notes.js";
import { desktopEdition, pendingUpdates, previewedUpdates, UPDATE_NOTE_KEY } from "./updateNotices.js";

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

test("the desktop edition is remembered only after presentation, independently of inherited notices", () => {
  const values = new Map([[UPDATE_NOTE_KEY, "previous"]]);
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const id = "2026-12-living-institutions";
  const preview = desktopEdition("?updateNotice=" + id, storage);
  assert.equal(preview.preview, true);
  assert.equal(preview.onPresented, undefined);
  const [issue] = preview.updates;
  assert.equal(issue.edition.number, "0.1.9");
  assert.equal(issue.banners[0].sections.length, 3);
  assert.ok(issue.banners[0].sections.every(section => section.summary && section.items.length));
  const live = desktopEdition("", storage);
  assert.equal(live.updates.length, 1);
  assert.equal(live.updates[0].kind, "major");
  assert.ok(ERAFIELD_NOTICE_IDS.has(live.updates[0].id));
  assert.deepEqual(desktopEdition("", storage).updates, live.updates);
  assert.deepEqual(desktopEdition("?updateNotice=latest", null).updates, live.updates);
  live.onPresented();
  assert.deepEqual(desktopEdition("", storage).updates, []);
  assert.equal(values.get(UPDATE_NOTE_KEY), "previous");
  assert.deepEqual(desktopEdition("?updateNotice=" + id, storage).updates, [issue]);
});

test("desktop notices stay quiet without storage or when previewing an inherited entry", () => {
  assert.deepEqual(desktopEdition("", null).updates, []);
  assert.deepEqual(desktopEdition("", { setItem() { throw new Error("blocked"); } }).updates, []);
  const archived = UPDATES.find(update => !ERAFIELD_NOTICE_IDS.has(update.id));
  const storage = { getItem(key) { return this[key]; }, setItem(key, value) { this[key] = value; } };
  assert.deepEqual(desktopEdition("?updateNotice=" + archived.id, storage).updates, []);
  assert.deepEqual(desktopEdition("?updateNotice=unknown", storage).updates, []);
});
