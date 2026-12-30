// Local lock-integrity verified runtime inputs, never npm install or approval.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {t} from "tar";
import {runtimePlan,PRIVATE_RUNTIME_ENTRY_FILES} from "./erafield-runtime-manifest.mjs";
import {digest,safeRelative,validateInventory,verifyPayloadTree} from "./erafield-payload-stage.mjs";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const json=v=>Buffer.from(JSON.stringify(v,null,2)+"\n");
const compare=(a,b)=>a<b?-1:a>b?1:0;
const row=(p,b)=>({path:p,bytes:b.length,sha256:digest(b)});
function canonical(dir) {
  if(!path.isAbsolute(dir)||path.normalize(dir)!==dir||path.relative(fs.realpathSync.native(dir),dir)!==""||
    !fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink()) throw Error("Canonical absolute directory required.");
  return dir;
}
function contains(a,b) {
  const rel=path.relative(a,b);
  return !rel||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));
}
function readRegular(file,max=32*1024*1024) {
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max||
      path.relative(fs.realpathSync.native(file),file)!=="") throw Error("Non-regular input: "+file);
  return fs.readFileSync(file);
}
export function cacheContentPath(cache,integrity) {
  const m=/^(sha256|sha384|sha512)-([A-Za-z0-9+/=]+)$/.exec(integrity);
  if(!m) throw Error("Unsupported npm archive integrity.");
  const hash=Buffer.from(m[2],"base64");
  if(hash.length!==Number(m[1].slice(3))/8||hash.toString("base64")!==m[2]) throw Error("Invalid npm archive integrity.");
  const h=hash.toString("hex");
  return path.join(cache,"content-v2",m[1],h.slice(0,2),h.slice(2,4),h.slice(4));
}
const devDot=/^(?:\.github\/[^.][A-Za-z0-9_./-]*|(?:test\/)?\.(?:eslintrc(?:\.js)?|nycrc|npmignore|travis\.yml|editorconfig|jekyll-metadata|codeclimate\.yml))$/;
export async function readRuntimeTarball(bytes,integrity,location,expected) {
  const [algorithm,hash]=integrity.split("-");
  if(!/^(sha256|sha384|sha512)$/.test(algorithm)||createHash(algorithm).update(bytes).digest("base64")!==hash) throw Error("Runtime archive integrity mismatch: "+location);
  const files=new Map(),omitted=[],seen=new Set();
  let total=0;
  await new Promise((resolve,reject)=>{
    const parser=t({strict:true,onReadEntry(e){
      try {
        if(e.type!=="File"||!e.path.startsWith("package/")) throw Error("Unexpected tar entry: "+e.path);
        const relative=e.path.slice(8);
        if(relative.split("/").some(p=>!p||p==="."||p==="..")||relative.includes("\\")) throw Error("Unsafe tar entry: "+relative);
        if(seen.has(relative.toLowerCase())) throw Error("Duplicate tar entry: "+relative);
        seen.add(relative.toLowerCase());
        if(seen.size>10000||!Number.isSafeInteger(e.size)||e.size<0||e.size>32*1024*1024||(total+=e.size)>128*1024*1024) throw Error("Oversized npm archive.");
        if(devDot.test(relative)||/\.map$/i.test(relative)){omitted.push(relative);return;}
        const target=safeRelative(location+"/"+relative);
        if(/\.(?:exe|dll|node|bat|cmd|ps1)$/i.test(target)||relative.split("/").includes("node_modules")) throw Error("Unexpected native or nested package input: "+relative);
        const chunks=[];
        e.on("data",b=>chunks.push(b));
        e.on("end",()=>{
          const data=Buffer.concat(chunks);
          if(data.length!==e.size){reject(Error("Tar entry size mismatch: "+relative));return;}
          files.set(target,data);
        });
      } catch(error){reject(error);}
    }});
    parser.on("error",reject);
    parser.on("end",resolve);
    parser.end(bytes);
  });
  const metadata=JSON.parse(files.get(location+"/package.json")||"null");
  if(metadata?.name!==expected.name||metadata?.version!==expected.version) throw Error("Runtime archive identity mismatch: "+location);
  return {files,omitted:omitted.sort(compare)};
}

// Explicit static candidate scope: code/data, local fonts and reviewed erafield identity assets only.
// Committed flag/NOAA relief sets retain their source notices; models, audio,
// restricted map geometry, inherited brand art and website remain excluded.
export function staticCandidatePath(p) {
  if(/^public\/offline-atlas\/(?:streets\.pmtiles|earth\.pmtiles|SOURCE\.txt)$/.test(p)) return "dist/"+p.slice(7);
  if(p==="build-erafield/icon.png") return "dist/logo.png";
  if(/^public\/branding\/beta\/erafield-beta-(?:compact-(?:16|32|48|128|256|512)|label-(?:128|512))\.png$/.test(p)) return "dist/"+p.slice(7);
  if(["public/manifest.json","public/icon-16.png","public/icon-32.png","public/icon-48.png","public/icon-192.png","public/icon-512.png"].includes(p)) return "dist/"+p.slice(7);
  if(/^public\/flags\/(?:README\.md|[a-z0-9-]+\.svg|w160\/[a-z0-9-]+\.png)$/.test(p)||
    /^public\/offline-relief\/(?:SOURCE\.txt|(?:0\/0\/0|1\/[01]\/[01]|2\/[0-3]\/[0-3]|3\/[0-7]\/[0-7])\.jpg)$/.test(p)) return "dist/"+p.slice(7);
  if(["public/brands/erafield-twins.svg","public/brands/commandcode.svg","public/brands/README.md"].includes(p)) return "dist/"+p.slice(7);
  if(p==="public/assets/colors.json"||/^public\/lang\/(?:prompts\/)?[A-Za-z0-9_-]+\.json$/.test(p)||
    /^public\/fonts\/(?:[A-Za-z0-9_-]+\.woff2|OFL-[A-Za-z0-9_-]+\.txt|fonts\.css)$/.test(p)) return "dist/"+p.slice(7);
  return null;
}
export async function materializeRuntimeInputs({sourceRoot,cacheRoot,workspaceParent,staticEntries}) {
  const source=canonical(sourceRoot),cache=canonical(cacheRoot),parent=canonical(workspaceParent);
  for(const [a,b] of [[source,cache],[source,parent],[cache,parent]]) if(contains(a,b)||contains(b,a)) throw Error("Runtime input roots must be disjoint.");
  const pkg=readRegular(path.join(source,"package.json")),lock=readRegular(path.join(source,"package-lock.json"));
  const plan=runtimePlan(JSON.parse(pkg),JSON.parse(lock)),files=new Map(),archives=[];
  for(const [location,expected] of Object.entries(plan.packages)) {
    const bytes=readRegular(cacheContentPath(cache,expected.integrity));
    const result=await readRuntimeTarball(bytes,expected.integrity,location,expected);
    for(const [p,b] of result.files) files.set(p,b);
    archives.push({location,...expected,archiveBytes:bytes.length,archiveSha256:digest(bytes),omitted:result.omitted});
  }
  for(const p of PRIVATE_RUNTIME_ENTRY_FILES) if(!files.has(p)) throw Error("Missing required runtime entry: "+p);
  const staticReceipt=[];
  for(const {sourcePath,bytes,blob} of staticEntries) {
    const target=staticCandidatePath(sourcePath);
    if(!target||!Buffer.isBuffer(bytes)||files.has(target)||!bytes.length) throw Error("Unexpected static candidate: "+sourcePath);
    if(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")!==blob) throw Error("Static Git blob mismatch: "+sourcePath);
    files.set(target,bytes);staticReceipt.push({sourcePath,blob,...row(target,bytes)});
  }
  const entries=[...files].map(([p,b])=>row(p,b)).sort((a,b)=>compare(a.path,b.path));
  validateInventory(entries);
  const workspace=fs.mkdtempSync(path.join(parent,"erafield-runtime-inputs-")),input=path.join(workspace,"input");
  try{
    fs.mkdirSync(input);
    for(const [p,b] of files){const f=path.join(input,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b,{flag:"wx"});}
    verifyPayloadTree(input,entries);
    const receipt={status:"unreviewed-runtime-static-inputs",packageSha256:digest(pkg),lockSha256:digest(lock),
      archives,staticCandidates:staticReceipt.sort((a,b)=>compare(a.path,b.path)),entries,approved:false,installerProduced:false};
    fs.writeFileSync(path.join(workspace,"runtime-input-receipt.json"),json(receipt),{flag:"wx"});
    return {workspace,input,receipt};
  }catch(error){throw Error("Runtime input workspace preserved: "+workspace,{cause:error});}
}
function trackedStaticEntries(){
  const git=(...args)=>execFileSync("git",args,{cwd:ROOT,maxBuffer:32*1024*1024});
  if(git("status","--porcelain","-uall","--","public","build-erafield/icon.png").length) throw Error("Static source changes require review.");
  return git("ls-tree","-r","-z","HEAD","--","public","build-erafield/icon.png").toString().split("\0").filter(Boolean).flatMap(line=>{
    const m=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(line);
    if(!m||!staticCandidatePath(m[2])) return [];
    return [{sourcePath:m[2],blob:m[1],bytes:git("cat-file","blob",m[1])}];
  });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==4) throw Error("Supply absolute npm content cache root and external workspace parent.");
    const result=await materializeRuntimeInputs({sourceRoot:ROOT,cacheRoot:process.argv[2],workspaceParent:process.argv[3],staticEntries:trackedStaticEntries()});
    console.log(JSON.stringify({workspace:result.workspace,entries:result.receipt.entries.length,packages:result.receipt.archives.length,staticCandidates:result.receipt.staticCandidates.length,status:result.receipt.status}));
  }catch(error){console.error(error.message);if(error.cause)console.error(error.cause.message);process.exitCode=1;}
}
