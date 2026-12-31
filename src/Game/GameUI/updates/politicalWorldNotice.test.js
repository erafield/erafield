/*! erafield | Political World desktop edition. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { NOTICE_UPDATES } from "./notes.js";
import { desktopEdition } from "./updateNotices.js";

test("the Political World edition follows Living Atlas and remains available in history", () => {
  const id = "2026-12-political-outcomes";
  const atlas = "2026-12-living-atlas";
  const current = NOTICE_UPDATES.findIndex(row => row.id === id);
  const previous = NOTICE_UPDATES.findIndex(row => row.id === atlas);
  assert.ok(current >= 0 && current < previous);
  assert.equal(NOTICE_UPDATES.filter(row => row.id === id).length,1);
  const [issue] = desktopEdition("?updateNotice=" + id,null).updates;
  assert.equal(issue.channel,"beta");
  assert.equal(issue.edition.number,"0.4.0");
  assert.match(issue.edition.label,/experimental/i);
  assert.equal(issue.banners[0].theme,"politicalWorld");
  assert.equal(issue.banners[0].sections.length,3);
  assert.ok(issue.banners[0].sections.every(s => s.summary && s.items.length));
  assert.equal(desktopEdition("?updateNotice=" + atlas,null).updates[0].banners[0].theme,"livingAtlas");
});
