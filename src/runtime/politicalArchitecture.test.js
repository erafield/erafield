/*! erafield | Country art regressions. AGPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {chooseArchitecture,normalizeArtwork,styles,landmarks} from "./politicalArchitecture.js";
import {applyPoliticalEditorStateToWorld,politicalActorToEditorState} from "../Game/GameUI/countryEditorPolitical.js";
import {buildPublicPoliticalView,visiblePoliticalArtwork} from "./politicalKnowledge.js";

const pick=(code,date="2014-02-22",type,more={})=>chooseArchitecture({code,date,profile:{politicalSystem:{type}},...more}).id;
test("landmark selection follows actual dates, polity identity and seat changes",()=>{
  assert.equal(landmarks.length,10);
  assert.equal(new Set(landmarks.map(b=>b.id)).size,10);
  assert.equal(Object.keys(styles).length,17);
  for(const entry of landmarks){
    const alias=entry.aliases[0].toUpperCase();
    assert.equal(pick(alias),entry.id);
    assert.notEqual(pick(alias,(entry.from-1)+"-01-01"),entry.id);
    assert.notEqual(pick(alias,"unknown"),entry.id);
    assert.notEqual(pick(alias,"2014-02-22",null,{capital:"Other capital"}),entry.id);
    assert.equal(pick(alias,"1700-01-01",null,{override:{id:entry.id}}),entry.id);
  }
  assert.equal(pick("German Empire","1912-01-12"),"reichstag");
  assert.notEqual(pick("DEU","1988-10-12"),"reichstag");
  assert.equal(pick("Republic of Poland"),"sejm");
  assert.equal(pick("Ukraine","2014-02-22",null,{capital:"Київ"}),"rada");
  assert.notEqual(pick("New Ukraine"),"rada");
});
test("changes of government alter automatic architecture without overriding designers",()=>{
  assert.equal(pick("UKR",undefined,"military_regime"),"command");
  assert.equal(pick("Japan",undefined,"absolute_monarchy"),"court");
  assert.equal(pick("Japan",undefined,"constitutional_monarchy"),"diet");
  assert.equal(pick("Fiction",undefined,"revolutionary_government"),"provisional");
  assert.equal(pick("Fiction",undefined,"theocracy"),"sanctuary");
  assert.equal(pick("Fiction","0410-03-01"),"forum");
  assert.equal(pick("Fiction","1410-03-01"),"guildhall");
  assert.equal(pick("Fiction","2014-03-01"),"glass");
  assert.equal(pick("Fiction",undefined,"military_regime",{override:{id:"imperial"}}),"imperial");
});
const figure=(tag="path",attrs={d:"M1 0L3 7Z",fill:"#fff"})=>({id:"custom",drawing:{viewBox:"0 0 42 21",root:{tag,attrs,children:[]}}});
test("custom drawing restore permits bounded geometry only",()=>{
  assert.deepEqual(normalizeArtwork(figure()),figure());
  for(const input of [figure("image"),figure("script"),figure("foreignObject"),figure("g"),figure("use"),figure("path",{fill:"url(#id)"}),figure("rect",{onload:"run"}),figure("path",{d:"M"+ "1".repeat(16500)}),{id:"constructor"},{id:"custom",drawing:{viewBox:"0 0 0 0"}}])assert.equal(normalizeArtwork(input),null);
  const x=figure();x.drawing.root.children=Array(512).fill(figure().drawing.root);
  assert.equal(normalizeArtwork(x),null);
});
test("country designer round trips artwork, clears it and keeps it out of the public profile",()=>{
  const key="Island",world={politicalActors:{byPolity:{[key]:{polityKey:key,government:{form:"Republic"}}}}};
  for(const art of [{id:"diet"},figure(),null]){
    const draft=politicalActorToEditorState(world.politicalActors.byPolity[key]);
    const updated=applyPoliticalEditorStateToWorld(world,key,{...draft,politicalArtwork:art});
    assert.deepEqual(politicalActorToEditorState(updated).politicalArtwork,art);
    const copy=JSON.parse(JSON.stringify(world));
    assert.deepEqual(visiblePoliticalArtwork(copy,key),art);
    assert.equal(buildPublicPoliticalView(copy,key).politicalArtwork,undefined);
    copy.politicalActors.byPolity[key].secret=true;
    assert.equal(visiblePoliticalArtwork(copy,key),null);
  }
});
