/*! erafield (authored district returns) - AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { adjustElectionDistricts, computeSeats, electionDistrictsError, countDistrictRounds, estimateElectionDistricts, runoffSizeError } from "./electionDistricts.js";

const ids = ["a","b","c"];
const district = (id,a,b) => ({id,totalVotes:a+b,results:[{partyId:"a",votes:a},{partyId:"b",votes:b}]});
const districts = [district("North",55,45),district("South",35,65)];
const fptp = {system:"fptp",districtCount:2};

test("District control preserves every return and includes absent national parties with zero votes", () => {
  const snapshot = structuredClone(districts);
  const control = adjustElectionDistricts(districts,ids,new Map());
  assert.deepEqual(control.districts,districts);
  assert.deepEqual(control.results.map(row => row.votes),[90,110,0]);
  assert.equal(control.totalVotes,200);
  assert.deepEqual([...computeSeats(control.results,control,2,fptp).values()],[1,1,0]);
  const changed = adjustElectionDistricts(districts,ids,new Map([["b",2],["c",3]]));
  assert.deepEqual([...computeSeats(changed.results,changed,2,fptp).values()],[0,2,0]);
  assert.equal(changed.totalVotes,200);
  assert.equal(changed.results[2].votes,0);
  assert.deepEqual(districts,snapshot);
});

test("District evidence cannot introduce unknown parties, polls, duplicate identities or incomplete counts", () => {
  const [north,south] = districts;
  assert.equal(electionDistrictsError(districts,ids,2),"");
  for (const replacement of [
    null,north,{...south,id:" "},{...south,totalVotes:99},{...south,complete:false},
    {...south,results:[{partyId:"unknown",votes:100}]},{...south,results:[{partyId:"a",votes:100,polling:1}]},
    {...south,results:[{partyId:"a",votes:100},{partyId:"a",votes:0}]},
  ]) assert.ok(electionDistrictsError([north,replacement],ids,2));
  assert.ok(electionDistrictsError(districts,ids,1));
  assert.ok(electionDistrictsError(districts,ids,2001));
  for (const factors of [[["d",2]],[["a",NaN]],[["a",-1]],[["a",0],["b",0]]]) {
    assert.equal(adjustElectionDistricts(districts,ids,new Map(factors)),null);
  }
});

test("Fractional shifts cannot use party order to break an exact district tie", () => {
  const tied = [district("A",1,2),district("B",2,3)];
  const change = new Map([["a",2]]);
  assert.equal(adjustElectionDistricts(tied,ids,change),null);
  const scaled = adjustElectionDistricts(tied,ids,change,{unitsPerDistrict:10000});
  assert.equal(scaled.totalVotes,20000);
  assert.equal(computeSeats(scaled.results,scaled,2,fptp),null);
  assert.equal(computeSeats(scaled.results,scaled,3,fptp),null);
});

function tally(votes,transfers=[],final=true,allies=[]) {
  const returns = votes.map((counts,i)=>({
    id:"area-"+i,totalVotes:counts.reduce((s,n)=>s+n,0),results:counts.map((votes,j)=>({partyId:ids[j],votes})),
  }));
  const national = ids.map((partyId,i)=>({partyId,votes:votes.reduce((s,row)=>s+row[i],0)}));
  return countDistrictRounds(national,returns,votes.length,transfers,final,allies);
}
test("Each district needs a strict majority. Only eliminated voters can transfer and only to a finalist",()=>{
  const counts=[[51,34,15],[50,32,18],[42,38,20],[19,22,59]];
  const transfers=[{from:"c",to:"b",percent:50},{from:"a",to:"b",percent:100}];
  const initial=tally(counts,transfers,false);
  assert.equal(initial.runoffs,2);
  assert.deepEqual([...initial.awards.values()],[1,0,1]);
  const final=tally(counts,transfers);
  assert.deepEqual([...final.awards.values()],[2,1,1]);
  assert.equal(final.reversals,1);
  assert.deepEqual([...tally(counts).awards.values()],[3,0,1]);
  assert.equal(tally(counts,[...transfers,transfers[0]]),null);
  assert.equal(tally(counts,[{from:"c",to:"c",percent:25}]),null);
  assert.equal(tally(counts,[{from:"c",to:"x",percent:100}]),null);
  assert.equal(tally(counts,[{from:"c",to:"b",percent:101}]),null);
});
test("A tie across the cutoff or after transfers stays unresolved. Two tied leaders can both advance",()=>{
  assert.equal(tally([[40,30,30]]),null);
  assert.equal(tally([[45,35,20]],[{from:"c",to:"b",percent:50}]),null);
  assert.equal(tally([[40,40,20]]),null);
  const tie=tally([[40,40,20]],[{from:"c",to:"a",percent:5}]);
  assert.equal(tie.awards.get("a"),1);
  assert.equal(tie.reversals,0);
});
test("A sole public ally is eligible for a transfer. Explicit instructions take precedence",()=>{
  const bloc=[["a",false,""],["b",true,""],["c",true,""]];
  const family=[["a",false,""],["b",false,"same"],["c",false,"same"]];
  for(const links of [bloc,family]){
    assert.equal(tally([[41,39,20]],[],true,links).awards.get("b"),1);
    assert.equal(tally([[41,39,20]],[{from:"c",to:"a",percent:10}],true,links).awards.get("a"),1);
    const all=[["a",true,"same"],...links.slice(1)];
    assert.equal(tally([[41,39,20]],[],true,all).awards.get("a"),1);
  }
});
test("Estimated districts fit national shares, preserve explicit zeros and are stable under roster reordering",()=>{
  const weighted=[{id:"a",weight:42},{id:"b",weight:38},{id:"c",weight:20},{id:"d",weight:0}];
  const parties=weighted.map(({id},i)=>({id,seats:[32,60,8,0][i]}));
  const make=(v,p)=>estimateElectionDistricts(v,p,100,"test");
  const count=make(weighted,parties);
  assert.deepEqual(make([...weighted].reverse(),[...parties].reverse()),count);
  assert.equal(count.districts.length,100);
  assert.equal(count.results[3].votes,0);
  for(const [i,row] of count.results.entries())assert.ok(Math.abs(100*row.votes/count.totalVotes-weighted[i].weight)<0.001);
  assert.equal(estimateElectionDistricts(weighted,parties,1025,"test"),null);
  assert.ok(runoffSizeError(800,50));
  assert.ok(runoffSizeError(1,257));
  assert.equal(estimateElectionDistricts(weighted.map(x=>({...x,weight:0})),parties,100,"test"),null);
});
