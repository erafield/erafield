import {stableTestRoot} from "../scripts/stable/release-test-root.mjs";
import {readGameVersion} from "../scripts/erafield-version.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {generateKeyPairSync,sign} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {test} from "node:test";

import {desktopIdentity,previousStable,reviewedPlan} from "../scripts/stable/build.mjs";
import {encode,row,stableManifest} from "../scripts/stable/build-payload.mjs";
import {stableEvidence} from "../scripts/stable/build-evidence.mjs";
import {hostedCscHash} from "../scripts/desktop/compiler.mjs";
import {DESKTOP_ASSET_PATHS} from "../scripts/erafield-desktop-assets.mjs";
import {digest} from "../scripts/erafield-payload-stage.mjs";
import {renderStablePosix} from "../scripts/erafield-stable-unix.mjs";
import {renderInstallerScript,verifyWindowsBuildPlan} from "../scripts/erafield-windows-install-plan.mjs";

const expected={gameVersion:"1.0.1",channel:"stable",sourceCommit:"a".repeat(40)};
const build="1798415480193",identity=desktopIdentity(expected,build);
const archive="resources/app.asar";
const sorted=rows=>rows.sort((a,b)=>a.path<b.path?-1:1);
const rows=(...names)=>sorted(names.map(name=>row(name,Buffer.from(name))));
const previous={identity:desktopIdentity({...expected,gameVersion:"1.0.0",sourceCommit:"b".repeat(40)},"1798415480192"),
  rows:rows("erafield.exe",archive,"uninstall.exe")};
const state={predecessor:previous,archiveSha256:digest(archive)};

test("stable desktop shares the web build identity and excludes beta updater credentials",t=>{
  assert.equal(identity.build,build);
  for(const value of [undefined,"0123456789012","123","17984154801930",build+" "])
    assert.throws(()=>desktopIdentity(expected,value));
  assert.throws(()=>desktopIdentity({...expected,channel:"beta"},build));
  assert.throws(()=>desktopIdentity({...expected,sourceCommit:"HEAD"},build));
  const root=stableTestRoot(t);
  if(readGameVersion().channel==="beta") assert.throws(()=>stableManifest(process.cwd()),assert.AssertionError);
  const pkg=stableManifest(root);
  assert.equal(pkg.erafieldChannel,"stable");
  assert.equal(pkg.main,"electron/erafieldConnectedMain.mjs");
  assert(!Object.hasOwn(pkg,"erafieldUpdateClientId"));
});

test("stable upgrade requires an exact older desktop inventory including the shared archive",()=>{
  assert.equal(previousStable({predecessor:null,archiveSha256:null},identity),null);
  assert.deepEqual(previousStable(state,identity),previous);
  for(const bad of [{...state,archiveSha256:digest("wrong")},{...state,predecessor:null},
    {...state,predecessor:{...previous,rows:previous.rows.slice(1)}},
    {...state,predecessor:{...previous,identity}},
    {...state,predecessor:{...previous,identity:{...previous.identity,channel:"beta"}}},
    {...state,predecessor:{...previous,identity:{...previous.identity,platform:"web"}}}])
    assert.throws(()=>previousStable(bad,identity));
});

test("proposal uses hosted compiler and passes the existing signed stable plan verifier",()=>{
  const core=["LICENSE","LICENSES.chromium.html","version"];
  const admission="resources/erafield-connected-admission/";
  const reviewed={schema:"erafield-windows-build/1",evidence:{geographyRightsSha256:digest("reviewed")},
    electronDistribution:rows(...core,"electron.exe","resources/default_app.asar"),
    image:sorted([...rows(...core,archive,admission+"admission.json",admission+"trusted-stage-receipt.json",
      admission+"verify-profile-acl.exe"),row("erafield.exe",Buffer.from("electron.exe"))]),
    nsis:rows("Bin/makensis.exe"),admissionSha256:digest(admission+"admission.json")};
  const archiveInventory=rows("package.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json",
    "electron/erafieldDesktopGate.cjs","dist/index.html","dist/assets/erafield-build.json","scripts/map-assets.json");
  const sourceTree="d".repeat(40);
  const plan=reviewedPlan({reviewed,identity,sourceTree,predecessor:previous,archive:row(archive,Buffer.from("new")),archiveInventory});
  assert.equal(plan.cscSha256,hostedCscHash);
  assert.equal(plan.evidence.geographyRightsSha256,reviewed.evidence.geographyRightsSha256);
  const updated=stableEvidence({...plan,predecessor:null},plan.evidence.geographyRightsSha256);
  assert.notEqual(updated.profileCompatibilitySha256,plan.evidence.profileCompatibilitySha256);
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  const bytes=encode(plan);
  const args={bytes,signature:sign(null,bytes,privateKey),publicKey:publicKey.export({type:"spki",format:"pem"}),
    expectedKeySha256:digest(publicKey.export({type:"spki",format:"der"})),expected,expectedTree:sourceTree};
  assert.deepEqual(verifyWindowsBuildPlan(args),plan);
  assert.throws(()=>verifyWindowsBuildPlan({...args,expectedKeySha256:digest("other")}),/authority/);
  assert.throws(()=>verifyWindowsBuildPlan({...args,bytes:encode({...plan,predecessor:null})}),/signature/);
});

test("Windows stable restores only a verified upgrade on registration failure",()=>{
  const image=process.cwd();
  const generate=predecessor=>renderInstallerScript({p:{identity,predecessor},image,rows:rows("erafield.exe",archive),
    helper:path.join(image,"verify-install.exe"),icon:path.join(image,"installer.ico"),output:path.join(image,"setup.exe")});
  const script=generate(previous);
  const saved=script.indexOf('ReadRegStr $R9 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\erafield" "DisplayVersion"');
  const apply=script.indexOf('verify-install.exe" apply');
  const failed=script.indexOf("registrationFailed:");
  const rollback=script.indexOf('verify-install.exe" rollback "$INSTDIR" "$R9"');
  assert(saved>0&&saved<apply&&apply<failed&&failed<rollback&&rollback<script.indexOf("noRollback:"));
  assert(script.slice(failed,rollback).includes('StrCmp $R9 "" noRollback'));
  assert.doesNotMatch(generate(null),/ReadRegStr \$R9|verify-install\.exe" rollback/);
});

const assets=DESKTOP_ASSET_PATHS.map(file=>({path:file,bytes:1,sha256:digest("x")}));
const map=encode({assets});
const predecessor={"1.0.0":digest("old")};
function render(predecessors,payload=digest("fixture"),target="linux-x64"){
  return renderStablePosix({target,version:identity.gameVersion,map,review:{archive:digest("new"),payload,predecessors}});
}

test("POSIX upgrades accept only one earlier signed stable archive",()=>{
  for(const invalid of [null,[],{"1.0.0":"bad"},{"1.0.0":digest("new")},{"1.0.1":digest("old")},
    {"1.0.2":digest("old")},{"1.0.0-beta.1":digest("old")},{...predecessor,"0.9.9":digest("older")}])
    assert.throws(()=>render(invalid),/predecessor/);
  for(const target of ["linux-x64","darwin-arm64"]){
    const script=render(predecessor,undefined,target);
    assert(script.includes("previous='"+digest("old")+"'"));
    assert(script.includes('verify_previous "$backup/$leaf"'));
    assert.equal(Number(script.match(/tail -n \+(\d+)/)[1]),script.split("\n").length);
  }
});

const bash=process.platform==="win32"?path.join(process.env.ProgramFiles,"Git/bin/bash.exe"):"/bin/bash";
test("rendered Linux setup rejects unknown installs and preserves the exact prior app and user data",{
  skip:!fs.existsSync(bash)||process.getuid?.()===0||process.platform==="darwin"?"Needs Bash and sha256sum as a desktop user":false
},t=>{
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-upgrade-")));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  function put(name,content){
    const file=path.join(tmp,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,content,{mode:0o700});
  }
  const read=name=>fs.readFileSync(path.join(tmp,name),"utf8");
  function run(args,status=0){
    const result=spawnSync(bash,args,{cwd:tmp,encoding:"utf8",timeout:30000});
    if(result.error)throw result.error;
    assert.equal(result.status,status,result.stderr);
    return result;
  }
  const base=".local/opt/",installed=base+"erafield/",profile=".config/erafield-connected-stable-data/example";
  put(profile,"save");
  // Git Bash recognizes executable scripts by their shebang on NTFS.
  put(installed+"erafield","#!/bin/bash\n# previous\nexit 0\n");
  put(installed+archive,"unknown");
  put("image/erafield","#!/bin/bash\n# replacement\nexit 0\n");
  put("image/"+archive,"new");
  put("erafield-geo-"+digest("x")+"-0000.part","x");
  run(["-c","chmod 700 .local/opt/erafield/erafield image/erafield && tar -czf fixture.tar.gz image"]);
  const payload=fs.readFileSync(path.join(tmp,"fixture.tar.gz"));
  const script=render(predecessor,digest(payload))
    .replace("umask 077",'umask 077; HOME="$PWD"; XDG_CONFIG_HOME="$HOME/.config"')
    .replace("machine=$(uname -s)-$(uname -m)","machine=Linux-x86_64");
  const writeSetup=text=>put("setup",Buffer.concat([Buffer.from(text),payload]));
  writeSetup(script);
  assert.match(run(["./setup"],1).stderr,/does not match the previous/);
  assert.equal(read(installed+archive),"unknown");
  put(installed+archive,"old");
  // Exercise an interrupted replacement with the real exit trap.
  writeSetup(script.replace('mv -n "$stage/$leaf" "$base/"',"false"));
  run(["./setup"],1);
  assert.equal(read(installed+archive),"old");
  writeSetup(script);
  run(["./setup"]);
  assert.equal(read(installed+archive),"new");
  assert.equal(read(profile),"save");
  const backups=fs.readdirSync(path.join(tmp,base)).filter(name=>name.startsWith(".erafield-backup-"));
  assert(backups.some(dir=>fs.existsSync(path.join(tmp,base,dir,"erafield",archive))&&
    read(path.join(base,dir,"erafield",archive))==="old"));
});
