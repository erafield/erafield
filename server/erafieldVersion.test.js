import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
import {parseGameVersion,normalizeGameBuildIdentity,gameBuildDiagnostic} from "../src/runtime/erafieldVersion.js";
import {readGameVersion,inspectGameSource,createGameBuildIdentity} from "../scripts/erafield-version.mjs";
import {runtimePlan} from "../scripts/erafield-runtime-manifest.mjs";
const ROOT=fileURLToPath(new URL("../",import.meta.url));
const sha="a".repeat(40);
const read=p=>fs.readFileSync(path.join(ROOT,p),"utf8");
const geminiCredit="Google, Gemini and the Gemini logo are trademarks of Google LLC.";

test("legacy game versions preserve their original stage and channel",()=>{
  for(const [v,stage,channel] of [["0.1.0-alpha.0","development","beta"],["0.1.0-alpha.1","alpha","beta"],["0.1.0-beta.1","beta","beta"],["0.1.0-rc.1","rc","beta"],["0.1.0","stable","stable"],["1.2.3","stable","stable"]]){
    assert.deepEqual(parseGameVersion(v),{gameVersion:v,stage,channel});
  }
  for(const v of ["v0.1.0","0.1","01.0.0","0.1.0-alpha.01","0.1.0-beta.0","0.1.0-rc.0","0.1.0-dev","0.1.0+build","0.1.0\n",null]) assert.equal(parseGameVersion(v),null);
});

test("desktop and web share package version while platform and build remain separate",()=>{
  const fakeGit=(_root,...args)=>args[0]==="status"?"":args.includes("--show-toplevel")?ROOT:sha;
  const desktop=createGameBuildIdentity({root:ROOT,platform:"desktop",build:"123",runGit:fakeGit});
  const web=createGameBuildIdentity({root:ROOT,platform:"web",build:"124",runGit:fakeGit});
  const pkg=JSON.parse(read("package.json")),lock=JSON.parse(read("package-lock.json"));
  assert.equal(desktop.gameVersion,pkg.version);
  assert.equal(web.gameVersion,pkg.version);
  assert.equal(runtimePlan(pkg,lock).manifest.version,pkg.version);
  assert.equal(desktop.sourceCommit,sha);assert.equal(web.sourceCommit,sha);
  assert.notEqual(desktop.platform,web.platform);assert.notEqual(desktop.build,web.build);
  assert.deepEqual(JSON.parse(gameBuildDiagnostic({...desktop,secret:"never included"})),desktop);
});

test("drifted package lock, unsupported version and malformed compiler metadata fail closed",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ef-game-version-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pkg={name:"erafield",private:true,version:"0.1.0-alpha.0"};
  const lock={name:pkg.name,version:pkg.version,packages:{"":{name:pkg.name,version:pkg.version}}};
  const write=()=>{fs.writeFileSync(path.join(root,"package.json"),JSON.stringify(pkg));fs.writeFileSync(path.join(root,"package-lock.json"),JSON.stringify(lock));};
  write();assert.equal(readGameVersion(root).stage,"development");
  lock.version="0.1.1";write();assert.throws(()=>readGameVersion(root),/do not agree/);
  lock.version=pkg.version;lock.packages[""].version="0.1.1";write();assert.throws(()=>readGameVersion(root),/do not agree/);
  lock.packages[""].version=pkg.version;write();
  assert.throws(()=>createGameBuildIdentity({root,platform:"android",build:"1"}),/Invalid/);
  assert.equal(normalizeGameBuildIdentity(null),null);
  const x={schemaVersion:1,...parseGameVersion(pkg.version),platform:"web",build:"1",sourceState:"modified",sourceCommit:null,baseCommit:sha};
  assert.ok(normalizeGameBuildIdentity(x));
  for(const patch of [{stage:"stable"},{channel:"stable"},{sourceCommit:sha},{baseCommit:"oops"},{build:"secret"},{platform:"local"}])assert.equal(normalizeGameBuildIdentity({...x,...patch}),null);
});

test("dirty or unavailable Git source never claims an exact commit",()=>{
  const mock=(_r,...args)=>args[0]==="status"?" M package.json":args.includes("--show-toplevel")?ROOT:sha;
  assert.deepEqual(inspectGameSource(ROOT,mock),{sourceState:"modified",sourceCommit:null,baseCommit:sha});
  assert.deepEqual(inspectGameSource(ROOT,()=>{throw Error("git unavailable");}),{sourceState:"unknown",sourceCommit:null,baseCommit:null});
});

test("version stamp is in both menu layouts and the in-campaign menu; about exposes diagnostics",()=>{
  const library=read("src/Game/GameUI/libraryBar.jsx"),settings=read("src/Game/GameUI/settings.jsx"),about=read("src/Game/GameUI/ErafieldAbout.jsx");
  assert.match(library,/<ErafieldVersionStamp placement="rail"\/>/);
  assert.match(library,/<ErafieldVersionStamp placement="mobile"\/>/);
  assert.match(settings,/<ErafieldVersionStamp placement="game"\/>/);
  assert.match(about,/<ErafieldVersionDetails\/>/);
  assert.match(about,/Based on Open Historia by Nicholas Krol and contributors/);
  for(const file of ["README.md","public/brands/README.md"]) {
    assert.ok(read(file).includes(geminiCredit), file + " lacks the Gemini credit");
  }
});

test("compiled game version UI presents the same game version in desktop and web",async t=>{
  const {build,loadConfigFromFile}=await import("vite");
  const {pathToFileURL}=await import("node:url");
  const prev=process.env.VITE_ERAFIELD_PRIVATE_WEB;
  t.after(()=>{if(prev===undefined)delete process.env.VITE_ERAFIELD_PRIVATE_WEB;else process.env.VITE_ERAFIELD_PRIVATE_WEB=prev;});
  // Keep ../../src rooted in this worktree when node_modules is a junction.
  const dir=fs.mkdtempSync(path.join(ROOT,"server",".ef-version-ui-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const entry=path.join(dir,"fixture.jsx");
  fs.writeFileSync(entry,[
    'import React from "react";',
    'import {renderToStaticMarkup} from "react-dom/server";',
    'import {GAME_BUILD} from "../../src/runtime/erafieldVersion.js";',
    'import {ErafieldVersionStamp} from "../../src/Game/GameUI/ErafieldVersion.jsx";',
    'import ErafieldAbout from "../../src/Game/GameUI/ErafieldAbout.jsx";',
    'export const result={identity:GAME_BUILD,rail:renderToStaticMarkup(<ErafieldVersionStamp placement="rail"/>),mobile:renderToStaticMarkup(<ErafieldVersionStamp placement="mobile"/>),game:renderToStaticMarkup(<ErafieldVersionStamp placement="game"/>),about:renderToStaticMarkup(<ErafieldAbout/>)};',
  ].join("\n"));
  const v=readGameVersion(ROOT).gameVersion;
  for(const [mode,platform] of [["erafield-desktop","desktop"],["web","web"]]){
    process.env.VITE_ERAFIELD_PRIVATE_WEB="1";
    const loaded=await loadConfigFromFile({command:"build",mode},path.join(ROOT,"vite.config.ts"),ROOT,"silent");
    const result=await build({root:dir,configFile:false,mode,publicDir:false,logLevel:"silent",
      define:loaded.config.define,build:{ssr:entry,write:false,minify:false}});
    const chunks=result.output.filter(p=>p.type==="chunk");
    assert.equal(chunks.length,1);
    const target=path.join(dir,platform+".mjs");fs.writeFileSync(target,chunks[0].code);
    const {result:actual}=await import(pathToFileURL(target).href);
    assert.deepEqual(actual.identity,JSON.parse(loaded.config.define["import.meta.env.VITE_ERAFIELD_BUILD_IDENTITY"]));
    assert.equal(actual.identity.gameVersion,v);
    assert.equal(actual.identity.platform,platform);
    for(const placement of ["rail","mobile","game"]){
      assert.ok(actual[placement].includes("v"+v));
      assert.ok(actual[placement].includes('data-placement="'+placement+'"'));
      const stage=readGameVersion(ROOT).stage;
      assert.equal(actual.identity.stage,stage);
      const label={development:"Development build",alpha:"Alpha",beta:"Beta",rc:"Release candidate",stable:"Stable"}[stage];
      assert.ok(actual[placement].includes("<span>"+label+"</span>"));
    }
    assert.ok(actual.about.includes(v));
    assert.ok(actual.about.includes("Copy build information"));
    assert.ok(actual.about.includes(platform==="desktop"?"Desktop":"Web"));
    assert.ok(actual.about.includes(actual.identity.sourceState==="clean"?actual.identity.sourceCommit:actual.identity.sourceState==="modified"?"Uncommitted changes":"Unavailable"));
    assert.ok(actual.about.includes("Based on Open Historia"));
    assert.ok(actual.about.includes(geminiCredit), platform + " About panel lacks the Gemini credit");
  }
});

test("equal numeric versions are isolated by explicit package channel",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ef-channel-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const version="1.0.4", name="erafield";
  fs.writeFileSync(path.join(root,"package-lock.json"),JSON.stringify({name,version,packages:{"":{name,version}}}));
  const set=erafieldChannel=>fs.writeFileSync(path.join(root,"package.json"),JSON.stringify({name,private:true,version,erafieldChannel}));
  for(const channel of ["beta","stable"]){
    set(channel);
    assert.deepEqual(readGameVersion(root),{channel,stage:channel,gameVersion:version});
    const id=createGameBuildIdentity({root,platform:"desktop",build:"2",runGit:()=>""});
    assert.equal(id.channel,channel);
    assert.equal(normalizeGameBuildIdentity({...id,stage:channel==="beta"?"stable":"beta"}),null);
  }
  for(const bad of [undefined,"test",null]){set(bad);assert.throws(()=>readGameVersion(root));}
  assert.equal(parseGameVersion("0.1.0-beta.2","stable"),null);
});
