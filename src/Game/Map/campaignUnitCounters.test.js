/*! erafield | Ordinary units and access to a player's own campaign counters. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { campaignTarget, cycleUnitHit, dimensions, flagOffset, flagScale, opacity, installCampaignCounters } from "./campaignUnitCounters.js";
import { FLEET_SYMBOL } from "./fleetSymbol.js";

test("Campaign counters only navigate to current player fronts with a matching owner and side",()=>{
  const keys="1:active:First: coast\n0:standing:Guard";
  const ally={what:"formation",battlefield:"First: coast",side:1,owner:"H"};
  assert.equal(campaignTarget(ally,keys,"H"),"First: coast");
  for (const patch of [{side:0},{owner:"Other"},{context:true},{what:"battle"},{battlefield:"Missing"}])
    assert.equal(campaignTarget({...ally,...patch},keys,"H"),"");
  const home={what:"summary",battlefield:"Guard",owners:'["H"]'};
  assert.equal(campaignTarget(home,keys,"H"),"Guard");
  assert.equal(campaignTarget(home,keys,"Other"),"");
  assert.equal(campaignTarget(home,"0:closed:Guard","H"),"");
  assert.equal(campaignTarget({...home,owners:"bad json"},keys,"H"),"");
});

test("Repeat picks cycle through rendered ids and ignore world copies",()=>{
  const map={},hits=["a","b","a"].map(id=>({properties:{id}}));
  assert.deepEqual([1,2,3,4].map(()=>cycleUnitHit(map,hits)),["a","b","a","b"]);
  assert.equal(cycleUnitHit({},hits),"a");
  assert.equal(cycleUnitHit(map,[hits[1],hits[0]]),"b");
});

test("Separate unit symbols, including the custom icon, survive atlas loss, status and scheme changes",t=>{
  const atlas=new Map(), labels=[];
  const map={style:{},hasImage:id=>atlas.has(id),addImage:(id,img)=>atlas.set(id,img),updateImage:(id,img)=>atlas.set(id,img)};
  const ctx=new Proxy({getImageData:(x,y,w,h)=>({w,h}),fillText:s=>labels.push(s)}, {get:(o,k)=>o[k]??(()=>{})});
  const old=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document;});
  const list=["infantry","armor","artillery","garrison","air","naval","infantry","armor"].map((type,id)=>({type,id}));
  const sync=()=>installCampaignCounters(map,list,u=>u.id===6?{icon:"R"}:null,()=>"#f80");
  const icons=sync();
  assert.equal(icons.get(5),FLEET_SYMBOL);
  assert.equal(icons.get(1),icons.get(7));
  assert.equal(new Set(icons.values()).size,7);
  assert.equal(atlas.size,7);
  assert.deepEqual(labels,["R"]);
  list[0].status="moving"; list[1].strength=45;
  sync(); assert.equal(atlas.size,7);
  atlas.clear();sync();assert.equal(atlas.size,7);assert.deepEqual(labels,["R","R"]);
  const source=readFileSync(new URL("./Units.jsx",import.meta.url),"utf8");
  assert.match(source,/getUnits\(\)\.filter\(\(unit\) => !isAtTheFront\(unit\)\)/);
  assert.match(source,/id="units-fill"\s+type="symbol"/);
  assert.doesNotMatch(source,/type="circle"/);
});

test("Styles use supported zoom expressions, inset the flag and fade pending and covert units",()=>{
  assert.equal(dimensions()[0],"interpolate");
  assert.equal(dimensions(flagScale)[0],"interpolate");
  assert.equal(flagOffset[1][2],FLEET_SYMBOL);
  assert.match(JSON.stringify(opacity),/pending.+covert/);
});
