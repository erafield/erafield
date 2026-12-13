// Read-only Windows ACL admission for a separately approved connected host.
// Never fixes permissions, reads credentials, executes user-provided commands,
// or provides a generic subprocess capability. No non-Windows fallback.
const path = require("node:path");
const fs = require("node:fs");
const cp = require("node:child_process");
const { isDeepStrictEqual } = require("node:util");
const PROFILE = "erafield-private-desktop";
const command = [
  "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'",
  "$q=[Console]::In.ReadToEnd()|ConvertFrom-Json",
  "$owner=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
  "$system='S-1-5-18'",
  "foreach($p in $q.paths){",
  " $attr=[IO.File]::GetAttributes([string]$p)",
  " if(($attr -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'reparse'}",
  " $dir=($attr -band [IO.FileAttributes]::Directory) -ne 0",
  " if($dir){$acl=[IO.Directory]::GetAccessControl([string]$p)}else{$acl=[IO.File]::GetAccessControl([string]$p)}",
  " if(!$acl.AreAccessRulesCanonical -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $owner){throw 'owner'}",
  " if($p -eq $q.appData -and !$acl.AreAccessRulesProtected){throw 'inheritance'}",
  " $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))",
  " if($rules.Count -ne 2){throw 'rule count'}",
  " $ids=@($rules|ForEach-Object{$_.IdentityReference.Value}|Sort-Object -Unique)",
  " if($ids.Count -ne 2 -or $ids -notcontains $owner -or $ids -notcontains $system){throw 'identities'}",
  " foreach($r in $rules){",
  "  if($r.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or $r.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl -or $r.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None){throw 'rule'}",
  "  if($dir -and $r.InheritanceFlags -ne ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit)){throw 'child inheritance'}",
  " }",
  "}",
  "[Console]::Write('ERAFIELD_PRIVATE_ACL_OK')"
].join("\n");
function canonical(p,dir=true) {
  if(typeof p!=="string"||!path.isAbsolute(p)||path.relative(fs.realpathSync.native(p),p)!=="") throw Error("Profile path not canonical.");
  const stat=fs.lstatSync(p);
  if(stat.isSymbolicLink()||(dir?!stat.isDirectory():!stat.isFile()||stat.nlink!==1))throw Error("Nonregular profile path.");
  return p;
}
function createWindowsProfileAclVerifier({ appData, systemRoot=process.env.SystemRoot, rememberedSession=false }={}) {
  if(typeof rememberedSession!=="boolean"||process.platform!=="win32")throw Error("Windows ACL verifier required.");
  canonical(appData);canonical(systemRoot);
  const exe=path.join(systemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"); const binary=fs.lstatSync(exe); if(!binary.isFile()||binary.isSymbolicLink()||path.relative(fs.realpathSync.native(exe),exe)!=="")throw Error("Noncanonical Windows ACL helper.");
  const root=path.join(appData,PROFILE),community=path.join(root,"community"),journalRoot=path.join(community,"journal");
  const encoded=Buffer.from(command,"utf16le").toString("base64");
  const args=()=>["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",encoded];
  const options=paths=>({input:JSON.stringify({appData,paths}),encoding:"utf8",timeout:4000,maxBuffer:16384,windowsHide:true,stdio:["pipe","pipe","pipe"],env:{SystemRoot:systemRoot,WINDIR:systemRoot,PATH:path.join(systemRoot,"System32")}});
  function matchesInvocation(file,offeredArgs,offeredOptions){
    try{return file===exe&&isDeepStrictEqual(offeredArgs,args())&&isDeepStrictEqual(offeredOptions,options(basePaths()));}catch{return false;}
  }
  function inspect(paths) {
    try {
      const out=cp.execFileSync(exe,args(),options(paths));
      return out==="ERAFIELD_PRIVATE_ACL_OK";
    }catch{return false;}
  }
  const vaultName=n=>n==="remembered-session.bin"||/^\.remembered-session-[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/i.test(n);
  function basePaths(){
    const paths=[canonical(appData)];
    if(fs.existsSync(root)) {
      paths.push(canonical(root),canonical(path.join(root,".erafield-profile.json"),false),
        canonical(path.join(root,"server")),canonical(path.join(root,"server","data")),canonical(path.join(root,"chromium")));
      if(fs.existsSync(community)){
        paths.push(canonical(community),canonical(path.join(community,"profile.json"),false),canonical(journalRoot));
        if(rememberedSession){const vault=fs.readdirSync(community).filter(vaultName).sort();if(vault.length>9)throw Error("Unexpected vault files.");for(const n of vault)paths.push(canonical(path.join(community,n),false));}
      }
    }
    return paths;
  }
  const preflight=()=>{try{return inspect(basePaths());}catch{return false;}};
  const assertPrivateAcl=actual=>{
    try {
      if(actual?.root!==root||actual?.community!==community||actual?.journalRoot!==journalRoot||!fs.existsSync(community))return false;
      return inspect(basePaths());
    }catch{return false;}
  };
  const assertPrivateFile=file=>{try{return rememberedSession&&path.dirname(file)===community&&vaultName(path.basename(file))&&basePaths().includes(canonical(file,false))&&inspect(basePaths());}catch{return false;}};
  return Object.freeze({preflight,assertPrivateAcl,matchesInvocation,assertPrivateFile});
}
module.exports={createWindowsProfileAclVerifier};
