/*! erafield - World Designer and political dossier regression checks. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { transformSync } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { advancePoliticalAuthority } from "../../runtime/politicalDevelopments.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { politicalActorToEditorState, politicalDebugSnapshotFromWorld, politicalEditorStateFromWorld, applyPoliticalEditorStateToWorld } from "./countryEditorPolitical.js";
import { officeSlotLabels, officeCandidates, amendRule, newOfficeRule } from "./politicalAuthorityUI.js";
import { buildPoliticalDashboard, dossierAuthority, executiveOfficeNames, revealedDashboard } from "./politicalWorldDashboard.js";

const key = "Highlands", date = "1280-03-01";
const fresh = () => normalizeWorldState({
  customRegions:true, ownerCodes:[key], polityOverrides:{[key]:{code:key,name:key,status:"active"}},
  politicalActors:{byPolity:{[key]:{
    polityKey:key, politicalSystem:{type:"absolute_monarchy",representation:"court_factions"},
    government:{ headOfState:"Alex", headOfGovernment:"Alex", constitution:{legislature:"none", succession:"unknown"} },
    powerBlocs:[{id:"elders", name:"Council of elders", leader:{id:"speaker", name:"Mira"}}],
  }}},
});
const draftOf = world => politicalEditorStateFromWorld(world,key);
const apply = (world,draft) => applyPoliticalEditorStateToWorld(world,key,draft);
const rule = {
  id:"custom", slot:"headOfState", trigger:"incapacity", mode:"acting", from:"1250-01-01", until:"1290-01-01",
  priority:3, powers:["speech","diplomacy"], durationDays:14, electionDays:10, chain:[{slot:"headOfGovernment"},{personId:"child"}],
  source:"authored", minAge:16,
};
const additions = () => structuredClone({
  officeRules:[rule], officePeople:[{id:"child",name:"Rosa",birthDate:"1255-10-10"}],
  officePersonIds:{headOfState:"shared-monarch"},
  officeDefinitions:{headOfGovernment:{collective:true}},
  autonomyRules:{confidenceTrigger:"withdrawal",confidenceDays:0,loss:"caretaker",bargainingDays:2,independents:"abstain"},
});

test("office rules, verified identities and same-day votes survive apply, reload, legacy edits and explicit removal",()=>{
  const world = fresh();
  const draft = {...draftOf(world),...additions()};
  const original = structuredClone(draft);
  const actor = apply(world,draft);
  assert.deepEqual(draft,original);
  draft.officeRules[0].chain[0].slot = "changed";
  draft.officePeople[0].name = "changed";
  assert.deepEqual(actor.government.officeRules,[rule]);
  const restored = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const next = draftOf(restored);
  for (const [field,value] of Object.entries(additions())) assert.deepEqual(next[field],value);
  const legacy = {...next,governmentStatus:"In session"};
  for (const field of Object.keys(additions())) delete legacy[field];
  const saved = apply(restored,legacy);
  for (const [field,value] of Object.entries(additions())) assert.deepEqual(saved.government[field],value);
  assert.equal(saved.government.constitution.legislature,"none");
  const cleared = apply(restored,{...draftOf(restored),officeRules:[],officePeople:[],officePersonIds:null,officeDefinitions:null,autonomyRules:null});
  for (const field of Object.keys(additions())) assert.equal(Object.hasOwn(cleared.government,field),false);
  assert.equal(cleared.government.headOfState,"Alex");
});

test("an untouched legacy profile stays free of rule fields and names alone never link people",()=>{
  const world = fresh(), draft = draftOf(world);
  const slots = officeSlotLabels(draft);
  assert.match(slots.get("bloc:elders"),/Council of elders/);
  const ids = [...officeCandidates(draft,slots).people.entries()].filter(([,label])=>label.startsWith("Alex"));
  assert.equal(ids.length,2);
  assert.notEqual(ids[0][0],ids[1][0]);
  const saved = apply(world,{...draft,governmentStatus:"In session"});
  for (const field of Object.keys(additions())) assert.equal(Object.hasOwn(saved.government,field),false);
  assert.equal(Object.hasOwn(saved,"_officeReferences"),false);
});

test("invalid draft fields reject the whole transaction without clobbering the previous profile",()=>{
  const world = fresh();
  apply(world,{...draftOf(world),...additions()});
  const before = structuredClone(world);
  for (const patch of [
    {officeRules:[rule,rule]}, {officeRules:[{...rule,until:rule.from}]},
    {officeRules:[{...rule,trigger:"custom-script"}]}, {officeRules:[{...rule,script:"invalid"}]},
    {officeRules:[{...rule,slot:"bloc:elders",powers:["command"]}]}, {officeRules:[{...rule,slot:""}]}, {officeRules:[{...rule,chain:[{slot:"headOfState"}]}]},
    {officeDefinitions:{headOfGovernment:{powers:["unknown"]}}}, {officePersonIds:{headOfState:"  "}}, {officePeople:[{id:"id",name:"X",birthDate:"1200-02-31"}]},
    {officePeople:[{id:"one",name:"A"},{id:"one",name:"B"}]}, {autonomyRules:{confidenceDays:-1}},
  ]) {
    assert.throws(()=>apply(world,{...draftOf(world),governmentStatus:"Rejected",...patch}));
    assert.deepEqual(world,before);
  }
});

test("World Designer alone saves dated facts, with stable IDs and no in-game draft or debug preview",()=>{
  const world = fresh();
  const draft = {...politicalActorToEditorState(world.politicalActors.byPolity[key]),...additions()};
  const death = {id:"death",kind:"death",date:"1280-03-10",personId:"child"};
  const abdication = {id:"leave",kind:"abdication",date:"1280-03-11",personId:"shared-monarch",slot:"headOfState"};
  const before = structuredClone(world);
  for (const bad of [{...death,slot:"headOfState"},{...death,date:"wrong"},{...death,personId:"unknown"},
    {...abdication,slot:""},{...abdication,script:"invalid"}]) {
    assert.throws(()=>apply(world,{...draft,officeSchedule:[bad]}));
    assert.deepEqual(world,before);
  }
  assert.throws(()=>apply(world,{...draft,officeSchedule:[death,{...death,id:"extra"}]}));
  const officeSchedule = [death,abdication];
  apply(world,{...draft,officeSchedule});
  const restored = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.deepEqual(politicalActorToEditorState(restored.politicalActors.byPolity[key]).officeSchedule,officeSchedule);
  const restoredDraft = politicalActorToEditorState(restored.politicalActors.byPolity[key]);
  assert.throws(()=>apply(restored,{...restoredDraft,officePeople:[]}),/known person/);
  assert.throws(()=>apply(restored,{...restoredDraft,officePersonIds:{headOfState:"different"}}),/known person/);
  assert.ok(!Object.hasOwn(draftOf(restored),"officeSchedule"));
  assert.ok(!Object.hasOwn(politicalDebugSnapshotFromWorld(restored,key).actor.government,"officeSchedule"));
  assert.doesNotMatch(JSON.stringify(buildPoliticalDashboard({world:restored,polityKey:key,date,viewerPolity:key})),/1280-03-10|1280-03-11/);
  assert.deepEqual(apply(restored,{...draftOf(restored),governmentStatus:"In session"}).government.officeSchedule,officeSchedule);
});

test("authored provisions feed native office changes and preserve parallel, limited and collective authority",()=>{
  const world = fresh();
  const draft = politicalActorToEditorState(world.politicalActors.byPolity[key]);
  Object.assign(draft,{
    officeDefinitions:{wardens:{collective:true,powers:["command"]}},
    officePeople:[{id:"one",name:"Nora"},{id:"two",name:"Jules",birthDate:"1250-01-01"}],
    officePersonIds:{headOfState:"regent",wardens:"one"},
    officeRules:[
      {...rule,trigger:"detention",mode:"acting",chain:[{personId:"two"}]},
      {id:"warden",slot:"wardens",trigger:"death",mode:"vacant"},
    ],
    officeSchedule:[
      {id:"custody",kind:"detention",date:"1280-03-02",personId:"regent"},
      {id:"later",kind:"death",date:"1280-10-01",personId:"one"},
    ],
  });
  apply(world,draft);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const day = "1280-03-02";
  const result = advancePoliticalAuthority(loaded,[],{originDate:date,targetDate:day});
  const dossier = buildPoliticalDashboard({world:result,polityKey:key,date:day,viewerPolity:"Visitor"});
  const crown = dossier.offices.find(o=>o.slot==="headOfState");
  assert.equal(crown.status,"acting");
  assert.equal(crown.holders.find(h=>h.name==="Alex").suspended,true);
  assert.deepEqual(crown.holders.find(h=>h.name==="Jules").powers,["speech","diplomacy"]);
  assert.equal(dossier.obligations.find(o=>o.kind==="election").due,"1280-03-12");
  assert.ok(Object.values(result.politicalAuthority.offices).some(o=>o.slot==="wardens" && o.collective));
  assert.deepEqual(dossier.offices.find(o=>o.label==="wardens").holders[0].powers,["command"]);
  assert.doesNotMatch(JSON.stringify(dossier),/1280-10-01|future|regent|shared-monarch/);
  const reload = normalizeWorldState(JSON.parse(JSON.stringify(result)));
  assert.deepEqual(buildPoliticalDashboard({world:reload,polityKey:key,date:day,viewerPolity:"Visitor"}).offices,dossier.offices);
});

test("a new provision gets a unique identity and changing mode removes stale powers and fallback elections",()=>{
  assert.notEqual(newOfficeRule().id,newOfficeRule().id);
  const changed = amendRule(rule,{mode:"vacant",until:""});
  assert.equal(changed.id,rule.id);
  assert.equal(changed.source,"authored");
  for (const key of ["until","chain","powers","electionDays","durationDays","minAge"]) assert.ok(!Object.hasOwn(changed,key));
  assert.equal(rule.powers.length,2);
});

function snapshot() {
  return dossierAuthority({
    offices:[{slot:"headOfState", status:"acting", holders:[
      {capacity:"holder",name:"Alex",from:"1279-01-01",powers:[]},
      {capacity:"acting",name:"Rosa",territory:"South coast",from:date,until:"1280-03-15",powers:["diplomacy","speech"]},
      {capacity:"claimant",name:"Leon"}, {capacity:"control",name:"Council"},
      {capacity:"regent",name:"Secret regent",private:true}, {capacity:"holder",name:"Tomorrow",from:"1280-03-02"},
      {capacity:"holder",name:"Ended",until:date},
    ]}],
    obligations:[{kind:"election",slot:"headOfState",reason:"Elect the successor",due:"1280-03-11"},
      {kind:"review",reason:"Secret ballot",private:true}],
    history:[{status:"disputed",date,title:"Disputed mandate",description:"The council intervened.",id:"internal-id"},
      {status:"pending",date:"1280-04-04",title:"Tomorrow"}, {status:"confirmed",date,title:"Secret",classified:true}],
  },{},date);
}

test("the public projection separates legal, acting, practical and disputed power and excludes private or later developments",()=>{
  const view = snapshot();
  assert.deepEqual(view.offices[0].holders.map(row=>row.capacity),["holder","acting","claimant","control"]);
  assert.equal(view.obligations.length,1);
  assert.equal(view.obligations[0].due,"1280-03-11");
  assert.deepEqual(view.history,[{kind:"authority",status:"disputed",date,subject:"Disputed mandate",detail:"The council intervened."}]);
  assert.doesNotMatch(JSON.stringify(view),/Secret|Tomorrow|Ended|internal-id/);
  const legacy = {headOfState:"Former",headOfGovernment:"Premier",leader:"Former"};
  assert.deepEqual(executiveOfficeNames(legacy,view.offices),{headOfState:"Alex",headOfGovernment:"Premier",leader:""});
  assert.deepEqual(executiveOfficeNames(legacy,[{slot:"headOfState",status:"vacant",holders:[]}]),
    {headOfState:"",headOfGovernment:"Premier",leader:""});
  const old = buildPoliticalDashboard({world:fresh(),polityKey:key,date});
  assert.deepEqual(old.obligations,[]);
  assert.deepEqual(old.offices,[]);
});

test("the shared editor and actual Government panel render rules, names, limited powers and the outstanding deadline",async()=>{
  // Transform the actual JSX in memory. The closed flag picker is unrelated to these controls.
  const hooks = registerHooks({load(url,context,next) {
    if (url.endsWith(".css") || url.endsWith("/PolityFlagPicker.jsx"))
      return {format:"module",shortCircuit:true,source:"export default null;"};
    if (!url.endsWith(".jsx")) return next(url,context);
    return {format:"module",shortCircuit:true,source:transformSync(readFileSync(new URL(url),"utf8"),{loader:"jsx",format:"esm"}).code};
  }});
  try {
    const {default:Editor} = await import("./PoliticalRulesEditor.jsx");
    const {CurrentAuthority} = await import("./PoliticalWorldDashboard.jsx");
    const draft = {...politicalActorToEditorState(fresh().politicalActors.byPolity[key]),...additions()};
    const render = (component,props) => renderToStaticMarkup(React.createElement(component,props));
    const form = render(Editor,{draft,editing:true,edit:()=>{}});
    const ancient = render(Editor,{draft:{...draft,autonomyRules:null},editing:true,edit:()=>{}});
    assert.doesNotMatch(ancient,/After confidence is lost/);
    assert.match(form,/Shared person identifier/);
    assert.match(form,/Schedule a fact/);
    assert.match(form,/Order of succession/);
    assert.match(form,/Delegated powers/);
    assert.match(form,/After confidence is lost/);
    assert.match(form,/Rosa/);
    const summary = render(Editor,{draft,editing:false});
    assert.match(summary,/Incapacity/);
    assert.doesNotMatch(summary,/Add candidate/);
    const html = render(CurrentAuthority,{view:snapshot()});
    for (const phrase of ["Alex","Acting","Rosa","Diplomacy","Effective control","South coast","Claimant","Elect the successor","11 Mar 1280"])
      assert.ok(html.includes(phrase),phrase);
    assert.doesNotMatch(html,/Secret|Tomorrow|Ended|internal-id/);
  } finally { hooks.deregister(); }
});

test("saving an office rule on raw scenario data retains the cabinet and allows an explicit reshuffle",()=>{
  const actor = {
    polityKey:key, government:{headOfState:"Alex",headOfGovernment:"Mira",
      rulingPartyIds:["reform"], coalitionPartyIds:["liberals","alliance"]},
    parties:[
      {id:"reform",name:"Reform",role:"governing",seats:20},
      {id:"alliance",name:"Alliance",role:"coalition",seats:33},
      {id:"liberals",name:"Liberals",role:"coalition",seats:14},
      {id:"independent",name:"Independent",role:"opposition",seats:11},
    ],
  };
  const world = {politicalActors:{byPolity:{[key]:structuredClone(actor)}}};
  const draft = politicalActorToEditorState(actor);
  draft.officeRules = [{...rule,chain:[{slot:"headOfGovernment"}]}];
  const saved = apply(world,draft);
  assert.deepEqual(saved.government.rulingPartyIds,["reform"]);
  assert.deepEqual(saved.government.coalitionPartyIds,["liberals","alliance"]);
  assert.deepEqual(saved.parties.map(p=>p.role),["governing","coalition","coalition","opposition"]);
  assert.equal(actor.parties[0].ruling,undefined);
  const reshuffle = draftOf(world);
  reshuffle.parties[0].ruling = false;
  reshuffle.parties[1].coalition = false;
  reshuffle.parties[1].ruling = true;
  const changed = apply(world,reshuffle);
  assert.deepEqual(changed.government.rulingPartyIds,["alliance"]);
  assert.deepEqual(changed.government.coalitionPartyIds,["liberals"]);
  assert.deepEqual(changed.parties.map(p=>p.role),["opposition","governing","coalition","opposition"]);
});

test("explicit cabinet references outrank stale booleans and legacy labels stay editable",()=>{
  const actor = {polityKey:key,government:{rulingParty:"Alpha",coalitionPartyIds:[]},
    parties:[{id:"a",name:"Alpha"},{id:"b",name:"Beta",coalition:true,role:"coalition"}]};
  const world = {politicalActors:{byPolity:{[key]:structuredClone(actor)}}};
  const draft = politicalActorToEditorState(actor);
  assert.equal(draft.parties[0].ruling,true);
  assert.equal(draft.parties[1].coalition,false);
  draft.parties[0].ruling = false;
  assert.deepEqual(apply(world,draft).government.rulingPartyIds,[]);
});

test("raw legacy membership flags survive conversion to canonical cabinet IDs",()=>{
  const actor = {polityKey:key,government:{},
    parties:[{id:"a",name:"Alpha",ruling:true},{id:"b",name:"Beta",coalition:true}]};
  const world = {politicalActors:{byPolity:{[key]:structuredClone(actor)}}};
  const saved = apply(world,politicalActorToEditorState(actor));
  assert.deepEqual(saved.government.rulingPartyIds,["a"]);
  assert.deepEqual(saved.government.coalitionPartyIds,["b"]);
});

test("the Politics panel never reuses a complete or stale result during a partial reveal",()=>{
  const world = {label:"Final officeholder"}, partial = {label:"First transfer"};
  const hidden = '["second"]';
  const seen = {world:partial,game:{gameDate:date}};
  const projection = {world,date,hidden,seen};
  const read = overrides => revealedDashboard({...projection,...overrides},world,date,hidden);
  assert.deepEqual(read({}),{world:partial,date});
  const renamed = read({seen:{...seen,game:{...seen.game,country:"Earlier realm"}}});
  assert.equal(renamed.viewerPolity,"Earlier realm");
  assert.deepEqual(read({seen:{...seen,revealIncomplete:true,game:{gameDate:date,country:"Later realm"}}}),{});
  assert.deepEqual(read({world:{...world}}),{loading:true});
  assert.deepEqual(read({hidden:'["first","second"]'}),{loading:true});
  assert.deepEqual(read({date:"1280-03-02"}),{loading:true});
  assert.deepEqual(read({seen:{...seen,world,revealIncomplete:true}}),{});
  assert.deepEqual(read({seen:{world}}),{});
  assert.deepEqual(read({seen:null}),{});
});

test("a later profile cannot reveal a future party or its seats in the earlier dossier",()=>{
  const actor = {polityKey:key,politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    government:{rulingPartyIds:["new"],legislatureSeats:100,constitution:{legislature:"elected"}},
    parties:[{id:"new",name:"Future party",seats:80,role:"governing",date:"1280-03-02"},
      {id:"old",name:"Current party",seats:20,role:"opposition"}]};
  const world = {customRegions:true,ownerCodes:[key],polityOverrides:{[key]:{name:key,status:"active"}},
    politicalActors:{byPolity:{[key]:actor}},politicalSimulation:{lastProcessedDate:"1280-03-02"}};
  const profile = {polityKey:key,parties:actor.parties.map(({id,name,seats})=>({id,name,seats}))};
  for (const supplied of [undefined,profile]) {
    const view = buildPoliticalDashboard({world,polityKey:key,date,viewerPolity:"Visitor",profile:supplied});
    assert.deepEqual(view.parties.map(p=>p.name),["Current party"]);
    assert.notEqual(view.chamber?.governmentSeats,80);
  }
  const current = buildPoliticalDashboard({world,polityKey:key,date:"1280-03-02",viewerPolity:"Visitor"});
  assert.equal(current.parties.length,2);
  assert.equal(current.chamber.governmentSeats,80);
});

test("private records and future branches cannot reappear through domestic indicators or seat comparison",()=>{
  const actor = {polityKey:key,government:{approval:87,stability:82,private:true,
    constitution:{institutions:["Hidden ministry"],heir:{name:"Hidden heir"}}},
    parties:[{id:"public",name:"Public party",seats:35}]};
  const world={politicalActors:{byPolity:{[key]:actor}},politicalRecords:[
    {id:"a",polityKey:key,date,kind:"government",status:"confirmed",result:{headOfState:{name:"Hidden ruler",private:true}}},
    {id:"b",polityKey:key,date,kind:"decision",status:"confirmed",result:{name:"Later plan",date:"1280-03-02"}},
    {id:"c",polityKey:key,date,kind:"election",status:"confirmed",result:{kind:"legislative",scope:"national",
      outcome:"held",results:[{partyId:"public",seats:77,date:"1280-03-02"}]}},
  ]};
  const read=()=>buildPoliticalDashboard({world,polityKey:key,date,viewerPolity:key});
  const hidden=read();
  assert.equal(hidden.approval,null);
  assert.equal(hidden.stability,null);
  assert.equal(hidden.parties[0].lastSeats,undefined);
  assert.doesNotMatch(JSON.stringify(hidden),/Hidden|Later plan/);
  delete actor.government.private;
  actor.government.constitution.heir.date="1280-03-02";
  assert.equal(read().approval,87);
  assert.equal(read().constitution.heir,"");
  actor.government.constitution.private=true;
  assert.deepEqual(read().constitution.institutions,[]);
});

test("legacy authority records cannot disclose the names or decisions of protected groups",()=>{
  const roster = {
    parties:[{id:"old",name:"MASK private",private:true},{id:"open",name:"Public party"}],
    powerBlocs:[{id:"new",name:"MASK future",date:"1280-03-02"}],
  };
  const slots = ["party:old","bloc:new","party:missing","party:open"];
  const display = slot=>slot==="party:open"?"Known":"MASK "+slot;
  const legacy = {
    offices:slots.map(slot=>({slot,status:"confirmed",holders:[{capacity:"holder",name:display(slot)}]})),
    obligations:slots.map(slot=>({slot,kind:"review",reason:display(slot)})),
    history:slots.map(slot=>({slot,date,status:"pending",title:display(slot)})),
  };
  const view=dossierAuthority(legacy,roster,date);
  assert.doesNotMatch(JSON.stringify(view),/MASK/);
  assert.deepEqual(view.offices.map(row=>row.holders[0].name),["Known"]);
  assert.deepEqual(view.obligations.map(row=>row.detail),["Known"]);
  assert.deepEqual(view.history.map(row=>row.subject),["Known"]);
  assert.equal(dossierAuthority(legacy,roster,"1280-03-02").offices.length,2);
});
