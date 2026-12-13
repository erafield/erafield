import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {statsPublicationScope,sameStatsPublicationScope} from "./statsPublicationScope.js";
import {getRuntimeAssetGeneration,setRuntimeAssetEndpoints} from "./assets.js";
test("Stats direct publication is bound to campaign, generation and actor, including ABA",()=>{
 const scope=statsPublicationScope("A","/game?v=1",{country:"Latvia"},1);assert.ok(sameStatsPublicationScope(scope,{...scope}));
 for(const next of [null,{...scope,gameId:"B"},{...scope,gameUrl:"/game?v=2"},{...scope,country:"France"},{...scope,revision:2},{...scope,generation:3}])assert.equal(sameStatsPublicationScope(scope,next),false);
 assert.equal(statsPublicationScope("A","/game?v=1",null,1),null);
});
test("Stats pane revokes selection synchronously and never caches an unbound late response",()=>{
 const s=fs.readFileSync(new URL("../Game/GameUI/stats.jsx",import.meta.url),"utf8");
 assert.match(s,/useLayoutEffect\(\(\)=>\{\s*const scope=\{gameKey:player.gameKey/);
 assert.match(s,/return \(\)=>\{selectionRef.current=null;statsLoadRef.current.sequence\+=1/);
 assert.match(s,/<StatsPaneBody key=\{JSON.stringify\(\[activeGameId,token,actorEpoch,actorCountry\]\)\}/);
 assert.match(s,/sameStatsPublicationScope\(event\?\.detail\?\.scope,liveScope\)/);
 assert.match(s,/const generated = await generateCountryStatSheet\([^\n]+\n\s*if\(!isCurrentSelection\(\)\|\|controller.signal.aborted\|\|statsLoadRef.current.sequence!==sequence\)return;/);
});

test("runtime generation cannot be reused when reopening the same URL",()=>{
 setRuntimeAssetEndpoints({token:"r9-a"});const first=getRuntimeAssetGeneration();setRuntimeAssetEndpoints({token:"r9-a"});assert.equal(getRuntimeAssetGeneration(),first);setRuntimeAssetEndpoints({token:"r9-b"});setRuntimeAssetEndpoints({token:"r9-a"});assert.equal(getRuntimeAssetGeneration(),first+2);setRuntimeAssetEndpoints({token:""});
});
