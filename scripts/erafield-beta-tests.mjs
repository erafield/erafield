// Release regressions stay explicit. Retain the broader historical suite in npm test.
import {execFileSync,spawnSync} from "node:child_process";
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
// Keep campaign creation, consent, deployments and turn persistence in every release run.
const warfare=[
 "src/Game/AI/frontApply.test.js","src/Game/AI/frontTurn.test.js",
 "src/Game/AI/frontTurnApply.test.js","src/Game/AI/warAndPeace.test.js",
 "src/runtime/startingArmies.test.js","src/runtime/nationalRoster.test.js",
 "src/runtime/formationIntake.test.js","src/runtime/serviceIntake.test.js",
 "src/runtime/unassignedForces.test.js","src/runtime/warSettings.test.js",
 "src/runtime/treatyOffers.test.js","src/runtime/defenceAgreements.test.js",
 "src/runtime/foreignForces.test.js","src/runtime/foreignVolunteerMobilization.test.js",
 "src/runtime/fronts/manpower.test.js","src/runtime/fronts/groundEquipment.test.js",
 "src/runtime/fronts/airBases.test.js","src/runtime/fronts/airCampaign.test.js",
 "src/runtime/fronts/airLocal.test.js","src/runtime/naval/fleetRegistry.test.js",
 "src/runtime/naval/maritimeTraffic.test.js","src/runtime/naval/seaControl.test.js",
 "src/runtime/warArchive.test.js","src/runtime/warRoomWrites.test.js",
];
const files=new Set([...core,...warfare,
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
export function selectPrTests(changed) {
 const additional=new Set([
  "src/Game/GameUI/browserSource.test.js",
  // These cross-cutting tests live outside the changed-file search roots.
  "tests/communityAdministrationUI.test.mjs","tests/communityStaff.test.mjs","tests/communityDiscordBot.test.mjs",
  "tests/badgeManagerUI.test.mjs"
 ]);
 for(const name of readdirSync(path.join(root,"community-services/browser")).sort()){
  if(name.endsWith(".test.mjs"))additional.add("community-services/browser/"+name);
 }
 // The Windows runner can resolve BrowserSource.jsx to browserSource.test.js.
 const key=name=>process.platform==="win32"?name.toLowerCase():name;
 const covered=new Set([...files,...additional,...provisioned.map(name=>"server/"+name)].map(key));
 for(const file of changed){
  if(!/\.[cm]?[jt]sx?$/.test(file))continue;
  const stem=file.replace(/(?:\.test)?\.[cm]?[jt]sx?$/,"");
  const targets=[stem+".test.js",stem+".test.mjs"];
  // The service API and client keep their matching tests in a shared directory.
  if(stem.startsWith("community-services/"))targets.push("community-services/tests/"+path.posix.basename(stem)+".test.mjs");
  for(const target of targets){
   if(covered.has(key(target))||!existsSync(path.join(root,target)))continue;
   covered.add(key(target));
   additional.add(target);
  }
 }
 return additional;
}

// Partition the already deduplicated selection. No directory is excluded and
// every non-empty suite uses the same test-count and failure checks as core.
export function groupPrTests(selected) {
 const groups=new Map();
 for(const file of selected){
  let suite;
  if(file.startsWith("src/Game/AI/"))suite="AI and turns";
  else if(file.startsWith("src/Game/")||file.startsWith("src/Editor/"))suite="Interface and map";
  else if(/^src\/runtime\/(forces|fronts|naval|warDiplomacy)\//.test(file))suite="Forces and combat";
  else if(file.startsWith("src/"))suite="Runtime and multiplayer";
  else suite="Services and tooling";
  if(!groups.has(suite))groups.set(suite,new Set());
  groups.get(suite).add(file);
 }
 return groups;
}

function changedFiles(base){
 if(!/^[a-f0-9]{40}$/.test(base))throw Error("Invalid PR base");
 // Treat renames as delete + add so surviving tests for the old path still run.
 const diff=spawnSync("git",["diff","--name-only","--no-renames","-z",base,"HEAD","--",
  "server","src","electron","community-services","scripts"],{cwd:root,encoding:"utf8"});
 if(diff.status!==0)throw Error("Cannot determine PR coverage");
 return diff.stdout.split("\0").filter(Boolean);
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
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const pr=process.argv[2]!==undefined||process.env.GITHUB_EVENT_NAME==="pull_request";
 const additional=pr?selectPrTests(changedFiles(process.argv[2])):null;
 runSuite(pr?"Core checks":"Beta checks",files);
 if(additional){
  // The portable save and editor tests import the browser defaults on a clean checkout.
  execFileSync(process.execPath,["scripts/seed-web-defaults.mjs"],{cwd:root,stdio:"inherit"});
  for(const [suite,checks] of groupPrTests(additional))runSuite("PR "+suite,checks);
 }
}
