import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {renderInstallVerifier,renderUninstallerFactory} from "../scripts/erafield-windows-install-plan.mjs";
import {setupMapPins} from "../scripts/erafield-build-windows-release.mjs";
const read=name=>readFileSync(new URL("../build-erafield/"+name,import.meta.url),"utf8");
const id=(gameVersion,c)=>({channel:"beta",gameVersion,sourceCommit:c.repeat(40)});
const row=(path,s)=>({path,bytes:s.length,sha256:createHash("sha256").update(s).digest("hex")});
const p={identity:id("0.1.5","b"),predecessor:{identity:id("0.1.4","a"),rows:["erafield.exe","uninstall.exe"].map(n=>row(n,"prior"))},additionalPredecessors:[]};
const rows=[row("erafield.exe","sample")];
test("beta factory produces only the native uninstaller and never extracts the graphical setup",()=>{
 const script=renderUninstallerFactory({p,rows,helper:"verify-install.exe",icon:"installer.ico",output:"factory.exe"});
 assert.match(script,/WriteUninstaller/);
 assert.doesNotMatch(script,/setup-ui|CreateProcess|RMDir \/r/i);
 assert.match(script,/verify-install.exe" uninstall/);
 assert.throws(()=>setupMapPins(Buffer.from("{}"),"a".repeat(64),"fixture-only"),/Unknown geography/);
});
test("Windows offline installation, public downloads, private login, interruption, bad bytes, repairs, refusal and rollback",{skip:process.platform!=="win32"},t=>{
 const dir=mkdtempSync(join(tmpdir(),"atlas-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const map=row("maps/example","01234567");
 const verifier=renderInstallVerifier(read("VerifyInstall.cs"),p,rows,[map],"c".repeat(64));
 const uninstall=row("uninstall.exe","MZ"+"x".repeat(80));
 const isolated=(src,i)=>{
  // Redirect all special folders and the registry before compiling. No live installation,
  // user data, registration, network or geography is used by this fixture.
  const text=src.replaceAll("Registry.CurrentUser","FakeKey.CurrentUser")
   .replace(/Environment.GetFolderPath\(Environment.SpecialFolder\.(\w+)\)/g,(_,name)=>'Path.GetFullPath("'+(name==="Windows"?"ignored":"data")+'")');
  assert.doesNotMatch(text,/Registry\.CurrentUser|Environment\.GetFolderPath/);
  const name=join(dir,i+".cs");writeFileSync(name,text);return name;
 };
 const inputs=[verifier,read("AtlasLocation.cs"),read("AtlasInstall.cs"),read("AtlasDownloads.cs")].map(isolated);
 const pinsFor=(name,files)=>{
  const bind=join(dir,name);
  writeFileSync(bind,'internal static partial class VerifyInstall {const string Client="fixture-only";static readonly Entry[] Parts={'+files.map(m=>'new Entry("erafield-geo-'+m.sha256+'-0000.part",'+m.bytes+',"'+m.sha256+'")').join(",")+'};static readonly Entry Uninstaller=new Entry("uninstall.exe",82,"'+uninstall.sha256+'");static readonly string[] KnownVersions={"0.1.4"};}');
  return bind;
 };
 const bind=pinsFor("pins.cs",[map]);
 const image=join(dir,"image.gz"),exe=join(dir,"fixture.exe");
 writeFileSync(image,gzipSync("sampleMZ"+"x".repeat(80)));
 const csc=join(process.env.WINDIR,"Microsoft.NET","Framework64","v4.0.30319","csc.exe");
 const run=(cmd,args,cwd)=>{try{return execFileSync(cmd,args,{cwd,windowsHide:true,encoding:"utf8",timeout:60000});}
 catch(e){throw Error([args[0],e.status,e.stdout,e.stderr].join("\n"));}};
 run(csc,["/nologo","/define:ATLAS_BOOTSTRAP","/main:EntryPoint","/out:"+exe,"/resource:"+image+",image.gz",
  "/reference:System.Net.Http.dll","/reference:System.Web.Extensions.dll","/reference:Microsoft.CSharp.dll",
  ...inputs,bind,resolve("server/AtlasInstallFixture.cs")],dir);
 for(const mode of ["fresh","public-fresh","resume","digest","corrupt","moved","saves","offline","reuse","upgrade","orphan","stale","decline","foreign","unknown","rollback","path","working","staged","damaged","missing","extra","decline-files","unknown-files","same","repair-rollback","swap-lock","map-repair","map-interrupted","cache-marker"]){
  const sandbox=mkdtempSync(join(dir,"case-"));
  run(exe,[mode],sandbox);
 }
 // Compile a second inventory with no sidecar for the intact file.
 const intact=row("maps/intact","verified");
 const two=join(dir,"two.exe"),files=[map,intact];
 const extra=isolated(renderInstallVerifier(read("VerifyInstall.cs"),p,rows,files,"c".repeat(64)),"two");
 const pins=pinsFor("two-pins.cs",files);
 run(csc,["/nologo","/define:ATLAS_BOOTSTRAP","/main:EntryPoint","/out:"+two,"/resource:"+image+",image.gz",
  "/reference:System.Net.Http.dll","/reference:System.Web.Extensions.dll","/reference:Microsoft.CSharp.dll",
  extra,...inputs.slice(1),pins,resolve("server/AtlasInstallFixture.cs")],dir);
 run(two,["partial-cache"],mkdtempSync(join(dir,"case-")));
 // Also run the same silent WPF entry point as the hosted smoke job. Keep
 // both special folders and the registry isolated exactly as above.
 // Cross several verification buffers and include a non-aligned tail.
 const content=Buffer.alloc(3*65536+19,37);
 const large=row("maps/example",content);
 const largePart=join(dir,"erafield-geo-"+large.sha256+"-0000.part");
 const largeVerifier=isolated(renderInstallVerifier(read("VerifyInstall.cs"),p,rows,[large],"c".repeat(64)),"large");
 const largePins=pinsFor("large-pins.cs",[large]);
 const setup=join(dir,"silent.exe"),framework=join(process.env.WINDIR,"Microsoft.NET","Framework64","v4.0.30319");
 run(csc,["/nologo","/codepage:65001","/target:winexe","/platform:x64","/define:ATLAS_BOOTSTRAP","/main:AtlasSetup","/out:"+setup,"/resource:"+image+",image.gz",
  "/win32manifest:"+resolve("build-erafield/AtlasSetup.manifest"),
  ...["System.Net.Http","System.Web.Extensions","Microsoft.CSharp","System.Xaml","System.Xml.Linq","System.Windows.Forms"].map(n=>"/reference:"+n+".dll"),
  ...["PresentationCore","PresentationFramework","WindowsBase"].map(n=>"/reference:"+join(framework,"WPF",n+".dll")),
  largeVerifier,...inputs.slice(1),largePins,resolve("server/AtlasInstallFixture.cs"),resolve("build-erafield/AtlasSetup.cs"),resolve("build-erafield/AtlasWindow.cs")],dir);
 const cwd=mkdtempSync(join(dir,"silent-"));
 mkdirSync(join(cwd,"data"));
 const damaged=Buffer.from(content);
 damaged[damaged.length-1]^=1;
 writeFileSync(largePart,damaged);
 const bad=spawnSync(setup,["/S"],{cwd,windowsHide:true,encoding:"utf8",timeout:60000,env:{...process.env,ERAFIELD_SETUP_TRACE:"0"}});
 assert.equal(bad.status,18,"same-size corruption in the last buffer must fail verification");
 assert.equal(bad.stderr,"");
 writeFileSync(largePart,content);
 const good=spawnSync(setup,["/S"],{cwd,windowsHide:true,encoding:"utf8",timeout:60000,env:{...process.env,ERAFIELD_SETUP_TRACE:"1"}});
 assert.equal(good.status,0,good.stderr);
 assert.deepEqual(good.stderr.trim().split(/\r?\n/),["preflight","prepare","extract","verify and swap","register"].map(s=>"Windows setup phase: "+s));
 assert.equal(readFileSync(join(cwd,"data","Programs","erafield-beta","erafield.exe"),"utf8"),"sample");
 const cached=join(dir,"upgrade.exe");
 run(csc,["/nologo","/define:ATLAS_BOOTSTRAP","/main:EntryPoint","/out:"+cached,"/resource:"+image+",image.gz",
  "/reference:System.Net.Http.dll","/reference:System.Web.Extensions.dll","/reference:Microsoft.CSharp.dll",
  largeVerifier,...inputs.slice(1),largePins,resolve("server/AtlasInstallFixture.cs")],dir);
 run(cached,["cached-upgrade"],mkdtempSync(join(dir,"case-")));
});
