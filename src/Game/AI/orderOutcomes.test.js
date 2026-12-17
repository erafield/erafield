import test from "node:test";
import assert from "node:assert/strict";
import {normalizeActions, normalizeEvents} from "../../runtime/gameState.js";
import {settleActorActions} from "../../runtime/playerControlActions.js";
import {preparePoliticalClaimContext,politicalImpactCompletenessIssues} from "./politicalImpactCompleteness.js";
import {resetPoliticalOutcomeAnnotations} from "./timelineConsequenceCorrection.js";
import {settleOrders} from "./playerFocus.js";
import {annotateOrderClaim,orderDiagnostics} from "./orderOutcomes.js";

const country="Test Territory";
const orders=["budget","statute","other"].map(id=>({id,title:id,text:id,status:"planned",kind:"action"}));
const strategy={op:"set-strategy",polityKey:country,argsJson:JSON.stringify({patch:{goals:["Maintain civil administration"]}})};
function fixture({ops=[strategy],claims="government-formation,strategy",refused=false,authored=false}={}){
 const event={id:"e1",date:"1923-01-11",title:"Joint outcome",description:"A joint outcome.",source:"ai",
  agency:{schemaVersion:3,principal:country,principalKind:"polity",sovereignPolity:country,authority:"player-order",authorityRef:"budget",
   sovereignActors:[{polity:country,authority:"player-order",authorityRef:"budget"}]},
  impacts:{actionIds:["budget","statute"],politicalActorOps:ops}};
 const candidate={events:[event],politicalClaims:"1~"+country+"~"+claims};
 const context=preparePoliticalClaimContext(candidate);
 assert.equal(context.error,"");
 resetPoliticalOutcomeAnnotations([event],refused?new Set(["e1"]):null);
 const [issue]=politicalImpactCompletenessIssues(candidate,{claimContext:context});
 assert.ok(issue);
 annotateOrderClaim(event,issue,context,authored);
 event.politicalOutcomeIncomplete=true;
 return event;
}
test("a retained player event can answer the exact orders despite an unrelated advisory government tag",()=>{
 const event=fixture();
 const stored=normalizeEvents(JSON.parse(JSON.stringify([event])));
 assert.equal(stored[0].politicalOutcomeIncomplete,true);
 const next=settleActorActions(orders,stored,{country},{},{round:5});
 assert.deepEqual(next.map(a=>a.status),["resolved","resolved","planned"]);
 assert.equal(next[0].resolvedRound,5);
 assert.equal(next[2].overdue,true);
 assert.deepEqual(normalizeActions(next).filter(a=>a.status==="planned").map(a=>a.id),["other"]);
 assert.deepEqual(settleOrders(next,[],{round:6}),next);
 assert.deepEqual(stored[0].impacts.politicalActorOps,[strategy]);
 assert.equal(stored[0].impacts.politicalActorOps.some(op=>op.op==="set-government"),false);
});
test("real refusals, omitted writes, extra claims, scripted outcomes and stale evidence stay pending",()=>{
 const untrusted=fixture();resetPoliticalOutcomeAnnotations([untrusted],new Set(["e1"]));
 const wrongOwner=fixture();wrongOwner.agency.authorityRef="unknown";
 const missing=fixture();missing.impacts.politicalActorOps=[];
 const changed=fixture();changed.impacts.actionIds=["budget","other"];
 const events=[untrusted,wrongOwner,missing,fixture({refused:true}),fixture({authored:true}),fixture({ops:[]}),
   fixture({claims:"government,parties"}),fixture({claims:"government,election"}),fixture({claims:"parties"}),
   fixture({ops:[{...strategy,polityKey:"Other"}]})];
 for(const event of events)assert.ok(settleOrders(orders,[event]).every(a=>a.overdue),JSON.stringify(event));
 assert.equal(settleOrders(orders,[changed])[2].overdue,true);
 const fiscal=orders.map(a=>({...a,fiscalIntent:{}}));
 assert.ok(settleOrders(fiscal,[fixture()]).every(a=>a.overdue));
 const blocked={...fixture({refused:true}),id:"e2",impacts:{actionIds:["budget"]}};
 const result=settleOrders(orders,[fixture(),blocked]);
 assert.equal(result[0].overdue,true);
 assert.equal(result[1].status,"resolved");
 assert.equal(settleOrders(orders,[blocked,{impacts:{actionIds:["budget"]}}])[0].status,"resolved");
});

test("standard diagnostics count each pending order once without order text",()=>{
 const pending=orders.map(a=>({...a,overdue:true}));
 assert.deepEqual(orderDiagnostics(pending,[{politicalOutcomeIncomplete:true,impacts:{actionIds:["budget"]}}],
   [{actionIds:["budget","statute","unknown"]}]),{political:1,refused:1,uncited:1});
});
