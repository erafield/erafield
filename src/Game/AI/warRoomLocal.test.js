/*! erafield | Local staff conversation and speaker scope. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { syntheticMap } from "../../runtime/fronts/syntheticMap.js";
import { battlefieldOn } from "../../runtime/fronts/testKit.js";
import { generalsOf, talkOf } from "../../runtime/fronts/command.js";
import { applyWarRoomOp } from "../../runtime/fronts/warRoomOps.js";
import { warRoomStanding, readWarRoomAnswer } from "./warRoomContext.js";
import { localStaffReply } from "./warRoomLocal.js";

const player = "Aland";
const field = (ally = false) => {
  const map = syntheticMap({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend: { A: player, B: "Borduria" },
    west: 20, north: 51, step: 1, stepLat: .65 });
  const troops = [48, 5].map((n,side) => Array.from({ length:n }, (_, i) =>
    ({ lng: side ? 23.1 : 22.9, lat: 49.2 + i * 1.6 / n, owner: !side && ally && i >= 16 ? 1 : 0 })));
  return battlefieldOn(map, { sides: [ally ? [player, "Dacia"] : [player], ["Borduria"]], troops });
};
const say = (record,message) => localStaffReply({ record, side:0, player, message });
const apply = (record,op) => {
  const result = applyWarRoomOp([record], { battlefield: record.name, ...op }, { player, date: record.asOf });
  assert.ifError(result.error);
  return result.record;
};

test("a local report is a dated two-way conversation that leaves orders alone", () => {
  const record=field();
  const said="How is 2nd Army doing?";
  const answer=say(record,said);
  assert.equal(answer.lines[0].who,1);
  assert.match(answer.lines[0].text,/16 formations/);
  const updated=apply(record,{op:"talk",said,...answer});
  const thread=talkOf(JSON.parse(JSON.stringify(updated)),0);
  assert.deepEqual(thread.map(l=>l.who),["",1]);
  assert.equal(thread[0].text,said);
  assert.ok(thread[1].at);
  assert.deepEqual(updated.orders,record.orders);
  assert.deepEqual(talkOf(updated,1),[]);
});

test("questions respect the current mode, unavailable reports and personal control", () => {
  const record=field();
  assert.match(say(record,"Who's in command?").lines[0].text,/manual/);
  const delegated=apply(record,{op:"delegate",mode:"generals"});
  assert.match(say(delegated,"command").lines[0].text,/Full AI/);
  const hybrid=apply(delegated,{op:"order",order:"hold",troops:[0]});
  assert.match(say(hybrid,"Who's in charge?").lines[0].text,/Hybrid.*1 of 48/);
  const unreported={...record,brief:{...record.brief,commands:[[],[]]}};
  assert.match(say(unreported,"Supply?").lines[0].text,/no supply report/);
  assert.match(say(hybrid,"99th Army?").lines[0].text,/outside/);
  assert.match(say(record,"Attack now").lines[0].text,/No order issued/);
  assert.deepEqual(say(record,"Advance").orders,[]);
});

test("neither model answers nor local reports may speak for an allied army", () => {
  const record=field(true);
  const standing=warRoomStanding({world:{battlefields:[record]},game:{country:player},battlefield:record.name});
  assert.equal(standing.side,0);
  assert.match(say(record,"Report on the front").lines[0].text,/16 formations/);
  const mine=generalsOf(record,0,{member:player}).map(g=>g.command);
  const ally=generalsOf(record,0).find(g=>!mine.includes(g.command));
  assert.ok(ally);
  const speaker="Army "+(ally.command+1);
  const answer=readWarRoomAnswer({lines:[{speaker,text:"Ready."}],orders:[{command:speaker,order:"hold"}]},standing);
  assert.deepEqual(answer.lines,[]);
  assert.deepEqual(answer.orders,[]);
  const named = apply(record, { op:"talk", said:"Report.", names:Array(8).fill("General Jansons"), armies:Array(8).fill("Coastal Army") });
  const theirCommand = generalsOf(named, 0).find(g=>g.command === ally.command);
  assert.equal(theirCommand.name, "");
  assert.equal(theirCommand.army, undefined);
  const other = warRoomStanding({world:{battlefields:[named]},game:{country:"Dacia"},battlefield:named.name});
  const theirs = readWarRoomAnswer({armies:["Hill Army"], generals:["General Ozols"]},other);
  assert.equal(theirs.armies[ally.command],"Hill Army");
  assert.equal(theirs.names[ally.command],"General Ozols");
  assert.ok(mine.every(i=>!theirs.armies[i] && !theirs.names[i]));
});

test("an offline player can address an army named during an earlier model session", () => {
  const named = apply(field(), { op:"talk", said:"Report.", armies:["Coastal Army", "River Army", "Hill Army"] });
  const answer = say(named, "Who commands the River Army? Who is in control?");
  assert.equal(answer.lines[0].who, 1);
  assert.deepEqual(answer.orders, []);
  assert.match(say(named, "Where are our armies?").lines[0].text, /Coastal Army|No army has reported/);
});
