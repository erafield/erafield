import test from "node:test";
import assert from "node:assert/strict";
import { collectInstitutionVotingAttention } from "./institutionVotingAttention.js";
import { listInstitutionDiplomacyViews } from "./institutionalDiplomacyView.js";

const proposal = (id, playerVote = null, status = "voting") => ({
  id, title: "Joint statement " + id, type: "declaration",
  status, createdBy: "Eastmark", createdDate: "2026-01-01",
  voting: {
    eligibleVoters: ["Humania", "Eastmark"],
    ballots: playerVote ? { Humania: { polity: "Humania", choice: playerVote } } : {},
    rule: { type: "simple-majority", quorum: 0.5 },
    openedDate: "2026-01-01",
  },
});
const institution = (id, members, ballots={p1:proposal("p1")}) => ({
  id, name: id, status: "active", kind: "security_alliance",
  members: members.map((polity) => ({polity,status:"member"})),
  charter: { votingRule: {type:"simple-majority",quorum:0.5} },
  proposals: ballots,
});
const fixture = () => ({ institutions: { byId: {
  a: institution("a",["Humania","Eastmark"]),
  b: institution("b",["Humania","Eastmark"]),
  outsider: institution("outsider",["Eastmark","Otherland"]),
}} });
const collect = (world,rows=listInstitutionDiplomacyViews(world,"Humania")) =>
  collectInstitutionVotingAttention({world,playerCountry:"Humania",memberRows:rows});

test("read-only desk resolves actual native ballots from count-only directory rows", () => {
  const world=fixture(),rows=listInstitutionDiplomacyViews(world,"Humania");
  assert.equal(rows.length,2);
  assert.ok(rows.every(row=>!Object.hasOwn(row,"openBallots")),
    "regression: current Beta directory rows contain counts, not full ballot arrays");
  assert.ok(rows.every(row=>row.playerPendingBallotCount===1));
  const notices=collect(world,rows);
  assert.deepEqual(notices.map(x=>[x.id,x.kind,x.destination]),[
    ["a:p1","open","agenda"],["b:p1","open","agenda"]]);
  assert.equal(new Set(notices.map(x=>x.id)).size,notices.length);
  assert.equal(notices.every(x=>x.deadlineDate===""),true);
  assert.deepEqual(collect(structuredClone(world)),notices,"no saved notification ledger or side effect");
});

test("vote, removal, suspension and unrelated outsider Council never produce stale action notices",()=>{
  const world=fixture();
  assert.equal(collect(world).length,2);
  world.institutions.byId.a.proposals.p1.voting.ballots.Humania={polity:"Humania",choice:"yes"};
  assert.deepEqual(collect(world).map(x=>x.id),["b:p1"]);
  delete world.institutions.byId.a.proposals.p1.voting.ballots.Humania;
  assert.equal(collect(world).length,2,"undo re-opens native eligibility");
  world.institutions.byId.b.members[0].status="suspended";
  assert.deepEqual(collect(world).map(x=>x.id),["a:p1"]);
  assert.equal(collectInstitutionVotingAttention({world,playerCountry:"",memberRows:[]}).length,0);
});

test("caller-provided fake row ballots cannot invent governance authority",()=>{
  const world=fixture();
  const fake={institution: {id:"outsider",name:"outsider"},member:{polity:"Humania",status:"member"},
    openBallots:[{id:"spoof",status:"voting",playerEligible:true,playerBallot:null}]};
  assert.deepEqual(collect(world,[fake]),[]);
  const realRow=listInstitutionDiplomacyViews(world,"Humania")[0];
  assert.deepEqual(collect(world,[realRow,realRow]).map(x=>x.id),["a:p1"]);
  const lost=structuredClone(world);
  delete lost.institutions.byId.a.proposals.p1;
  assert.deepEqual(collect(lost,[realRow]),[],"saved canonical motion removal takes priority over stale UI row");
});
