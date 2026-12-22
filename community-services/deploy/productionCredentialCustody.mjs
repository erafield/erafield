// systemd v255 LoadCredential uses a named-user POSIX ACL on supporting
// filesystems (stat reports the ACL mask as group bits), or a read-only
// service-owned mount otherwise. Accept neither ordinary group sharing nor
// ambient credential directories. No credential data is inspected here.
import {lstat,realpath,readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
const exec=promisify(execFile);
export const productionCredentialDirectory='/run/credentials/erafield-community.service';
const fail=()=>Error('INVALID_SYSTEMD_CREDENTIAL_CUSTODY');
const check=v=>{if(!v)throw fail();};
const validUid=uid=>Number.isSafeInteger(uid)&&uid>0&&uid<4294967295;
export function exactCredentialAcl(text,uid,directory=false){
 if(typeof text!=='string'||!validUid(uid)||typeof directory!=='boolean')return false;
 const perms=directory?'r-x':'r--';
 return text.trimEnd()===['user::'+perms,'user:'+uid+':'+perms,'group::---','mask::'+perms,'other::---'].join('\n');
}
export function credentialCustodyKind(stat,uid,directory=false){
 if(!stat||!validUid(uid)||typeof directory!=='boolean'||(directory?!stat.isDirectory():!stat.isFile())||stat.isSymbolicLink())return null;
 const mode=stat.mode&0o7777;
 if(stat.uid===0&&mode===(directory?0o550:0o440))return 'named-user-acl';
 if(stat.uid===uid&&mode===(directory?0o500:0o400))return 'service-owned';
 return null;
}
export function readonlyCredentialMount(text,dir=productionCredentialDirectory){
 if(typeof text!=='string'||dir!==productionCredentialDirectory)return false;
 const mounts=text.split('\n').map(l=>l.split(' ')).filter(f=>f[4]===dir);
 return mounts.length>0&&mounts.every(f=>{
  const sep=f.indexOf('-'),opts=f[5]?.split(',')??[];
  return sep>=6&&f.length>sep+3&&opts.includes('ro')&&!opts.includes('rw')&&opts.includes('nosuid')&&opts.includes('nodev')&&opts.includes('noexec');
 });
}
async function namedAcl(file,uid,directory){
 const {stdout,stderr}=await exec('/usr/bin/getfacl',['-c','-n','-p','-E','--',file],{encoding:'utf8',timeout:3000,maxBuffer:8192,env:{PATH:'/usr/bin:/bin',LC_ALL:'C'}});
 check(!stderr&&exactCredentialAcl(stdout,uid,directory));
}
export async function inspectProductionCredentialDirectory(dir){
 const uid=process.getuid?.();
 check(process.platform==='linux'&&validUid(uid)&&dir===productionCredentialDirectory&&await realpath(dir)===dir);
 const parent=await lstat(path.dirname(dir));
 check(parent.isDirectory()&&!parent.isSymbolicLink()&&parent.uid===0&&(parent.mode&0o022)===0);
 const d=await lstat(dir),kind=credentialCustodyKind(d,uid,true);
 check(kind!==null&&readonlyCredentialMount(await readFile('/proc/self/mountinfo','utf8'),dir));
 if(kind==='named-user-acl')await namedAcl(dir,uid,true);
 return Object.freeze({dir,uid,kind});
}
export async function verifyProductionCredentialFile(file,stat,custody){
 check(custody?.dir===productionCredentialDirectory&&validUid(custody.uid)&&path.dirname(file)===custody.dir&&/^(?:db-(?:catalogue|session|profile|account|social|delivery|cloud|dependency|writer|contact-preferences)|tls-(?:key|cert)|contact-resend-key)$/.test(path.basename(file)));
 const kind=credentialCustodyKind(stat,custody.uid);
 check(kind!==null&&kind===custody.kind&&await realpath(file)===file);
 if(kind==='named-user-acl')await namedAcl(file,custody.uid,false);
}
