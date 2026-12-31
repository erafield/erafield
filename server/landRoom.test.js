// Synthetic single-player owner. No game UI caller or network.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(),"e009-connected-"));
process.env.OH_DATA_DIR = dir;
const store = await import("../tools/e009/landTurnFixture.js");
const { roomOpening, landRoom } = await import("../tools/e009/landRoom.js");
const { current, sample, initialize, undo, read } = store;
initialize(roomOpening(sample));
after(()=>rmSync(dir,{recursive:true,force:true}));
const desk = landRoom(store);
function send(arm,action,requestId="request-" + arm.frame.revision){
  const {scope,viewToken}=arm;
  return {scope,viewToken,requestId,action:{revision:arm.frame.revision,...action}};
}

test("a reply belongs only to its original owner request, even with identical labels",()=>{
  const operator=landRoom(store,store.feed("talk"));
  const v=operator.arm();
  const stroke=[[20.75,51.98],[20.75,51.57],[20.75,51.02]];
  const apply=(arm,action)=>assert.equal(operator.submit(send(arm,action)).status,"applied");
  apply(v,{kind:"delegate",stroke,refs:span(v.frame,stroke),goal:[[21.62,51.92],[21.62,51.08]]});
  apply(operator.arm(),{kind:"continue"});
  try {
    for(const caller of ["direct","idle"]){
      const start=()=>pendingReading(store,caller,"reused",{delivered:true});
      const fresh=(p,opts={})=>ordinaryReading(store,caller,p.requestId,{delivered:true,...opts});
      const previous=start(), next=start();
      const old=reply(fresh(previous));
      assert.equal(next.review(fresh(next),old),null,"owner must reject the old packet");
      const x=fresh(next), packet=reply(x);
      assert.equal(next.review(x,packet)?.kind,"review-commitment");
      assert.equal(next.review(x,packet),null,"no second review from one request");
      assert.doesNotMatch(JSON.stringify(next.sections),new RegExp(next.requestId));
      for(const opts of [{observed:false},{collective:true},{delivered:false}]){
        const p=start(), packet=reply(fresh(p));
        assert.equal(p.review(fresh(p,opts),packet),null);
        assert.equal(p.review(fresh(p),packet),null,"a revoked dispatch stays closed");
      }
    }
    const p=pendingReading(store,"direct","reused",{delivered:true});
    const old=ordinaryReading(store,"direct",p.requestId,{delivered:true});
    const packet=reply(old);
    apply(operator.arm(),{kind:"continue"});
    undo(0);
    assert.equal(p.review(old,packet),null,"a cached fresh read cannot outlive Undo");
    assert.equal(current().world.landProof.exchange.replies.length,0);
  } finally {undo(1)}
});

test("a fresh pointer order outside the five recorded frames changes native state only once",()=>{
  const opening = desk.arm(), before=current();
  const event = send(opening,{kind:"direct",unit:"f2",destination:[20.075,51.925]});
  const result=desk.submit(event);
  assert.equal(result.status,"applied");
  assert.notDeepEqual(result.frame.units[1].at,opening.frame.units[1].at);
  const saved=current();
  assert.equal(desk.submit(event).status,"rejected");
  assert.deepEqual(current(),saved);
  undo(0);
  assert.deepEqual(current().world,before.world);
});
import { ordinaryReading,pendingReading } from "../tools/e009/landReading.js";
import { span } from "../tools/e009/landCommand.js";
import { reply } from "../src/runtime/warDiplomacy/handoverFixture.js";
test("no arbitrary delegation, foreign source, hidden order fields or stale window",()=>{
  const start=current();
  const old=desk.arm(), other=landRoom(store);
  other.arm();
  assert.equal(other.submit(send(old,{kind:"continue"})).status,"rejected");
  for (const action of [{kind:"replan"},{kind:"direct",unit:"f4",destination:[20.2,51.25]},
    {kind:"direct",unit:"f2",destination:[20.075,51.925],by:"general"},
    {kind:"delegate",stroke:[[20.4,51.9],[20.4,51.2]],refs:[],goal:[[21,51.9],[21,51.2]]}]){
    assert.equal(desk.submit(send(desk.arm(),action,action.kind+JSON.stringify(action).length)).status,"rejected");
  }
  assert.equal(desk.submit(send(old,{kind:"continue"})).status,"rejected");
  assert.deepEqual(current(),start);
});

test("capture, offer, takeover, ordinary recipients, return, skip and Undo use one journal",()=>{
  // Scheduled external letters are only supplied by the offline case owner.
  const owner=landRoom(store,store.feed("talk"));
  const act=(a)=>{
    const m=owner.arm(),result=owner.submit(send(m,a));
    assert.equal(result.status,"applied",JSON.stringify(a));
    return result.frame;
  };
  const border=(s,stroke,goal)=>({stroke,refs:span(s,stroke),goal});
  const first=owner.arm().frame;
  const opening=pendingReading(store,"direct","one");
  assert.match(opening.sections.decision.military,/Controller Soviet/);
  const a=act({kind:"delegate",...border(first,[[20.75,51.98],[20.75,51.57],[20.75,51.02]],[[21.62,51.92],[21.62,51.08]])});
  const letter=pendingReading(store,"direct","two");
  assert.match(letter.sections.decision.military,/Controller Baltic/);
  assert.equal(letter.sections.decision.correspondence[0].text,sample.message.text);
  assert.equal(letter.sections.decision.review,null);
  assert.equal(opening.stillCurrent(ordinaryReading(store,"direct",opening.requestId)),false);
  const b=act({kind:"take",unit:"f3",planId:a.plan.id,destination:[20.075,51.925]});
  owner.close();
  assert.equal(current().world.pendingOffer.id,"offer-a");
  for(const caller of ["direct","idle"]){
    const readFresh = (opts={})=>ordinaryReading(store,caller,pending.requestId,{delivered:true,...opts});
    const pending=pendingReading(store,caller,"three",{delivered:true});
    const d=pending.sections.decision;
    console.log(caller,JSON.stringify(d));
    assert.equal(d.review?.offerId,"offer-a");
    assert.equal(d.correspondence[0].text,sample.message.text);
    assert.doesNotMatch(JSON.stringify(pending.sections),/o17|General A|f3|takeover|advance-|halt-ordered|personal|receipt/);
    const x=readFresh(), packet=reply(x);
    packet.command.commandId="authorized-response";
    assert.equal(pending.review(x,packet)?.kind,"review-commitment");
    assert.equal(pending.review(readFresh({delivered:false}),packet),null);
    assert.equal(pending.review(readFresh({collective:true}),packet),null);
    assert.equal(pending.review(readFresh({observed:false}),packet),null);
    const collective=pendingReading(store,caller,"public",{collective:true,delivered:true}).sections.decision;
    assert.equal(collective.review,null);
    assert.deepEqual(collective.correspondence,[]);
    assert.match(collective.military,/Controller unknown/);
  }
  const offered=pendingReading(store,"idle","four",{delivered:true});
  const prior=ordinaryReading(store,"idle",offered.requestId,{delivered:true});
  const saved=current().world;
  assert.deepEqual(owner.arm().frame,b);
  const c=act({kind:"revise",planId:b.plan.id,...border(b,[[21.5,51.8],[21.5,51.46]],[[21.91,51.82],[21.91,51.43]])});
  assert.equal(c.units[2].authority,"player");
  const d=act({kind:"return",unit:"f3",planId:c.plan.id,redraw:border(c,[[21.1,51.4],[21.44,51.4]],[[21.72,51.34],[21.72,51.15]])});
  assert.equal(d.units[2].authority,"general");
  assert.equal(act({kind:"continue"}).units[2].authority,"general");
  assert.equal(offered.review(ordinaryReading(store,"idle",offered.requestId,{delivered:true}),reply(prior)),null);
  for(let i=0;i<3;i++)act({kind:"undo"});
  assert.deepEqual(current().world,saved);
  assert.equal(offered.review(ordinaryReading(store,"idle",offered.requestId,{delivered:true}),reply(prior)),null);
  assert.equal(read("snapshots").length,2);
  assert.equal(current().world.landProof.exchange.replies.length,0);
  // A grant for A cannot follow B merely because B now occupies the same slot.
  const newer=landRoom(store,store.feed("revision"));
  assert.equal(newer.submit(send(newer.arm(),{kind:"continue"})).status,"applied");
  assert.equal(current().world.pendingOffer.id,"offer-b");
  const afterReplacement=ordinaryReading(store,"idle",offered.requestId,{delivered:true});
  assert.equal(offered.review(afterReplacement,reply(prior)),null);
  assert.equal(pendingReading(store,"idle","new",{delivered:true}).sections.decision.review,null);
  undo(2);
});

test("end of exercise, invalid click and fresh Undo cannot silently reuse a draft",()=>{
  const base=current(), view=desk.arm();
  assert.equal(desk.submit(send(view,{kind:"direct",unit:"f3",destination:view.frame.units[2].at},"empty")).status,"rejected");
  assert.deepEqual(current(),base);
  const old=desk.arm();
  for(let i=0;i<7;i++){
    const step=desk.submit(send(desk.arm(),{kind:"continue"},"day-"+i));
    assert.equal(step.status,"applied");
  }
  const last=current();
  assert.equal(last.game.gameDate,sample.endExclusive);
  assert.equal(desk.submit(send(desk.arm(),{kind:"continue"},"too-late")).status,"rejected");
  assert.deepEqual(current(),last);
  assert.equal(desk.submit(send(desk.arm(),{kind:"undo"},"rewind")).status,"applied");
  assert.equal(desk.submit(send(old,{kind:"continue"},"stale")).status,"rejected");
});
