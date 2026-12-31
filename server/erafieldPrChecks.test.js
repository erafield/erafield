import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import yaml from "js-yaml";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import {groupPrTests,selectPrTests} from "../scripts/erafield-beta-tests.mjs";
import {checkWebCompile} from "../scripts/erafield-compile-web.mjs";

test("PRs to every branch test the merge on a read-only hosted runner",()=>{
  const pr=fs.readFileSync(new URL("../.github/workflows/erafield-beta-tests.yml",import.meta.url),"utf8");
  const workflow=yaml.load(pr);
  assert.deepEqual(workflow.on,{pull_request:null});
  assert.deepEqual(workflow.permissions,{contents:"read"});
  assert.deepEqual(workflow.concurrency,{group:"erafield-pr-${{ github.event.pull_request.number }}","cancel-in-progress":true});
  assert.deepEqual(Object.keys(workflow.jobs),["test"]);
  const job=workflow.jobs.test;
  assert.equal(job["runs-on"],"windows-latest");
  assert.doesNotMatch(pr,/self-hosted|secrets\.|write|pull_request_target|environment:|continue-on-error|upload-artifact/);
  const [checkout,node,rootInstall,serviceInstall,tests,desktop,web]=job.steps;
  assert.equal(job.steps.length,7);
  assert.match(checkout.uses,/^actions\/checkout@[a-f0-9]{40}$/);
  assert.deepEqual(checkout.with,{ref:"${{ github.sha }}","persist-credentials":false,"fetch-depth":2});
  assert.match(node.uses,/^actions\/setup-node@[a-f0-9]{40}$/);
  assert.equal(node.with["package-manager-cache"],false);
  assert.equal(rootInstall.run,"npm ci --no-audit --no-fund --ignore-scripts");
  assert.equal(serviceInstall.run,"npm ci --prefix community-services --no-audit --no-fund --ignore-scripts");
  assert.equal(tests.run,'npm run test:beta -- "$env:PR_BASE_SHA"');
  assert.equal(tests.env.PR_BASE_SHA,"${{ github.event.pull_request.base.sha }}");
  assert.equal(desktop.run,"node scripts/erafield-compile-desktop.mjs");
  assert.equal(web.run,"node scripts/erafield-compile-web.mjs");
  for(const step of [tests,desktop,web])assert.equal(step.if,undefined);
});

test("PR coverage always includes the browser and adds changed and companion tests once",()=>{
  const fixed=selectPrTests([]);
  assert(fixed.has("community-services/browser/release.test.mjs"));
  assert(fixed.has("src/Game/GameUI/browserSource.test.js"));
  for(const name of ["communityAdministrationUI","communityStaff","communityDiscordBot"])
    assert(fixed.has("tests/"+name+".test.mjs"));
  const extra=[
    "src/Editor/builtInFlags.test.js","server/agentConnection.test.js",
    "electron/erafieldAccountLayer.test.mjs","community-services/tests/accountSessionClient.test.mjs",
    "scripts/staging-desktop/gameAccount.test.mjs"
  ];
  const selected=selectPrTests([
    "src/Game/GameUI/BrowserSource.jsx","src/Editor/builtInFlags.jsx","src/Editor/builtInFlags.test.js",
    "server/agentConnection.js",
    "electron/erafieldAccountLayer.mjs","community-services/client/accountSessionClient.mjs",
    "scripts/staging-desktop/gameAccount.test.mjs","community-services/browser/release.mjs",
    "server/erafieldRelease.test.js","src/runtime/turnCommit.js","server/erafieldModernDay2016Seed.test.js",
    "server/erafieldPayloadStage.test.js","src/gone.test.js"
  ]);
  assert.deepEqual(selected,new Set([...fixed,...extra]));
});

test("additional PR suites keep every selected path exactly once, including unfamiliar paths",()=>{
  const selected=new Set([...selectPrTests([]),
    "src/Game/AI/geminiCompatibleStats.test.js","src/Game/Map/units.test.js",
    "src/Editor/editor.test.js","src/runtime/fronts/front.test.js","src/runtime/naval/sea.test.js",
    "src/runtime/forces/recruit.test.js","src/runtime/warDiplomacy/offer.test.js",
    "src/runtime/gameState.test.js","src/multiplayer/host/projection.test.js",
    "electron/update.test.mjs","scripts/build.test.mjs","server/agentConnection.test.js",
    "new-area/future.test.mjs"
  ]);
  const suites=groupPrTests(selected);
  const all=Array.from(suites.values(),files=>[...files]).flat();
  assert.equal(all.length,selected.size);
  assert.deepEqual(new Set(all),selected);
  assert.equal(suites.size,5);
  assert.equal(suites.get("Forces and combat").size,4);
  assert(suites.get("AI and turns").has("src/Game/AI/geminiCompatibleStats.test.js"));
  assert(suites.get("Interface and map").has("src/Game/GameUI/browserSource.test.js"));
  assert(suites.get("Runtime and multiplayer").has("src/multiplayer/host/projection.test.js"));
  assert(suites.get("Services and tooling").has("new-area/future.test.mjs"));
  assert.equal(groupPrTests(new Set()).size,0);
});

test("a missing or invalid PR base cannot silently reduce coverage to beta only",()=>{
  const runner=fileURLToPath(new URL("../scripts/erafield-beta-tests.mjs",import.meta.url));
  for(const args of [[],["--all"]]){
    const result=spawnSync(process.execPath,[runner,...args],{
      env:{...process.env,GITHUB_EVENT_NAME:"pull_request"},encoding:"utf8"
    });
    assert.equal(result.status,1);
    assert.match(result.stderr,/Invalid PR base/);
  }
});

test("web compile rejects inconsistent update metadata and desktop output",t=>{
  const parent=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,"erafield-pr-web-test-"));
  t.after(()=>{
    assert.equal(path.dirname(dir),parent);
    assert.equal(fs.realpathSync.native(dir),dir);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const version={gameVersion:"1.0.0",channel:"stable"};
  const marker={...version,platform:"web",build:"1798000000000"};
  const write=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
  fs.mkdirSync(path.join(dir,"assets"));
  write("index.html",stampPrivateRendererHtml("<head></head>","web",version.gameVersion,version.channel));
  write("assets/erafield-build.json",JSON.stringify(marker));
  write("version.json",JSON.stringify({build:"1798000000001"}));
  assert.throws(()=>checkWebCompile(dir,version),/Mismatched web update marker/);
  write("version.json",JSON.stringify({build:marker.build}));
  checkWebCompile(dir,version);
  write("engine.html","desktop");
  assert.throws(()=>checkWebCompile(dir,version),/Unexpected desktop engine/);
});
