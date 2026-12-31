import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {parseGameVersion} from "../src/runtime/erafieldVersion.js";
import {verifyWindowsBuildPlan,installerPlan,renderInstallerScript,renderInstallVerifier,normalizedRows,normalizedNsisRows,versionOrder,nsisLiteral,deriveReviewedImageRows} from "../scripts/erafield-windows-install-plan.mjs";
import {verifyWorkshopEvidence,verifyInstallImage,verifyNsisTree,assembleReviewedInstallImage} from "../scripts/erafield-build-windows-release.mjs";
const h=b=>createHash("sha256").update(b).digest("hex"),enc=v=>Buffer.from(JSON.stringify(v));
const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // Ephemeral fixture authority only.
const commit="a".repeat(40),tree="b".repeat(40),prev="c".repeat(40),d="d".repeat(64),version="0.1.0-alpha.1",expected={channel:"beta",gameVersion:version,sourceCommit:commit};
const id=(v=version,sha=commit)=>({schemaVersion:1,...parseGameVersion(v),platform:"desktop",build:"123",sourceState:"clean",sourceCommit:sha,baseCommit:sha});
const rows=names=>names.slice().sort().map(p=>({path:p,bytes:64,sha256:d}));
const imageRows=rows(["LICENSE","LICENSES.chromium.html","erafield.exe","version","resources/app.asar","resources/erafield-connected-admission/admission.json","resources/erafield-connected-admission/trusted-stage-receipt.json","resources/erafield-connected-admission/verify-profile-acl.exe"]);
const archiveRows=rows(["package.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json","electron/erafieldDesktopGate.cjs","dist/index.html","dist/assets/erafield-build.json","scripts/map-assets.json"]);
function fixture(predecessor=true){
 const p={schema:"erafield-windows-build/1",identity:id(),sourceTree:tree,electronDistribution:rows(["electron.exe","version","LICENSE","LICENSES.chromium.html","resources/default_app.asar"]),image:structuredClone(imageRows),archiveInventory:structuredClone(archiveRows),admissionSha256:d,nsis:rows([".DS_Store","Bin/makensis.exe"]),cscSha256:d,predecessor:predecessor?{identity:id("0.1.0-alpha.0",prev),rows:rows(["erafield.exe","resources/app.asar","uninstall.exe"])}:null,evidence:Object.fromEntries(["runtimeSha256","geographyRightsSha256","packagingReviewSha256","toolchainReviewSha256","profileCompatibilitySha256","freshGeographyProvisioningSha256"].map(x=>[x,d]))};
 const options=()=>{const bytes=enc(p);return {bytes,signature:sign(null,bytes,privateKey),publicKey:publicKey.export({format:"pem",type:"spki"}),expectedKeySha256:h(publicKey.export({format:"der",type:"spki"})),expected,expectedTree:tree};};
 return {p,options};
}
test("signed plans allow only the installed archive up to 384 MiB in both image generations",()=>{
 const f=fixture(),outer="resources/app.asar",cap=384*1024*1024;
 for(const inventory of [f.p.image,f.p.predecessor.rows]){
  const archive=inventory.find(r=>r.path===outer);
  for(const size of [357255082,cap]){
   archive.bytes=size;
   verifyWindowsBuildPlan(f.options());
  }
  archive.bytes=cap+1;
  assert.throws(()=>verifyWindowsBuildPlan(f.options()),/Invalid payload entry/);
  archive.bytes=cap;
  const ordinary=inventory.find(r=>r.path==="erafield.exe");
  ordinary.bytes=256*1024*1024+1;
  assert.throws(()=>verifyWindowsBuildPlan(f.options()),/Invalid payload entry/);
  ordinary.bytes=64;
 }
 f.p.archiveInventory.push({path:outer,bytes:256*1024*1024+1,sha256:d});
 assert.throws(()=>verifyWindowsBuildPlan(f.options()),/Invalid payload entry/);
});
test("archive allowance excludes aliases, tools and generic rows and keeps the 2 GiB image limit",()=>{
 const mib=1024*1024,outer="resources/app.asar",image={image:true};
 const large=path=>[{path,bytes:256*mib+1,sha256:d}];
 for(const name of ["Resources/app.asar","resources/App.asar","nested/resources/app.asar","resources/app.asar.bak"]){
  assert.throws(()=>normalizedRows(large(name),image),/Invalid payload entry/);
 }
 assert.throws(()=>normalizedRows(large(outer)),/Invalid payload entry/);
 assert.throws(()=>normalizedNsisRows(large(outer)),/Invalid payload entry/);
 const full=rows(["a","b","c","d","e","f","g",outer]);
 for(const row of full)row.bytes=(row.path===outer?384:row.path==="g"?128:256)*mib;
 normalizedRows(full,image);
 full.find(r=>r.path==="g").bytes++;
 assert.throws(()=>normalizedRows(full,image),/exceeds size limit/);
});
test("signed build plan binds actual canonical desktop identity, image, admission, predecessor and tool pins",()=>{
 const f=fixture(),p=verifyWindowsBuildPlan(f.options()),c=installerPlan(p);
 assert.equal(c.directory,"erafield-beta");assert.equal(c.displayName,"erafield Beta");
 assert.equal(c.artifactName,"erafield-beta-0.1.0-alpha.1-setup.exe");
 assert.equal(c.backupName,"erafield-beta.backup-"+prev.slice(0,12));
 assert.equal(verifyWindowsBuildPlan(fixture(false).options()).predecessor,null);
});
test("rejects wrong authority, altered signature, tree, source, channel and development release",()=>{
 const f=fixture(),o=f.options();
 assert.throws(()=>verifyWindowsBuildPlan({...o,expectedKeySha256:"f".repeat(64)}),/authority mismatch/);
 assert.throws(()=>verifyWindowsBuildPlan({...o,bytes:Buffer.concat([o.bytes,Buffer.from(" ")])}),/signature/);
 assert.throws(()=>verifyWindowsBuildPlan({...o,expectedTree:"e".repeat(40)}),/identity mismatch/);
 assert.throws(()=>verifyWindowsBuildPlan({...o,expected:{...expected,sourceCommit:prev}}),/identity mismatch/);
 assert.throws(()=>verifyWindowsBuildPlan({...o,expected:{...expected,channel:"stable"}}),/reviewed release/);
 assert.throws(()=>verifyWindowsBuildPlan({...o,expected:{...expected,gameVersion:"0.1.0-alpha.0"}}),/reviewed release/);
});
test("refuses unsigned admission, missing review and invalid or non-increasing predecessor",()=>{
 const f=fixture();f.p.admissionSha256="e".repeat(64);assert.throws(()=>verifyWindowsBuildPlan(f.options()),/Admission pin mismatch/);
 const g=fixture();g.p.evidence.geographyRightsSha256=null;assert.throws(()=>verifyWindowsBuildPlan(g.options()),/Missing independent/);
 const k=fixture();k.p.predecessor.identity=id(version,prev);assert.throws(()=>verifyWindowsBuildPlan(k.options()),/non-increasing/);
 const l=fixture();l.p.predecessor.rows.pop();assert.throws(()=>verifyWindowsBuildPlan(l.options()),/Incomplete predecessor/);
 const helper=fixture();helper.p.image=helper.p.image.filter(r=>!r.path.endsWith("/verify-profile-acl.exe"));assert.throws(()=>verifyWindowsBuildPlan(helper.options()),/Incomplete admitted application image/);
 const m=fixture();m.p.archiveInventory=m.p.archiveInventory.filter(r=>r.path!=="electron/erafieldDesktopGate.cjs");assert.throws(()=>verifyWindowsBuildPlan(m.options()),/Incomplete admitted archive/);
});
test("semantic channel ordering does not use lexical version comparison",()=>{
 for(const [a,b] of [["0.1.0-alpha.10","0.1.0-alpha.2"],["0.1.0-beta.1","0.1.0-alpha.99"],["0.1.0","0.1.0-rc.3"],["0.2.0-alpha.1","0.1.999"]])assert.equal(versionOrder(a,b),1);
 assert.equal(versionOrder("0.1.0","0.1.0"),0);assert.equal(versionOrder("0.1.0-alpha.1","0.1.0-alpha.2"),-1);
 assert.throws(()=>versionOrder("latest","0.1.0"),/Invalid game version/);
});
test("installer inventory refuses traversal, case collision, private profile and unknown executable metadata",()=>{
 for(const p of ["../evil","resources/CON.exe","resources/profile/data.bin","resources/chromium/x","uninstall.exe"]){
  assert.throws(()=>normalizedRows(rows([p]),{image:true}),/Unsafe payload path|Private data path|Unexpected image/);
 }
 assert.throws(()=>normalizedRows(rows(["resources/A/x","resources/a/y"]),{image:true}),/Case-colliding/);
 assert.throws(()=>normalizedRows([{...rows(["erafield.exe"])[0],extra:true}],{image:true}),/Unexpected inventory fields/);
 assert.doesNotThrow(()=>normalizedNsisRows(rows([".DS_Store","Bin/makensis.exe"])));
 assert.throws(()=>normalizedNsisRows(rows([".other","Bin/makensis.exe"])),/Unsafe payload path/);
});
test("NSIS and C# generator use fixed beta path, exact predecessor and preserve profile and unknown shortcuts",()=>{
 const {p}=fixture(),c=installerPlan(p),root=path.join(os.tmpdir(),"ef-build-input");
 const nsi=renderInstallerScript({p,image:root,helper:path.join(root,"verify-install.exe"),icon:path.join(root,"installer.ico"),output:path.join(root,c.artifactName),rows:p.image});
 assert.match(nsi,/InstallDir "\$LOCALAPPDATA\\Programs\\erafield-beta"/);
 assert.match(nsi,/verify-install\.exe" begin/);assert.match(nsi,/verify-install\.exe" apply/);assert.match(nsi,/verify-install\.exe" installed/);
 assert.match(nsi,/IfFileExists "\$SMPROGRAMS\\erafield Beta\.lnk"/);
 assert.doesNotMatch(nsi,/RMDir \/r|Delete "\$APPDATA|ExecShell|SetShellVarContext all|Delete "\$DESKTOP|Delete "\$SMPROGRAMS|TaskKill/i);
 assert.ok(nsi.indexOf('verify-install.exe" apply')<nsi.indexOf("WriteRegStr"));
 assert.throws(()=>nsisLiteral('bad"$foo'),/Unsafe NSIS/);
 const template=fs.readFileSync(new URL("../build-erafield/VerifyInstall.cs",import.meta.url),"utf8"),cs=renderInstallVerifier(template,p,p.image,rows(["public/assets/regions.pmtiles"]),d);
 assert.match(cs,/InstallName="erafield-beta"/);assert.match(cs,/OldVersion="0.1.0-alpha.0"/);assert.match(cs,/CreateDirectoryW\(Stage,IntPtr.Zero\)/);
 assert.match(cs,/if\(existing&&Absent\(Target\)\)Directory.Move\(Backup,Target\)/);
 assert.doesNotMatch(cs,/__[A-Z_]+__/);
 const fresh=fixture(false).p;assert.match(renderInstallVerifier(template,fresh,fresh.image,[],d),/OldVersion=null/);
});
test("stable install and profile paths are distinct from beta",()=>{
 const f=fixture(false);f.p.identity=id("0.1.0");f.p.image=structuredClone(imageRows);
 const c=installerPlan(f.p);assert.equal(c.directory,"erafield");assert.equal(c.artifactName,"erafield-stable-0.1.0-setup.exe");
 const cs=renderInstallVerifier(fs.readFileSync(new URL("../build-erafield/VerifyInstall.cs",import.meta.url),"utf8"),f.p,f.p.image,[],d);
 assert.match(cs,/erafield-connected-stable-data/);assert.match(cs,/erafield-geography-cache/);assert.match(cs,/Check\(GeoVersion,Geography,false\)/);assert.match(cs,/acl\.SetAccessRuleProtection\(true,false\)/);assert.match(cs,/Require\(CreateDirectoryW\(parent,attrs\)/);assert.match(cs,/PrepareProfileParent\(\);CheckProfile\(\);/);assert.doesNotMatch(cs,/Parallel channels share the current profile/);
});
test("actual exact tree verification allows scoped dependency paths and only pinned NSIS metadata",async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-image-fixture-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=(base,p,b)=>{const f=path.join(base,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:h(b)};};
 const image=path.join(root,"image"),nsis=path.join(root,"nsis"),i=[file(image,"erafield.exe",Buffer.from("MZ fixture")),file(image,"resources/erafield-connected-admission/trusted-runtime-stage/node_modules/@supabase/supabase-js/index.js",Buffer.from("fixture"))];
 await verifyInstallImage(image,i);
 fs.writeFileSync(path.join(image,"erafield.exe"),"different");await assert.rejects(verifyInstallImage(image,i),/Reviewed input mismatch/);
 const n=[file(nsis,".DS_Store",Buffer.from("inert metadata")),file(nsis,"Bin/makensis.exe",Buffer.from("MZ fixture"))];await verifyNsisTree(nsis,n);
 fs.writeFileSync(path.join(nsis,"extra.bin"),"extra");await assert.rejects(verifyNsisTree(nsis,n),/Unexpected reviewed input/);
});

test("exact image assembly copies reviewed Electron, replaces only default app, and preserves input bytes",async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-compose-image-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const electronRoot=path.join(root,"electron"),admissionRoot=path.join(root,"admission"),approvedArchive=path.join(root,"approved.asar"),output=path.join(root,"image");
 const file=(base,p,b)=>{const f=path.join(base,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return {path:p,bytes:b.length,sha256:h(b)};};
 const sort=a=>a.sort((x,y)=>x.path<y.path?-1:1);
 const electronDistribution=sort(["electron.exe","version","LICENSE","LICENSES.chromium.html","resources/default_app.asar"].map(p=>file(electronRoot,p,Buffer.from("synthetic "+p))));
 const admission=["admission.json","trusted-stage-receipt.json","trusted-runtime-stage/node_modules/@supabase/supabase-js/index.js"].map(p=>file(admissionRoot,p,Buffer.from("synthetic "+p)));
 const archive=file(root,"approved.asar",Buffer.from("synthetic archive"));
 const image=sort([...electronDistribution.filter(r=>r.path!=="resources/default_app.asar").map(r=>r.path==="electron.exe"?{...r,path:"erafield.exe"}:r),{...archive,path:"resources/app.asar"},...admission.map(r=>({...r,path:"resources/erafield-connected-admission/"+r.path}))]);
 const plan={electronDistribution,image};
 const result=await assembleReviewedInstallImage({plan,electronRoot,approvedArchive,admissionRoot,output});
 assert.deepEqual(result.rows,image);assert.equal(fs.existsSync(path.join(output,"resources/default_app.asar")),false);
 assert.deepEqual(fs.readFileSync(path.join(output,"erafield.exe")),fs.readFileSync(path.join(electronRoot,"electron.exe")));
 assert.deepEqual(fs.readFileSync(path.join(output,"resources/app.asar")),fs.readFileSync(approvedArchive));
 assert.equal(fs.existsSync(path.join(electronRoot,"resources/default_app.asar")),true);
 const altered=structuredClone(plan);altered.image.push({path:"unknown.bin",bytes:1,sha256:d});sort(altered.image);
 assert.throws(()=>deriveReviewedImageRows(altered),/not an exact composition/);
 fs.writeFileSync(approvedArchive,"tampered");
 await assert.rejects(assembleReviewedInstallImage({plan,electronRoot,approvedArchive,admissionRoot,output:path.join(root,"other")}),/Reviewed archive mismatch/);
 assert.equal(fs.existsSync(path.join(root,"other")),false);
});

for(const channel of ["beta","stable"])test(channel+" accepts offline map parts only in preflight and begin",()=>{
 const {p}=fixture(channel==="beta"),root=path.join(os.tmpdir(),"ef-build-input");
 if(channel==="stable")p.identity=id("1.0.0");
 const script=renderInstallerScript({p,image:root,helper:path.join(root,"verify-install.exe"),icon:path.join(root,"installer.ico"),output:path.join(root,installerPlan(p).artifactName),rows:p.image});
 const partCalls=script.split(/\r?\n/).filter(line=>line.includes("$EXEDIR"));
 if(channel==="stable"){
  assert.ok(script.includes('${GetOptions} $0 "/OFFLINE" $1'));
  assert.ok(partCalls.every(line=>line.includes('"$EXEDIR" $R8')));
 }else assert.ok(!script.includes("/OFFLINE"));
 assert.deepEqual(partCalls.map(line=>line.match(/verify-install\.exe" (\w+) "\$INSTDIR" "\$EXEDIR"/)?.[1]),["preflight","begin"]);
});

test("Windows stable verifies offline map parts before exposing fresh geography",{skip:process.platform!=="win32"},t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-stable-maps-")));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const {p}=fixture(false);
 p.identity=id("1.0.0");
 const bytes=Buffer.from("reviewed map bytes"),map={path:"maps/example",bytes:bytes.length,sha256:h(bytes)};
 const template=fs.readFileSync(new URL("../build-erafield/VerifyInstall.cs",import.meta.url),"utf8");
 // Compile the actual verifier with disposable special folders and no registry access.
 const text=renderInstallVerifier(template,p,p.image,[map],d)
  .replace(/Environment\.GetFolderPath\(Environment\.SpecialFolder\.\w+\)/g,'Path.GetFullPath("data")')
  .replace(/Registry\.CurrentUser\.OpenSubKey\(RegistryKey(?:,true)?\)/g,"FixtureKey.Open()")+String.raw`
class FixtureKey : IDisposable {
    public static FixtureKey Open(){return File.Exists("registered")?new FixtureKey():null;}
    public string GetValue(string name,string fallback){
        if(name=="DisplayVersion")return "1.0.0";
        if(name=="InstallLocation")return Path.GetFullPath(@"data\Programs\erafield");
        if(name=="StartMenuReceipt"&&File.Exists("receipt"))return File.ReadAllText("receipt");
        return fallback;
    }
    public void SetValue(string name,string value,RegistryValueKind kind){
        if(name!="StartMenuReceipt"||kind!=RegistryValueKind.String)throw new IOException();
        File.WriteAllText("receipt",value);
    }
    public void Dispose(){}
}`;
 assert.ok(!/Registry\.CurrentUser|Environment\.GetFolderPath/.test(text),"Native fixture must use isolated paths and registration");
 const cs=path.join(root,"VerifyInstall.cs"),exe=path.join(root,"verify-install.exe");
 fs.writeFileSync(cs,text);
 const run=(cmd,args,cwd=root)=>spawnSync(cmd,args,{cwd,encoding:"utf8",windowsHide:true,timeout:30000});
 const compiler=path.join(process.env.WINDIR,"Microsoft.NET","Framework64","v4.0.30319","csc.exe");
 const compiled=run(compiler,["/nologo","/out:"+exe,cs]);
 assert.equal(compiled.status,0,compiled.stdout||compiled.stderr||compiled.error?.message);
 const cwd=path.join(root,"fresh"),data=path.join(cwd,"data"),parts=path.join(root,"parts");
 fs.mkdirSync(data,{recursive:true});fs.mkdirSync(parts);
 const target=path.join(data,"Programs","erafield"),cache=path.join(data,"erafield-geography-cache",d);
 const part=path.join(parts,"erafield-geo-"+map.sha256+"-0000.part");
 const verify=(code,...args)=>{
  const result=run(exe,args,cwd);
  assert.equal(result.status,code,result.stderr||result.error?.message);
 };
 verify(16,"preflight",target,parts);
 fs.writeFileSync(part,Buffer.alloc(bytes.length));
 verify(18,"begin",target,parts);
 assert.equal(fs.existsSync(cache),false);
 assert.equal(fs.existsSync(target),false);
 const cacheRoot=path.dirname(cache),sentinel=path.join(cacheRoot,".staging-foreign","keep");
 assert.deepEqual(fs.readdirSync(cacheRoot),[".erafield-geography-cache.json"]);
 fs.mkdirSync(path.dirname(sentinel));
 fs.writeFileSync(sentinel,"other setup");
 verify(18,"begin",target,parts);
 assert.deepEqual(fs.readdirSync(cacheRoot).sort(),[".erafield-geography-cache.json",".staging-foreign"]);
 assert.equal(fs.readFileSync(sentinel,"utf8"),"other setup");
 fs.writeFileSync(part,bytes);
 verify(2,"apply",target,parts);
 verify(0,"preflight",target,parts);
 assert.equal(fs.existsSync(cache),false);
 verify(0,"begin",target,parts);
 const cached=path.join(cache,map.path);
 assert.deepEqual(fs.readFileSync(cached),bytes);
 fs.rmdirSync(path.join(path.dirname(target),installerPlan(p).stageName));
 fs.unlinkSync(part);
 verify(0,"preflight",target,parts);
 fs.writeFileSync(part,bytes);
 fs.writeFileSync(cached,Buffer.alloc(bytes.length));
 verify(15,"preflight",target,parts);

 // Exercise real Windows handle and receipt checks with inert link bytes.
 const link=path.join(data,"erafield.lnk"),receipt=path.join(cwd,"receipt");
 fs.writeFileSync(path.join(root,"erafield.lnk"),"setup");
 verify(2,"shortcut-install",target);
 fs.writeFileSync(path.join(cwd,"registered"),"");
 fs.writeFileSync(link,"existing");
 verify(0,"shortcut-install",target);
 assert.equal(fs.existsSync(receipt),false);
 verify(0,"shortcut-remove",target);
 assert.equal(fs.readFileSync(link,"utf8"),"existing");
 fs.unlinkSync(link);
 verify(0,"shortcut-install",target);
 assert.equal(fs.readFileSync(link,"utf8"),"setup");
 verify(2,"shortcut-remove",target+"-beta");
 assert.ok(fs.existsSync(link));
 verify(0,"shortcut-remove",target);
 assert.equal(fs.existsSync(link),false);
 verify(0,"shortcut-install",target);
 fs.writeFileSync(link,"edits");
 verify(0,"shortcut-remove",target);
 assert.equal(fs.readFileSync(link,"utf8"),"edits");
 fs.renameSync(link,link+".old");
 fs.writeFileSync(link,"setup");
 verify(0,"shortcut-remove",target);
 assert.equal(fs.readFileSync(link,"utf8"),"setup");
});

test("ordinary Workshop images require the exact admission evidence at build time",()=>{
 const {p,options}=fixture(false);
 const name="ordinary-workshop-evidence.json";
 p.image=rows([...p.image.map(r=>r.path),"resources/erafield-connected-admission/"+name]);
 assert.ok(deriveReviewedImageRows(verifyWindowsBuildPlan(options())).admission.some(r=>r.path===name));
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-workshop-"));
 try{
  const bytes=enc({fixture:true}),ad={mode:"workshop-ordinary",ordinaryWorkshopEvidenceSha256:h(bytes)};
  verifyWorkshopEvidence(root,{mode:"account-only"});
  assert.throws(()=>verifyWorkshopEvidence(root,ad),{code:"ENOENT"});
  fs.writeFileSync(path.join(root,name),bytes);
  verifyWorkshopEvidence(root,ad);
  fs.appendFileSync(path.join(root,name)," ");
  assert.throws(()=>verifyWorkshopEvidence(root,ad),/evidence mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

import {requireGuiHelper} from "../scripts/erafield-build-windows-release.mjs";

test("the installer accepts GUI helpers and refuses console or malformed PE files",()=>{
 const b=Buffer.alloc(512);
 b.write("MZ");b.writeUInt32LE(128,60);b.write("PE",128);
 b.writeUInt16LE(224,148);b.writeUInt16LE(0x10b,152);
 b.writeUInt16LE(3,220);
 assert.throws(()=>requireGuiHelper(b),/GUI subsystem/);
 b.writeUInt16LE(2,220);
 requireGuiHelper(b);
 b.writeUInt16LE(0x20b,152);
 requireGuiHelper(b);
 assert.throws(()=>requireGuiHelper(b.subarray(0,221)),/GUI subsystem/);
 b.writeUInt32LE(0xffffffff,60);
 assert.throws(()=>requireGuiHelper(b),/GUI subsystem/);
});

for(const channel of ["beta","stable"])test(channel+" setup shows welcome before verification and preserves preflight on silent installs",()=>{
 const {p}=fixture(false);
 if(channel==="stable")p.identity=id("0.1.0");
 const root=path.join(os.tmpdir(),"ef-build-input");
 const shell=path.join(root,"setup-ui.exe");
 const nsi=renderInstallerScript({p,image:root,helper:path.join(root,"verify-install.exe"),
  icon:path.join(root,"installer.ico"),shell,output:path.join(root,installerPlan(p).artifactName),rows:p.image});
 assert.ok(nsi.includes("File "+nsisLiteral(shell)));
 const init=nsi.slice(nsi.indexOf("Function .onInit"),nsi.indexOf("FunctionEnd"));
 assert.doesNotMatch(init,/ExecWait|verify-install\.exe/);
 const section=nsi.split("\r\nSection\r\n")[1].split("SectionEnd")[0];
 const calls=[...section.matchAll(/ExecWait .*verify-install\.exe" ([\w-]+)/g)];
 const stable=channel==="stable";
 assert.deepEqual(calls.map(x=>x[1]),["preflight","begin","apply",...(stable?["shortcut-install"]:[]),"installed"]);
 if(stable){
  assert.match(section,/IfFileExists "\$SMPROGRAMS\\erafield\.lnk" shortcutDone 0\s+SetOutPath "\$INSTDIR"\s+IfErrors registrationFailed\s+CreateShortCut "\$PLUGINSDIR\\erafield\.lnk" "\$INSTDIR\\erafield\.exe"[^\n]+\s+IfErrors registrationFailed\s+SetOutPath "\$PLUGINSDIR"/);
  const remove=nsi.indexOf('verify-install.exe" shortcut-remove');
  assert.ok(remove>nsi.indexOf('Section "Uninstall"')&&remove<nsi.indexOf('Delete "$INSTDIR'));
  assert.doesNotMatch(nsi,/Delete "\$SMPROGRAMS|RMDir \/r/i);
 }else assert.doesNotMatch(nsi,/shortcut-(install|remove)/);
 assert.ok(section.indexOf("Checking your installation and maps")<calls[0].index);
 assert.ok(init.includes("IfSilent atlasSkip"));
 assert.ok(init.indexOf("IfSilent atlasSkip")<init.indexOf("CreateProcessW"));
 assert.ok(init.includes("WaitForMultipleObjects"));
 assert.ok(init.includes("$Signal_accept,p $AtlasProcess"));
 assert.ok(init.includes("SetErrorLevel 1"));
 assert.ok(init.includes("SetSilent silent"));
 assert.ok(init.includes("setup-ui.exe $AtlasId "+channel+" "+p.identity.gameVersion));
 assert.ok(!section.includes("SetEvent(p $Signal_accept"));
 for(const [index,name] of ["maps","copy","register","done"].entries()){
  const pos=section.indexOf("SetEvent(p $Signal_"+name+")");
  assert.ok(pos>(name==="done"?calls.at(-1):calls[index]).index,name);
  if(index<3)assert.ok(pos<calls[index+1].index,name);
 }
 for(const call of calls){
  assert.match(section.slice(0,call.index),/SetDetailsPrint none\s+ClearErrors\s+$/);
  assert.match(section.slice(call.index),/^[^\n]+\s+SetDetailsPrint textonly\s+IfErrors \w+\s+StrCmp \$0 0 \+2/);
 }
 assert.match(section,/IfErrors refused/);
 assert.ok(section.indexOf("SetOutPath \"$LOCALAPPDATA")>calls[1].index);
});

test("setup embeds twenty vector plates and selects once per interactive launch",()=>{
 const read=p=>fs.readFileSync(new URL("../build-erafield/"+p,import.meta.url),"utf8");
 const shell=read("AtlasSetup.cs");
 assert.deepEqual(shell.match(/PickCity\(\)/g),["PickCity()","PickCity()"]);
 assert.match(shell,/limit=256-256%Cities.Length/);
 assert.match(shell,/while\(b\[0\]>=limit\)/);
 assert.match(shell,/b\[0\]%Cities.Length/);
 assert.ok(shell.includes('Resource("cities.txt")'));
 assert.ok(shell.includes("Plate(Cities[city][0])"));
 assert.ok(shell.includes("Cities[city][1]")&&shell.includes("Cities[city][2]"));
 const plates=read("atlas/cities.txt").trim().split(/\r?\n/).map(line=>line.split("|")[0]);
 assert.equal(new Set(plates.map(id=>read("atlas/"+id+".svg"))).size,20);
 assert.doesNotMatch(shell,/Process\.Start|WebClient|HttpClient|XamlReader/);
 for(const name of [...plates,"Introduction","Installing"]){
  const svg=read("atlas/"+name+".svg");
  assert.match(svg,/^<svg /);
  assert.doesNotMatch(svg,/<(?:image|script|foreignObject|text)\b|href=|<!DOCTYPE/i);
 }
});

test("signed beta.2 predecessor upgrades to numeric Beta 0.1.3 in the same directory",()=>{
 const f=fixture();
 f.p.identity={...id(),...parseGameVersion("0.1.3","beta")};
 f.p.predecessor.identity=id("0.1.0-beta.2",prev);
 const check=()=>verifyWindowsBuildPlan({...f.options(),expected:{...expected,gameVersion:"0.1.3"}});
 const c=installerPlan(check());
 assert.equal(c.directory,"erafield-beta");
 assert.equal(c.artifactName,"erafield-beta-0.1.3-setup.exe");
 f.p.predecessor.identity=id("0.1.2",prev);
 assert.throws(check);
});

test("verifier refusal codes reach only the matching terminal setup message",()=>{
 const read=p=>fs.readFileSync(new URL("../build-erafield/"+p,import.meta.url),"utf8");
 const verifier=read("VerifyInstall.cs"),shell=read("AtlasSetup.cs");
 const legacy=verifier.replace(/#if ATLAS_BOOTSTRAP\s+Swap=23\s+#endif/,"");
 assert.match(verifier,/#if ATLAS_BOOTSTRAP\s+Swap=23\s+#endif/);
 assert.match(read("AtlasWindow.cs"),/if\(result==23\)details="E23 /);
 const reasons=[...legacy.match(/enum Refusal \{([^}]*)\}/)[1].matchAll(/(\w+)=(\d+)/g)]
  .filter(([_,name])=>name!=="Unknown");
 const names=reasons.map(([_,name])=>"blocked"+name);
 const codes=reasons.map(([_,name,code])=>code);
 assert.deepEqual(names,["blockedRunning","blockedWorkspace","blockedRegistration","blockedFiles",
  "blockedProfile","blockedCache","blockedParts","blockedStorage","blockedMapDigest",
  "blockedLocation","blockedCurrent","blockedDiskFull"]);
 assert.equal(new Set(codes).size,names.length);
 const declared=[...shell.match(/string\[\] Signals = \{([^}]*)\}/)[1].matchAll(/"(\w+)"/g)].map(m=>m[1]);
 assert.deepEqual(declared.slice(9),names);
 assert.doesNotMatch(shell,/Keep all matching \.part files beside Setup/);
 assert.match(shell,/details\.TextWrapping=TextWrapping\.Wrap/);
 for(const channel of ["beta","stable"]){
  const {p}=fixture(false),root=path.join(os.tmpdir(),"ef-build-input");
  if(channel==="stable")p.identity=id("0.1.0");
  const script=renderInstallerScript({p,image:root,helper:path.join(root,"verify-install.exe"),
   icon:path.join(root,"installer.ico"),output:path.join(root,installerPlan(p).artifactName),rows:p.image});
  const section=script.split("\r\nSection\r\n")[1].split("SectionEnd")[0];
  assert.equal((section.match(/IfErrors refused\s+StrCmp \$0 0 \+2\s+Goto checkRefusal/g)||[]).length,2);
  assert.match(section,/Goto refused\r\nblockedRunning:/);
  assert.match(section,/stopRefused:\s+SetErrorLevel 2\s+Abort/);
  for(const [i,name] of names.entries()){
   assert.ok(script.includes("Var Signal_"+name+"\r\n"));
   assert.ok(section.includes("StrCmp $0 "+codes[i]+" "+name+"\r\n"));
   const terminal=section.split("\r\n"+name+":\r\n")[1].split("  Goto stopRefused")[0];
   assert.ok(terminal.includes("SetEvent(p $Signal_"+name+")"));
   assert.ok(terminal.includes("WaitForSingleObject(p $AtlasProcess,i -1)"));
   assert.ok(shell.includes('case "'+name+'": return "E'+codes[i]+'  '));
  }
 }
});

test("repeat setup needs both the current registration and exact installed image",()=>{
 const source=fs.readFileSync(new URL("../build-erafield/VerifyInstall.cs",import.meta.url),"utf8");
 const diagnostic=source.slice(source.indexOf("static int RefusalCode"),source.indexOf("static void Require"));
 assert.match(diagnostic,/Registration\(Version\);\s+Check\(Target,New,true\);\s+return \(int\)Refusal.Current;/);
 assert.doesNotMatch(diagnostic,/return 0|Directory\.Move|\.Delete\(/);
 assert.match(source,/args\[0\]=="preflight"\|\|args\[0\]=="begin"\)\?RefusalCode\(e\):2/);
 assert.match(source,/check=Refusal.Workspace;\s+Require\(Absent\(Backup\)&&Absent\(Failed\)/);
 assert.match(source,/check=Refusal.Files;\s+#if ATLAS_BOOTSTRAP\s+CheckPrior\(Target\);\s+#else\s+Check\(Target,Old,false\)/);
 assert.match(source,/check=Refusal.Cache;\s+#if ATLAS_BOOTSTRAP\s+PlanMaps\(\);\s+if\(!replaceCache&&Reusable.Count==Geography.Length\)return;\s+#else\s+if\(!Absent\(GeoCache\)\)/);
 assert.match(source,/check=Refusal.MapDigest;\s+Check\(stage,Geography,false\)/);
});

test("one signed beta plan admits both historical versions with separate exact inventories",()=>{
 const f=fixture(),p=f.p;
 p.schema="erafield-windows-build/2";
 const build=(v,sha)=>({...id(v,sha),...parseGameVersion(v,"beta")});
 p.identity=build("0.1.4",commit);
 p.predecessor.identity=build("0.1.3",prev);
 const extra=structuredClone(p.predecessor);
 extra.identity=build("0.1.0-beta.2","e".repeat(40));
 p.additionalPredecessors=[extra];
 const root=path.join(os.tmpdir(),"ef-build-input");
 const nsi=renderInstallerScript({p,image:root,helper:path.join(root,"verify-install.exe"),icon:path.join(root,"setup.ico"),output:path.join(root,"setup.exe"),rows:p.image});
 assert.ok(nsi.indexOf("registrationFailed:")<nsi.indexOf('verify-install.exe" rollback'));
 assert.ok(nsi.indexOf('verify-install.exe" rollback')<nsi.indexOf("done:"));
 assert.ok(nsi.indexOf("done:")<nsi.indexOf("/ERAFIELDUPDATE"));
 const verify=()=>verifyWindowsBuildPlan({...f.options(),expected:{...expected,gameVersion:"0.1.4"}});
 assert.equal(verify().additionalPredecessors.length,1);
 const template=fs.readFileSync(new URL("../build-erafield/VerifyInstall.cs",import.meta.url),"utf8");
 const cs=renderInstallVerifier(template,p,p.image,rows(["public/assets/regions.pmtiles"]),d);
 assert.match(cs,/registered=="0.1.0-beta.2"/);
 assert.match(cs,/OldVersion="0.1.3"/);
 assert.ok(cs.includes("erafield-beta.backup-eeeeeeeeeeee"));
 assert.ok(cs.includes("Check(Backup,Old,false)")&&cs.includes("RollbackRegistration"));
 p.additionalPredecessors.push(extra);assert.throws(verify,/Ambiguous/);
 p.additionalPredecessors.pop();extra.rows.pop();assert.throws(verify,/Incomplete/);
});

import {makeStableManifest} from "../scripts/erafield-prepare-stable.mjs";
import {prepareWebCandidate} from "../scripts/erafield-website-delivery.mjs";
import {sourceOffer} from "../scripts/erafield-web-release.mjs";
import {verifySignedReleaseManifest,windows100Warning,windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";

for(const [version,unsigned,previous] of [["0.2.0",false,null],["1.0.0",true,null],["1.0.1",true,"1.0.0"],["1.2.0",true,"1.0.1"]])test("stable "+version+" binds plan, Windows output and browser inventory with "+(unsigned?"explicit unsigned review":"publisher signature"),async t=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-stable-plan-")));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=(rel,b)=>{const f=path.join(root,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);return f;};
 const f=fixture(!!previous),desktop=id(version),expected={channel:"stable",gameVersion:version,sourceCommit:commit};
 if(previous)f.p.predecessor.identity=id(previous,prev);
 f.p.identity=desktop;
 const planOptions={...f.options(),expected};
 const name="erafield-stable-"+version+"-setup.exe";
 const bytes=Buffer.concat([Buffer.from("MZ"),Buffer.alloc(100)]),final=unsigned?bytes:Buffer.concat([bytes,Buffer.from("fixture")]);
 const unsignedInstaller=file("compiled/"+name,bytes),signedInstaller=file("signed/"+name,final);
 const receiptBytes=enc({schema:"erafield-windows-builder-receipt/1",status:"unsigned-installer-compiled",identity:desktop,
   planSha256:h(planOptions.bytes),sourceTree:tree,admissionSha256:d,installer:{path:name,bytes:bytes.length,sha256:h(bytes)}});
 const landingBytes=Buffer.from('<html><a href="https://github.com/erafield/erafield">Source code</a>'+(unsigned?windowsUnsignedWarning(version):"")+'</html>'),site=path.join(root,"site");
 file("site/index.html",landingBytes);
 file("site/play/index.html",stampPrivateRendererHtml("<html><head>"+sourceOffer(commit)+"</head><body></body></html>","web",version,"stable"));
 file("site/play/assets/erafield-build.json",enc({...desktop,platform:"web",build:"456"}));
 const {web}=await prepareWebCandidate({site,expected,desktopIdentity:desktop,landingBytes});
 const review={schema:"erafield-stable-review/1",status:"approved",reviewedBy:"fixture",
   signerCertificateSha256:d,receiptSha256:h(receiptBytes),installerSha256:h(final),freshInstall:true,
   geographyProvisioned:true,webAccepted:true,webSha256:h(JSON.stringify(web)+"\n"),predecessor:previous,upgrade:!!previous};
 review.platforms={};
 for(const [target,ext] of [["darwin-arm64","command"],["linux-x64","run"]]){
   const pathName="erafield-stable-"+version+"-setup."+ext;
   const payload=Buffer.from("#!/bin/bash\n# "+target+" ".repeat(70));
   file("signed/"+pathName,payload);
   const installer={path:pathName,bytes:payload.length,sha256:h(payload)};
   const platformReceipt=enc({schema:"erafield-stable-unix/1",target,sourceCommit:commit,gameVersion:version,
    planSha256:h(planOptions.bytes),archiveSha256:f.p.image.find(row=>row.path==="resources/app.asar").sha256,installer});
   file("signed/"+target+".json",platformReceipt);
   review.platforms[target]={installerSha256:installer.sha256,receiptSha256:h(platformReceipt),
    freshInstall:true,geographyProvisioned:true,campaignReopened:true,betaProfilePreserved:true,upgrade:!!previous};
 }
 if(unsigned)Object.assign(review,{signerCertificateSha256:null,windowsPublisher:"unsigned",unsignedWarning:windowsUnsignedWarning(version)});
 const args={planOptions,receiptBytes,unsignedInstaller,signedInstaller,site,landingBytes,certificate:unsigned?null:d,reviewBytes:enc(review),platformDir:path.dirname(signedInstaller)};
 const m=await makeStableManifest(args);
 assert.equal(m.web.identity.build,"456");
 assert.deepEqual(m.desktop.installer,{path:name,bytes:final.length,sha256:h(final)});
 const manifestBytes=enc(m);
 assert.deepEqual(verifySignedReleaseManifest({...planOptions,manifestBytes,signature:sign(null,manifestBytes,privateKey)}),m);
 assert.equal(m.schema,"erafield-release-delivery/3");
 for(const target of Object.keys(review.platforms)){
   const broken=structuredClone(review);
   broken.platforms[target].campaignReopened=false;
   await assert.rejects(makeStableManifest({...args,reviewBytes:enc(broken)}),/native acceptance/);
   const swapped=structuredClone(m);
   swapped.desktop.platforms[target].installer.path=name;
   const bytes=enc(swapped);
   assert.throws(()=>verifySignedReleaseManifest({...planOptions,manifestBytes:bytes,signature:sign(null,bytes,privateKey)}),/platform installer/);
 }
 for(const patch of [{status:"pending"},{freshInstall:false},{webAccepted:false},{geographyProvisioned:false},
  {installerSha256:d},{receiptSha256:d},{signerCertificateSha256:h("other")},{predecessor:"0.1.7"},{webSha256:d}]){
   await assert.rejects(makeStableManifest({...args,reviewBytes:enc({...review,...patch})}));
 }
 if(unsigned){
   assert.equal(m.evidence.windowsPublisher,"unsigned");
   assert.equal(m.evidence.installerReviewSha256,h(args.reviewBytes));
   assert(!("installerSignatureSha256" in m.evidence));
   for(const patch of [{unsignedWarning:""},{windowsPublisher:undefined},{signerCertificateSha256:d}]){
     await assert.rejects(makeStableManifest({...args,reviewBytes:enc({...review,...patch})}),/warning/);
   }
   await assert.rejects(makeStableManifest({...args,landingBytes:Buffer.alloc(0)}),/warning/);
   await assert.rejects(makeStableManifest({...args,certificate:d}),/signed installer/);
   const altered=Buffer.from(final);altered[50]^=1;
   fs.writeFileSync(signedInstaller,altered);
   await assert.rejects(makeStableManifest({...args,reviewBytes:enc({...review,installerSha256:h(altered)})}),/compiler output/);
   fs.writeFileSync(signedInstaller,final);
   assert.throws(()=>verifySignedReleaseManifest({...planOptions,manifestBytes,signature:Buffer.alloc(64)}),/signature/);
   const mixed=enc({...m,evidence:{...m.evidence,installerSignatureSha256:d}});
   assert.throws(()=>verifySignedReleaseManifest({...planOptions,manifestBytes:mixed,signature:sign(null,mixed,privateKey)}),/acceptance references/);
   const wrong=enc({...m,evidence:{...m.evidence,installerReviewSha256:d}});
   assert.throws(()=>verifySignedReleaseManifest({...planOptions,manifestBytes:wrong,signature:sign(null,wrong,privateKey)}),/review mismatch/);
   if(previous){
     await assert.rejects(makeStableManifest({...args,reviewBytes:enc({...review,upgrade:false})}),/acceptance/);
     await assert.rejects(makeStableManifest({...args,reviewBytes:enc({...review,unsignedWarning:windows100Warning})}),/warning/);
     const bad=structuredClone(review);
     bad.platforms["linux-x64"].upgrade=false;
     await assert.rejects(makeStableManifest({...args,reviewBytes:enc(bad)}),/native acceptance/);
   }
 }else{
   await assert.rejects(makeStableManifest({...args,signedInstaller:unsignedInstaller}),/signed installer/);
   await assert.rejects(makeStableManifest({...args,certificate:null,reviewBytes:enc({...review,windowsPublisher:"unsigned",unsignedWarning:windows100Warning,signerCertificateSha256:null})}),/Invalid unsigned stable version/);
 }
 await assert.rejects(makeStableManifest({...args,planOptions:{...planOptions,signature:Buffer.alloc(64)}}),/signature/);
 fs.writeFileSync(path.join(site,"play/new.js"),"changed");
 await assert.rejects(makeStableManifest(args),/inventory changed/);
});

test("stable Windows setup downloads only missing public parts and resumes safely",{skip:process.platform!=="win32"},t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ef-public-maps-")));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const {p}=fixture(false);
 p.identity=id("1.0.0");
 const assets=["local","remote"].map((body,i)=>({path:"maps/item"+i,bytes:body.length,sha256:h(body)}));
 const read=file=>fs.readFileSync(new URL("../build-erafield/"+file,import.meta.url),"utf8");
 const isolate=text=>text.replace(/Environment\.GetFolderPath\(Environment\.SpecialFolder\.\w+\)/g,'Path.GetFullPath("data")')
  .replace(/Registry\.CurrentUser\.OpenSubKey\(RegistryKey(?:,true)?\)/g,"((RegistryKey)null)");
 const verifier=isolate(renderInstallVerifier(read("VerifyInstall.cs"),p,p.image,assets,d));
 const downloads=isolate(read("AtlasDownloads.cs")).replace(/new HttpClientHandler\{[^}]+\}/,"new TestDownload()");
 assert.doesNotMatch(verifier+downloads,/Registry\.CurrentUser|Environment\.GetFolderPath|new HttpClientHandler/);
 assert.ok(downloads.includes("new HttpClient(new TestDownload())"));
 const part=a=>"erafield-geo-"+a.sha256+"-0000.part";
 const pins=`internal static partial class VerifyInstall {
   const string MapTag="beta-v0.2.3";
   static readonly Entry[] Parts={${assets.map(a=>'new Entry("'+part(a)+'",'+a.bytes+',"'+a.sha256+'")').join(",")}};
 }`;
 const handler=String.raw`
internal static partial class VerifyInstall {
 public static int RunTest(string[] args){return Main(args);}
}
class TestHost {
 static int Main(string[] args){
    var mode=File.ReadAllText("mode");
    if(mode!="short"&&mode!="resume")return VerifyInstall.RunTest(args);
    var folder=new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory).Name;
    using(var shared=MemoryMappedFile.CreateNew(@"Local\erafield.maps."+folder,4))
    using(var view=shared.CreateViewAccessor(0,4)){
        int result=VerifyInstall.RunTest(args);
        Console.WriteLine(view.ReadInt32(0)-1);
        return result;
    }
 }
}
class TestDownload : HttpMessageHandler {
 protected override System.Threading.Tasks.Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken cancel){
    var uri=req.RequestUri;
    var start=req.Headers.Range==null?0:(int)req.Headers.Range.Ranges.Single().From.Value;
    File.AppendAllText("requests",uri.Host+" "+uri.AbsolutePath+" "+start+"\n");
    if(req.Method!=HttpMethod.Get||uri.Scheme!="https"||req.Headers.Authorization!=null)throw new IOException();
    var mode=File.ReadAllText("mode");
    if(uri.Host=="github.com"&&uri.AbsolutePath=="/erafield/erafield/releases/download/beta-v0.2.3/${part(assets[1])}"){
        var redirect=new HttpResponseMessage(HttpStatusCode.Redirect);
        redirect.Headers.Location=new Uri(mode=="unsafe"?"https://unexpected.invalid/bad":"https://release-assets.githubusercontent.com/asset");
        return System.Threading.Tasks.Task.FromResult(redirect);
    }
    if(uri.Host!="release-assets.githubusercontent.com"||uri.AbsolutePath!="/asset")throw new IOException();
    if(mode=="ignore")start=0;
    var data=System.Text.Encoding.ASCII.GetBytes(mode=="bad"?"forged":mode=="short"?"rem":"remote");
    var response=new HttpResponseMessage(start==0?HttpStatusCode.OK:HttpStatusCode.PartialContent);
    response.Content=new ByteArrayContent(data.Skip(start).ToArray());
    response.Content.Headers.ContentLength=6-start;
    if(start>0)response.Content.Headers.ContentRange=new ContentRangeHeaderValue(mode=="range"?1:start,5,6);
    return System.Threading.Tasks.Task.FromResult(response);
 }
}`;
 const cs=path.join(root,"VerifyInstall.cs"),source=path.join(root,"AtlasDownloads.cs"),exe=path.join(root,"verify-install.exe");
 fs.writeFileSync(cs,verifier+pins);
 fs.writeFileSync(source,downloads+handler);
 const run=(cmd,args,cwd=root)=>spawnSync(cmd,args,{cwd,encoding:"utf8",windowsHide:true,timeout:30000});
 const compiler=path.join(process.env.WINDIR,"Microsoft.NET","Framework64","v4.0.30319","csc.exe");
 const compiled=run(compiler,["/nologo","/main:TestHost","/define:STABLE_SETUP_MAPS","/reference:System.Net.Http.dll","/out:"+exe,cs,source]);
 assert.equal(compiled.status,0,compiled.stdout||compiled.stderr||compiled.error?.message);
 for(const scenario of ["resume","ignore","local-only","cache"]){
  const cwd=path.join(root,scenario),data=path.join(cwd,"data"),parts=path.join(cwd,"Downloads");
  fs.mkdirSync(data,{recursive:true});fs.mkdirSync(parts);
  const target=path.join(data,"Programs","erafield"),cache=path.join(data,"erafield-geography-cache",d);
  const pathFor=(i)=>path.join(parts,part(assets[i]));
  const inbox=path.join(data,"erafield-stable-map-downloads"),partial=path.join(inbox,part(assets[1])+".partial");
  const calls=path.join(cwd,"requests");
  const verify=(code,mode,verb="begin",offline=false)=>{
   fs.writeFileSync(path.join(cwd,"mode"),mode);
   const r=run(exe,[verb,target,parts,...(offline?["/OFFLINE"]:[])],cwd);
   assert.equal(r.status,code,[scenario,mode,r.stderr,r.error].join(" "));
   if(mode==="short"||mode==="resume")assert.equal(r.stdout.trim(),mode==="short"?"50":"100");
  };
  if(scenario==="cache"){
   fs.mkdirSync(path.join(cache,"maps"),{recursive:true});
   fs.writeFileSync(path.join(path.dirname(cache),".erafield-geography-cache.json"),'{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}\n');
   for(const [i,a] of assets.entries())fs.writeFileSync(path.join(cache,a.path),i?"remote":"local");
   verify(0,"never");assert(!fs.existsSync(calls));continue;
  }
  fs.writeFileSync(pathFor(0),"local");
  verify(0,"never","preflight");
  verify(16,"never","begin",true);
  assert(!fs.existsSync(calls)&&!fs.existsSync(inbox));
  if(scenario==="local-only"){
   fs.writeFileSync(pathFor(1),"remote");verify(0,"never","begin",true);
   assert(!fs.existsSync(calls)&&!fs.existsSync(inbox));
  }else{
   fs.writeFileSync(pathFor(1),"old!!!");
   verify(16,"unsafe");assert.equal(fs.readFileSync(calls,"utf8").trim().split("\n").length,1);
   verify(16,"bad");assert.equal(fs.statSync(partial).size,0);
   verify(16,"short");assert.equal(fs.readFileSync(partial,"utf8"),"rem");
   verify(16,"range");assert.equal(fs.statSync(partial).size,3);
   assert(!fs.existsSync(cache)&&!fs.existsSync(target));
   verify(0,scenario);
   const log=fs.readFileSync(calls,"utf8");
   assert.ok(log.includes("release-assets.githubusercontent.com /asset 3\n")&&!log.includes(part(assets[0])));
   assert.equal(fs.readFileSync(pathFor(1),"utf8"),"old!!!");
   assert.deepEqual(fs.readdirSync(inbox),[]);
  }
  assert.equal(fs.readFileSync(pathFor(0),"utf8"),"local");
  for(const [i,a] of assets.entries())assert.equal(h(fs.readFileSync(path.join(cache,a.path))),a.sha256);
 }
});
