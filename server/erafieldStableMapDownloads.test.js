import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {test} from "node:test";
import {stableSetupPins} from "../scripts/erafield-build-windows-release.mjs";
import {renderStablePosix} from "../scripts/erafield-stable-unix.mjs";
import {geographyPin,geographyTag,mapParts,partSize} from "../scripts/stable/map-downloads.mjs";

const sha=data=>createHash("sha256").update(data).digest("hex");
const map=fs.readFileSync(new URL("../scripts/map-assets.json",import.meta.url));
const review={archive:sha("archive"),payload:sha("payload")};

test("stable installers share the exact nine reviewed map parts and offline links",()=>{
  assert.equal(sha(map),geographyPin);
  assert.equal(geographyTag,"beta-v0.2.3");
  const parts=new Map();
  for(const entry of JSON.parse(map).assets){
    const rows=mapParts(entry);
    assert.equal(rows.reduce((sum,row)=>sum+row.bytes,0),entry.bytes);
    for(const row of rows){
      if(parts.has(row.path))assert.deepEqual(row,parts.get(row.path));
      parts.set(row.path,row);
    }
  }
  const rows=[...parts.values()].sort((a,b)=>a.path<b.path?-1:1);
  assert.equal(rows.length,9);
  // SHA-256 of sorted {path,bytes,sha256} from the verified beta-v0.2.3 desktop index.
  assert.equal(sha(JSON.stringify(rows)),"48392ac379da2bdac09e4a186325900d0310f2bcc40ee3826b696f25565af3b8");
  const windows=stableSetupPins(map);
  const website=fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url),"utf8");
  assert.ok(windows.includes('MapTag="'+geographyTag+'"'));
  assert.equal(windows.match(/new Entry\(/g).length,9);
  for(const row of rows){
    assert.ok(windows.includes('new Entry("'+row.path+'",'+row.bytes+'L,"'+row.sha256+'")'));
    assert.ok(website.includes("https://github.com/erafield/erafield/releases/download/"+geographyTag+"/"+row.path));
  }
  for(const target of ["darwin-arm64","linux-x64"]){
    const script=renderStablePosix({target,version:"1.0.0",review,map});
    assert.ok(script.includes("https://github.com/erafield/erafield/releases/download/"+geographyTag+"/$name"));
    assert.equal(script.match(/^  check_part erafield-geo-/gm).length,9);
    for(const row of rows)assert.ok(script.includes("check_part "+row.path+" "+row.bytes+" "+row.sha256));
  }
});

test("stable installers reject unreviewed delivery pins",()=>{
  assert.throws(()=>stableSetupPins(Buffer.concat([map,Buffer.from("\n")])),/Unknown stable geography/);
  const entry={sha256:sha("unknown map"),bytes:partSize+1};
  assert.throws(()=>mapParts(entry),/Unreviewed map part/);
  assert.throws(()=>mapParts(entry,{[entry.sha256]:[sha("first")]}),/Unreviewed map part/);
  assert.throws(()=>mapParts({...entry,bytes:0}));
  assert.throws(()=>mapParts({...entry,sha256:"../file"}));
});
