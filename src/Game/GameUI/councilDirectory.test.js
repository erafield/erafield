import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { directoryMatches, filteredRankRows } from "./councilDirectory.js";
test("directory search matches across name/title without altering the identity",()=>{
 assert.ok(directoryMatches(" finance  alice ","Alice","Minister of Finance"));
 assert.ok(directoryMatches("ál","Álvaro"));
 assert.equal(directoryMatches("war","Alice","Minister of Finance"),false);
 assert.ok(directoryMatches("",null));
});
test("ranking search preserves ranks, ties, explicit zero and native row order",()=>{
 const rows=[{key:"a",label:"North A",rank:1,value:20},{key:"b",label:"North B",rank:1,value:20},{key:"c",label:"South",rank:3,value:0}];
 assert.deepEqual(filteredRankRows(rows,"north"),rows.slice(0,2));
 assert.strictEqual(filteredRankRows(rows,"south")[0],rows[2]);
 assert.deepEqual(filteredRankRows(rows,"unknown"),[]);
 assert.deepEqual(filteredRankRows(rows,""),rows);
});
test("the private directory retains native selection and reorder boundaries",()=>{
 const read=p=>readFileSync(new URL("./"+p,import.meta.url),"utf8");
 const r=read("AdvisorRecipients.jsx"),a=read("advisor.jsx");
 assert.match(r,/if \(!PRIVATE_BUILD\) setExpanded\(false\)/);
 assert.match(r,/disabled=\{busy \|\| saving\} onClick=\{\(\) => \{ onSelect\(contact.id\)/);
 assert.match(r,/draggable=\{!busy && !saving && !searching\}/);
 assert.match(r,/if \(busy \|\| saving \|\| searching \|\| !onReorder/);
 assert.match(a,/contactDraftsRef.current.set\(activeThreadIdRef.current, input\)/);
 assert.match(a,/setInput\(contactDraftsRef.current.get\(id\) \|\| ""\)/);
 assert.match(a,/onSelect=\{selectRecipient\}/);
 assert.match(r,/inert=\{PRIVATE_BUILD && !expanded \? true : undefined\}/);
});
