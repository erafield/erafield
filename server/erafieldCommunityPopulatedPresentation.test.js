import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
test("catalogue-only Community renders populated spotlight, browse grid and honest empty states",async()=>{
 const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},cacheDir:"../populated-test-cache",server:{middlewareMode:true,hmr:false,watch:null},appType:"custom",esbuild:{jsx:"automatic"}});
 try {
  const {default:Discovery}=await server.ssrLoadModule("/src/Game/GameUI/ErafieldCommunityDiscovery.jsx");
  const rows=Array.from({length:5},(_,i)=>({scenarioId:"fixture-"+i,versionId:"v1",title:"Local QA scenario "+i,creatorUsername:"Fixture",categories:["historical"],ratingCount:0,averageRating:null,verifiedDownloadAccounts:null,presentation:{description:"Synthetic presentation fixture only."}}));
  const render=(workshop,featured,q="")=>{
   const state={workshop,featured,workshopQuery:{q,sort:"new",category:""},privateBlocked:false};
   return renderToStaticMarkup(React.createElement(Discovery,{state,controller:{getSnapshot:()=>state},shellHosted:true,catalogueOnly:true}));
  };
  rows[0].updatedAt="2026-12-17T15:00:00.000Z";
  rows[1].updatedAt="2026-02-31T12:00:00.000Z";
  rows[2].firstPublishedAt=rows[0].updatedAt;
  rows[0].verifiedDownloadAccounts=0;
  rows[1].verifiedDownloadAccounts=1;
  rows[2].verifiedDownloadAccounts=1234;
  const full=render(rows,rows.slice(0,3));
  assert.equal((full.match(/Last updated/g)||[]).length,8);
  assert.equal((full.match(/dateTime="2026-12-17T15:00:00.000Z"/gi)||[]).length,2);
  assert.equal((full.match(/>Unknown</g)||[]).length,6);
  assert.doesNotMatch(full,/File compatibility|Not checked|Check compatibility|verified downloaders/i);
  assert.deepEqual([...full.matchAll(/<span>Downloads<\/span> <strong>([\d,]+)<\/strong>/g)].map(m=>m[1]),["0","1","1,234","0","1","1,234"]);
  assert.match(full,/Recently updated/);
  assert.match(full,/Explore a different history/);
  assert.match(full,/ef-discovery-featured" data-count="3"/);
  assert.equal((full.match(/data-spotlight="true"/g)||[]).length,1);
  assert.equal((full.match(/class="ef-panel ef-discovery-card"/g)||[]).length,8);
  assert.match(full,/5 results shown/);
  assert.match(full,/aria-label="Featured worlds"/);
  assert.match(full,/placeholder="Search worlds\.\.\."/);
  assert.match(full,/Find a world, a creator or a new point in history\./);
  // User-authored titles stay verbatim even if they contain the old term.
  assert.match(full,/Local QA scenario/);
  // Static rendering has no public-origin cover store: unavailable is not confirmed absence.
  assert.equal((full.match(/data-cover-state="unavailable"/g)||[]).length,8);
  assert.doesNotMatch(full,/data-cover-state="absent"|data-artwork="true"/);
  assert.doesNotMatch(full,/No published worlds yet/);
  assert.doesNotMatch(render(rows,rows.slice(0,3),"fixture"),/aria-label="Featured worlds"/);
  assert.match(render([],[]),/No published worlds yet/);
  assert.match(render([],[],"missing"),/No matching worlds/);
 }finally{await server.close();}
});
