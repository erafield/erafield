import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {confirmInstitutionCommand} from "./institutionConsent.js";
test("institution consent is single-scope and cannot cross campaign, generation or workspace changes",async()=>{
 for(const mode of ["success","decline","unmount","institution","actor","date","campaign","generation","no-question"]){
  const scope={institution:{id:"A"},playerCountry:"Latvia",gameDate:"2026-01-01"};let live=scope,campaign={gameId:"one",gameUrl:"/game?v=1"},calls=0,resolve,asked=0;
  const answer=new Promise(r=>{resolve=r;});
  const pending=confirmInstitutionCommand({scope,readScope:()=>live,gameId:"one",gameUrl:"/game?v=1",readCampaign:()=>campaign,question:mode==="no-question"?"":"Withdraw?",confirm:()=>{asked++;return answer;},commit:()=>{calls++;return "committed";}});
  if(mode==="unmount")live=null;
  if(mode==="institution")live={...scope,institution:{id:"B"}};
  if(mode==="actor")live={...scope,playerCountry:"France"};
  if(mode==="date")live={...scope,gameDate:"2026-01-02"};
  if(mode==="campaign")campaign={...campaign,gameId:"two"};
  if(mode==="generation")campaign={...campaign,gameUrl:"/game?v=2"};
  resolve(mode!=="decline");
  const allowed=mode==="success"||mode==="no-question";assert.equal(await pending,allowed?"committed":null,mode);assert.equal(calls,allowed?1:0,mode);assert.equal(asked,mode==="no-question"?0:1,mode);
 }
});
test("actual workspace captures the original game before confirmation and invokes the native command only inside the guard",()=>{
 const s=fs.readFileSync(new URL("./InstitutionsWorkspace.jsx",import.meta.url),"utf8");
 assert.match(s,/const gameId=expectedGameId\(\),gameUrl=JSON_URLS\.game;/);
 assert.match(s,/confirmInstitutionCommand\(\{scope:consentScope,readScope:\(\)=>liveConsentScope\.current,gameId,gameUrl/);
 assert.match(s,/commit:\(\)=>\{\s*assertNoTurnRunning\(\);\s*return commitInstitutionLifecycleCommand\(\{playerCountry,date:gameDate,expectedGameId:gameId/);
 assert.match(s,/if\(pendingConsent\.current\|\|busy\|\|!consentScope\)return null;/);
});
