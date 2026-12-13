// Compile and inspect a text-only QA fixture using verified local archives.
// Never installs, launches a fixture, builds the game or changes release approval.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {auditToolchainArchives} from "./erafield-offline-toolchain.mjs";
import {digest} from "./erafield-payload-stage.mjs";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const PRIVACY_SHA="e271ef312f9c05effa4ce781d8498b930890f88727677ef1eb33280af60edbf5";
const FIXTURE=String.raw`Unicode true
Name "erafield offline compiler QA fixture"
OutFile "fixture-only.exe"
RequestExecutionLevel user
InstallDir "$TEMP\erafield-qa-fixture-do-not-run"
!include MUI2.nsh
!include installer.nsh
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro customPageAfterChangeDir
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Section
  SetOutPath "$INSTDIR"
  File "fixture.txt"
SectionEnd
`;
function regularTree(root) {
  const files=[];
  function walk(dir) {
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const file=path.join(dir,entry.name),s=fs.lstatSync(file);
      if(s.isSymbolicLink()||(!s.isDirectory()&&(!s.isFile()||s.nlink!==1))) throw Error("Unexpected linked/non-regular fixture input.");
      if(s.isDirectory()) walk(file); else files.push(file);
    }
  }
  walk(root);return files;
}
function contains(a,b) {
  const rel=path.relative(a,b);
  return !rel||(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep));
}
function main() {
  if(process.platform!=="win32"||process.argv.length!==7) throw Error("Supply external workspace parent and exactly four local tool archives on Windows.");
  const [parent,...archives]=process.argv.slice(2);
  if(!path.isAbsolute(parent)||path.normalize(parent)!==parent||path.relative(fs.realpathSync.native(parent),parent)!==""||
      !fs.lstatSync(parent).isDirectory()||contains(ROOT,parent)||contains(parent,ROOT)) throw Error("Separate canonical fixture workspace required.");
  const audit=auditToolchainArchives(ROOT,archives);
  // 7za extracts the pinned build archives, but does not support NSIS.
  // Use only the already installed full 7-Zip reader for fixture inspection.
  if(!process.env.ProgramFiles) throw Error("Full local 7-Zip installation required for fixture inspection.");
  const readerRoot=path.join(process.env.ProgramFiles,"7-Zip");
  const reader=path.join(readerRoot,"7z.exe"),readerDll=path.join(readerRoot,"7z.dll");
  const readerEvidence=[reader,readerDll].map(file=>{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||path.relative(fs.realpathSync.native(file),file)!=="") throw Error("Non-regular local 7-Zip reader.");
    return {name:path.basename(file),bytes:stat.size,sha256:digest(fs.readFileSync(file))};
  });
  const privacy=fs.readFileSync(path.join(ROOT,"build-erafield/installer.nsh"));
  if(digest(privacy)!==PRIVACY_SHA) throw Error("Privacy include changed; review fixture before compilation.");
  const workspace=fs.mkdtempSync(path.join(parent,"erafield-nsis-fixture-"));
  const write=(name,bytes)=>fs.writeFileSync(path.join(workspace,name),bytes,{flag:"wx"});
  const temp=path.join(workspace,"temp"),fixture=path.join(workspace,"fixture"),nsis=path.join(workspace,"nsis"),inspect=path.join(workspace,"inspection");
  for(const p of [temp,fixture,nsis,inspect]) fs.mkdirSync(p);
  const system=process.env.SystemRoot;
  if(!system||!path.isAbsolute(system)) throw Error("Windows system directory unavailable.");
  const env={SystemRoot:system,WINDIR:system,PATH:path.join(system,"System32"),TEMP:temp,TMP:temp};
  const run=(exe,args,cwd=workspace)=>execFileSync(exe,args,{cwd,env,windowsHide:true,timeout:120000,maxBuffer:16*1024*1024});
  try {
    write("toolchain-audit.json",JSON.stringify(audit,null,2)+"\n");
    const tar=path.join(system,"System32","tar.exe");
    const names=run(tar,["-tf",archives[3]]).toString().trim().split(/\r?\n/).sort();
    const expected=["7zip/","7zip/LICENSE.txt","7zip/bin/","7zip/bin/7za.ps1","7zip/bin/7za.exe","7zip/COPYING"].sort();
    if(JSON.stringify(names)!==JSON.stringify(expected)) throw Error("Unexpected 7zip archive inventory.");
    run(tar,["-xf",archives[3],"-C",workspace]);
    regularTree(path.join(workspace,"7zip"));
    const extractor=path.join(workspace,"7zip","bin","7za.exe");
    write("nsis-extract.log",run(extractor,["x",archives[1],"-o"+nsis,"-y"]));
    regularTree(nsis);
    const compiler=path.join(nsis,"Bin","makensis.exe");
    env.NSISDIR=nsis;
    const payload=Buffer.from("erafield offline installer compiler QA only.\nNo application or geographic assets.\n");
    write("fixture/fixture.txt",payload);
    write("fixture/installer.nsh",privacy);
    write("fixture/fixture.nsi",FIXTURE);
    write("nsis-compile.log",run(compiler,["/NOCONFIG","/V3","fixture.nsi"],fixture));
    const installer=path.join(fixture,"fixture-only.exe");
    const bytes=fs.readFileSync(installer);
    if(bytes.subarray(0,2).toString()!=="MZ") throw Error("Fixture PE output missing.");
    write("fixture-archive.log",run(reader,["l",installer]));
    write("fixture-extract.log",run(reader,["x",installer,"-o"+inspect,"-y"]));
    const files=regularTree(inspect);
    const extractedFiles=files.map(p=>path.relative(inspect,p).replaceAll(path.sep,"/")).sort();
    if(JSON.stringify(extractedFiles)!==JSON.stringify(["$PLUGINSDIR/nsDialogs.dll","fixture.txt"])) throw Error("Unexpected fixture contents.");
    if(!fs.readFileSync(path.join(inspect,"fixture.txt")).equals(payload)||
      !fs.readFileSync(path.join(inspect,"$PLUGINSDIR","nsDialogs.dll")).equals(fs.readFileSync(path.join(nsis,"Plugins","x86-unicode","nsDialogs.dll")))) throw Error("Fixture payload/plugin mismatch.");
    const receipt={status:"synthetic-nsis-compile-and-inspect",fixtureSha256:digest(bytes),fixtureBytes:bytes.length,
      payloadSha256:digest(payload),compilerSha256:digest(fs.readFileSync(compiler)),privacyIncludeSha256:digest(privacy),
      extractedFiles,
      readerEvidence,readerProvenanceAccepted:false,
      installerLaunched:false,gameIncluded:false,toolchainAccepted:false};
    write("fixture-receipt.json",JSON.stringify(receipt,null,2)+"\n");
    console.log(JSON.stringify({workspace,...receipt},null,2));
  } catch(error) {
    console.error("Fixture workspace preserved: "+workspace);
    if(error.stdout) console.error(error.stdout.toString());
    if(error.stderr) console.error(error.stderr.toString());
    throw error;
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {main();}catch(error){console.error(error.message);process.exitCode=1;}
}
