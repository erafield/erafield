// Read-only Actions job, with no release token, OIDC grant or signing key.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {small,describeGeography} from "../../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {validateInstallImageInventory} from "../erafield-payload-stage.mjs";
import {deriveReviewedImageRows,normalizedRows,verifyWindowsBuildPlan} from "../erafield-windows-install-plan.mjs";
import {verifySigner} from "../erafield-prepare-stable.mjs";
import {dispatch} from "./inputs.mjs";
import {desktopIdentity,previousStable} from "./build-identity.mjs";
import {hash,installerName,local,readProof,inspectFile,verifyCampaign} from "./native/checks.mjs";

const {join} = path;
const root = fileURLToPath(new URL("../../",import.meta.url));
const win = "win32-x64";
const prefix = "resources/erafield-connected-admission/";

export function requireGuest(env,sourceCommit) {
  dispatch(env,{sourceCommit});
  assert.equal(env.GITHUB_ACTIONS,"true");
  for (const key of ["GITHUB_TOKEN","GH_TOKEN","ACTIONS_ID_TOKEN_REQUEST_TOKEN","CLOUDFLARE_API_TOKEN"]) {
    assert(!env[key],"Unexpected credential in native acceptance job");
  }
}

function installedRows(expected,rows) {
  if (expected === null) {
    assert.equal(rows,null);
    return;
  }
  assert(Array.isArray(rows) && rows.length === expected.length + 1);
  assert.deepEqual(rows.filter(r => r.path !== "uninstall.exe"),expected);
  const uninstaller = rows.find(r => r.path === "uninstall.exe");
  assert(uninstaller && Number.isSafeInteger(uninstaller.bytes) && uninstaller.bytes >= 4096 && uninstaller.bytes <= 10485760);
  assert.match(uninstaller.sha256,/^[a-f0-9]{64}$/);
  validateInstallImageInventory(rows);
  assert.deepEqual(Object.keys(uninstaller).sort(),["bytes","path","sha256"]);
  assert.deepEqual(rows.map(r => r.path),rows.map(r => r.path).sort());
}

// Reconcile independently acquired installed state and launch reports before
// allowing the release job to accept this target. Never return the saved game.
export function acceptSmoke(config,fresh,upgrade = null) {
  const {target,current,previous,geography,planSha256,build,signerCertificateSha256} = config;
  assert.equal(!!upgrade,!!previous,"Missing or unexpected upgrade test");
  function check(proof,mode,stages) {
    assert.equal(proof.target,target);
    assert.equal(proof.mode,mode);
    assert.equal(proof.checks.length,stages.length);
    let prior = null;
    for (const [i,stage] of stages.entries()) {
      const row = proof.checks[i];
      assert.deepEqual(row.installer,stage.installer);
      assert.equal(row.manifestSha256,geography.manifestSha256);
      assert.equal(row.betaProfilePreserved,true);
      prior = verifyCampaign(row.report,target,stage.sourceCommit,stage.archiveSha256,prior);
      if (target === win) assert.equal(row.report.executable,stage.image.find(r => r.path === "erafield.exe").sha256);
      if (stage === previous) assert.deepEqual(row.installed,previous.image);
      else installedRows(current.image,row.installed);
    }
    return proof.checks.at(-1).installed;
  }
  const installed = check(fresh,"fresh",[current]);
  if (previous) assert.deepEqual(check(upgrade,"upgrade",[previous,current]),installed);
  return {target,sourceCommit:current.sourceCommit,build,planSha256,installer:current.installer,
    freshInstall:true,geographyProvisioned:true,campaignReopened:true,betaProfilePreserved:true,
    upgrade:!!previous,installed,signerCertificateSha256};
}

async function prepare(tmp,target) {
  const env = process.env;
  const expected = readReleaseExpectation({root,channel:"stable",reviewedCommit:env.GITHUB_SHA});
  const {sourceCommit,gameVersion} = expected;
  const build = env.ERAFIELD_STABLE_BUILD;
  const bytes = small(join(tmp,"proposal/plan.json"),16*1024*1024), planSha256 = hash(bytes);
  const expectedTree = execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim();
  const plan = verifyWindowsBuildPlan({bytes,signature:small(join(tmp,"approved/plan.sig"),64),
    publicKey:small(join(tmp,"approved/public.pem"),16384),expectedKeySha256:env.ERAFIELD_RELEASE_KEY_SHA256,
    expected,expectedTree});
  assert.deepEqual(plan.identity,desktopIdentity(expected,build));
  const {archive,admission} = deriveReviewedImageRows(plan);
  const state = readProof(join(tmp,"prior/state.json"));
  assert.deepEqual(previousStable(state,plan.identity),plan.predecessor);
  assert.equal(plan.predecessor === null,gameVersion === "1.0.0");
  const kit = join(tmp,"maps");
  const manifest = small(join(root,"scripts/map-assets.json"),1024*1024);
  const geography = await describeGeography(manifest,kit);
  assert.equal(geography.manifestSha256,plan.archiveInventory.find(r => r.path === "scripts/map-assets.json").sha256);
  assert.equal(geography.files.length,8);
  assert.equal(geography.parts.length,9);
  assert.deepEqual(fs.readdirSync(kit).sort(),geography.parts.map(r => r.path).sort());
  const product = join(tmp,"product");
  const setup = join(product,installerName(gameVersion,target));
  const installer = await inspectFile(setup);
  const current = {sourceCommit,archiveSha256:archive.sha256,installer,image:null};
  let signerCertificateSha256 = null;
  if (target === win) {
    const receipt = readProof(join(product,"windows-builder-receipt.json"));
    assert.equal(receipt.schema,"erafield-windows-builder-receipt/1");
    assert.equal(receipt.status,"unsigned-installer-compiled");
    assert.equal(receipt.sourceTree,expectedTree);
    assert.equal(receipt.planSha256,planSha256);
    assert.equal(receipt.admissionSha256,plan.admissionSha256);
    assert.deepEqual(receipt.identity,plan.identity);
    const unsigned = gameVersion === "1.0.0";
    if (unsigned) assert.deepEqual(installer,receipt.installer);
    else {
      assert.deepEqual(await inspectFile(join(product,"unsigned",installer.path)),receipt.installer);
      assert.notEqual(installer.sha256,receipt.installer.sha256);
    }
    signerCertificateSha256 = verifySigner(setup,unsigned);
    current.image = normalizedRows(receipt.image,{image:true});
    // The Windows builder stamps only the application icon after plan approval.
    const unstamped = rows => rows.filter(r => r.path !== "erafield.exe");
    assert.equal(current.image.length,plan.image.length);
    assert.deepEqual(unstamped(current.image),unstamped(plan.image));
  } else {
    assert.deepEqual(readProof(join(product,target+".json")),{schema:"erafield-stable-unix/1",
      target,sourceCommit,gameVersion,planSha256,archiveSha256:archive.sha256,installer});
    current.admission = admission;
  }
  fs.copyFileSync(setup,join(kit,installer.path),fs.constants.COPYFILE_EXCL);
  let previous = null;
  if (plan.predecessor) {
    const {identity,rows} = plan.predecessor;
    const filename = installerName(identity.gameVersion,target);
    const old = join(tmp,"prior",filename);
    const previousInstaller = await inspectFile(old);
    assert.deepEqual(previousInstaller,state.installers[target]);
    previous = {sourceCommit:identity.sourceCommit,archiveSha256:state.archiveSha256,
      installer:previousInstaller,image:target === win ? rows : null};
    if (target !== win) previous.admission = rows.filter(r => r.path.startsWith(prefix))
      .map(r => ({...r,path:r.path.slice(prefix.length)}));
    fs.copyFileSync(old,join(kit,filename),fs.constants.COPYFILE_EXCL);
  }
  return {target,build,planSha256,current,previous,geography,signerCertificateSha256};
}

async function main() {
  const env = process.env;
  requireGuest(env,env.GITHUB_SHA);
  assert(path.isAbsolute(env.RUNNER_TEMP) && path.relative(root,process.cwd()) === "");
  const tmp = fs.realpathSync.native(env.RUNNER_TEMP);
  local(tmp,true);
  env.RUNNER_TEMP = tmp;
  const target = process.platform + "-" + process.arch;
  const config = await prepare(tmp,target);
  const dir = join(tmp,"native-test");
  fs.mkdirSync(dir,{mode:0o700});
  fs.writeFileSync(join(dir,"config.json"),JSON.stringify(config),{flag:"wx",mode:0o600});
  function run(mode) {
    const windows = target === win;
    const command = windows ? "pwsh.exe" : "/bin/bash";
    const args = windows ? ["-NoProfile","-NonInteractive","-File","scripts/stable/native/windows.ps1"]
      : ["scripts/stable/native/isolate.sh"];
    execFileSync(command,[...args,mode],{windowsHide:true,stdio:"inherit"});
    if (!windows) return readProof(join(dir,mode+".json"));
    const ticket = small(join(dir,mode+".account"),32).toString();
    assert.match(ticket,/^est[a-f0-9]{10}$/);
    return readProof(join("C:/Users",ticket,"proof",mode+".json"));
  }
  const result = acceptSmoke(config,run("fresh"),config.previous ? run("upgrade") : null);
  const verified = join(tmp,"verified");
  fs.mkdirSync(verified,{mode:0o700});
  fs.writeFileSync(join(verified,"smoke.json"),JSON.stringify(result)+"\n",{flag:"wx",mode:0o600});
  console.log("Accepted stable native install",target,config.build,result.upgrade ? "with upgrade" : "first release");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
