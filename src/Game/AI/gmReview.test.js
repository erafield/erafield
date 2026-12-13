import test from "node:test";
import assert from "node:assert/strict";
import {captureGmReviewBasis,assertGmReviewBasis,gmRevisionDiff,gmTransactionSections,gmReceiptLinks,assertGmCommitBasis} from "./gmReview.js";
const game={country:"France",gameDate:"1912-01-01",round:1};
test("GM basis binds campaign, generation and actor clock",()=>{
 const basis=captureGmReviewBasis("a","/game?a",game);
 assert.doesNotThrow(()=>assertGmReviewBasis(basis,"a","/game?a",game));
 for(const [id,url,g] of [["b","/game?a",game],["a","/game?b",game],["a","/game?a",{...game,round:2}],["a","/game?a",{...game,country:"Germany"}],["a","/game?a",{...game,playerControl:{version:1,revision:1,formerCountries:["Germany"]}}]])assert.throws(()=>assertGmReviewBasis(basis,id,url,g));
 assert.throws(()=>captureGmReviewBasis("","/game",game));
});
test("revision diffs retain null, absence and escaped paths",()=>{
 const rows=gmRevisionDiff({events:[{title:"old","a/b~":null,removed:1}]},{events:[{title:"new","a/b~":0,added:null}]});
 assert.deepEqual(rows,[{path:"/events/0/title",change:"changed",before:"old",after:"new"},{path:"/events/0/a~1b~0",change:"changed",before:null,after:0},{path:"/events/0/removed",change:"removed",before:1,after:undefined},{path:"/events/0/added",change:"added",before:undefined,after:null}]);
});
test("inspector exposes every payload family and only actual receipt links",()=>{
 assert.deepEqual(gmTransactionSections({id:"x",mode:"direct",summary:"x",events:[1],newFamily:{x:1}}).map(x=>[x.key,x.count]),[["events",1],["newFamily",null]]);
 assert.deepEqual(gmReceiptLinks({eventIds:["e"],warIds:[],statCountries:["France"]}),[{key:"eventIds",values:["e"]},{key:"statCountries",values:["France"]}]);
});
test("canonical apply basis protects exact affected documents",()=>{
 const basis={world:{x:1},events:[],game,colors:{},chat:[],actions:[]};
 assert.doesNotThrow(()=>assertGmCommitBasis(basis,{...basis,actions:[1],chat:[1]}));
 for(const key of ["world","events","game","colors"])assert.throws(()=>assertGmCommitBasis(basis,{...basis,[key]:null}),/Canonical state changed/);
 assert.throws(()=>assertGmCommitBasis(basis,{...basis,chat:[1]},{touchesChats:true}),/Canonical state changed/);
});
