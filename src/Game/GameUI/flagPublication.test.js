import test from "node:test";
import assert from "node:assert/strict";
import {publicationIssues} from "./flagPublication.js";
const issues=patch=>publicationIssues({title:"Evil Latvia",credit:"kernel",description:"A monochrome Latvian flag",countries:[{key:"iso-lv",name:"Latvia"}],tags:["evil","latvia","alternate-history"],
  aliases:[],from:"",to:"",license:"CC0 1.0",rights:true,...patch});
test("publishing explains two tags and accepts empty or open-ended years",()=>{
  assert.deepEqual(issues({tags:["evil","latvia"]}),["Add 1 more tag."]);
  for(const years of [{},{from:"1"},{to:"9999"},{from:"1920",to:"1920"}])assert.deepEqual(issues(years),[]);
  for(const years of [{from:"0"},{to:"10000"},{from:"1e2"},{to:"1.2"},{from:"2",to:"1"}])assert.equal(issues(years).length,1);
});
test("each missing or invalid field has a visible reason",()=>{
  assert.equal(issues({description:"  ",countries:[]}).length,2);
  const reasons=issues({title:" ",credit:" ",license:"",rights:false,tags:["bad tag","a","b"],aliases:["x".repeat(81)]});
  assert.equal(reasons.length,6);
  assert.equal(new Set(reasons).size,6);
  assert.equal(issues({tags:Array.from({length:13},(_,i)=>"tag-"+i)}).length,1);
});
