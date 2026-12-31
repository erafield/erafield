import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {desktopPlan,electronPins,electronVersion,verifyElectronZip} from "../scripts/desktop/electron.mjs";
import {deriveReviewedImageRows} from "../scripts/erafield-windows-install-plan.mjs";

const read=file=>JSON.parse(fs.readFileSync(new URL("../"+file,import.meta.url)));
const row=(path,content)=>({path,bytes:Buffer.byteLength(content),sha256:createHash("sha256").update(content).digest("hex")});

test("desktop downloads match the locked Electron package on every shipped platform",()=>{
  const lock=read("package-lock.json"),checksums=read("node_modules/electron/checksums.json");
  assert.equal(lock.packages["node_modules/electron"].version,electronVersion);
  assert.equal(read("node_modules/electron/package.json").version,electronVersion);
  assert.deepEqual(Object.keys(electronPins).sort(),["darwin-arm64","linux-x64","win32-x64"]);
  for(const [target,hash] of Object.entries(electronPins)){
    assert.equal(hash,checksums["electron-v"+electronVersion+"-"+target+".zip"]);
    assert.throws(()=>verifyElectronZip(target,new URL("../package.json",import.meta.url)),/digest mismatch/);
  }
  assert.throws(()=>verifyElectronZip("win32-ia32","unused"),/Unsupported/);
});

test("desktop plans replace the entire archived distribution and retain the reviewed app and admission",()=>{
  const archive=row("resources/app.asar","app");
  const resource=row("resources/erafield-connected-admission/trusted-runtime-stage/example.js","example");
  const old=row("electron.exe","old");
  const plan=desktopPlan({archiveInventory:[],electronDistribution:[old],
    image:[archive,resource,row("erafield.exe","old"),row("stale.dll","old")]});
  const result=deriveReviewedImageRows(plan);
  const executable=result.distribution.find(r=>r.path==="electron.exe");
  assert.notEqual(executable.sha256,old.sha256);
  assert.deepEqual(result.distribution.find(r=>r.path==="version"),row("version",electronVersion));
  assert.deepEqual(result.image.find(r=>r.path==="erafield.exe"),{...executable,path:"erafield.exe"});
  assert(!result.image.some(r=>["stale.dll","resources/default_app.asar","electron.exe"].includes(r.path)));
  assert.deepEqual(result.archive,archive);
  assert(result.image.some(r=>r.path===resource.path&&r.sha256===resource.sha256));
});
