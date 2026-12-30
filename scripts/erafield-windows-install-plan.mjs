import {atlasHost,notifyAtlas,setupRefusals} from "./erafield-atlas-host.mjs";
// Repository-owned Windows installer plan. No admission generation, launch,
// acquisition, signing key access, publication, or modification of live data.
import path from "node:path";
import {createHash,createPublicKey,verify} from "node:crypto";
import {normalizeGameBuildIdentity,parseGameVersion} from "../src/runtime/erafieldVersion.js";
import {safeRelative,validateInventory,validateInstallImageInventory} from "./erafield-payload-stage.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const need=(v,m)=>{if(!v)throw Error(m);};
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(v);
const keys=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k.slice().sort().join(",");
export function windowsChannel(channel){
 if(channel==="beta")return {directory:"erafield-beta",displayName:"erafield Beta",profileDirectory:"erafield-connected-alpha-data/erafield-private-desktop"};
 if(channel==="stable")return {directory:"erafield",displayName:"erafield",profileDirectory:"erafield-connected-stable-data/erafield-private-desktop"};
 throw Error("Invalid installer channel");
}
export function normalizedRows(rows,{image=false}={}){
 return normalizeInventory(rows,image,false);
}
function normalizeInventory(rows,image,predecessor){
 if(image===true||predecessor)validateInstallImageInventory(rows);
 else validateInventory(rows);
 const sorted=rows.map(r=>{
  need(keys(r,["path","bytes","sha256"]),"Unexpected inventory fields");
  safeRelative(r.path);
  need(!r.path.split("/").some(p=>/^(?:profile|profiles|userdata|chromium|credentials?|secrets?|saves?|\.env)$/i.test(p)),"Private data path not allowed in installer inventory");
  if(image)need(r.path!=="uninstall.exe"&&!r.path.startsWith("public/")&&!r.path.startsWith("server/"),"Unexpected image content");
  return {path:r.path,bytes:r.bytes,sha256:r.sha256};
 }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 need(JSON.stringify(rows)===JSON.stringify(sorted),"Inventory must be canonical and sorted");
 return sorted;
}
export function normalizedNsisRows(rows){
 // The exact published NSIS archive includes one inert root metadata leaf.
 const meta=rows.filter(r=>r.path===".DS_Store");
 need(meta.length<=1&&(!meta.length||keys(meta[0],["path","bytes","sha256"])&&Number.isSafeInteger(meta[0].bytes)&&meta[0].bytes>=0&&meta[0].bytes<=65536&&hex(meta[0].sha256,64)),"Invalid NSIS metadata");
 const ordinary=normalizedRows(rows.filter(r=>r.path!==".DS_Store"));
 need(JSON.stringify(rows)===JSON.stringify([...meta,...ordinary]),"NSIS inventory must be canonical");return rows;
}
import {versionOrder} from "../src/runtime/erafieldVersion.js";
export {versionOrder};
export function deriveReviewedImageRows(p){
 const distribution=normalizedRows(p.electronDistribution);
 const names=new Set(distribution.map(r=>r.path));
 for(const f of ["electron.exe","version","LICENSE","LICENSES.chromium.html","resources/default_app.asar"])need(names.has(f),"Incomplete Electron distribution: "+f);
 need(!names.has("erafield.exe")&&!names.has("resources/app.asar")&&!distribution.some(r=>r.path.startsWith("resources/erafield-connected-admission/")),"Electron distribution contains application-specific files");
 const image=normalizedRows(p.image,{image:true}),byPath=new Map(image.map(r=>[r.path,r]));
 const expected=distribution.filter(r=>r.path!=="resources/default_app.asar").map(r=>r.path==="electron.exe"?{...r,path:"erafield.exe"}:r);
 const archive=byPath.get("resources/app.asar");need(archive,"Missing exact application archive");expected.push(archive);
 const prefix="resources/erafield-connected-admission/",files=new Set(["admission.json","trusted-stage-receipt.json","host-evidence.json","geography-evidence.json","catalogue-review.json","challenge-evidence.json","provider-evidence.json","community-lifecycle-evidence.json","content-policy-review.json","ordinary-workshop-evidence.json","verify-profile-acl.exe"]);
 const admission=image.filter(r=>r.path.startsWith(prefix));
 for(const r of admission){const relative=r.path.slice(prefix.length);need(files.has(relative)||relative.startsWith("trusted-runtime-stage/"),"Unapproved admission resource: "+relative);}
 expected.push(...admission);
 expected.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 need(JSON.stringify(expected)===JSON.stringify(image),"Image is not an exact composition of reviewed Electron, archive and admission");
 return {image,distribution,archive,admission:admission.map(r=>({...r,path:r.path.slice(prefix.length)}))};
}
export function verifyWindowsBuildPlan({bytes,signature,publicKey,expectedKeySha256,expected,expectedTree}){
 need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=16*1024*1024,"Invalid Windows build plan size");
 const key=createPublicKey(publicKey);
 need(key.asymmetricKeyType==="ed25519"&&hex(expectedKeySha256,64)&&hash(key.export({type:"spki",format:"der"}))===expectedKeySha256,"Windows build authority mismatch");
 need(Buffer.isBuffer(signature)&&signature.length===64&&verify(null,bytes,key,signature),"Invalid Windows build plan signature");
 const p=JSON.parse(bytes.toString("utf8")),i=normalizeGameBuildIdentity(p?.identity),v=parseGameVersion(expected?.gameVersion,expected?.channel);
 need(v&&v.stage!=="development"&&v.channel===expected.channel&&hex(expected.sourceCommit,40)&&hex(expectedTree,40),"Invalid reviewed release source");
 const multi=p?.schema==="erafield-windows-build/2";
 need(keys(p,[...(multi?["additionalPredecessors"]:[]),"schema","identity","sourceTree","electronDistribution","image","archiveInventory","admissionSha256","nsis","cscSha256","predecessor","evidence"])&&(multi||p.schema==="erafield-windows-build/1")&&p.sourceTree===expectedTree&&i&&keys(p.identity,Object.keys(i))&&i.sourceState==="clean"&&i.platform==="desktop"&&i.channel===expected.channel&&i.gameVersion===expected.gameVersion&&i.sourceCommit===expected.sourceCommit,"Windows build plan identity mismatch");
 const paths=new Map(deriveReviewedImageRows(p).image.map(r=>[r.path,r]));
 for(const r of ["erafield.exe","resources/app.asar","LICENSE","LICENSES.chromium.html","resources/erafield-connected-admission/admission.json","resources/erafield-connected-admission/trusted-stage-receipt.json","resources/erafield-connected-admission/verify-profile-acl.exe"])need(paths.get(r)?.bytes>0,"Incomplete admitted application image: "+r);
 need(hex(p.admissionSha256,64)&&paths.get("resources/erafield-connected-admission/admission.json").sha256===p.admissionSha256,"Admission pin mismatch");
 // ASAR paths include package-private names not suitable for an outer install image.
 validateInventory(p.archiveInventory);
 const ap=new Map(p.archiveInventory.map(r=>[r.path,r]));
 for(const r of ["package.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json","electron/erafieldDesktopGate.cjs","dist/index.html","dist/assets/erafield-build.json","scripts/map-assets.json"])need(ap.get(r)?.bytes>0,"Incomplete admitted archive: "+r);
 normalizedNsisRows(p.nsis);need(p.nsis.some(r=>r.path==="Bin/makensis.exe"&&r.bytes>0)&&hex(p.cscSha256,64),"Incomplete Windows toolchain pins");
 need(keys(p.evidence,["runtimeSha256","geographyRightsSha256","packagingReviewSha256","toolchainReviewSha256","profileCompatibilitySha256","freshGeographyProvisioningSha256"]),"Incomplete independent Windows build review");
 for(const v of Object.values(p.evidence))need(hex(v,64),"Missing independent Windows build review");
 if(multi)need(i.channel==="beta"&&p.predecessor&&Array.isArray(p.additionalPredecessors)&&p.additionalPredecessors.length>=1&&p.additionalPredecessors.length<=7,"Invalid predecessor list");
 const versions=new Set(),backups=new Set();
 for(const predecessor of p.predecessor===null?[]:[p.predecessor,...(p.additionalPredecessors??[])]){
  const old=normalizeGameBuildIdentity(predecessor?.identity);
  need(keys(predecessor,["identity","rows"])&&old&&keys(predecessor.identity,Object.keys(old))&&old.platform==="desktop"&&old.sourceState==="clean"&&old.channel===i.channel&&versionOrder(i.gameVersion,old.gameVersion)>0,"Invalid or non-increasing upgrade predecessor");
  const backup=old.sourceCommit.slice(0,12);
  need(!versions.has(old.gameVersion)&&!backups.has(backup),"Ambiguous predecessor");
  versions.add(old.gameVersion);backups.add(backup);
  const o=normalizeInventory(predecessor.rows,false,true);
  for(const name of ["erafield.exe","resources/app.asar","uninstall.exe"])need(o.some(r=>r.path===name&&r.bytes>0),"Incomplete predecessor inventory");
 }
 return p;
}
export function installerPlan(p){
 const channel=windowsChannel(p.identity.channel),commit=p.identity.sourceCommit.slice(0,12);
 return {...channel,channel:p.identity.channel,version:p.identity.gameVersion,sourceCommit:p.identity.sourceCommit,stageName:channel.directory+".upgrade-"+commit,backupName:p.predecessor?channel.directory+".backup-"+p.predecessor.identity.sourceCommit.slice(0,12):null,failedName:channel.directory+".failed-"+commit,artifactName:"erafield-"+p.identity.channel+"-"+p.identity.gameVersion+"-setup.exe"};
}
// NSIS literals: reject paths with syntax-sensitive characters, controls or
// wildcard syntax rather than allowing macro expansion or implicit globs.
export function nsisLiteral(s){
 need(typeof s==="string"&&s.length>0&&!/["$\r\n\0*?]/.test(s),"Unsafe NSIS literal");
 return '"'+s+'"';
}
export function renderInstallerScript({p,image,helper,icon,output,rows,shell=path.join(path.dirname(helper),"setup-ui.exe")}){
 const c=installerPlan(p),Q=nsisLiteral,win=p=>p.replaceAll("/","\\"),prefix="$LOCALAPPDATA\\Programs\\",target=prefix+c.directory,stage=prefix+c.stageName;
 normalizedRows(rows,{image:true});
 const sourceNames=new Set(rows.map(r=>r.path));need(sourceNames.has("erafield.exe"),"Missing executable");
 const beta=c.channel==="beta";
 const offline=beta?"":" $R8";
 const verify=(mode,error)=>[
  '  SetDetailsPrint none','  ClearErrors',
  '  ExecWait \'"$PLUGINSDIR\\verify-install.exe" '+mode+' "$INSTDIR"'+(['begin','preflight'].includes(mode)?' "$EXEDIR"'+offline:'')+'\' $0',
  '  SetDetailsPrint textonly','  IfErrors '+error,
  '  StrCmp $0 0 +2','  Goto '+(error==='refused'?'checkRefusal':error)
 ];
 const lines=[
  'Unicode true','Name '+Q(c.displayName),'OutFile '+Q(output),'RequestExecutionLevel user',
  'InstallDir "'+target+'"','SetCompressor /SOLID lzma','ManifestSupportedOS all',
  'ShowInstDetails nevershow','BrandingText '+Q(c.displayName+'   '+c.version),
  '!define MUI_ICON '+Q(icon),'!define MUI_UNICON '+Q(icon),
  '!include MUI2.nsh','!include FileFunc.nsh','Page instfiles',
  '!insertmacro MUI_UNPAGE_CONFIRM','!insertmacro MUI_UNPAGE_INSTFILES','!insertmacro MUI_LANGUAGE "English"',
  ...atlasHost(Q(shell),c.channel,c.version,target),
  'Section','  SetOverwrite off','  InitPluginsDir','  SetOutPath "$PLUGINSDIR"',
  '  ClearErrors','  File '+Q(helper),'  IfErrors refused',
  '  SetDetailsPrint textonly',
  '  DetailPrint "Checking your installation and maps..."',
  ...(beta?[]:[
   '  ${GetParameters} $0','  StrCpy $R8 ""','  ClearErrors',
   '  ${GetOptions} $0 "/OFFLINE" $1','  IfErrors +2','  StrCpy $R8 "/OFFLINE"'
  ]),
  ...verify('preflight','refused'),
  ...notifyAtlas('maps'),
  ...verify('begin','refused'),
  ...notifyAtlas('copy'),
  '  DetailPrint "Installing game files..."',
  '  SetDetailsPrint listonly','  ClearErrors'
 ];
 for(const r of rows){
  const dir=path.win32.dirname(win(r.path));
  lines.push('  SetOutPath "'+stage+(dir==="."?"":"\\"+dir)+'"','  File '+Q(path.join(image,r.path)),'  IfErrors failed');
 }
 lines.push('  WriteUninstaller "'+stage+'\\uninstall.exe"','  IfErrors failed','  SetOutPath "$PLUGINSDIR"','  SetDetailsPrint textonly',...notifyAtlas('apply'),
  ...(p.predecessor?['  ReadRegStr $R9 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "DisplayVersion"']:[]),
  ...verify('apply','failed'),...notifyAtlas('register'),'  ClearErrors','  SetOverwrite on','  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "DisplayName" "'+c.displayName+'"','  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "DisplayVersion" "'+c.version+'"','  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "InstallLocation" "$INSTDIR"','  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "UninstallString" \'"$INSTDIR\\uninstall.exe"\'','  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'" "DisplayIcon" "$INSTDIR\\erafield.exe"','  IfErrors registrationFailed',
  ...(beta?['  IfFileExists "$SMPROGRAMS\\'+c.displayName+'.lnk" +3 0','  CreateShortCut "$SMPROGRAMS\\'+c.displayName+'.lnk" "$INSTDIR\\erafield.exe" "" "$INSTDIR\\erafield.exe" 0','  IfErrors registrationFailed']:[
   '  IfFileExists "$SMPROGRAMS\\erafield.lnk" shortcutDone 0',
   // NSIS stores the current output directory as the shortcut's "Start in" folder.
   '  SetOutPath "$INSTDIR"','  IfErrors registrationFailed',
   '  CreateShortCut "$PLUGINSDIR\\erafield.lnk" "$INSTDIR\\erafield.exe" "" "$INSTDIR\\erafield.exe" 0',
   '  IfErrors registrationFailed','  SetOutPath "$PLUGINSDIR"','  IfErrors registrationFailed',
   ...verify('shortcut-install','registrationFailed'),'shortcutDone:'
  ]),
  '  SetOutPath "$PLUGINSDIR"','  DetailPrint "Checking the installed files..."',...verify('installed','registrationFailed'),'  Goto done',
  // Only a completed verifier call can supply a reason. Extraction and
  // ExecWait failures must ignore stale register values.
  'checkRefusal:',
  ...Object.entries(setupRefusals).map(([code,name])=>'  StrCmp $0 '+code+' '+name),
  '  Goto refused',
  ...Object.values(setupRefusals).flatMap(name=>[name+':',...notifyAtlas(name,true),'  Goto stopRefused']),
  'refused:',...notifyAtlas('refused',true),'stopRefused:','  SetErrorLevel 2',
  '  Abort "Setup could not complete its checks. No game files were replaced."',
  'registrationFailed:',
  ...(p.predecessor?['  StrCmp $R9 "" noRollback',
  '  ExecWait \'"$PLUGINSDIR\\verify-install.exe" rollback "$INSTDIR" "$R9"\' $0',
  'noRollback:']:[]),...notifyAtlas('registration',true),'  SetDetailsPrint textonly','  SetErrorLevel 3','  Abort "Setup could not verify registration. Check the installation."','failed:',...notifyAtlas('failed',true),'  SetDetailsPrint textonly','  SetErrorLevel 2','  Abort "Installation stopped. Check the game files and try again."','done:',...notifyAtlas('done',true),
  ...(beta?['  ${GetParameters} $0','  StrCmp $0 "/ERAFIELDUPDATE" 0 skipRestart',
  '  SetOutPath "$INSTDIR"','  Exec \'"$INSTDIR\\erafield.exe"\'','skipRestart:']:[]),'SectionEnd',...uninstallSection(c,helper,rows));
 return lines.join("\r\n")+"\r\n";
}
function uninstallSection(c,helper,rows){
 const Q=nsisLiteral,win=p=>p.replaceAll("/","\\");
 const lines=['Function un.onInit','  SetShellVarContext current','  InitPluginsDir','  SetOutPath "$PLUGINSDIR"','  File '+Q(helper),'  ExecWait \'"$PLUGINSDIR\\verify-install.exe" uninstall "$INSTDIR"\' $0','  IfErrors +2','  StrCmp $0 0 +3','  SetErrorLevel 2','  Abort "Close the game or installed files differ. Preserved."','FunctionEnd','Section "Uninstall"','  SetOutPath "$TEMP"'];
 // After confirmation only. An absent, changed or inaccessible shortcut is preserved.
 if(c.channel==="stable")lines.push('  ExecWait \'"$PLUGINSDIR\\verify-install.exe" shortcut-remove "$INSTDIR"\' $0','  ClearErrors');
 for(const r of rows)lines.push('  Delete "$INSTDIR\\'+win(r.path)+'"');
 const dirs=new Set();for(const r of rows){let d=path.win32.dirname(win(r.path));while(d!=="."){dirs.add(d);d=path.win32.dirname(d);}}
 for(const d of [...dirs].sort((a,b)=>b.length-a.length||a.localeCompare(b,"en")))lines.push('  RMDir "$INSTDIR\\'+d+'"');
 lines.push('  DeleteRegKey HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+c.directory+'"','  Delete "$INSTDIR\\uninstall.exe"','  RMDir "$INSTDIR"','SectionEnd');
 return lines;
}
// Run only on the build runner. Keep NSIS's native self-removing uninstaller,
// but do not use an NSIS host to extract or launch the graphical installer.
export function renderUninstallerFactory({p,helper,icon,output,rows}){
 const c=installerPlan(p);
 need(c.channel==="beta","Beta uninstaller only");
 normalizedRows(rows,{image:true});
 return ["Unicode true","RequestExecutionLevel user","SilentInstall silent","Name "+nsisLiteral(c.displayName),
  "OutFile "+nsisLiteral(output),"UninstallIcon "+nsisLiteral(icon),"UninstPage uninstConfirm","UninstPage instfiles",
  "Section",'  WriteUninstaller "$EXEDIR\\uninstall.exe"',"  IfErrors 0 +2","  SetErrorLevel 1","SectionEnd",
  ...uninstallSection(c,helper,rows)].join("\r\n")+"\r\n";
}
export function renderInstallVerifier(template,p,rows,geography,manifestSha256){
 need(hex(manifestSha256,64),"Exact geography manifest digest required");
 const c=installerPlan(p);
 normalizedRows(rows,{image:true});
 const pathRows=geo=>geo.map(e=>"new Entry("+JSON.stringify(e.path)+","+e.bytes+"L,"+JSON.stringify(e.sha256)+")").join(",\n");
 const old=p.predecessor?.rows??[];
 const select=(p.additionalPredecessors??[]).map(({identity,rows})=>{
  const version=JSON.stringify(identity.gameVersion),suffix=JSON.stringify(c.directory+".backup-"+identity.sourceCommit.slice(0,12));
  return "if(registered=="+version+"){OldVersion="+version+";Backup=Path.Combine(Parent,"+suffix+");Old=new Entry[]{"+pathRows(rows)+"};}";
 }).join("\n");
 const replacement={__SELECT_PREDECESSOR__:select,__DIRECTORY__:JSON.stringify(c.directory),__STAGE__:JSON.stringify(c.stageName),__BACKUP__:c.backupName?JSON.stringify(c.backupName):"null",__FAILED__:JSON.stringify(c.failedName),__VERSION__:JSON.stringify(c.version),__OLD_VERSION__:p.predecessor?JSON.stringify(p.predecessor.identity.gameVersion):"null",__PROFILE__:JSON.stringify(c.profileDirectory.replaceAll("/","\\")),__OLD__:pathRows(old),__NEW__:pathRows(rows),__GEO__:pathRows(geography),__GEO_VERSION__:JSON.stringify(manifestSha256)};
 let result=template;for(const [k,v] of Object.entries(replacement)){need(result.split(k).length===2,"Missing or duplicate verifier template token "+k);result=result.replace(k,()=>v);}
 return result;
}
