import test from "node:test";
import assert from "node:assert/strict";
import {campaignPreviewScope,campaignLoadingMetadata,sameCampaignPreviewScope,publishCampaignPreview,getCampaignPreview,subscribeCampaignPreview,campaignArtworkFit} from "./campaignLoadingPresentation.js";
import {announceGameOpening,openingGameId,openingPresentation,bindOpeningPresentation,finishOpeningPresentation,setReadinessGame,markPolitiesReady,politiesReady,politiesSettled,openingCanUseReadiness,acknowledgeOpeningPresentation,cancelOpeningPresentation,markMapIdle} from "./mapReadiness.js";

const library={activeGame:{id:"old",name:"Old save",country:"A",currentDate:"2016-01-03",round:3,scenarioId:"s"},runtimeScenario:{name:"Scenario"},token:"old-token"};
test("new save does not display previous campaign metadata or territorial preview",()=>{
 const opening={gameId:"s",at:1,presentation:{targetGameId:"",metadata:{gameName:"New save",countryName:"B"}}};
 assert.deepEqual(campaignLoadingMetadata({opening,library,entered:true}),{gameName:"New save",countryName:"B"});
 assert.equal(campaignPreviewScope(opening,library),null);
 opening.presentation.targetGameId="new";
 assert.equal(campaignPreviewScope(opening,library),null);
 const next={...library,activeGame:{id:"new",name:"New save",country:"B",currentDate:"1900-01-01",round:1},token:"new-token"};
 assert.equal(campaignLoadingMetadata({opening,library:next,entered:true,liveDate:"2016-01-03"}).date,"1900-01-01");
 assert.equal(campaignPreviewScope(opening,next).gameId,"new");
 assert.equal(campaignLoadingMetadata({opening,library:next,entered:true,liveRound:99}).round,1);
});
test("preview is fenced by opening, campaign, endpoint generation and player identity",()=>{
 const opening={gameId:"old",at:2};
 const scope=campaignPreviewScope(opening,library);
 assert.ok(scope);
 for(const change of [{gameId:"new"},{token:"another"},{country:"B"},{openingAt:3}])assert.equal(sameCampaignPreviewScope(scope,{...scope,...change}),false);
 assert.equal(sameCampaignPreviewScope(scope,scope),true);
 assert.equal(campaignLoadingMetadata({opening,library,entered:true,liveDate:"2016-02-01"}).date,"2016-02-01");
 assert.equal(campaignLoadingMetadata({opening,library,entered:true,liveRound:7}).round,7);
 let changes=0;const unsubscribe=subscribeCampaignPreview(()=>changes++);
 publishCampaignPreview(scope,{map:null});
 assert.equal(changes,1);assert.equal(getCampaignPreview().scope,scope);unsubscribe();
});
test("presentation target and completion cannot change readiness identity or revive a stale opening",t=>{
 const old=globalThis.window,oldEvent=globalThis.CustomEvent;
 const events=[];
 globalThis.window={dispatchEvent:e=>events.push(e)};
 globalThis.CustomEvent=class {constructor(type,options){this.type=type;this.detail=options.detail;}};
 t.after(()=>{globalThis.window=old;globalThis.CustomEvent=oldEvent;});
 setReadinessGame("old");markPolitiesReady("regions");
 const opening=announceGameOpening("scenario",{targetGameId:"",metadata:{gameName:"new"}});
 assert.equal(openingGameId(),"scenario");assert.equal(politiesReady(),true);
 bindOpeningPresentation(opening,"new");assert.equal(openingPresentation().presentation.targetGameId,"new");assert.equal(openingGameId(),"scenario");
 const next=announceGameOpening("newer");bindOpeningPresentation(opening,"wrong");finishOpeningPresentation(opening);
 assert.equal(openingPresentation(),next);finishOpeningPresentation(next);
 assert.equal(openingPresentation(),null);assert.equal(openingGameId(),"newer");assert.equal(politiesReady(),true);
 assert.equal(events.filter(e=>e.type==="oh:game-opening").length,2);
});

test("a second new campaign cannot consume the already settled previous game opening",async t=>{
 const old=globalThis.window,oldEvent=globalThis.CustomEvent;const events=[];
 globalThis.window={dispatchEvent:e=>events.push(e)};
 globalThis.CustomEvent=class {constructor(type,options){this.type=type;this.detail=options.detail;}};
 t.after(()=>{globalThis.window=old;globalThis.CustomEvent=oldEvent;});
 setReadinessGame("old");markPolitiesReady("old-regions");
 await new Promise(resolve=>setTimeout(resolve,170));markMapIdle();
 assert.equal(politiesSettled(),true);
 const next=announceGameOpening("scenario",{targetGameId:"",pending:true,metadata:{gameName:"Second save",countryName:"B"}});
 assert.equal(openingCanUseReadiness(),false);
 assert.equal(campaignLoadingMetadata({opening:openingPresentation(),library,entered:true}).gameName,"Second save");
 bindOpeningPresentation(next,"new");
 assert.equal(openingCanUseReadiness(),false);
 acknowledgeOpeningPresentation(next);
 assert.equal(openingCanUseReadiness(),false,"server response alone cannot settle old game");
 setReadinessGame("new");
 assert.equal(openingCanUseReadiness(),true);assert.equal(politiesSettled(),false);
 assert.equal(openingPresentation(),next);
 markPolitiesReady("new-regions");
 await new Promise(resolve=>setTimeout(resolve,170));markMapIdle();
 assert.equal(politiesSettled(),true);
 finishOpeningPresentation(next);assert.equal(openingPresentation(),null);
 assert.equal(events.filter(e=>e.type==="oh:game-opening").length,1);
});
test("same-game activation waits for acknowledgement, stale callbacks cannot retire new presentation",t=>{
 const old=globalThis.window,oldEvent=globalThis.CustomEvent;const events=[];
 globalThis.window={dispatchEvent:e=>events.push(e)};
 globalThis.CustomEvent=class {constructor(type,options){this.type=type;this.detail=options.detail;}};
 t.after(()=>{globalThis.window=old;globalThis.CustomEvent=oldEvent;});
 setReadinessGame("old");
 const first=announceGameOpening("old",{targetGameId:"old",pending:true,metadata:{}});
 assert.equal(openingCanUseReadiness(),false);
 const next=announceGameOpening("old",{targetGameId:"old",pending:true,metadata:{}});
 acknowledgeOpeningPresentation(first);cancelOpeningPresentation(first);finishOpeningPresentation(first);
 assert.equal(openingPresentation(),next);assert.equal(openingCanUseReadiness(),false);
 acknowledgeOpeningPresentation(next);assert.equal(openingCanUseReadiness(),true);
 const failed=announceGameOpening("missing",{targetGameId:"missing",pending:true,metadata:{}});
 cancelOpeningPresentation(failed);assert.equal(openingPresentation(),null);assert.equal(openingCanUseReadiness(),true);
 assert.equal(events.filter(e=>e.type==="oh:opening-presentation").length,2);
});

const fitFixture=(kind="local-cylindrical",bounds={west:-5,east:5,south:-4.8,north:4.8})=>({width:960,height:582,frame:{projection:{kind},projectedBounds:bounds,centerX:0,centerY:0,sx:32,sy:32}});
test("compact regional artwork fills a taller pane without distorting or clipping selected territory",()=>{
 const fit=campaignArtworkFit(fitFixture(),927,862);
 assert.equal(fit.fit,"cover");assert.equal(fit.height,862);
 assert.ok(fit.width>927);assert.ok(Math.abs(fit.width/fit.height-960/582)<1e-10);
 assert.ok((5*32+1)*fit.scale<=927*.44);
});
test("compact regional artwork fills a wider pane when the entire silhouette remains visible",()=>{
 const fit=campaignArtworkFit(fitFixture(),1300,650);assert.equal(fit.fit,"cover");
 assert.equal(fit.width,1300);assert.ok(fit.height>650);
 assert.ok(Math.abs(fit.width/fit.height-960/582)<1e-10);
});
test("extreme resize and off-center projected territory retain safe contain",()=>{
 const tall=campaignArtworkFit(fitFixture(),300,862);assert.equal(tall.fit,"contain");assert.equal(tall.width,300);
 const off=campaignArtworkFit(fitFixture("local-cylindrical",{west:-5,east:13,south:-4,north:4}),927,862);
 assert.equal(off.fit,"contain");
});
test("continental and global atlas projections always retain whole-silhouette fit",()=>{
 for(const kind of ["equidistant-conic","equal-earth"]){const fit=campaignArtworkFit(fitFixture(kind),927,862);assert.equal(fit.fit,"contain");assert.equal(fit.width,927);}
 assert.equal(campaignArtworkFit(fitFixture(),0,862),null);
 assert.equal(campaignArtworkFit(null,927,862),null);
});

test("capital artwork fills the pane with a uniform scale even after aspect changes",()=>{
 const map=fitFixture("capital-azimuthal",null),fit=campaignArtworkFit(map,2236,1440);
 assert.equal(fit.fit,"cover");assert.ok(fit.width>=2236&&fit.height>=1440);
 assert.ok(Math.abs(fit.width/fit.height-map.width/map.height)<1e-9);
});
