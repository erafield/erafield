// Compile the browser renderer using tracked scenario sources. The stable
// release job separately provisions the complete map set and tests delivery.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyPrivateRenderer} from "../electron/erafieldRendererIdentity.mjs";
import {readGameVersion} from "./erafield-version.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));

export function checkWebCompile(dir,version){
  const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name),"utf8"));
  verifyPrivateRenderer(path.join(dir,"index.html"),"web",version.gameVersion,version.channel);
  const marker=read("assets/erafield-build.json");
  assert.equal(marker.platform,"web");
  assert.equal(marker.channel,version.channel);
  assert.equal(marker.gameVersion,version.gameVersion);
  assert.match(marker.build,/^[1-9]\d{12}$/);
  assert.equal(read("version.json").build,marker.build,"Mismatched web update marker");
  assert(!fs.existsSync(path.join(dir,"engine.html")),"Unexpected desktop engine entry");
}

async function main(){
  assert(!process.env.ERAFIELD_BROWSER_RELEASE_COMMIT&&!process.env.ERAFIELD_WEB_SEED_ROOT,
    "The PR compiler needs only the checked out sources");
  process.env.VITE_ERAFIELD_PRIVATE_WEB="1";
  process.env.VITE_OH_HUB_URL="";
  execFileSync(process.execPath,["scripts/seed-web-defaults.mjs"],{cwd:root,stdio:"inherit"});
  // Vite writes version.json on closeBundle, so use a fresh disposable directory.
  const {build}=await import("vite");
  const parent=fs.realpathSync.native(os.tmpdir());
  const outDir=fs.mkdtempSync(path.join(parent,"erafield-web-compile-"));
  try{
    await build({root,mode:"web",base:"/play/",build:{outDir,emptyOutDir:false,copyPublicDir:false}});
    checkWebCompile(outDir,readGameVersion(root));
    console.log("Web renderer and update marker verified. Compile only.");
  }finally{
    assert.equal(path.dirname(outDir),parent);
    assert.equal(fs.realpathSync.native(outDir),outDir);
    fs.rmSync(outDir,{recursive:true,force:true});
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
