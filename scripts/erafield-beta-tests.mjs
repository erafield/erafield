// Release regressions stay explicit. Retain the broader historical suite in npm test.
import {spawnSync} from "node:child_process";
import {existsSync,readdirSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
const core=[
 "src/noGradients.test.js","src/runtime/i18nCatalog.test.js",
 "src/runtime/native/fileSave.test.js","src/Editor/playerCountryAfterSave.test.js",
 "src/runtime/turnCommit.test.js","src/runtime/gameState.turnCommitSwitch.test.js",
 "src/runtime/legacyEconomyMigration.test.js","src/Game/AI/turnOrdering.test.js",
 "src/Game/AI/orderOutcomes.test.js","src/Game/GameUI/overdueOrders.test.js",
 "src/Game/AI/playerTurnFailures.test.js","src/Game/AI/heldTurnReplay.test.js",
 "src/Game/Map/unitsController.turnLock.test.js","src/Game/GameUI/libraryLandingUx.test.js"
];
// Source-only runners do not have licensed, untracked geography. Run these
// integration contracts separately on the provisioned packaging checkout.
const provisioned=["erafieldModernDay2016Seed.test.js","erafieldPayloadStage.test.js"];
const files=new Set([...core,
 "electron/erafieldConnectedAdmission.test.mjs","electron/erafieldCommunityShutdown.test.mjs",
 "electron/erafieldAccountOnlyNetworkAdmission.test.mjs","electron/erafieldAuthLaneCustody.test.mjs",
 "electron/erafieldAsyncRememberedSessionVault.test.mjs","electron/erafieldOrdinaryWorkshopBoundaries.test.mjs",
 "electron/erafieldNativeContentBridge.test.mjs","electron/erafieldNativeSavedCollection.test.mjs"
]);
for(const dir of ["server","src/runtime","src/Game/GameUI"]){
 for(const f of readdirSync(path.join(root,dir)).sort()){
  if(!provisioned.includes(f)&&/^erafield.*\.test\.js$/.test(f))files.add(dir+"/"+f);
 }
}
// Keep the release budget independent of the size of a PR. Each file runs
// once, even if a changed source file also selects a release regression.
const additional = new Set();
if(process.argv[2]){
 const base=process.argv[2];
 if(!/^[a-f0-9]{40}$/.test(base))throw Error("Invalid PR base");
 const diff=spawnSync("git",["diff","--name-only","--diff-filter=ACMR","-z",base,"HEAD","--","server","src","electron"],{cwd:root,encoding:"utf8"});
 if(diff.status!==0)throw Error("Cannot determine PR coverage");
 for(const file of diff.stdout.split("\0").filter(Boolean)){
  const target=file.startsWith("electron/")?file.replace(/(?:\.test)?\.[cm]?js$/,".test.mjs"):file.replace(/(?:\.test)?\.[cm]?[jt]sx?$/,".test.js");
  if(!files.has(target)&&!provisioned.some(name=>target==="server/"+name)&&/\.test\.m?js$/.test(target)&&existsSync(path.join(root,target)))additional.add(target);
 }
}
function runSuite(label, selected) {
 const start=Date.now();
 const result=spawnSync(process.execPath,["--test","--test-concurrency=4","--test-reporter=tap",...selected],{cwd:root,encoding:"utf8",maxBuffer:32*1024*1024});
 process.stdout.write(result.stdout||"");
 process.stderr.write(result.stderr||"");
 const count=Number(result.stdout?.match(/^# tests (\d+)$/m)?.[1]);
 console.log(label+":",selected.size,"files,",count,"tests,",Math.round((Date.now()-start)/1000),"seconds");
 if(result.error)throw result.error;
 if(result.status!==0||!count)process.exitCode=1;
 if(count>1000){
  console.error(label+" exceeded 1,000 tests. Consolidate cases before adding more.");
  process.exitCode=1;
 }
}
runSuite("Beta checks",files);
if(additional.size)runSuite("Additional PR checks",additional);
