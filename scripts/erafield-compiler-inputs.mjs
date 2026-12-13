// Materialize unapproved compiler outputs, not a game payload or installer.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { digest, safeRelative, validateInventory, verifyPayloadTree } from "./erafield-payload-stage.mjs";
import { verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const compare=(a,b)=>a<b?-1:a>b?1:0;
const row=(p,b)=>({path:p,bytes:b.length,sha256:digest(b)});
const json=v=>Buffer.from(JSON.stringify(v,null,2)+"\n");

function canonical(dir) {
  if (!path.isAbsolute(dir)||path.normalize(dir)!==dir) throw Error("Absolute normalized directory required.");
  const s=fs.lstatSync(dir), real=fs.realpathSync.native(dir);
  if (!s.isDirectory()||s.isSymbolicLink()||path.relative(real,dir)!=="") throw Error("Linked directory refused.");
  return real;
}
function contains(a,b) {
  const rel=path.relative(a,b);
  return !rel||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));
}

export function compilerOutputEntries(outputs) {
  const files=new Map();
  for (const o of outputs) {
    const name=safeRelative(o.fileName);
    if (name!=="index.html"&&(!name.startsWith("assets/")||/\.(?:pmtiles|geojson|map|exe|dll|node|html)$/i.test(name)||/(?:^|\/)cities-seed\.json$/i.test(name))) {
      throw Error("Unexpected compiler output: "+name);
    }
    const content=o.type==="chunk"?o.code:o.type==="asset"?o.source:null;
    if (typeof content!=="string"&&!(content instanceof Uint8Array)) throw Error("Invalid compiler output: "+name);
    const p="dist/"+name;
    if (files.has(p)) throw Error("Duplicate compiler output: "+p);
    const b=Buffer.from(content);
    if (!b.length) throw Error("Empty compiler output: "+p);
    files.set(p,b);
  }
  const index=files.get("dist/index.html");
  if (!index||!index.toString().includes('<meta name="erafield-private-renderer" content="desktop">')) throw Error("Missing private renderer marker.");
  if (![...files.keys()].some(p=>p.endsWith(".js"))) throw Error("Missing renderer JavaScript.");
  validateInventory([...files].map(([p,b])=>row(p,b)));
  return files;
}

export async function materializeCompilerInputs({sourceRoot,workspaceParent,compile,buildBundle,snapshot}) {
  const source=canonical(sourceRoot),parent=canonical(workspaceParent);
  if (contains(source,parent)||contains(parent,source)) throw Error("Compiler workspace must be disjoint.");
  const before=snapshot();
  const files=compilerOutputEntries(await compile());
  const workspace=fs.mkdtempSync(path.join(parent,"erafield-compiler-"));
  const input=path.join(workspace,"input");
  try {
    fs.mkdirSync(input);
    for (const [p,b] of [...files].sort(([a],[b])=>compare(a,b))) {
      const file=path.join(input,p);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,b,{flag:"wx"});
    }
    const bundlePath="server/scenarioDiplomacyReview.generated.mjs";
    const bundle=path.join(input,bundlePath);
    fs.mkdirSync(path.dirname(bundle));
    buildBundle(bundle);
    const stat=fs.lstatSync(bundle);
    if (!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||!stat.size||stat.size>32*1024*1024) throw Error("Invalid generated diplomacy bundle.");
    files.set(bundlePath,fs.readFileSync(bundle));
    const entries=[...files].map(([p,b])=>row(p,b)).sort((a,b)=>compare(a.path,b.path));
    verifyPrivateRenderer(path.join(input,"dist/index.html"),"desktop");
    verifyPayloadTree(input,entries);
    if (JSON.stringify(before)!==JSON.stringify(snapshot())) throw Error("Compiler source snapshot changed.");
    const receipt={status:"unreviewed-compiler-inputs",source:before,entries,runtimeAccepted:false,installerProduced:false};
    fs.writeFileSync(path.join(workspace,"compiler-receipt.json"),json(receipt),{flag:"wx"});
    return {workspace,input,receipt};
  } catch(error) {throw Error("Compiler materialization failed; preserved "+workspace,{cause:error});}
}

function gitSnapshot() {
  const git=(...args)=>execFileSync("git",args,{cwd:ROOT,encoding:"utf8",maxBuffer:16*1024*1024});
  const names=git("ls-files","-z","--cached","--others","--exclude-standard").split("\0").filter(p=>
    /^(?:src\/|scripts\/|electron\/|index\.html$|vite\.config\.ts$|package(?:-lock)?\.json$)/.test(p));
  const rows=[...new Set(names)].sort(compare).map(p=>{
    const f=path.join(ROOT,p),stat=fs.lstatSync(f);
    if (!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1) throw Error("Non-regular compiler source: "+p);
    return row(p,fs.readFileSync(f));
  });
  return {head:git("rev-parse","HEAD").trim(),trackedAndNewCodeSha256:digest(json(rows)),
    status:git("status","--porcelain","-uall"),node:process.version};
}
if (process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length!==3||!path.isAbsolute(process.argv[2])) throw Error("Supply one absolute external workspace parent.");
    if (Object.keys(process.env).some(k=>k.toUpperCase().startsWith("VITE_"))) throw Error("Unexpected VITE environment override.");
    for (const file of [".env",".env.local",".env.erafield-desktop",".env.erafield-desktop.local"]) {
      if (fs.existsSync(path.join(ROOT,file))) throw Error("Unreviewed desktop environment file: "+file);
    }
    const {compilePrivateDesktop}=await import("./erafield-compile-desktop.mjs");
    const {buildScenarioDiplomacyServerBundle}=await import("./package-desktop.mjs");
    const result=await materializeCompilerInputs({sourceRoot:ROOT,workspaceParent:process.argv[2],
      compile:compilePrivateDesktop,buildBundle:buildScenarioDiplomacyServerBundle,snapshot:gitSnapshot});
    console.log(JSON.stringify({workspace:result.workspace,entries:result.receipt.entries.length,status:result.receipt.status}));
  } catch(error) {console.error(error.message);if(error.cause)console.error(error.cause.message);process.exitCode=1;}
}
