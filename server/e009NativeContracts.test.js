// erafield E009: synthetic cross-contract verification. No storage or provider writes.
import test from "node:test";
import assert from "node:assert/strict";
import { nextCanonicalCommitRevision, preserveCanonicalCommitRevision } from "./canonicalCommitRevision.js";
import { CANONICAL_TURN_ASSETS, assertCanonicalTurnSourceIfMatch } from "./canonicalTurnSourceIfMatch.js";
import { runtimeAssetEtag } from "./runtimeAssetEtags.js";
import { archiveSourceTag, prepareTurnRestoreTransaction, restorePrefixProblem } from "./turnRestoreTransaction.js";
import { prepareSeatTransition } from "./seatTransition.js";
import { assertRuntimeGameIdentity } from "./runtimeGameIdentity.js";
import { assertCampaignRecoveryReady } from "./campaignRecoveryHold.js";
import { war, worldOf } from "../src/runtime/forces/testKit.js";
const tags = state => Object.fromEntries(CANONICAL_TURN_ASSETS.map(k=>[k,runtimeAssetEtag(state[k])]));
const canonical = (game, world={}) => ({game,world,events:[],actions:[],chat:[],colors:{}});
const game = {country:"Aland",round:3,gameDate:"1936-01-01",canonicalCommitRevision:4};
test("canonical revision refuses stale publication and ordinary writes cannot choose a new generation",()=>{
  assert.equal(nextCanonicalCommitRevision({},{}),1);
  assert.equal(nextCanonicalCommitRevision({baseRevision:4},game),5);
  assert.throws(()=>nextCanonicalCommitRevision({baseRevision:3},game),/stale/);
  assert.throws(()=>nextCanonicalCommitRevision({},game),/unversioned/);
  assert.equal(preserveCanonicalCommitRevision({canonicalCommitRevision:99,country:"Aland"},game).canonicalCommitRevision,4);
});
test("all six canonical documents are independently fenced",()=>{
  const state=canonical(game,{military:[]}), source=tags(state);
  assert.doesNotThrow(()=>assertCanonicalTurnSourceIfMatch(source,k=>state[k]));
  for(const key of CANONICAL_TURN_ASSETS){
    const changed={...state,[key]:null};
    assert.throws(()=>assertCanonicalTurnSourceIfMatch(source,k=>changed[k]),/changed since/);
  }
  assert.throws(()=>assertCanonicalTurnSourceIfMatch({world:source.world},k=>state[k]),/Invalid/);
});
test("campaign identity and recovery hold are fail-closed",()=>{
  assert.doesNotThrow(()=>assertRuntimeGameIdentity("e009","e009"));
  assert.throws(()=>assertRuntimeGameIdentity("e009","other"),/nothing was written/);
  assert.throws(()=>assertCampaignRecoveryReady({id:"e009",recoveryHold:true}),/needs recovery/);
});
test("archive transaction cannot bypass shared rounds, gaps, or stale selection",()=>{
  const first={id:"p1",round:2,shared:true,campaignId:"e009"};
  const second={id:"p2",round:1,campaignId:"e009"};
  assert.equal(restorePrefixProblem([first,second],{round:3,index:1,campaignId:"e009"}),"shared");
  assert.equal(restorePrefixProblem([{...first,shared:false,round:1},second],{round:3,index:1,campaignId:"e009"}),"missing");
});
test("N007 forecast is deterministic, leaves source unchanged, and can prepare an N006 guarded archive append",()=>{
  const w=worldOf({layout:["ABB"],legend:{A:"Aland",B:"Borduria"},wars:[war("Aland","Borduria")]});
  const division=w.stand("Aland",0,0);
  w.order({owner:"Aland",kind:"take",units:[division.id],regions:[w.id(0,1)]});
  const state=canonical(game,{forces:structuredClone(w.forces),wars:structuredClone(w.wars)});
  const original=JSON.stringify(state);
  const a=w.run(30), b=w.run(30);
  assert.deepEqual(a.forces,b.forces);
  assert.deepEqual(a.flips,b.flips);
  assert.equal(a.holder(0,1),"Aland");
  assert.equal(a.forces.clock,30);
  assert.deepEqual(w.forces,state.world.forces);
  const targetGame={...game,round:4,gameDate:"1936-01-31"};
  const source=tags(state), payload={expectedGameId:"e009",baseRevision:4,ifMatch:source,game:targetGame,
    restorePoint:{kind:"append",snapshot:{id:"before-4",campaignId:"e009",round:3,fromDate:game.gameDate,toDate:targetGame.gameDate,capturedAt:"1936-01-01T00:00:00Z",state}}};
  assertCanonicalTurnSourceIfMatch(source,k=>state[k]);
  assert.equal(nextCanonicalCommitRevision(payload,game),5);
  const plan=prepareTurnRestoreTransaction(payload,{gameId:"e009",currentGame:game,archive:[],readStored:k=>state[k]});
  assert.equal(plan.receipt.kind,"append");
  assert.equal(plan.archive[0].id,"before-4");
  assert.equal(JSON.stringify(state),original);
  // A concurrent military order invalidates that exact forecast's source.
  const newer={...state,world:{...state.world,forces:{...state.world.forces,clock:1}}};
  assert.throws(()=>assertCanonicalTurnSourceIfMatch(source,k=>newer[k]),/world document changed/);
  const current=canonical({...targetGame,canonicalCommitRevision:5},{...state.world,forces:a.forces});
  const read=k=>({...current,intercepts:{},flags:{},advisor:[]})[k];
  const undo={expectedGameId:"e009",baseRevision:5,ifMatch:tags(current),game,restorePoint:{
    kind:"undo",snapshotId:"before-4",index:0,ifMatch:archiveSourceTag(plan.archive)},
    auxiliary:Object.fromEntries(["intercepts","flags","advisor"].map(k=>[k,{ifMatch:runtimeAssetEtag(read(k))}]))};
  const restored=prepareTurnRestoreTransaction(undo,{gameId:"e009",currentGame:current.game,archive:plan.archive,readStored:read});
  assert.equal(restored.receipt.kind,"undo");
  assert.equal(restored.archive.length,0);
  assert.throws(()=>prepareTurnRestoreTransaction(undo,{gameId:"e009",currentGame:current.game,archive:[],readStored:read}),/archive document changed/);
});
test("seat bootstrap is separately fenced and refuses campaigns with a solo actor epoch",()=>{
  const state=canonical(game), current={...state,shared:undefined,advisor:[],intercepts:{}};
  const next={v:1,campaign:"e009",hostDevice:"device-1",started:false,round:0,seats:[{country:"Aland",name:"Host",status:"human",device:"device-1"}]};
  const payload={expectedGameId:"e009",baseRevision:4,ifMatch:tags(state),game:{...game,humanCountries:["Aland"]},seatTransition:{
    shared:{ifMatch:runtimeAssetEtag(undefined),value:next,mode:"bootstrap"},
    advisor:{ifMatch:runtimeAssetEtag([])},intercepts:{ifMatch:runtimeAssetEtag({})}
  }};
  const read=k=>current[k];
  assert.deepEqual(prepareSeatTransition(payload,{gameId:"e009",currentGame:game,readStored:read}),{shared:next});
  assert.throws(()=>prepareSeatTransition(payload,{gameId:"e009",currentGame:{...game,playerControl:{}},readStored:read}),/country-control history/);
  assert.throws(()=>prepareSeatTransition(payload,{gameId:"e009",currentGame:game,readStored:k=>k==="advisor"?[{late:true}]:read(k)}),/advisor document changed/);
});
