import test from "node:test";
import assert from "node:assert/strict";
import {chipValues,editChips,emptyChips,validFlagAlias,validFlagTag} from "./flagChips.js";
import {label,flagQuery} from "./flagCountries.js";

test("alias chips preserve spelling, ignore empty entries and include a final pending alias",()=>{
  const state=editChips(emptyChips," Evil Latvia, ,Ļaunā Latvija,Other name",false);
  assert.deepEqual(state,{items:["Evil Latvia","Ļaunā Latvija"],draft:"Other name"});
  assert.deepEqual(chipValues(state,false),["Evil Latvia","Ļaunā Latvija","Other name"]);
  assert.deepEqual(editChips(state,"evil latvia",false,true).items,state.items);
  assert.equal(validFlagAlias("x".repeat(81)),false);
});

test("committing a pasted tag list normalises and deduplicates without silently dropping invalid tags",()=>{
  const state=editChips(emptyChips,"Black,white, BLACK\r\nalt-history，red",true,true);
  assert.deepEqual(state,{items:["black","white","alt-history","red"],draft:""});
  assert.ok(state.items.every(validFlagTag));
  assert.equal(chipValues(editChips(state,"bad tag,",true),true).every(validFlagTag),false);
  assert.equal(validFlagTag("a"),false);
  assert.equal(validFlagTag("x".repeat(33)),false);
  assert.deepEqual(emptyChips,{items:[],draft:""});
});

test("Present day is a label only, the catalogue still uses contemporary",()=>{
  assert.equal(label("contemporary"),"Present day");
  assert.match(flagQuery({classification:"contemporary"}),/classification=contemporary/);
});
