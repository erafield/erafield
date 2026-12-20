/*! erafield | Campaign inbox. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {institutionNotices,messageIdentity,reconcileNotices,markNoticesRead,stackNotice} from "./campaignNotices.js";

const player="Humania";
const fixture=()=>({institutions:{byId:{union:{
    id:"union",name:"Union",status:"active",kind:"security_alliance",
    members:[player,"Eastmark"].map(polity=>({polity,status:"member"})),
    agendaConsiderations:[{status:"queued",sourceEventId:"event1",focus:"Public safety",createdDate:"2026-01-01"}],
    proposals:{p:{id:"p",type:"resolution",title:"Joint statement",status:"voting",createdBy:"Eastmark",
        createdDate:"2026-01-01",sourceEventIds:["event1"],
        voting:{openedDate:"2026-01-02",eligibleVoters:[player,"Eastmark"],ballots:{},rule:{type:"simple-majority",quorum:.5}}}}
}}}});
const invite={institution:{id:"alliance",name:"Alliance"},case:{id:"a",polity:player,initiatedBy:"Eastmark",kind:"invitation",status:"pending",terms:"PRIVATE"}};
const rows=(world,cases=[],unseen)=>institutionNotices(world,player,cases,unseen).rows;
test("canonical open votes and agenda topics target stable IDs after reveal only",()=>{
    const world=fixture(),before=structuredClone(world);
    assert.deepEqual(rows(world,[],new Set(["event1"])),[]);
    assert.deepEqual(rows(world).map(r=>[r.section,r.issueRef]),[["council","proposal:p"],["agenda","event:event1"]]);
    assert.deepEqual(world,before);
    world.institutions.byId.union.proposals.p.voting.ballots.Humania={choice:"yes",polity:player};
    assert.deepEqual(rows(world).map(r=>r.kind),["agenda"]);
});
test("nonmembers, suspended members and dissolved councils never get private actions",()=>{
    const world=fixture(),union=world.institutions.byId.union;
    assert.equal(institutionNotices(world,"Otherland",[]).rows.length,0);
    union.members[0].status="suspended";assert.deepEqual(rows(world),[]);
    union.members[0].status="member";union.status="dissolved";assert.deepEqual(rows(world),[]);
});
test("only the recipient can see an invitation, without private terms or other cases",()=>{
    const world={institutions:{byId:{}}};
    const items=rows(world,[invite,{...invite,case:{...invite.case,polity:"Otherland"}}]);
    assert.equal(items.length,1);assert.equal(items[0].issueRef,"a");assert.equal(items[0].section,"members");
    assert(!JSON.stringify(items).includes("PRIVATE"));
    assert.deepEqual(rows(world,[{...invite,case:{...invite.case,status:"accepted"}}]),[]);
});
test("no replay at load, one announcement per new action, resolution removes it and read state is scoped",()=>{
    const before=rows(fixture()),after=rows(fixture(),[invite]);
    const baseline=reconcileNotices(before,null,"A",player);
    assert.equal(baseline.fresh.length,0);assert.equal(baseline.unread.length,2);
    const arrived=reconcileNotices(after,baseline.state,"A",player);
    assert.equal(arrived.fresh.length,1);assert.equal(arrived.fresh[0].kind,"invitation");
    const seen=markNoticesRead(arrived.state,baseline.unread);
    const again=reconcileNotices(after,seen,"A",player);
    assert.equal(again.fresh.length,0);assert.equal(again.unread.length,1);
    assert.deepEqual(reconcileNotices(before,seen,"A",player).unread,[]);
    for (const [save,actor] of [["B",player],["A","Eastmark"]]) {
        const next=reconcileNotices(after,seen,save,actor);
        assert.equal(next.unread.length,3);assert.equal(next.fresh.length,0);
        assert.deepEqual(markNoticesRead(next.state,arrived.unread),next.state);
    }
});
test("historical decisions stay quiet while newly closed votes open Decisions",()=>{
    const world=fixture(),previous=reconcileNotices(rows(world),null,"A",player);
    const p=world.institutions.byId.union.proposals.p;
    p.status="passed";p.voting.outcome={status:"passed",passed:true};
    const closed=rows(world);
    assert.equal(closed.find(r=>r.kind==="result")?.outcome,"passed");
    assert.equal(reconcileNotices(closed,null,"A",player).unread.some(r=>r.kind==="result"),false);
    assert.deepEqual(reconcileNotices(closed,previous.state,"A",player).fresh.map(r=>r.section),["decisions"]);
});
test("Council replies keep the speaker and emblem, accession chats stay in diplomacy",()=>{
    const badges=institutionNotices(fixture(),player,[]).badges;
    const chat={institutionId:"union",countries:[{name:"Eastmark",code:"EA"}]};
    const item=messageIdentity(chat,{speaker:"Eastmark"},badges);
    assert.equal(item.emblem.name,"Union");assert.equal(item.flag.code,"EA");
    assert.equal(messageIdentity({...chat,lifecycleInstitutionId:"union",lifecycleCaseIds:["a"]},{},badges).kind,"letter");
});
test("a burst updates the matching thread once without hiding unrelated notices",()=>{
    const first={id:1,chatId:"A"},other={id:2,chatId:"B"},latest={id:3,chatId:"A"};
    assert.deepEqual(stackNotice([first,other],latest),[other,latest]);
    assert.deepEqual(stackNotice([first,other],{id:"vote"}),[first,other,{id:"vote"}]);
});