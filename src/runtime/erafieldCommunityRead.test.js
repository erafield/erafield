import test from "node:test";
import assert from "node:assert/strict";
import {nextCommunityRead,shouldLoadCommunitySocial} from "./erafieldCommunityRead.js";
const s=overrides=>({phase:"ready",workshop:null,cloud:null,bookmarks:null,socialEnabled:true,...overrides});
test("Hub opens public discovery before authorized library read, never automatically mutates",()=>{
 assert.equal(nextCommunityRead(s({phase:"idle"}),"workshop").method,"connect");
 assert.equal(nextCommunityRead(s({privateBlocked:true}),"workshop").method,"search");
 assert.equal(nextCommunityRead(s({workshop:[]}),"workshop").method,"refreshCloud");
 assert.equal(nextCommunityRead(s({workshop:[],cloud:{}}),"workshop"),null);
 assert.equal(nextCommunityRead(s({workshop:[],privateBlocked:true}),"workshop"),null);
 assert.equal(nextCommunityRead(s({workshop:[],cloudError:"SESSION_INVALID"}),"workshop"),null);
 assert.equal(nextCommunityRead(s({workshopError:"FAILED",cloud:{}}),"workshop"),null);
 assert.equal(nextCommunityRead(s({phase:"unavailable"}),"workshop"),null);
 for(const field of ["busy","intent","result","reviewPending"])assert.equal(nextCommunityRead(s({[field]:{}}),"workshop"),null);
});
test("saved collection stays private and only fetches once until explicit retry",()=>{
 assert.equal(nextCommunityRead(s({workshop:[]}),"bookmarks").method,"loadBookmarks");
 assert.equal(nextCommunityRead(s({workshop:[],bookmarks:[],cloud:{}}),"bookmarks"),null);
 assert.equal(nextCommunityRead(s({privateBlocked:true}),"bookmarks"),null);
 assert.equal(nextCommunityRead(s({socialError:"FAILED",cloud:{}}),"bookmarks"),null);
 assert.equal(nextCommunityRead(s({workshop:[]}),"publish"),null);
});
test("Studio reads collection once, respects session, pending operations and failure",()=>{
 const p={publishEnabled:true,reviews:null};
 assert.equal(nextCommunityRead(s(p),"publish").method,"refreshReviewed");
 for(const field of ["busy","intent","result","reviewPending","privateBlocked","reviewError"])assert.equal(nextCommunityRead(s({...p,[field]:true}),"publish"),null);
 assert.equal(nextCommunityRead(s({...p,reviews:[]}),"publish"),null);
});
test("detail only loads personal activity for exact row once, not on blocked or busy state",()=>{
 const row={scenarioId:"a",versionId:"v"};
 assert.equal(shouldLoadCommunitySocial(s({}),row,false),true);
 assert.equal(shouldLoadCommunitySocial(s({social:row}),row,false),false);
 assert.equal(shouldLoadCommunitySocial(s({social:{...row,versionId:"other"}}),row,false),true);
 assert.equal(shouldLoadCommunitySocial(s({}),row,true),false);
 for(const field of ["busy","intent","result","reviewPending","privateBlocked"])assert.equal(shouldLoadCommunitySocial(s({[field]:true}),row,false),false);
});
