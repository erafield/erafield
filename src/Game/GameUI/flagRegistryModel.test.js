import test from "node:test";
import assert from "node:assert/strict";
import {flagRegistryPage,assertFlagRegistryTarget} from "./flagRegistryModel.js";
test("registry searches all aliases, deduplicates images and sorts before paging",()=>{
 const flags=Object.fromEntries(Array.from({length:250},(_,i)=>["Polity "+String(i).padStart(3,"0"),"image"+i]));
 flags["Other alias"]="image249";
 assert.equal(flagRegistryPage(flags,"Other alias","name",0).choices[0].imageUrl,"image249");
 const page=flagRegistryPage(flags,"","name",2);
 assert.equal(page.count,250);assert.equal(page.pages,3);assert.equal(page.choices.length,10);
 assert.equal(flagRegistryPage(flags,"","stored",999).index,2);
});
test("a registry selection is fenced by campaign, target, clock, visibility and control epoch",()=>{
 const game={country:"France",round:1,gameDate:"1912-01-01"};
 const captured={gameId:"save",flagsUrl:"flags",targetKey:"France",actor:{country:"France",revision:0,round:1,gameDate:"1912-01-01"}};
 const valid={captured,gameId:"save",flagsUrl:"flags",targetKey:"France",game,sessionCurrent:true,busy:false,visible:true};
 assert.doesNotThrow(()=>assertFlagRegistryTarget(valid));
 for(const patch of [{gameId:"other"},{flagsUrl:"other"},{targetKey:"Germany"},{sessionCurrent:false},{busy:true},{visible:false},{game:{...game,round:2}},{game:{...game,country:"Germany"}}])assert.throws(()=>assertFlagRegistryTarget({...valid,...patch}));
});
