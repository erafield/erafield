/*! erafield World Tools • territorial regression tests. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState} from "../../runtime/gameState.js";
import {planTerritory,territoryRows} from "./worldwrightTerritory.js";
import {emptyCountryDraft} from "../../Editor/countryCreationDraft.js";
const polities=["Latvia","Estonia","Lithuania"].map(code=>({name:code,code}));
const catalog=[{id:"1",name:"Riga",country:"Poland",bakedOwner:"Latvia"},
    {id:"2",name:"Ogre",country:"Latvia"},{id:"3",name:"Tartu",country:"Estonia"},
    {id:"4",name:"Vilnius",country:"Lithuania"},{id:"5",name:"Island",country:"Latvia",bakedOwner:""}];
const game={round:4,gameDate:"1923-01-11",country:"Latvia"};
const base=()=>normalizeWorldState({polityOverrides:Object.fromEntries(polities.map(p=>[p.code,p])),regionOwnershipOverrides:{"3":"Estonia","1":"Latvia","4":"Lithuania"},internationalReputation:{Estonia:70}});
const plan=(world,draft,expected)=>planTerritory({world,draft,polities,catalog,game,eventId:"test-1",expected});
test("whole-country preview uses political seed, respects unowned land and rejects changed control",()=>{
    const world=base(),before=JSON.stringify(world),draft={type:"country",from:"Latvia",to:"Estonia"};
    const preview=plan(world,draft);
    assert.deepEqual(preview.affected.map(r=>r.id),["1","2"]);
    assert.equal(JSON.stringify(world),before);
    const saved=plan(world,draft,preview.key).world;
    assert.equal(saved.regionOwnershipOverrides["1"],"Estonia");
    assert.equal(territoryRows(saved,catalog).at(-1).from,"");
    world.regionOwnershipOverrides["2"]="Lithuania";
    assert.throws(()=>plan(world,draft,preview.key),/changed/);
});
test("reviewed transfer can take occupied land and rejects duplicate or missing map identity",()=>{
    const world=base(),draft={type:"regions",ids:["1"],to:"Estonia"};
    world.regionSovereigntyOverrides={"1":"Lithuania"};
    const [row]=territoryRows(plan(world,draft).world,catalog);
    assert.equal(row.from,"Estonia");assert.equal(row.sovereign,"Estonia");
    assert.throws(()=>plan(world,{...draft,ids:["no"]}));
    assert.throws(()=>territoryRows(world,[catalog[0],catalog[0]]));
    assert.throws(()=>plan(world,{...draft,to:"Latvia"}));
});
test("a subject annexation returns land and reputation in one plan, stale approval refuses",()=>{
    const change={op:"install",overlord:"Estonia",puppet:"Latvia",loyalty:50,secrecy:"open",kind:"protectorate"};
    const initial=plan(base(),{type:"puppet",change}).world;
    const before=initial.puppets[0];
    const draft={type:"puppet",change:{...change,op:"annex"},before};
    const result=plan(initial,draft);
    assert.equal(result.world.puppets[0].status,"annexed");
    assert.equal(result.world.regionOwnershipOverrides["2"],"Estonia");
    assert.ok(result.reputation[1]<70);
    assert.equal(initial.puppets[0].status,"active");
    const edited=plan(initial,{...draft,change:{...change,op:"edit",loyalty:0}}).world;
    assert.throws(()=>plan(edited,draft,result.key),/changed/);
});
test("group flag survives a rename, changes independently of tint and does not change sovereignty",()=>{
    const form={name:"Union",color:"#123abc",description:"A union",flag:"https://flagcdn.com/lv.svg",flagKey:"@group-flag/1"};
    const first=plan(base(),{type:"group",action:"profile",form}).world;
    const before=first.groups.Union;
    assert.equal(before.flagKey,form.flagKey);
    const next=plan(first,{type:"group",action:"area",selected:"Union",before,ids:["1","3"]}).world;
    assert.equal(next.groupAreas["3"],"Union");
    assert.equal(next.regionOwnershipOverrides["3"],"Estonia");
    const renamed=plan(next,{type:"group",action:"profile",selected:"Union",before,form:{...form,name:"League",color:"#998877",flag:undefined}}).world;
    assert.equal(renamed.groups.League.flagKey,form.flagKey);
    assert.equal(renamed.groupAreas["3"],"League");
    const cleared=plan(renamed,{type:"group",action:"profile",selected:"League",before:renamed.groups.League,form:{...form,name:"League",flag:null}}).world;
    assert.equal(cleared.groups.League.flagKey,undefined);
    assert.throws(()=>plan(cleared,{type:"group",action:"erase",selected:"League",before:renamed.groups.League}));
});
test("new country keeps aliases, note, explicit zero, land, relations and subject status",()=>{
    const form={...emptyCountryDraft(),name:"Pelagos",aliases:["Pelagia"],formerNames:["Islands"],note:"Ports",population:"42000",military:{land:0,quality:65},
        tags:["Republic"],color:[10,20,30],overlord:"Estonia",startingRelations:[{other:"Lithuania",score:"35"}]};
    const draft={type:"create",form,ids:["2"]};
    const next=normalizeWorldState(plan(base(),draft).world);
    assert.equal(next.polityOverrides.Pelagos.military.land,0);
    assert.equal(next.polityOverrides.Pelagos.population,42000);
    assert.equal(next.polityOverrides.Pelagos.note,"Ports");
    assert.deepEqual(next.polityOverrides.Pelagos.aliases,["Pelagia"]);
    assert.deepEqual(next.polityOverrides.Pelagos.formerNames,["Islands"]);
    assert.equal(next.countryTags.Pelagos[0],"Republic");
    assert.equal(next.regionOwnershipOverrides["2"],"Pelagos");
    assert.equal(next.relations.find(r=>[r.a,r.b].includes("Lithuania")).score,35);
    assert.equal(next.puppets[0].puppet,"Pelagos");
    assert.throws(()=>plan(base(),{...draft,ids:[]}),/land/);
});
test("minimal landless country and invalid drafts",()=>{
    const create=form=>plan(base(),{type:"create",form:{...emptyCountryDraft(),name:"Pelagos",...form},ids:[]});
    assert.equal(create({}).world.polityOverrides.Pelagos.name,"Pelagos");
    for(const form of [{name:"latvia"},{name:"__proto__"},{aliases:["Latvia"]},{military:{land:500}},{flag:"invalid"},{population:"-10"}])assert.throws(()=>create(form));
});

test("subject review rejects missing, fractional or out of range loyalty and unknown visibility",()=>{
    const change={op:"install",overlord:"Estonia",puppet:"Latvia",loyalty:50,secrecy:"open",kind:"protectorate"};
    for(const patch of [{loyalty:""},{loyalty:-1},{loyalty:12.5},{loyalty:101},{secrecy:"hidden"}])
        assert.throws(()=>plan(base(),{type:"puppet",change:{...change,...patch}}),/Loyalty|visibility/);
});

import {advanceProjectsInWorld} from "../../runtime/gameState.js";
import {countryCashPlan} from "./worldwrightTerritory.js";
import {nationalTreasuryView} from "../../runtime/nationalTreasuryView.js";
import {assertFreshScenarioTreasurySeed} from "../../../server/scenarioTreasurySeed.js";

const cashWorld=()=>normalizeWorldState({
    ...base(),projects:[],nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[
        {owner:"Latvia",cashAsOfDate:game.gameDate,liquidCashMinor:1000,source:{kind:"scenario",id:"seed:Latvia"},
            monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:30}},
    ],settlement:{version:1,receipts:[]}},
});
const adjust=(world,input,args={})=>({...world,nationalTreasury:countryCashPlan({world,game,target:"Latvia",input,loaded:world.nationalTreasury,shared:false,...args}).treasury});
test("private treasury adjustments replay before and after a turn without revising receipts or the opening",()=>{
    const initial=cashWorld(),credit=adjust(initial,"+1,000.01"),debit=adjust(credit,"-0.01");
    const reload=w=>normalizeWorldState(JSON.parse(JSON.stringify(w)));
    assert.equal(nationalTreasuryView(reload(debit),game).liquidCashMinor,101000);
    assert.deepEqual(debit.nationalTreasury.accounts,initial.nationalTreasury.accounts);
    assert.throws(()=>assertFreshScenarioTreasurySeed(debit,game.gameDate),/cash history/);
    const date="1923-01-21",turned=advanceProjectsInWorld({baseWorld:debit,world:debit,host:"Latvia",round:5,fromDate:game.gameDate,toDate:date}).world;
    const later={...game,gameDate:date,round:5},result=adjust(turned,"-1000.90",{game:later});
    assert.equal(nationalTreasuryView(reload(result),later).liquidCashMinor,1000);
    assert.deepEqual(result.nationalTreasury.settlement.receipts,turned.nationalTreasury.settlement.receipts);
    assert.throws(()=>adjust(debit,"10",{loaded:initial.nationalTreasury}),/changed/);
    assert.equal(nationalTreasuryView(initial,game).liquidCashMinor,1000);
});
test("treasury rejects foreign or shared accounts, malformed amounts, overdrafts and broken replay anchors",()=>{
    const world=cashWorld();
    for(const input of ["0","-10.01","1.111","1e5","1,0",""])assert.throws(()=>adjust(world,input));
    for(const args of [{target:"Estonia"},{shared:true},{game:{...game,gameDate:"1923-01-12"}}])assert.throws(()=>adjust(world,"10",args));
    const big=adjust(world,"900719925474099.19");
    assert.equal(nationalTreasuryView(normalizeWorldState(big),game).liquidCashMinor,"90071992547410919");
    for(const patch of [{date:"1923-01-10"},{afterDrawCount:1},{sequence:2},{beforeMinor:1},{afterMinor:1},{direction:"debit"},{extra:1}]){
        const changed=adjust(world,"2.00");
        Object.assign(changed.nationalTreasury.settlement.gmAdjustments[0],patch);
        assert.throws(()=>normalizeWorldState(changed));
    }
});
