import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {stageRootStaticAssets} from "../scripts/erafield-web-preview.mjs";
const fixture=t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"ef-root-static-"));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const files=["logo.png","assets/colors.json","offline-relief/SOURCE.txt"];
 for(let z=0;z<=3;z++)for(let y=0;y<2**z;y++)for(let x=0;x<2**z;x++)files.push("offline-relief/"+z+"/"+y+"/"+x+".jpg");
 for(const rel of [...files,"assets/overture-physical.pmtiles","assets/unknown.txt"]){
  const dst=path.join(root,"play",rel);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,rel);
 }
 return {root,files};
};
test("root aliases copy exact bounded UI and fallback assets, never physical archives",t=>{
 const {root,files}=fixture(t),rows=stageRootStaticAssets(root);
 assert.deepEqual(rows.map(x=>x.path).sort(),files.sort());
 for(const e of rows)assert.equal(fs.readFileSync(path.join(root,e.path),"utf8"),e.path);
 assert.ok(!fs.existsSync(path.join(root,"assets/overture-physical.pmtiles")));
 assert.ok(!fs.existsSync(path.join(root,"assets/unknown.txt")));
 assert.throws(()=>stageRootStaticAssets(root),/destination exists/);
});
test("missing required alias refuses before writing any root assets",t=>{
 const {root}=fixture(t);
 fs.unlinkSync(path.join(root,"play/offline-relief/3/7/7.jpg"));
 assert.throws(()=>stageRootStaticAssets(root));
 assert.deepEqual(fs.readdirSync(root),["play"]);
});
