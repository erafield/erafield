/*! erafield | Force Manager formation condition regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readGroundCondition } from "./adminFormationDetails.js";
import { stampFormationCondition, stampUnitType } from "./fronts/battle.js";
import { createTroop } from "./fronts/troops.js";
import { markSupply } from "./fronts/supply.js";
import { absorbHomeFormations, runFronts } from "./fronts/engine.js";
import { frontInput, syntheticMap } from "./fronts/syntheticMap.js";
import { decodeLevels, decodeTroops } from "./fronts/codec.js";

const unit = {frontService:{condition:{training:80,readiness:50,supply:70,entrenchment:30,fatigue:12}}};

test("ordinary formations retain native defaults and malformed settings are discarded",()=>{
    assert.deepEqual(readGroundCondition({training:100,fatigue:0,readiness:100,supply:100,entrenchment:0}),{});
    assert.deepEqual(readGroundCondition({training:-1,fatigue:1.5,readiness:"10",supply:NaN,bad:50,entrenchment:200}),{});
    const troop=createTroop();
    stampFormationCondition(troop,{frontService:{kind:"home"}},true);
    assert.deepEqual(troop,createTroop());
});

test("formation combat quality combines with custom unit type, preserving fatigue and dig on thaw",()=>{
    const apply=entering=>{
        const troop=createTroop({dig:0.1});
        troop.fatigue=0.4;
        stampUnitType(troop,{attack:2,toughness:3,speed:1.6});
        stampFormationCondition(troop,unit,entering);
        return troop;
    };
    const fresh=apply(true),saved=apply(false);
    assert.equal(fresh.fatigue,0.12);
    assert.equal(fresh.dig,0.30);
    assert.equal(saved.fatigue,0.4);
    assert.equal(saved.dig,0.1);
    assert.ok(Math.abs(saved.punch-0.85)<1e-8);
    assert.ok(Math.abs(saved.guard-1.275)<1e-8);
    assert.equal(saved.legs,0.8);
    assert.equal(saved.typeAttack,fresh.punch);
    assert.equal(saved.typeToughness,fresh.guard);
    assert.equal(saved.typeSpeed,fresh.legs);
});

test("supply ceiling follows local shortages and resupply, including zero and pocket transitions",()=>{
    const ordinary=createTroop(),limited=createTroop(),cutOff=createTroop();
    stampFormationCondition(limited,unit,true);
    stampFormationCondition(cutOff,{frontService:{condition:{supply:0}}},true);
    const troops=[ordinary,limited,cutOff];
    const sample=level=>{
        markSupply({troops:[troops,[]],field:{cols:1,rows:1,holders:[0]},supply:[[level],[]]});
        return troops.map(t=>t.supply);
    };
    assert.deepEqual(sample(0.25),[0.25,0.25,0]);
    assert.deepEqual(sample(0.95),[0.95,0.7,0]);
    for(const t of troops)t.pocket=true;
    assert.deepEqual(sample(1),[1,0.7,0]);
    for(const t of troops)t.pocket=false;
    assert.deepEqual(sample(0.3),[0.3,0.3,0]);
});

test("home deployment takes the edited complement and initial condition to war and through save/load",()=>{
    const sheet=syntheticMap({layout:Array(6).fill("AAAABBBB"),legend:{A:"Aland",B:"Borduria"},
        west:20,north:53,step:1,stepLat:.5,cities:[{name:"Port",lng:23.6,lat:51.4,population:600000}],key:"edited"});
    const setup=extra=>frontInput(sheet,{days:0,players:["Aland"],peopleOf:()=>1000000,menEach:10000,
        mechanics:{marching:true,fatigue:true},landSeed:"edited",...extra});
    const formation={id:"guard",name:"Guard",ownerCode:"Aland",lng:23.8,lat:51.5,type:"infantry",strength:100,status:"idle",
        source:"admin",frontService:{kind:"home",personnel:2400,condition:unit.frontService.condition}};
    const home=absorbHomeFormations(setup({units:[formation],wars:[]}),"Aland");
    const start=runFronts(setup({units:[{...formation,committedTo:home.battlefields[0].name}],battlefields:home.battlefields,
        authored:[{name:"Border",war:true,sides:[["Aland"],["Borduria"]],troops:[2,2]}]}));
    const front=start.battlefields.find(b=>b.status==="active");
    const restored=runFronts(setup({units:[{...formation,committedTo:front.name}],battlefields:JSON.parse(JSON.stringify(start.battlefields))}));
    for (const field of [front,restored.battlefields.find(b=>b.status==="active")]){
        const entry=field.named.find(row=>row.unitId==="guard");
        assert.equal(entry.personnel,2400);
        const troop=decodeTroops(field.troops[entry.s])[entry.i];
        assert.ok(Math.abs(troop.dig-0.30)<0.08);
        assert.ok(Math.abs(decodeLevels(field.brief.carry.tired[entry.s])[entry.i]-0.12)<0.02);
    }
});
