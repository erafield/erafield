/*! erafield Force Manager read-side and sparse repair regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectForceRegistry, forceOwners, formationDraft, formationDraftDirty, formationTypeChoices, prepareFormationRepair, FORCE_ROW_LIMIT } from "./forceRegistry.js";

const formation=(id,extra={})=>({id,name:"Formation "+id,type:"infantry",ownerCode:"France",strength:90,status:"idle",note:"",...extra});
const labels={ownerKey:u=>["FRA","French Republic","France"].includes(u.ownerCode)?"france":u.ownerCode.toLowerCase(),owner:u=>u.ownerCode==="FRA"?"France":u.ownerCode,kind:u=>u.unitType==="royal-guard"?"Royal Guard":u.type,activity:u=>u.posture??u.status};
const statuses=["idle","moving","engaged","defeated","pending"];
const repair=(unit,patch,types=[],allowed=null)=>prepareFormationRepair(unit,{...formationDraft(unit),...patch},types,allowed,statuses);

test("registry filters preserve already-admitted native ownership, including aliases and foreign units",()=>{
    const mine=formation("a",{ownerCode:"FRA",composition:"Two infantry regiments",posture:"holding"}),other=formation("b",{ownerCode:"Spain",unitType:"royal-guard",status:"engaged",note:"The western border"});
    const groups={myUnits:[mine],otherUnits:[other]}, before=structuredClone(groups);
    assert.deepEqual(projectForceRegistry(groups,{query:"regiments"},labels).myRows,[mine]);
    assert.deepEqual(projectForceRegistry(groups,{ownership:"other",query:"royal guard"},labels).otherRows,[other]);
    assert.equal(projectForceRegistry(groups,{ownership:"own",status:"engaged"},labels).myCount,0);
    assert.deepEqual(projectForceRegistry(groups,{owner:"france",type:"infantry"},labels).myRows,[mine]);
    assert.deepEqual(projectForceRegistry(groups,{type:"own:royal-guard"},labels).otherRows,[other]);
    assert.deepEqual(projectForceRegistry(groups,{type:"infantry"},labels).otherRows,[other]);
    assert.deepEqual(groups,before);
});
test("registry bounds rendered rows separately from matching and admitted totals",()=>{
    const groups={myUnits:Array.from({length:100},(_,i)=>formation("m"+i)),otherUnits:Array.from({length:91},(_,i)=>formation("o"+i,{ownerCode:"Spain"}))};
    const result=projectForceRegistry(groups,{},labels);
    assert.equal(result.myRows.length,FORCE_ROW_LIMIT);assert.equal(result.otherRows.length,FORCE_ROW_LIMIT);
    assert.equal(result.myCount,100);assert.equal(result.otherCount,91);assert.equal(result.total,191);
    assert.equal(projectForceRegistry(groups,{query:"m99"},labels).myRows[0].id,"m99");
});
test("paged manager can address all matches, preserving the legacy panel's render limit",()=>{
    const myUnits=Array.from({length:FORCE_ROW_LIMIT+3},(_,i)=>formation(String(i)));
    const groups={myUnits,otherUnits:[]},filters={owner:"france"};
    assert.equal(projectForceRegistry(groups,filters,labels).myRows.length,FORCE_ROW_LIMIT);
    assert.deepEqual(projectForceRegistry(groups,filters,labels,Infinity).myRows,myUnits);
    assert.equal(projectForceRegistry(groups,{owner:"spain"},labels,Infinity).myRows.length,0);
    const details={readiness:0,training:80};
    assert.deepEqual(repair(myUnits[0],{details}),{details});
    assert.deepEqual(prepareFormationRepair(myUnits[0],formationDraft(myUnits[0]),[],null,statuses,"France",{cancelOrder:true}),{});
});
test("owner filter keys deduplicate admitted aliases without changing canonical rows",()=>{
    const groups={myUnits:[formation("a",{ownerCode:"FRA"}),formation("b",{ownerCode:"French Republic"})],otherUnits:[formation("c",{ownerCode:"Spain"})]};
    assert.deepEqual(forceOwners(groups,labels),[{key:"france",label:"France"},{key:"spain",label:"Spain"}]);
});
test("repair patch retains zero and includes composition or posture only when edited",()=>{
    const unit=formation("a",{unitType:"royal-guard",composition:"Historic composition",posture:"holding",note:"Old note"});
    assert.equal(formationDraftDirty(unit,formationDraft(unit)),false);
    assert.deepEqual(repair(unit,{strength:"0",note:""}),{note:"",strength:0});
    assert.deepEqual(repair(unit,{name:" Renamed "}),{name:"Renamed"});
    assert.deepEqual(repair(unit,{composition:" Two companies ",posture:"exercise"}),{composition:"Two companies",posture:"exercise"});
    assert.deepEqual(repair(unit,{composition:"",posture:""}),{composition:"",posture:""});
    assert.throws(()=>repair(unit,{}),/No writable changes/);
    for(const strength of ["","-1","101","NaN","0.5"])assert.throws(()=>repair(unit,{strength}),/strength percentage/);
    assert.throws(()=>repair(unit,{status:"pending"}),/valid formation status/);
});
test("repair type choices respect empty effective availability and native custom ownership",()=>{
    const unit=formation("a",{ownerCode:"FRA",unitType:"royal-guard"});
    const types=[{id:"royal-guard",base:"infantry",owners:["France"]},{id:"foreign",base:"infantry",owners:["Spain"]},{id:"air",base:"air",owners:[]}];
    assert.deepEqual(formationTypeChoices(unit,types,[], "France"),{base:[],custom:[types[0]]});
    assert.deepEqual(formationTypeChoices(unit,types,["infantry"], "France"),{base:["infantry"],custom:[types[0]]});
    assert.throws(()=>repair(unit,{type:"own:foreign"},types,["infantry"]),/does not allow/);
    assert.throws(()=>repair(unit,{type:"air"},types,["infantry"]),/does not allow/);
    assert.deepEqual(repair(unit,{type:"infantry"},types,["infantry"]),{type:"infantry",unitType:""});
});
test("independent selection, native repairs, explicit relocation and pending read-only are wired",()=>{
    const source=readFileSync(new URL("./forces.jsx",import.meta.url),"utf8");
    assert.match(source,/const selected=selection\?\.context===context\?selection:null/);
    assert.match(source,/const selectedRows=selected\?\[\.\.\.myUnits,\.\.\.otherUnits\]/);
    assert.match(source,/const registry=projectForceRegistry\(ownership,activeFilters,labels\)/);
    assert.match(source,/await updateUnitAdmin\(selected\.unit\.id,patch,selected\.target\)/);
    assert.match(source,/setInteractionMode\(\{kind:"admin-place",unitId:selected\.unit\.id,target:selected\.target\}\)/);
    assert.match(source,/readOnly\|\|pendingPlayerFormation\(live\)\|\|!selected\.target/);
    assert.match(source,/Array\.isArray\(allowedTypes\)\?UNIT_TYPES\.filter/);
    assert.match(source,/disabled=\{disabled\|\|stale\|\|saving\|\|dirty\}/);
    assert.match(source,/getUnitOrder\(unit\.id\)/);
    assert.match(source,/unit\.composition,true/);
});
