// Local-only, exact byte splitting for static hosting. No network, publication,
// fallback provider or release approval. A complete archive is never bundled
// into the browser's JS or fetched whole at runtime.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {SITE_FILE_LIMIT_BYTES} from "./stage-map-assets.mjs";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
export function stageWebPhysicalArchives({root=ROOT, assetRoot=root, outDir}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root,"scripts/map-assets.web.json"),"utf8"));
  const desktop = JSON.parse(fs.readFileSync(path.join(root,"scripts/map-assets.json"),"utf8"));
  const keys = ["physical-relief","overture-physical"];
  if (Object.keys(manifest.physicalArchives ?? {}).sort().join() !== keys.slice().sort().join()) throw Error("Physical web pins incomplete");
  const results = [];
  for (const key of keys) {
    const p = manifest.physicalArchives[key], name = key+".pmtiles", rel = "public/assets/"+name;
    const native = desktop.assets.find(e=>e.path===rel);
    if (!native || native.bytes!==p.bytes || native.sha256!==p.sha256 ||
        p.chunkBytes!==1048576 || !/^[a-f0-9]{64}$/.test(p.indexSha256)) throw Error("Physical web/desktop pin mismatch: "+key);
    const file = path.join(assetRoot,rel), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size!==p.bytes) throw Error("Invalid physical archive input: "+key);
    const dst = path.join(outDir,"assets",name+".parts-"+p.sha256);
    if (fs.existsSync(dst) || fs.existsSync(dst+".partial")) throw Error("Physical web output already exists: "+key);
    fs.mkdirSync(dst+".partial",{recursive:true});
    const fd = fs.openSync(file,"r"), whole=createHash("sha256"), buffer=Buffer.allocUnsafe(p.chunkBytes), chunks=[];
    let size=0;
    try {
      while(size<p.bytes){
        const want=Math.min(p.chunkBytes,p.bytes-size);
        let got=0;
        while(got<want){const n=fs.readSync(fd,buffer,got,want-got,null);if(!n)throw Error("Truncated physical archive");got+=n;}
        const b=buffer.subarray(0,got);whole.update(b);size+=got;
        const i=chunks.length;chunks.push(sha(b));
        fs.writeFileSync(path.join(dst+".partial","part-"+String(i).padStart(6,"0")+".bin"),b,{flag:"wx"});
      }
      if (fs.fstatSync(fd).size!==p.bytes || whole.digest("hex")!==p.sha256) throw Error("Physical archive hash mismatch: "+key);
    } finally {fs.closeSync(fd);}
    const index=Buffer.from(JSON.stringify({format:"erafield-pmtiles-chunks-v1",sha256:p.sha256,bytes:p.bytes,chunkBytes:p.chunkBytes,chunks}));
    if (index.length>SITE_FILE_LIMIT_BYTES || sha(index)!==p.indexSha256) throw Error("Physical archive index pin mismatch: "+key);
    fs.writeFileSync(path.join(dst+".partial","index.json"),index,{flag:"wx"});
    fs.renameSync(dst+".partial",dst);
    results.push({key,bytes:size,sha256:p.sha256,indexSha256:p.indexSha256,chunks:chunks.length});
  }
  return results;
}
export function assertStaticWebBudget(dir) {
  let files=0,bytes=0,maxFile=0;
  const visit=folder=>{
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      const p=path.join(folder,entry.name);
      if(entry.isDirectory())visit(p);
      else {
        if(!entry.isFile()||entry.isSymbolicLink())throw Error("Non-regular static asset: "+p);
        const size=fs.statSync(p).size;
        if(size>SITE_FILE_LIMIT_BYTES)throw Error("Static asset exceeds 25 MiB: "+p);
        files++;bytes+=size;maxFile=Math.max(maxFile,size);
      }
    }
  };
  visit(dir);if(files>20000)throw Error("Static site exceeds conservative 20,000-file budget");
  return {files,bytes,maxFile};
}
