import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync,spawnSync} from "node:child_process";
import {manualInstallNotes} from "../scripts/desktop/publish.mjs";
import {renderPosix} from "../scripts/erafield-native-beta.mjs";
import {sha} from "../electron/erafieldDesktopIndex.mjs";
import {DESKTOP_ASSET_PATHS} from "../scripts/erafield-desktop-assets.mjs";

const bash=process.platform==="win32"?path.join(process.env.ProgramFiles,"Git/bin/bash.exe"):"/bin/bash";
const skip=!fs.existsSync(bash)||process.getuid?.()===0?"Needs Bash as a desktop user":false;
const leaf="erafield Beta.app",asar="Contents/Resources/app.asar";
function image(folder,bytes){
 for(const [name,body] of [[asar,bytes],["Contents/MacOS/erafield","#!/bin/sh\nexit 1\n"]]){
  fs.mkdirSync(path.dirname(path.join(folder,name)),{recursive:true});
  fs.writeFileSync(path.join(folder,name),body,{mode:0o700});
 }
}

test("Mac setup uses a visible app, preserves existing installs and rejects ambiguous destinations",{skip},t=>{
 const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-mac-")));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 image(path.join(tmp,"image"),"new");
 // Stand in for the packaged downloader at its CLI boundary. No network.
 fs.writeFileSync(path.join(tmp,"image/Contents/MacOS/erafield"),[
  "#!/bin/bash","set -eu",'[[ "$ELECTRON_RUN_AS_NODE" == 1 && "$6" == "0.2.0" ]]',
  'grep -q "helper.installMaps"','mkdir "$4/setup-$7"',
  'printf x > "$4/setup-$7/erafield-geo-'+sha("x")+'-0000.part"',
 ].join("\n")+"\n");
 execFileSync(bash,["-c","tar -czf payload.tar.gz image"],{cwd:tmp});
 const payload=fs.readFileSync(path.join(tmp,"payload.tar.gz"));
 const map=JSON.stringify({assets:DESKTOP_ASSET_PATHS.map(file=>({path:file,bytes:1,sha256:sha("x")}))});
 const review={payload:sha(payload),archive:sha("new"),predecessors:{"0.1.9":sha("old")}};
 // Redirect both destinations and emulate only the Mac utilities. Keep the
 // self-extracting header's line count, real tar, hashes and rollback intact.
 const header=renderPosix({target:"darwin-arm64",version:"0.2.0",review,map})
  .replace("/usr/bin/osascript -l JavaScript", "fake_trash -l JavaScript")
  .replace("shared=/Applications",'shared="$PWD/Shared"')
  .replace("umask 077",[
   'umask 077','HOME="$PWD/Home"','uname(){ if [[ $1 == -s ]]; then echo Darwin; else echo arm64; fi; }',
   'stat(){ echo "$PERMISSIONS"; }','codesign(){ [[ $1 == --verify ]]; }',
   'fake_trash(){ cat >/dev/null; [[ -f opened && "$4" == */previous-erafield-0.2.0.backup && $FAIL_TRASH != yes ]] && mv "$4" "$PWD/Trash"; }',
   'open(){ [[ $1 == "$PWD/"* && $FAIL_OPEN != yes ]] && printf "%s" "$1" > opened; }',
   ...(process.platform==="win32"?['shasum(){ sha256sum "$3"; }']:[])
  ].join("; "));
 assert.ok(header.includes('shared="$PWD/Shared"')&&!header.includes("shared=/Applications"));
 assert.ok(header.includes('HOME="$PWD/Home"')&&header.includes("open(){"));
 function run(id,{existing=[],permissions="0:80:775",missing=false,part="x",interactive=false,offline=false,fail=false,trashFails=false,cache=null}={}){
  const cwd=path.join(tmp,id),shared=path.join(cwd,"Shared",leaf),user=path.join(cwd,"Home/Applications",leaf);
  fs.mkdirSync(path.dirname(shared),{recursive:true});
  fs.mkdirSync(path.join(cwd,"Home/Library"),{recursive:true});
  for(const name of existing)image(name==="user"?user:shared,"old");
  if(cache!==null){
   const root=path.join(cwd,"Home/Library/Application Support/erafield-geography-cache");
   fs.mkdirSync(root,{recursive:true});
   fs.writeFileSync(path.join(root,".erafield-geography-cache.json"),'{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}');
   for(const file of DESKTOP_ASSET_PATHS){
    const dest=path.join(root,sha(map),file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,cache);
   }
  }
  if(!missing)fs.writeFileSync(path.join(cwd,"erafield-geo-"+sha("x")+"-0000.part"),part);
  fs.writeFileSync(path.join(cwd,"setup.command"),Buffer.concat([Buffer.from(interactive?header.replace("! -t 0","0 == 1"):header),payload]),{mode:0o600});
  const result=spawnSync(bash,["setup.command",...(offline?["--offline"]:[])],{cwd,encoding:"utf8",env:{...process.env,PERMISSIONS:permissions,FAIL_TRASH:trashFails?"yes":"no",FAIL_OPEN:fail?"yes":"no"}});
  if(result.error)throw result.error;
  const read=dir=>fs.existsSync(dir)?fs.readFileSync(path.join(dir,asar),"utf8"):null;
  return {result,shared,user,read,trash:path.join(cwd,"Trash"),opened:fs.existsSync(path.join(cwd,"opened"))};
 }
 for(const [id,options,where] of [
  ["fresh",{},"shared"],["restricted",{permissions:"0:80:777"},"user"],
  ["legacy",{existing:["user"],missing:true,cache:"x"},"user"],["upgrade",{existing:["shared"]},"shared"]
 ]){
  const r=run(id,options);
  assert.equal(r.result.status,0,r.result.stderr);
  assert.equal(r.opened,true);
  assert.equal(r.read(r[where]),"new");
  assert.equal(r.read(where==="shared"?r.user:r.shared),null);
  assert.equal(r.read(r[where]+".before-0.2.0"),null);
  assert.equal(r.read(r.trash),options.existing?"old":null);
  assert.doesNotMatch(fs.readdirSync(path.dirname(r[where])).join("\n"),/erafield Setup|\.erafield\./);
 }
 const retained=run("failed trash",{existing:["shared"],trashFails:true});
 assert.equal(retained.result.status,0);
 assert.equal(retained.read(retained.shared),"new");
 const recovery=retained.result.stderr.match(/kept for recovery at (.+\.backup)/);
 assert.ok(recovery);
 assert.equal(retained.read(path.join(path.dirname(retained.shared),path.basename(path.dirname(recovery[1])),path.basename(recovery[1]))),"old");
 const conflict=run("both",{existing:["user","shared"]});
 assert.match(conflict.result.stderr,/Two copies/);
 assert.equal(conflict.read(conflict.shared),"old");
 assert.equal(conflict.read(conflict.user),"old");
 const blocked=run("blocked",{permissions:"501:20:775",existing:["shared"]});
 assert.match(blocked.result.stderr,/Cannot update/);
 assert.equal(blocked.read(blocked.user),null);
 const auto=run("user download",{interactive:true,missing:true});
 assert.equal(auto.result.status,0,auto.result.stderr);
 assert.match(auto.result.stdout,/Checking 1 missing/);
 assert.equal(auto.read(auto.shared),"new");
 assert.equal(auto.opened,true);
 const offline=run("explicit offline",{interactive:true,offline:true,missing:true});
 assert.equal(offline.result.status,1);
 assert.match(offline.result.stderr,/Missing or unreadable/);
 const incomplete=run("missing",{missing:true});
 assert.match(incomplete.result.stderr,/Missing or unreadable: erafield-geo-/);
 assert.deepEqual(fs.readdirSync(path.dirname(incomplete.shared)),[]);
 assert.equal((incomplete.result.stderr.match(/Missing or unreadable:/g)||[]).length,1);
 assert.match(incomplete.result.stderr,/needs 1 of 1 map files/);
 assert.ok(incomplete.result.stderr.includes("https://github.com/erafield/erafield/releases/download/beta-v0.2.0/erafield-geo-"+sha("x")+"-0000.part"));
 const truncated=run("in progress",{part:""});
 assert.match(truncated.result.stderr,/Wrong size: .*expected 1 bytes/);
 assert.ok(truncated.result.stderr.includes("/bin/bash ")&&truncated.result.stderr.includes("/setup.command"));
 assert.equal(truncated.result.status,1);
 assert.deepEqual(fs.readdirSync(path.dirname(truncated.shared)),[]);
 const corrupt=run("wrong bytes",{part:"z",existing:["shared"]});
 assert.match(corrupt.result.stderr,/Invalid map data/);
 assert.equal(corrupt.read(corrupt.shared),"old");
 assert.equal(corrupt.opened,false);
 const damaged=run("damaged",{existing:["shared"],missing:true,cache:"y"});
 assert.match(damaged.result.stderr,/Invalid map data/);
 assert.equal(damaged.read(damaged.shared),"old");
 assert.equal(damaged.opened,false);
 const rollback=run("rollback",{existing:["shared"],fail:true});
 assert.match(rollback.result.stderr,/previous installation was preserved/);
 assert.equal(rollback.read(rollback.shared),"old");
 assert.equal(rollback.opened,false);
});

test("Mac and Linux instructions agree with the launcher for duplicate and multi-part maps",()=>{
 const files=DESKTOP_ASSET_PATHS.map((file,i)=>({path:file,bytes:i===0?1024**3+123:11,sha256:sha(i===0?"long":"short")}));
 const review={payload:sha("payload"),archive:sha("new"),predecessors:{}};
 const parts=[
  {path:"erafield-geo-"+sha("long")+"-0000.part",bytes:1024**3},
  {path:"erafield-geo-"+sha("long")+"-0001.part",bytes:123},
  {path:"erafield-geo-"+sha("short")+"-0000.part",bytes:11},
 ];
 const installers=["command","run"].map(ext=>({path:"erafield-beta-0.2.0-setup."+ext}));
 const notes=manualInstallNotes("0.2.0",[...installers,...parts,{path:"erafield-beta-0.2.0-setup.exe",sha256:sha("exe")}],"private",false,"a".repeat(40));
 assert.match(notes,/all 3 map files/);
 assert.doesNotMatch(notes,/desktop-index/);
 for(const {path:name} of installers)assert.ok(notes.includes('/bin/bash "$HOME/Downloads/'+name+'"'));
 for(const target of ["darwin-arm64","linux-x64"]){
  const text=renderPosix({target,version:"0.2.0",review,map:JSON.stringify({assets:files})});
  if(target==="darwin-arm64"){
   const previous=text.indexOf('backup="$stage/previous-erafield-0.2.0.backup"');
   const launch=text.indexOf('open "$target" || rollback');
   const trash=text.indexOf('/usr/bin/osascript -l JavaScript - "$backup"');
   assert.ok(previous>0&&previous<launch&&launch<trash);
   assert.match(text,/trashItemAtURLResultingItemURLError/);
   assert.ok(text.includes('mv "$backup" "$target"'));
  }
  assert.equal((text.match(/^  check_part erafield-/gm)||[]).length,parts.length);
  for(const part of parts){
   assert.ok(text.includes("check_part "+part.path+" "+part.bytes+"\n"));
   assert.ok(notes.includes("/releases/download/beta-v0.2.0/"+part.path+")"));
  }
 }
});

// Exercise the Linux branch with a disposable HOME and a stand-in for the
// packaged runtime. The signed transfer itself is covered in setup map tests.
test("Linux setup fills a partial set, keeps adjacent files and launches only after verification",{skip},t=>{
 const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef linux ")));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 const file=bytes=>"erafield-geo-"+sha(bytes)+"-0000.part";
 fs.mkdirSync(path.join(cwd,"image/resources"),{recursive:true});
 fs.mkdirSync(path.join(cwd,"Home"));
 fs.writeFileSync(path.join(cwd,"image/resources/app.asar"),"linux");
 fs.writeFileSync(path.join(cwd,file("x")),"x");
 fs.writeFileSync(path.join(cwd,"image/erafield"),[
  "#!/bin/bash","set -eu",'if [[ "${1:-}" == "--input-type=module" ]]; then',
  '  [[ "$ELECTRON_RUN_AS_NODE" == 1 && -f "$5/'+file("x")+'" ]]',
  '  grep -q "helper.installMaps"','  mkdir "$4/setup-$7"',
  '  printf y > "$4/setup-$7/'+file("y")+'"',
  "else",'  printf ok > "$HOME/launched"',"  sleep 3","fi",
 ].join("\n")+"\n",{mode:0o700});
 execFileSync(bash,["-c","tar -czf payload.tar.gz image"],{cwd});
 const payload=fs.readFileSync(path.join(cwd,"payload.tar.gz"));
 const map=JSON.stringify({assets:DESKTOP_ASSET_PATHS.map((file,i)=>({path:file,bytes:1,sha256:sha(i?"y":"x")}))});
 const review={payload:sha(payload),archive:sha("linux"),predecessors:{}};
 const header=renderPosix({target:"linux-x64",version:"0.2.0",review,map})
  .replace("! -t 0","0 == 1")
  .replace("umask 077",[
   "umask 077",'export HOME="$PWD/Home"','unset XDG_CONFIG_HOME',
   'uname(){ if [[ $1 == -s ]]; then echo Linux; else echo x86_64; fi; }',
   ...(process.platform==="darwin"?['sha256sum(){ shasum -a 256 "$1"; }']:[]),
  ].join("; "));
 assert.ok(header.includes('export HOME="$PWD/Home"'));
 fs.writeFileSync(path.join(cwd,"setup.run"),Buffer.concat([Buffer.from(header),payload]),{mode:0o600});
 const result=spawnSync(bash,["setup.run"],{cwd,encoding:"utf8"});
 assert.equal(result.status,0,result.stderr);
 assert.equal(fs.readFileSync(path.join(cwd,"Home/launched"),"utf8"),"ok");
 assert.equal(fs.readFileSync(path.join(cwd,file("x")),"utf8"),"x");
 const cache=path.join(cwd,"Home/.config/erafield-geography-cache");
 assert.ok(!fs.existsSync(path.join(cache,"setup-"+sha(map))));
 for(const [i,name] of DESKTOP_ASSET_PATHS.entries())assert.equal(fs.readFileSync(path.join(cache,sha(map),name),"utf8"),i?"y":"x");
});
