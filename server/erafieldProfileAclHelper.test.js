import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import cp from "node:child_process";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {createWindowsProfileAclVerifier}=require("../electron/erafieldWindowsProfileAcl.cjs");
const helper=path.resolve(import.meta.dirname,"../build-erafield/verify-profile-acl.exe");
test("Windows custody helper admits only exact ACL and subprocess invocation", {skip:process.platform!=="win32"},()=>{
 const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-acl-test-")));
 const realExec=cp.execFileSync;
 const ps=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
 const setup=String.raw`
$ErrorActionPreference='Stop'
$q=[Console]::In.ReadToEnd()|ConvertFrom-Json
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
$system=New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$acl=New-Object Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true,$false)
foreach($id in @($sid,$system)){
 $rule=New-Object Security.AccessControl.FileSystemAccessRule($id,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
 $acl.AddAccessRule($rule)
}
if($q.extra){
 $users=New-Object Security.Principal.SecurityIdentifier('S-1-5-32-545')
 $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($users,'ReadAndExecute','None','None','Allow')))
}
[IO.Directory]::SetAccessControl($q.root,$acl)
`;
 const acl=(extra=false)=>realExec(ps,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(setup,"utf16le").toString("base64")],{input:JSON.stringify({root:tmp,extra}),timeout:10000,windowsHide:true});
 try {
  const verifier=createWindowsProfileAclVerifier({appData:tmp,rememberedSession:true});
  assert.equal(verifier.preflight(),false);
  acl();
  // Inject only startup faults. Success must come from the real pinned helper.
  const calls=[];
  const timeout=()=>{throw Object.assign(Error("sensitive path"),{code:"ETIMEDOUT"});};
  const probe=(fault,check)=>{
   calls.length=0;
   cp.execFileSync=(...args)=>{
    calls.push(args);
    return calls.length===1?fault():realExec(...args);
   };
   try{check();}finally{cp.execFileSync=realExec;}
  };
  probe(timeout,()=>{
   assert.deepEqual(verifier.preflightReport(),{ok:true,reason:"verified",attempt:2});
   assert.equal(calls.length,2);
   assert.equal(calls[0][2].timeout,4000);
   assert.deepEqual(calls[0],calls[1]);
   assert.equal(verifier.matchesInvocation(...calls[1]),true);
  });
  for(const [fault,reason] of [
   [()=>{throw Object.assign(Error("sensitive path"),{status:2});},"helper-rejected"],
   [()=>{throw Object.assign(Error("sensitive path"),{code:"EACCES"});},"inspection-error"],
   [()=>"ERAFIELD_PRIVATE_ACL_OK extra","verification-failed"]
  ])probe(fault,()=>{
   assert.deepEqual(verifier.preflightReport(),{ok:false,reason,attempt:1});
   assert.equal(calls.length,1);
  });
  let attempts=0;
  try{
   cp.execFileSync=()=>{attempts++;timeout();};
   assert.deepEqual(verifier.preflightReport(),{ok:false,reason:"helper-timeout",attempt:2});
   assert.equal(attempts,2);
  }finally{cp.execFileSync=realExec;}
  const altered=path.join(tmp,"altered.exe");
  fs.copyFileSync(helper,altered);
  const changed=createWindowsProfileAclVerifier({appData:tmp,helperFile:altered});
  probe(()=>{fs.appendFileSync(altered,"changed");timeout();},()=>{
   assert.equal(changed.preflight(),false);
   assert.equal(calls.length,1);
  });
  fs.unlinkSync(altered);
  const root=path.join(tmp,"erafield-private-desktop"),community=path.join(root,"community"),journalRoot=path.join(community,"journal"),vault=path.join(community,"remembered-session.bin");
  for(const p of [journalRoot,path.join(root,"server","data"),path.join(root,"chromium")])fs.mkdirSync(p,{recursive:true});
  for(const p of [path.join(root,".erafield-profile.json"),path.join(community,"profile.json"),vault])fs.writeFileSync(p,"fixture");
  // An elevated runner may assign its Administrators group as the default
  // owner. Model a per-user install on the fresh fixture before checking it.
  const ownerSetup=String.raw`
$ErrorActionPreference='Stop'
$root=[Console]::In.ReadToEnd()
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
Get-ChildItem -LiteralPath $root -Force -Recurse | ForEach-Object {
 if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected fixture link' }
 $acl=$_.GetAccessControl([Security.AccessControl.AccessControlSections]::Owner)
 if (-not $sid.Equals($acl.GetOwner([Security.Principal.SecurityIdentifier]))) {
  $acl.SetOwner($sid)
  $_.SetAccessControl($acl)
 }
}
`;
  realExec(ps,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(ownerSetup,"utf16le").toString("base64")],{input:tmp,timeout:10000,windowsHide:true});
  assert.equal(verifier.preflight(),true);
  assert.equal(verifier.assertPrivateAcl({root,community,journalRoot}),true);
  assert.equal(verifier.assertPrivateFile(vault),true);
  probe(timeout,()=>{
   assert.equal(verifier.preflight(),false);
   assert.equal(calls.length,1);
  });
  let invocation;
  cp.execFileSync=(...args)=>{invocation=args;return realExec(...args);};
  assert.equal(verifier.preflight(),true);
  cp.execFileSync=realExec;
  const [file,args,options]=invocation;
  assert.equal(verifier.matchesInvocation(file,args,options),true);
  assert.equal(verifier.matchesInvocation(file,["unexpected"],options),false);
  assert.equal(verifier.matchesInvocation(file,args,{...options,input:"{}"}),false);
  assert.equal(verifier.matchesInvocation(file,args,{...options,env:{...options.env,EXTRA:"1"}}),false);
  assert.equal(verifier.matchesInvocation(ps,args,options),false);
  const alias=path.join(community,"alias.bin");
  fs.linkSync(vault,alias);
  assert.equal(verifier.preflight(),false);
  fs.unlinkSync(alias);
  acl(true);
  assert.equal(verifier.preflight(),false);
  acl();
  assert.equal(verifier.preflight(),true);
  fs.unlinkSync(vault);
  assert.equal(verifier.assertPrivateFile(vault),false);
  const copy=path.join(tmp,"test-helper.exe");
  fs.copyFileSync(helper,copy);
  const copyVerifier=createWindowsProfileAclVerifier({appData:tmp,helperFile:copy});
  assert.equal(copyVerifier.preflight(),true);
  fs.appendFileSync(copy,"tampered");
  assert.equal(copyVerifier.preflight(),false);
  assert.throws(()=>createWindowsProfileAclVerifier({appData:tmp,helperFile:copy}),/Unreviewed/);
 } finally {
  cp.execFileSync=realExec;
  fs.rmSync(tmp,{recursive:true,force:true});
 }
});
