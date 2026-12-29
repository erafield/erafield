// A beta checkout still tests the last stable landing and package. Only the
// three version entries and channel differ in this disposable fixture.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readGameVersion} from "../erafield-version.mjs";

const source=fileURLToPath(new URL("../../",import.meta.url));
export function stableTestRoot(t){
  const {channel}=readGameVersion(source);
  if(channel==="stable") return source;
  assert.equal(channel,"beta");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-stable-fixture-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pkg=JSON.parse(fs.readFileSync(path.join(source,"package.json"),"utf8"));
  const lock=JSON.parse(fs.readFileSync(path.join(source,"package-lock.json"),"utf8"));
  pkg.erafieldChannel="stable";
  pkg.version=lock.version=lock.packages[""].version="1.0.0";
  fs.writeFileSync(path.join(root,"package.json"),JSON.stringify(pkg));
  fs.writeFileSync(path.join(root,"package-lock.json"),JSON.stringify(lock));
  fs.mkdirSync(path.join(root,"scripts"));
  fs.copyFileSync(path.join(source,"scripts/map-assets.json"),path.join(root,"scripts/map-assets.json"));
  assert.equal(readGameVersion(root).channel,"stable");
  return root;
}
