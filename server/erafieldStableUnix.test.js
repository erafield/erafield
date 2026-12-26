import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {test} from "node:test";
import {packageUnix} from "../scripts/desktop/unix.mjs";
import {DESKTOP_ASSET_PATHS} from "../scripts/erafield-desktop-assets.mjs";
import {renderStablePosix,stableUnixInstallerName} from "../scripts/erafield-stable-unix.mjs";
import {checkTree,checkAdmissionTree} from "../electron/erafieldReleaseVerification.mjs";

const sha=text=>createHash("sha256").update(text).digest("hex");
test("private admission alone permits pinned Supabase modules and checks their exact bytes",async t=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-admission-")));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const scope="trusted-runtime-stage/node_modules/@supabase";
 const row={path:scope+"/auth-js/dist/index.js",bytes:4,sha256:sha("data")};
 const file=path.join(root,row.path);
 fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"data");
 await checkAdmissionTree(root,[row]);
 await assert.rejects(checkTree(root,[row]),/Invalid inventory row/);
 for(const name of [scope,scope+"/../bad",scope+"/@other/file",scope+"/con",scope+"-fake/file",
   scope.replace("@supabase","@other")+"/file","other/node_modules/@supabase/file"]){
   await assert.rejects(checkAdmissionTree(root,[{...row,path:name}]),/Invalid inventory row/);
 }
 await assert.rejects(checkAdmissionTree(root,[row,row]),/Duplicate/);
 fs.writeFileSync(file,"fake");
 await assert.rejects(checkAdmissionTree(root,[row]),/Hash mismatch/);
 fs.writeFileSync(file+".extra","data");
 await assert.rejects(checkAdmissionTree(root,[row]),/Unexpected or missing/);
});
const review={archive:sha("synthetic archive"),payload:sha("synthetic payload")};
const target="linux-x64",version="1.0.0";
const manifest=()=>DESKTOP_ASSET_PATHS.map((file,i)=>({path:file,bytes:i<2?1024**3+123:100,sha256:sha(i<2?"shared map":file)}));
const render=(assets=manifest(),overrides={})=>renderStablePosix({target,version,review,map:Buffer.from(JSON.stringify({assets})),...overrides});

test("renders distinct first-install stable macOS and Linux setups",()=>{
  for(const [platform,ext,machine,asar] of [
    ["darwin-arm64","command","Darwin-arm64","Contents/Resources/app.asar"],
    ["linux-x64","run","Linux-x86_64","resources/app.asar"],
  ]){
    assert.equal(stableUnixInstallerName(platform,version),`erafield-stable-${version}-setup.${ext}`);
    const script=render(manifest(),{target:platform});
    assert.ok(script.includes(`'${machine}'`)&&script.includes(`$stage/image/${asar}`));
    assert.match(script,/leaf='erafield\.app'/);
    assert.match(script,/leaf='erafield'/);
    assert.match(script,/erafield-connected-stable-data/);
    assert.match(script,/A stable installation already exists/);
    assert.match(script,/mv -n "\$stage\/\$leaf" "\$base\/"/);
    assert.doesNotMatch(script,/erafield-connected-alpha-data|erafield Beta|ELECTRON_RUN_AS_NODE|installMaps|\bcurl\b|\bwget\b|__[A-Z]+__/);
    assert.equal(Number(script.match(/tail -n \+(\d+)/)[1]),script.split("\n").length);
    assert.ok(script.endsWith("exit 0\n"));
  }
});

test("deduplicates offline map part checks but verifies every complete geography file",()=>{
  const entries=manifest(),map=Buffer.from(JSON.stringify({assets:entries}));
  const script=renderStablePosix({target,version,review,map});
  const hash=entries[0].sha256;
  for(const [part,size] of [["0000",1024**3],["0001",123]]){
    const name=`erafield-geo-${hash}-${part}.part`;
    assert.equal(script.split(`check_part ${name} ${size}`).length,2);
    assert.equal(script.split(`"$parts/${name}"`).length,3);
  }
  for(const entry of entries)assert.ok(script.includes(`verify_file ${entry.path} ${entry.bytes} ${entry.sha256}`));
  assert.ok(script.includes(`geo="$cache/${sha(map)}"`));
  assert.match(script,/find "\$geo" -mindepth 1 .* -eq 13/);
  assert.match(script,/releases\/download\/beta-v0\.2\.3/);
  assert.match(script,/if \[\[ -e "\$geo" \|\| -L "\$geo" \]\]; then\n  verify_geo\nelse/);
});

const bash=process.platform==="win32"?path.join(process.env.ProgramFiles,"Git/bin/bash.exe"):"/bin/bash";
test("rendered setup checks whole map streams before writing cache data",{
  skip:!fs.existsSync(bash)||process.getuid?.()===0?"Needs Bash as a desktop user":false,
},t=>{
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-preflight-")));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const multi=sha("abcd"),single=sha("z"),last=sha("v");
  const assets=DESKTOP_ASSET_PATHS.map((file,i)=>({path:file,bytes:i<2?1024**3+2:1,sha256:i<2?multi:i===2?single:last}));
  // Shrink the first part for this fixture. Stop only at the first directory
  // creation, keeping the rendered preflight and the host's real SHA-256.
  const mac=process.platform==="darwin";
  const script=render(assets,{target:mac?"darwin-arm64":target})
    .replace("umask 077",'umask 077; HOME="$PWD"; XDG_CONFIG_HOME="$HOME"')
    .replace('machine=$(uname -s)-$(uname -m)',mac?"machine=Darwin-arm64":"machine=Linux-x86_64")
    .replaceAll('"/Applications/$leaf"','"$HOME/Shared/$leaf"')
    .replace(`check_part erafield-geo-${multi}-0000.part ${1024**3}`,`check_part erafield-geo-${multi}-0000.part 2`)
    .replace('  private_dir "$data"','  exit 42');
  fs.writeFileSync(path.join(tmp,"setup"),script);
  const part=(hash,index,body)=>fs.writeFileSync(path.join(tmp,`erafield-geo-${hash}-000${index}.part`),body);
  const cache=path.join(tmp,mac?"Library/Application Support":"","erafield-geography-cache");
  function run(status,message=""){
    const r=spawnSync(bash,["./setup"],{cwd:tmp,encoding:"utf8",timeout:30000});
    if(r.error)throw r.error;
    assert.equal(r.status,status,r.stderr);
    assert.ok(r.stderr.includes(message),r.stderr);
  }
  part(multi,0,"ab");part(single,0,"z");part(last,0,"v");
  run(1,"Missing or invalid:");
  assert.ok(!fs.existsSync(cache));
  part(multi,1,"ce");
  run(1,"Invalid geography parts: erafield-geo-"+multi);
  assert.ok(!fs.existsSync(cache));
  part(multi,1,"cd");part(last,0,"x");
  run(1,"Invalid geography parts: erafield-geo-"+last);
  assert.ok(!fs.existsSync(cache));
  part(last,0,"v");
  run(42);
  assert.ok(!fs.existsSync(cache));
});

test("refuses an unsafe or incomplete platform, version, or geography inventory",()=>{
  assert.throws(()=>render(manifest(),{target:"darwin-x64"}),/Invalid stable POSIX release identity/);
  assert.throws(()=>render(manifest(),{version:"1.0.0-beta.1"}),/Invalid stable POSIX release identity/);
  assert.throws(()=>render(manifest(),{review:{...review,payload:"bad"}}),/Invalid installer payload pins/);
  assert.throws(()=>render(manifest().slice(1)),/Incomplete stable geography manifest/);
  const [first,second,...rest]=manifest();
  assert.throws(()=>render([{...first,path:"../map"},second,...rest]),/Invalid stable geography input/);
  assert.throws(()=>render([first,first,...rest]),/Invalid stable geography input/);
  assert.throws(()=>render([first,{...second,bytes:1024**3},...rest]),/Inconsistent shared geography size/);
});

test("stable packaging requires an exact local Electron distribution before extraction",async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-stable-unix-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  await assert.rejects(packageUnix({channel:"stable",target,temp}),/Stable requires a local Electron ZIP/);
  const electronZip=path.join(fs.realpathSync.native(temp),"unreviewed.zip");
  fs.writeFileSync(electronZip,"synthetic invalid ZIP");
  await assert.rejects(packageUnix({channel:"stable",target,temp,electronZip}),{code:"ERR_ASSERTION"});
  assert.ok(!fs.existsSync(path.join(temp,"electron")));
});
