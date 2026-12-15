import test from "node:test";
import assert from "node:assert/strict";
import {workshopTags} from "./erafieldWorkshopListingInput.js";
test("friendly tags still meet the exact native contract",()=>{
 assert.deepEqual(workshopTags(" WOW , World History, wow,  alternate   history "),{tags:["wow","world-history","alternate-history"],error:null});
 assert.deepEqual(workshopTags(" , "),{tags:[],error:null});
 for(const value of ["a","no!","x--y","ümlaute","x".repeat(33),Array.from({length:11},(_,i)=>"tag-"+i).join(",")])assert(workshopTags(value).error,value);
});
