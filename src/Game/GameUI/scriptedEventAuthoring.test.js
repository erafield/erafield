import assert from "node:assert/strict";
import test from "node:test";
import {
  scriptedEventInstitutionOptions,
  scriptedEventPickerLabel,
  scriptedEventPickerValue,
  scriptedEventPolityOptions,
  combineWarRows, matchesScriptedEvent, removeWarSide, scriptedSaveIssue, scriptedEventIssues,
} from "./scriptedEventAuthoring.js";

test("scripted-event polity authoring exposes human labels while preserving canonical ids", () => {
  const world = {
    ownerCodes: ["GBR"],
    polityOverrides: {
      "German Empire": { name: "German Empire", status: "active" },
    },
    politicalActors: {
      byPolity: {
        "Russian Empire": { name: "Russian Empire" },
      },
    },
  };
  const options = scriptedEventPolityOptions(world);
  assert.ok(options.some((entry) => entry.id === "GBR" && entry.label === "United Kingdom"));
  assert.ok(options.some((entry) => entry.id === "German Empire" && entry.label === "German Empire"));
  assert.ok(options.some((entry) => entry.id === "Russian Empire" && entry.label === "Russian Empire"));
  assert.equal(scriptedEventPickerLabel("GBR", options), "United Kingdom");
  assert.equal(scriptedEventPickerValue("United Kingdom", options), "GBR");
});

test("scripted-event institution authoring uses canonical ids under human names", () => {
  const options = scriptedEventInstitutionOptions({
    institutions: {
      byId: {
        "triple-alliance": { id: "triple-alliance", name: "Triple Alliance", status: "active" },
      },
    },
  });
  assert.deepEqual(options, [{ id: "triple-alliance", label: "Triple Alliance" }]);
  assert.equal(scriptedEventPickerValue("Triple Alliance", options), "triple-alliance");
  assert.equal(scriptedEventPickerLabel("triple-alliance", options), "Triple Alliance");
});

test("an unresolved advanced token remains explicit instead of being guessed", () => {
  const options = [{ id: "German Empire", label: "German Empire" }];
  assert.equal(scriptedEventPickerValue("future-polity-id", options), "future-polity-id");
  assert.equal(scriptedEventPickerLabel("future-polity-id", options), "future-polity-id");
});

test("six same-name declarations combine on request without creating alliances or losing other impacts",()=>{
  const others = ["B","C","D","E","F","G"];
  const wars = others.map(opponent=>({type:"start_war",actor:"A",opponent,warTitle:"Civil war"}));
  const other = {type:"rename",polity:"H",name:"State"};
  const source = [wars[0],other,...wars.slice(1)];
  const combined = combineWarRows(source);
  assert.deepEqual(combined,[{
    type:"start_war",warTitle:"Civil war",
    sides:[["A"],...others.map(id=>[id])],rivalries:others.map((_,i)=>[0,i+1]),
  },other]);
  assert.equal(source.length,7);
  assert.equal(combineWarRows([...wars,{...wars[0],warTitle:"Different war"}]),null);
  assert.equal(combineWarRows([...wars,{...wars[0],actor:"B",opponent:"A"}]),null);
  assert.equal(combineWarRows([...wars,combined[0]]),null);
  assert.deepEqual(removeWarSide([["A"],["B"],["C"],["D"]],[[0,1],[0,2],[1,3],[2,3]],1),
    {sides:[["A"],["C"],["D"]],rivalries:[[0,1],[1,2]]});
});

test("war validation and timeline search include outcome countries and respect separate choices",()=>{
  const war = {type:"start_war",sides:[["A","D"],["B"],["C"]],rivalries:[[0,1],[0,2]]};
  const outcome = {id:"yes",text:"Intervene",impactRows:[war]};
  const event = {id:"e",title:"Intervention",date:"1912-01-03",text:"A vote.",outcomes:[outcome,{...outcome,id:"no"}]};
  const labels = new Map([["D","Sa\u0303o Paulo"]]);
  assert.equal(matchesScriptedEvent(event,"sao",labels),true);
  assert.equal(matchesScriptedEvent(event,"1912",labels),true);
  assert.equal(matchesScriptedEvent(event,"missing",labels),false);
  assert.equal(scriptedSaveIssue([event],{}),"");
  assert.match(scriptedSaveIssue([{...event,impactRows:[war]}],{}),/Outcome 1/);
  assert.match(scriptedSaveIssue([{...event,outcomes:[{...outcome,text:" "}]}],{}),/outcome text/);
  assert.match(scriptedSaveIssue([{...event,text:""}],{}),/event text/);
  assert.match(scriptedSaveIssue([{...event,date:"invalid"}],{}),/valid event date/);
  assert.match(scriptedEventIssues({...event,impactRows:[{...war,rivalries:[[0,1]]}]},{}).impacts,/rivalry/);
  assert.match(scriptedEventIssues({...event,impactRows:[{...war,sides:[["A"],["A"],["B"]]}]},{}).impacts,/only once/);
});
