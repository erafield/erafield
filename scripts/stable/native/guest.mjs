// Runs only inside the network restrictions established by windows.ps1 or isolate.sh.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {inspectFile, inspectTree, local, readProof, verifyCampaign} from "./checks.mjs";

const {join} = path;
const env = process.env;
const [configFile, kit, mode, ...rest] = process.argv.slice(2);
assert(rest.length === 0 && ["fresh","upgrade"].includes(mode));
assert(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === "erafield/erafield" &&
  env.RUNNER_ENVIRONMENT === "github-hosted" && env.STABLE_ISOLATED === "1");
const tmp = fs.realpathSync.native(env.RUNNER_TEMP);
const config = readProof(configFile);
const {target, previous, current, geography} = config;
assert.equal(target, process.platform + "-" + process.arch);
const win = target === "win32-x64", mac = target === "darwin-arm64";
const stages = mode === "fresh" ? [current] : [previous, current];
const home = env.HOME;
let data, exe;
if (win) {
  assert.match(home, /^C:\\Users\\est[a-f0-9]{10}$/i);
  assert.equal(tmp.toLowerCase(), join(home,"proof").toLowerCase());
  data = env.APPDATA;
  exe = join(env.LOCALAPPDATA,"Programs/erafield/erafield.exe");
} else {
  assert(process.getuid() !== 0 && home.startsWith(tmp + path.sep));
  assert.equal(path.dirname(path.dirname(home)),tmp);
  assert(/^native\.[a-zA-Z0-9]{6}$/.test(path.basename(path.dirname(home))) && path.basename(home) === "home");
  const stat = local(home,true);
  assert(stat.uid === process.getuid() && (stat.mode & 0o777) === 0o700);
  if (mac) {
    env.CFFIXED_USER_HOME = home;
    data = join(home,"Library/Application Support");
    exe = join(home,"Applications/erafield.app/Contents/MacOS/erafield");
  } else {
    env.XDG_CONFIG_HOME = data = join(home,".config");
    exe = join(home,".local/opt/erafield/erafield");
  }
}
if (win) local(home,true);
local(kit,true);
const stable = join(data,"erafield-connected-stable-data");
const beta = join(data,"erafield-connected-alpha-data");
const cache = join(data,"erafield-geography-cache");
for (const name of [stable,beta,cache,path.dirname(exe)]) assert(!fs.existsSync(name),"Fresh account required");
const sentinel = join(beta,"erafield-private-desktop/sentinel");
fs.mkdirSync(path.dirname(sentinel),{recursive:true,mode:0o700});
fs.writeFileSync(sentinel, randomBytes(32), {flag:"wx",mode:0o600});
const marker = {...await inspectFile(sentinel),path:"erafield-private-desktop/sentinel"};

async function inventory(stage) {
  const root = path.dirname(exe);
  if (!win) {
    const resources = join(root,mac ? "../Resources" : "resources");
    if (mac) execFileSync("/usr/bin/codesign",["--verify","--deep","--strict",join(root,"../..")]);
    assert.equal((await inspectFile(join(resources,"app.asar"))).sha256,stage.archiveSha256);
    if (stage.admission) await inspectTree(join(resources,"erafield-connected-admission"),stage.admission);
    return null;
  }
  // NSIS writes uninstall.exe from the embedded installer on first install.
  // Validate the generated PE and include its actual hash in the next upgrade inventory.
  const uninstaller = join(root,"uninstall.exe");
  const len = local(uninstaller).size;
  assert(len >= 4096 && len <= 10485760);
  const bytes = fs.readFileSync(uninstaller), offset = bytes.readUInt32LE(60);
  assert(bytes.readUInt16LE(0) === 0x5a4d && offset >= 64 && offset < len - 24 &&
    bytes.readUInt32LE(offset) === 0x4550, "Invalid uninstaller");
  const rows = stage === previous ? stage.image : [...stage.image,await inspectFile(uninstaller)]
    .sort((a,b) => a.path < b.path ? -1 : 1);
  await inspectTree(root,rows);
  return rows;
}

let resume = null, campaign = null;
const proof = {target,mode,checks:[]};
for (const stage of stages) {
  const setup = join(kit,stage.installer.path);
  console.log("Stable native QA","installer-hash");
  assert.deepEqual(await inspectFile(setup),stage.installer);
  console.log("Stable native QA","install");
  execFileSync(win ? setup : "/bin/bash",win ? ["/S"] : [setup],
    {cwd:win ? kit : home,stdio:"inherit",windowsHide:true,timeout:1200000});
  console.log("Stable native QA","installed-image");
  const installed = await inventory(stage);
  console.log("Stable native QA","geography-cache");
  await inspectTree(join(cache,geography.manifestSha256),geography.files);
  const evidence = join(tmp,mode + "-" + proof.checks.length);
  console.log("Stable native QA","launch");
  execFileSync(process.execPath,[join(import.meta.dirname,"launch.mjs"),exe,data,evidence,
    stage.sourceCommit,stage.archiveSha256,...(resume ? [resume] : [])],
    {cwd:home,stdio:"inherit",windowsHide:true,timeout:900000});
  resume = join(evidence,"launch.json");
  const report = readProof(resume);
  campaign = verifyCampaign(report,target,stage.sourceCommit,stage.archiveSha256,campaign);
  console.log("Stable native QA","beta-profile");
  await inspectTree(beta,[marker]);
  assert.deepEqual(await inspectFile(setup),stage.installer);
  proof.checks.push({report,installed,manifestSha256:geography.manifestSha256,
    installer:stage.installer,betaProfilePreserved:true});
}

const output = win ? tmp : join(tmp,"native-test");
fs.writeFileSync(join(output,mode + ".json"),JSON.stringify(proof),{flag:"wx",mode:0o600});

// Free only the verified generated cache in this fresh, disposable account.
// The upgrade uses a different account with its own clean geography cache.
if (mode === "fresh" && previous) {
  const generated = join(cache,geography.manifestSha256);
  local(generated,true);
  assert.match(geography.manifestSha256,/^[a-f0-9]{64}$/);
  assert(generated.startsWith(home + path.sep));
  fs.rmSync(generated,{recursive:true});
}
