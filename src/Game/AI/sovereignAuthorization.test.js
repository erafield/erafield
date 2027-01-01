/*! erafield - generated sovereign decisions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { createOrderAuthority, screenGeneratedWorldEvents, screenPlayerRelationEvidence, screenSovereignLedgerUpdates } from "./nativeWorldIntegrity.js";
import { admitSovereignUpdates } from "./sovereignAdmission.js";
import { setHostingSharedGame } from "../../runtime/humanPolities.js";
import { proposeTreaty, answerTreaty } from "../../runtime/treatyOffers.js";

const home = "Republic of Latvia", east = "Republic of Estonia", south = "Republic of Lithuania";
const world = { polityOverrides: Object.fromEntries([home, east, south].map(name =>
  [name, { name, code: name, status: "active", aliases: [name.split(" ").at(-1)] }])) };
const game = { country: home, gameDate: "2014-04-23" };
const event = { id: "ev", date: "2014-04-22", kind: "diplomacy", title: "Talks", impacts: { actionIds: [] } };
const pact = { id: "pact", type: "military_cooperation", op: "start", parties: [home, east, south], eventIds: ["ev"] };
const order = { id: "sign", status: "planned", participants: [east, south] };
const ordered = { ...event, impacts: { actionIds: ["sign"] } };
const input = { world, game, events: [event], agreementUpdates: [pact] };
const decision = args => screenGeneratedWorldEvents({ ...input, ...args });
const ledger = args => screenSovereignLedgerUpdates({ ...input, ...args });

test("no contact, a rail inquiry, and messages to every signatory all leave a pact unsigned", () => {
  const thread = country => ({ countries: [country], messages: [
    { id: "contact", role: "user", speaker: home, text: "Discuss a nonbinding rail purchase." },
  ] });
  for (const chats of [[], [thread(east)], [thread(east), thread(south)]]) {
    const result = decision({ chats });
    assert.equal(result.events.length, 0);
    assert.equal(result.dropped[0].route, "PLAYER_AGENCY_AUTHORITY");
    const final = ledger({ chats });
    assert.deepEqual(final.agreementUpdates, []);
    assert.deepEqual(final.dropped[0].eventIds, [event.id]);
    assert.deepEqual(final.dropped[0].humans, [home]);
  }
});

test("a supplied agency cannot conceal a signatory or authorize an unrelated record", () => {
  const forged = { ...event, agency: { principal: east, principalKind: "polity", sovereignPolity: east,
    authority: "autonomous", authorityRef: "" } };
  assert.equal(decision({ events: [forged] }).events.length, 0);
  assert.equal(ledger({ events: [forged] }).agreementUpdates.length, 0);
  assert.equal(decision({ events: [forged], agreementUpdates: [], warUpdates: [
    { id: "war", op: "join-b", actors: [home], opponents: [east], eventIndexes: [0] },
  ] }).events.length, 0);
});

test("a surviving current order must belong to this seat and fit the parties", () => {
  for (const patch of [{ status: "done" }, { resolvedRound: 2 }, { ownerCode: east }, { kind: "chat" },
    { unitRevert: { unitId: "u" } }, { participants: [east] }, { participants: [], invitees: [south] }]) {
    const args = { events: [ordered], actions: [{ ...order, ...patch }] };
    assert.equal(decision(args).events.length, 0, JSON.stringify(patch));
    assert.equal(ledger(args).agreementUpdates.length, 0);
  }
  const options = { events: [ordered], actions: [{ ...order, participants: ["Lithuania", east] }] };
  assert.equal(decision(options).events[0].agency.authorityRef, order.id);
  assert.deepEqual(ledger(options).agreementUpdates, [pact]);
  assert.equal(ledger({ ...options, actions: [order, { ...order, ownerCode: east }] }).agreementUpdates.length, 0);
});

test("post-curation authority is keyed by surviving IDs, never obsolete positions", () => {
  for (const eventIds of [[], ["gone"]]) {
    const result = ledger({ actions: [order], events: [ordered],
      agreementUpdates: [{ ...pact, eventIds, eventIndexes: [0] }],
      warUpdates: [{ op: "start", id: "w", actors: [home], opponents: [east], eventIds, eventIndexes: [0] }],
    });
    assert.deepEqual(result.dropped.map(r => r.family), ["agreementUpdates", "warUpdates"]);
  }
  assert.equal(ledger({ actions: [order], events: [ordered, event] }).agreementUpdates.length, 0);
});

test("AI-only choices, attacks on people, existing obligations and domestic changes stand", () => {
  const incoming = { op: "start", actors: [east], opponents: [home], id: "w", eventIds: [event.id] };
  const ai = { ...pact, parties: [east, south] };
  const consequence = { ...event, concerns: [home], impacts: {
    politicalActorOps: [{ polityKey: home, op: "set-government" }],
  } };
  const args = { events: [consequence], agreementUpdates: [ai], warUpdates: [incoming] };
  assert.equal(decision(args).events.length, 1);
  assert.deepEqual(ledger(args).warUpdates, [incoming]);
  assert.deepEqual(ledger(args).agreementUpdates, [ai]);
  const existing = { ...world, agreements: [{ ...pact, terms: "Open transit" }] };
  const expire = { id: pact.id, op: "expire" };
  const foreignBreak = { id: pact.id, op: "break", parties: [east] };
  const updates = [expire, foreignBreak, { id: pact.id, op: "update", terms: "New tariff" },
    { id: pact.id, op: "break", parties: [home] }];
  assert.deepEqual(ledger({ world: existing, agreementUpdates: updates }).agreementUpdates, [expire, foreignBreak]);
});

test("a signed native offer already stands and does not authorize another treaty", () => {
  const players = [home, east];
  const pending = proposeTreaty(world, { from: home, to: east, type: "military_cooperation",
    title: "Cooperation", terms: "Exchange training", players, date: event.date, round: 1 });
  const result = answerTreaty(pending.world, { op: "sign", country: east, ref: pending.offer.id,
    players, date: event.date, round: 1 });
  assert.equal(result.agreement.status, "active");
  const before = structuredClone(result.world);
  assert.deepEqual(ledger({ world: result.world }).agreementUpdates, []);
  assert.deepEqual(result.world, before);
});

test("all human signatories must independently cite their own orders", () => {
  setHostingSharedGame(true);
  try {
    const args = { game: { ...game, humanCountries: [home, east] },
      actions: [order, { id: "second", ownerCode: east, status: "planned", participants: [home, south] }], events: [ordered] };
    assert.equal(ledger(args).agreementUpdates.length, 0);
    const both = { ...ordered, impacts: { actionIds: ["sign", "second"] } };
    assert.equal(ledger({ ...args, events: [both] }).agreementUpdates.length, 1);
    assert.equal(decision({ ...args, events: [both] }).events.length, 1);
  } finally { setHostingSharedGame(false); }
});

test("an embedded player-order or commitment cannot replace an actual impacts citation", () => {
  for (const authority of ["player-order", "player-commitment"]) {
    const claimed = { ...event, actors: [home], agency: { principal: home, principalKind: "polity",
      sovereignPolity: home, authority, authorityRef: order.id } };
    const args = { events: [claimed], actions: [order] };
    assert.equal(decision({ ...args, agreementUpdates: [] }).events.length, 0);
    assert.equal(decision(args).events.length, 0);
    assert.equal(ledger(args).agreementUpdates.length, 0);
  }
});

test("original player names, never a rewrite or a substring, scope the cited order", () => {
  const request = rawInput => ({ actions: [{id:"sign", rawInput, text:"Sign with Estonia and Lithuania"}],
    events: [ordered] });
  for (const words of ["End street crime", "Only Estonia", "Estonian and Lithuanian trade"]) {
    assert.equal(decision(request(words)).events.length, 0);
    assert.equal(ledger(request(words)).agreementUpdates.length, 0);
  }
  for (const words of ["Sign with Estonia & Lithuania.", "Republic of Estonia, Lithuania", ""]) {
    assert.equal(decision(request(words)).events.length, 1);
    assert.deepEqual(ledger(request(words)).agreementUpdates, [pact]);
  }
  const both = { ...world, polityOverrides: Object.fromEntries([home, east, south].map(name =>
    [name, { ...world.polityOverrides[name], aliases: [...world.polityOverrides[name].aliases, "Shared"] }])) };
  assert.equal(ledger({ ...request("Sign with Shared and Lithuania"), world: both }).agreementUpdates.length, 0);
  assert.equal(ledger({ ...request("Sign with Estonia and Lithuania"), world: both,
    actions: [{ ...order, participants: ["Shared", south] }] }).agreementUpdates.length, 0);
});

test("a confirmed domestic or coalition decision cannot double as an international order", () => {
  const record = { kind:"decision", status:"confirmed", polityKey:home, actionId:order.id };
  const args = { actions:[order], events:[ordered] };
  for (const extra of [
    { world:{...world,politicalRecords:[record]} },
    { events:[{ ...ordered,politicalOutcomes:[{...record,kind:"formation"}] }] },
    { events:[{...ordered, orderClaimEvidence:{polityKey:home,actionIds:[order.id]}}] },
    { events:[{...ordered, politicalProposals:JSON.stringify([{kind:"decision",polityKey:home, actionId:order.id}])}] },
  ]) {
    assert.equal(ledger({ ...args,...extra }).agreementUpdates.length,0);
    assert.ok(!decision({ ...args,...extra }).events.some(row => row.id === event.id));
  }
  // A distinct civil report is visible only to the whole-batch ledger
  // check. Keep that report and strip the unauthorized pact and article.
  const cabinet = { ...event, id:"cabinet", politicalOutcomes:[{ ...record,kind:"formation" }] };
  const proposal = { ...input, ...args, events:[ordered,cabinet] };
  const screened = decision(proposal);
  const { payload } = admitSovereignUpdates(proposal,{ ...proposal, events:screened.events });
  assert.deepEqual(payload.events.map(row => row.id),[cabinet.id]);
  assert.deepEqual(payload.agreementUpdates,[]);
  assert.equal(ledger({ ...args,world:{...world,politicalRecords:[{...record,actionId:"else"}]} }).agreementUpdates.length,1);
});

test("war entry by side is scoped to the standing opponent, including a same-batch start", () => {
  const join = {id:"war",op:"join-a",actors:[home],eventIds:[event.id]};
  const args = { agreementUpdates:[], warUpdates:[join], events:[ordered],
    world:{...world,wars:[{id:"war",status:"active",sideA:[south],sideB:[east]}]} };
  const against = name => [{...order,participants:[name]}];
  assert.deepEqual(ledger({...args,actions:against(east)}).warUpdates,[join]);
  assert.deepEqual(ledger({...args,actions:against(south)}).warUpdates,[]);
  assert.equal(decision({...args,actions:against(south)}).events.length,0);
  const start = {id:"war",op:"start",actors:[south],opponents:[east]};
  assert.deepEqual(ledger({...args,world,warUpdates:[start,join],actions:against(east)}).warUpdates,[start,join]);
  assert.deepEqual(ledger({...args,world,warUpdates:[start,join],actions:against(south)}).warUpdates,[start]);
});

test("front authority requires a seat's own current cited action and a matching target", () => {
  const authority = actions => createOrderAuthority({world,game,actions});
  const allow = authority([{...order,participants:[east]}]);
  assert.equal(allow(home,ordered,[east]),true);
  assert.equal(allow(home,ordered,[south]),false);
  assert.equal(allow(home,event,[east]),false);
  assert.equal(allow(home,ordered,[]),false);
  assert.equal(allow(home,ordered),false);
  assert.equal(allow(home,ordered,null),true);
  assert.equal(allow(home,event,null),false);
  assert.equal(authority([{...order,kind:"chat"}])(home,ordered,null),false);
  assert.equal(allow(east,ordered,[home]),false);
  for (const patch of [{ownerCode:east},{kind:"chat"},{unitRevert:{}},{status:"done"}])
    assert.equal(authority([{...order, ...patch}])(home,ordered,[east,south]),false);
});

const north = "Russian Federation";
const relationsWorld = { ...world, polityOverrides: { ...world.polityOverrides,
  [north]: { name:north, code:north, aliases:["Russia"], status:"active" } } };
const account = { ...event, id:"expel", kind:"player", source:"ai", playerRelated:true,
  concerns:[home,north], impacts:{} };
const initiative = { ...event, id:"offer", playerRelated:true, concerns:[east, home, south] };
const dip = { id:"rel", a:home, b:north, score:-15, status:"hostile", eventIds:["expel","offer"] };
const relations = args => screenPlayerRelationEvidence({world:relationsWorld,game,
  relationUpdates:[dip],events:[account,initiative],...args});

test("an unsupported player account plus a different Baltic offer cannot change relations with Russia", () => {
  const events = structuredClone([account,initiative]);
  const {relationUpdates,dropped} = relations({events});
  assert.deepEqual(relationUpdates,[]);
  assert.deepEqual(events,[account,initiative]);
  assert.deepEqual(dropped.map(r=>[r.family,r.id,r.eventIds]),[["relationUpdates","rel",["expel","offer"]]]);
  assert.ok(dropped[0].reason);
  const alleged = { ...account, agency:{principal:home,principalKind:"polity",sovereignPolity:home,
    authority:"player-order",authorityRef:"sign"} };
  const unrelated = { ...initiative,title:"Russia and Latvia",description:"Russia and Latvia" };
  assert.deepEqual(relations({events:[alleged,unrelated],actions:[order]}).relationUpdates,[]);
  assert.deepEqual(relations({events:[{ ...account,impacts:{actionIds:["sign"]} }],actions:[order]}).relationUpdates,[]);
});

test("real foreign initiatives, bilateral evidence, active processes and orders still affect relations", () => {
  const agency = {principal:north,principalKind:"polity",sovereignPolity:north,authority:"autonomous",authorityRef:""};
  const autonomous = { ...account,agency };
  const orderedEvent = { ...account,impacts:{actionIds:["sign"]} };
  const standing = { ...account,warId:"w",agency:{principal:"War",principalKind:"exogenous-process",
    sovereignPolity:"",authority:"canonical-process",authorityRef:"w"} };
  const active = { ...relationsWorld,wars:[{id:"w",status:"active",sideA:[north],sideB:[home]}] };
  for (const data of [
    {events:[autonomous]},
    {events:[account,{ ...initiative,actors:[north],concerns:[home] }]},
    {events:[account,{ ...initiative,concerns:["Russia","Latvia"] }]},
    {events:[orderedEvent],actions:[{ ...order,participants:[north] }]},
    {events:[standing],world:active},
    {events:[{ ...account,impacts:{regionTransfers:[{ fromCode:north,toCode:home }]}}]},
  ]) assert.deepEqual(relations(data).relationUpdates,[dip],JSON.stringify(data.events));
});

test("the relation filter leaves independent records and pressure intact, including in shared games", () => {
  const neutral = { ...dip,id:"neutral",eventIds:[] };
  const npc = { ...dip,id:"npc",a:east };
  const foreign = { ...dip,id:"foreign",eventIds:["offer"] };
  const pressure = { ...account, impacts:{politicalPressureSignals:[{polityKey:home}]} };
  assert.deepEqual(relations({ events:[pressure,initiative], relationUpdates:[dip,neutral,npc,foreign] }).relationUpdates,
    [neutral,npc,foreign]);
  assert.equal(pressure.impacts.politicalPressureSignals.length,1);
  setHostingSharedGame(true);
  try {
    const shared = { ...game,humanCountries:[home,east] };
    const reported = { ...account,concerns:[east,north],impacts:{actionIds:["sign"]} };
    const args = { game:shared, relationUpdates:[npc],events:[reported] };
    assert.deepEqual(relations({ ...args,actions:[{ ...order,participants:[north] }] }).relationUpdates,[]);
    assert.deepEqual(relations({ ...args,actions:[{ ...order,participants:[north],ownerCode:east }] }).relationUpdates,[npc]);
  } finally {setHostingSharedGame(false);}
});

test("disjoint citations cannot move a Baltic or third-party score, and the reported events remain", () => {
  const unrelated = { ...event, concerns:[north],kind:"politics",title:"Latvia and Estonia" };
  const ai = { ...event, id:"other", concerns:[home] };
  const events = [unrelated, ai];
  const rows = [
    { ...dip,id:"a",a:home,b:east,eventIds:[event.id] },
    { ...dip,id:"b",a:south,b:east,eventIds:[event.id] },
    { ...dip,id:"c",a:north,b:south,eventIds:[ai.id] },
    { ...dip,id:"d",a:south,b:east,eventIds:[event.id,ai.id] },
  ];
  const payload = { events,relationUpdates:rows };
  const {payload:result,dropped} = admitSovereignUpdates(payload,{events,world:relationsWorld,game,actions:[]});
  assert.deepEqual(result.relationUpdates,[]);
  assert.deepEqual(result.events,events);
  assert.deepEqual(dropped.map(r=>r.id),["a","b","c","d"]);
  assert.ok(dropped.every(r=>r.family==="relationUpdates" && /outside this pair/.test(r.reason)));
});

test("a declared actor, third-party shock or missing scope defeats a disjointness inference", () => {
  const row = { ...dip, a:east,b:south,eventIds:[event.id] };
  const data = { ...event,concerns:[home] };
  const agency = {principal:east,principalKind:"polity",sovereignPolity:east,authority:"autonomous",authorityRef:""};
  for(const patch of [
    {concerns:[]},{concerns:["Unresolved entity"]},{concerns:["Lithuania"]},{actors:["Estonia"]},
    {agency},{combatants:[north,south]},{impacts:{politicalPressureSignals:[{polityKey:south}]}},
    {impacts:{regionTransfers:[{fromCode:north,toCode:east}]}},{warId:"w"},
  ]) {
    const active = { ...relationsWorld,wars:[{id:"w",status:"active",sideA:[north],sideB:[east]}] };
    assert.deepEqual(relations({world:active,events:[{ ...data,...patch }],relationUpdates:[row]}).relationUpdates,
      [row],JSON.stringify(patch));
  }
  const both = { ...row,eventIds:[event.id,"also"] };
  assert.deepEqual(relations({events:[data,{ ...event,id:"also",concerns:[south] }],relationUpdates:[both]}).relationUpdates,[both]);
  const issued = { ...ordered,concerns:[south] };
  const matching = { ...dip,eventIds:[event.id] };
  assert.deepEqual(relations({events:[issued],actions:[{ ...order,participants:[north] }],relationUpdates:[matching]}).relationUpdates,[matching]);
});
