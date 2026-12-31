// A beta checkout still tests the last stable landing and package. Only the
// three version entries and channel differ in this disposable fixture.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readGameVersion} from "../erafield-version.mjs";
import {parseGameVersion} from "../../src/runtime/erafieldVersion.js";

const source=fileURLToPath(new URL("../../",import.meta.url));

// Beta can advance independently of main. This value only selects the test
// fixture. Production and every stable checkout still use package metadata.
export function fixtureVersion(html){
  const dialogs=[...html.matchAll(/<dialog\b[^>]*\sid="downloads"[^>]*>([\s\S]*?)<\/dialog>/g)];
  assert.equal(dialogs.length,1,"Expected one desktop download dialog");
  const headings=[...dialogs[0][1].matchAll(/<h3>Stable\b([\s\S]*?)<\/h3>/g)];
  assert.equal(headings.length,1,"Expected one stable version heading");
  const text=headings[0][1];
  assert.match(text,/^ [1-9]\d*\.\d+\.\d+$/,"Invalid stable fixture version");
  const version=parseGameVersion(text.slice(1),"stable");
  assert(version,"Invalid stable fixture version");
  return version.gameVersion;
}

export function stableTestRoot(t){
  const {channel}=readGameVersion(source);
  if(channel==="stable") return source;
  assert.equal(channel,"beta");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-stable-fixture-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const pkg=JSON.parse(fs.readFileSync(path.join(source,"package.json"),"utf8"));
  const lock=JSON.parse(fs.readFileSync(path.join(source,"package-lock.json"),"utf8"));
  pkg.erafieldChannel="stable";
  pkg.version=lock.version=lock.packages[""].version=fixtureVersion(fs.readFileSync(path.join(source,"erafield-site/index.html"),"utf8"));
  fs.writeFileSync(path.join(root,"package.json"),JSON.stringify(pkg));
  fs.writeFileSync(path.join(root,"package-lock.json"),JSON.stringify(lock));
  fs.mkdirSync(path.join(root,"scripts"));
  fs.copyFileSync(path.join(source,"scripts/map-assets.json"),path.join(root,"scripts/map-assets.json"));
  assert.equal(readGameVersion(root).channel,"stable");
  return root;
}
