import test from "node:test";
import assert from "node:assert/strict";
import {creatorLocalPresentation} from "./erafieldCreatorPresentation.js";
const a={id:"one",name:"Shared title",coverImageUrl:"/api/scenarios/one/assets/cover?v=one-2026-12-07T10%3A00%3A00",startDate:"1912-01-01"};
const b={...a,id:"two",coverImageUrl:"/api/scenarios/two/assets/cover?v=two"};
test("creator artwork resolves exact local identity, never title or another copy",()=>{
 assert.deepEqual(creatorLocalPresentation([a,b],"one"),{url:a.coverImageUrl,date:a.startDate});
 assert.equal(creatorLocalPresentation([a,b],"Shared title"),null);
 assert.equal(creatorLocalPresentation([a,a],"one"),null);
 assert.equal(creatorLocalPresentation([{...a,missing:true}],"one"),null);
});
test("cover projection rejects foreign paths and arbitrary URLs",()=>{
 for(const coverImageUrl of [b.coverImageUrl,"https://external.test/a.png","//external.test/a.png","/api/scenarios/one/assets/cover?v=x&other=1","/api/scenarios/one/assets/cover?v=x#frag",null])assert.equal(creatorLocalPresentation([{...a,coverImageUrl}],"one").url,null);
 assert.equal(creatorLocalPresentation([a],"../one"),null);
});
