// Build-only dependency. The hosted compiler is never added to the application image.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";

const url="https://api.nuget.org/v3-flatcontainer/microsoft.net.compilers.toolset/4.14.0/microsoft.net.compilers.toolset.4.14.0.nupkg";
// SHA-512 from the NuGet catalog, plus the inspected net472 tree and executable pins.
const packageHash="h5GExC3fx0fm0qHw8rQ6y5c0uk6cCiAsorLl9Hq/9VlotEvsv/oW60RNo8HOYApv66kNqJq4Bg/TkSAsgQAwbQ==";
const treeHash="be4bbbb3df6ab4a2484e5aa3ad7bc5c46130b7ff5b766a0de3bbcfbe0e29b9ba";
export const hostedCscHash="2dc1461b1a6e95be9c1beceb4b263141b7bb90e704029344a0c2d1a5693d9007";
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
export const hostedCompilerPath=temp=>path.join(temp,"roslyn","tasks","net472","csc.exe");

export function checkHostedCompiler(csc){
 const root=path.dirname(csc);
 assert(path.isAbsolute(csc)&&path.basename(csc)==="csc.exe"&&path.relative(root,fs.realpathSync.native(root))==="","Invalid compiler location");
 const rows=[];
 function walk(folder){
  for(const entry of fs.readdirSync(folder)){
   const file=path.join(folder,entry),stat=fs.lstatSync(file);
   assert(!stat.isSymbolicLink(),"Linked compiler input");
   if(stat.isDirectory()){walk(file);continue;}
   assert(stat.isFile()&&stat.nlink===1&&stat.size<=32*1024*1024,"Invalid compiler input");
   rows.push([path.relative(root,file).split(path.sep).join("/"),hash(fs.readFileSync(file))]);
  }
 }
 walk(root);
 rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
 assert.equal(rows.find(([n])=>n==="csc.exe")?.[1],hostedCscHash,"Hosted compiler digest mismatch");
 assert.equal(hash(JSON.stringify(rows)),treeHash,"Hosted compiler dependency mismatch");
}

export async function provisionCompiler(temp,request=fetch){
 assert(process.platform==="win32"&&path.isAbsolute(temp),"Windows toolchain requires a Windows runner");
 const dir=path.join(temp,"roslyn"),archive=path.join(dir,"compiler.nupkg");
 const response=await request(url,{redirect:"error",signal:AbortSignal.timeout(120000)});
 assert.equal(response.status,200,"Cannot fetch pinned Microsoft compiler");
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.equal(createHash("sha512").update(bytes).digest("base64"),packageHash,"Microsoft compiler package digest mismatch");
 fs.mkdirSync(dir);
 fs.writeFileSync(archive,bytes,{flag:"wx"});
 execFileSync(path.join(process.env.SystemRoot,"System32","tar.exe"),["-xf",archive,"-C",dir,"tasks/net472"],{windowsHide:true});
 const csc=hostedCompilerPath(temp);
 checkHostedCompiler(csc);
 return csc;
}
