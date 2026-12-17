// Read-only Windows ACL admission for a separately approved connected host.
// Never fixes permissions, reads credentials, executes user-provided commands,
// or provides a generic subprocess capability. POSIX uses owner and mode checks.
const path = require("node:path");
const fs = require("node:fs");
const cp = require("node:child_process");
const { isDeepStrictEqual } = require("node:util");
const { createHash } = require("node:crypto");
const HELPER_SHA256 = "f7b8925b0c569e9e6c0ac12ca99463ca8178c9a3655a160dc02f84cbb73ab896";
const PROFILE = "erafield-private-desktop";
function canonical(p,dir=true) {
  if(typeof p!=="string"||!path.isAbsolute(p)||path.relative(fs.realpathSync.native(p),p)!=="") throw Error("Profile path not canonical.");
  const stat=fs.lstatSync(p);
  if(stat.isSymbolicLink()||(dir?!stat.isDirectory():!stat.isFile()||stat.nlink!==1))throw Error("Nonregular profile path.");
  return p;
}
function createWindowsProfileAclVerifier({ appData, systemRoot=process.env.SystemRoot, rememberedSession=false, helperFile=path.resolve(__dirname,"../build-erafield/verify-profile-acl.exe") }={}) {
  const posix=["linux","darwin"].includes(process.platform);
  if(typeof rememberedSession!=="boolean"||(!posix&&process.platform!=="win32"))throw Error("Windows ACL verifier required.");
  canonical(appData);if(!posix)canonical(systemRoot);
  const exe=helperFile;
  function verifiedHelper(){try{canonical(exe,false);const stat=fs.lstatSync(exe);return stat.size>0&&stat.size<=65536&&createHash("sha256").update(fs.readFileSync(exe)).digest("hex")===HELPER_SHA256;}catch{return false;}}
  if(!posix&&!verifiedHelper())throw Error("Unreviewed Windows ACL helper.");
  const root=path.join(appData,PROFILE),community=path.join(root,"community"),journalRoot=path.join(community,"journal");
  const args=()=>[];
  const options=paths=>({input:JSON.stringify({appData,paths}),encoding:"utf8",timeout:4000,maxBuffer:16384,windowsHide:true,stdio:["pipe","pipe","pipe"],env:{SystemRoot:systemRoot,WINDIR:systemRoot,PATH:path.join(systemRoot,"System32")}});
  function matchesInvocation(file,offeredArgs,offeredOptions){
    try{return file===exe&&verifiedHelper()&&isDeepStrictEqual(offeredArgs,args())&&isDeepStrictEqual(offeredOptions,options(basePaths()));}catch{return false;}
  }
  function inspect(paths) {
    if(posix)return process.getuid()>0&&paths.every(file=>{
      const stat=fs.lstatSync(file);
      return stat.uid===process.getuid()&&(stat.mode&0o077)===0;
    });
    if(!verifiedHelper())return false;
    const out=cp.execFileSync(exe,args(),options(paths));
    return out==="ERAFIELD_PRIVATE_ACL_OK";
  }
  const vaultName=n=>n==="remembered-session.bin"||/^\.remembered-session-[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/i.test(n);
  const preferenceName=n=>n==="remember-preference.json"||/^\.remember-preference-[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/i.test(n);
  function basePaths(){
    const paths=[canonical(appData)];
    if(fs.existsSync(root)) {
      paths.push(canonical(root),canonical(path.join(root,".erafield-profile.json"),false),
        canonical(path.join(root,"server")),canonical(path.join(root,"server","data")),canonical(path.join(root,"chromium")));
      if(fs.existsSync(community)){
        paths.push(canonical(community),canonical(path.join(community,"profile.json"),false),canonical(journalRoot));
        if(rememberedSession){const names=fs.readdirSync(community),vault=names.filter(vaultName).sort(),preferences=names.filter(preferenceName).sort();if(vault.length>9||preferences.length>9)throw Error("Unexpected private files.");for(const n of [...vault,...preferences])paths.push(canonical(path.join(community,n),false));}
      }
    }
    return paths;
  }
  // A fresh install can be the first invocation of the helper on this host.
  // Retry only a timed-out launch, once. Rebuild paths and authenticate the
  // binary again. A refusal, malformed output or an existing profile is final.
  function preflightReport(){
    for(let attempt=1;;attempt++){
      let paths;
      try{paths=basePaths();}
      catch{return {ok:false,reason:"profile-path",attempt};}
      try{
        const ok=inspect(paths);
        return {ok,reason:ok?"verified":"verification-failed",attempt};
      }catch(error){
        const timedOut=!posix&&error?.code==="ETIMEDOUT"&&error.status!==2;
        if(timedOut&&attempt===1&&paths.length===1)continue;
        const reason=timedOut?"helper-timeout":error?.status===2?"helper-rejected":"inspection-error";
        return {ok:false,reason,attempt};
      }
    }
  }
  const preflight=()=>preflightReport().ok;
  const assertPrivateAcl=actual=>{
    try {
      if(actual?.root!==root||actual?.community!==community||actual?.journalRoot!==journalRoot||!fs.existsSync(community))return false;
      return inspect(basePaths());
    }catch{return false;}
  };
  const assertPrivateFile=file=>{try{return rememberedSession&&path.dirname(file)===community&&vaultName(path.basename(file))&&basePaths().includes(canonical(file,false))&&inspect(basePaths());}catch{return false;}};
  return Object.freeze({preflight,preflightReport,assertPrivateAcl,matchesInvocation:posix?()=>false:matchesInvocation,assertPrivateFile});
}
module.exports={createWindowsProfileAclVerifier};
