// Private source repository releases. No embedded credentials or automatic execution.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseGameVersion} from '../src/runtime/erafieldVersion.js';
import {verifyIndex} from '../electron/erafieldDesktopIndex.mjs';
import {selectBeta,exactAssets,betaVersion} from '../electron/erafieldReleaseVerification.mjs';
export {selectBeta};
import {versionOrder} from './erafield-windows-install-plan.mjs';
import {releaseTag,cachedGeography,checkTree,verifySignedReleaseManifest} from './erafield-release-delivery.mjs';
import {createHash} from 'node:crypto';

import {privateRepository,repositoryId} from "./erafield-private-repository.mjs";
const repo=privateRepository(), api='repos/'+repo;
const requireOk=(v,msg)=>{if(!v)throw Error(msg);};
const beta=v=>parseGameVersion(v,'beta')?.stage==='beta';
const tagFor=v=>releaseTag('beta',v);
const digest=b=>createHash('sha256').update(b).digest('hex');
const gh=args=>execFileSync('gh',args,{encoding:'utf8',windowsHide:true,timeout:900000,maxBuffer:16000000,env:{...process.env,GH_HOST:'github.com',GH_PROMPT_DISABLED:'1'}});
const manifest='release-manifest.json',signature='release-manifest.sig';
const installer=v=>'erafield-beta-'+v+'-setup.exe';
function readDelivery(dir,version,trust){
 requireOk(beta(version),'Invalid beta');
 const read=(name,max)=>{const file=path.join(dir,name),s=fs.lstatSync(file);requireOk(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=max,'Invalid metadata');return fs.readFileSync(file);};
 const manifestBytes=read(manifest,8388608),sig=read(signature,64);
 const expected={channel:'beta',gameVersion:version,sourceCommit:JSON.parse(manifestBytes).sourceCommit};
 const m=verifySignedReleaseManifest({...trust,manifestBytes,signature:sig,expected});
 const i=m.desktop.installer;
 const rows=[i,...[[manifest,manifestBytes],[signature,sig]].map(([name,b])=>({path:name,bytes:b.length,sha256:digest(b)}))];
 return {m,i,rows};
}
async function verifyLocal(dir,version,{m,i,rows},includeMaps){
 const assets=[rows[0],...(includeMaps?m.desktop.geography?.parts??[]:[]),...rows.slice(1)];
 assets.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 await checkTree(dir,assets);
 const fd=fs.openSync(path.join(dir,i.path),'r');
 try{const b=Buffer.alloc(2);fs.readSync(fd,b);requireOk(b.toString()==='MZ','Invalid installer');}finally{fs.closeSync(fd);}
 return {version,sourceCommit:m.sourceCommit,assets,installer:path.join(dir,i.path)};
}
export async function verifyAssets(dir,version,trust){
 return verifyLocal(dir,version,readDelivery(dir,version,trust),true);
}
export async function runTeamBeta({mode,current,dir,trust,run=gh,appData=process.env.APPDATA}){
 const meta=JSON.parse(run(['api',api]));
 requireOk(meta.id===repositoryId&&meta.private===true&&meta.full_name===repo&&!meta.archived,'Wrong or non-private repository');
 const rows=JSON.parse(run(['api','--paginate','--slurp',api+'/releases?per_page=100'])).flat();
 const next=selectBeta(rows,mode==='draft'?'fresh':current);
 if(mode==='check')return {next,repository:repo};
 requireOk(path.isAbsolute(dir),'Absolute directory required');
 if(mode==='draft'){
  requireOk(beta(current)&&!current.includes('-')&&(!next||versionOrder(current,next)>0)&&!rows.some(r=>r.tag_name===tagFor(current)),'Duplicate or non-increasing beta');
  const verified=await verifyAssets(dir,current,trust);
  const tag=tagFor(current);
  run(['release','create',tag,'--repo',repo,'--draft','--prerelease','--target',verified.sourceCommit,'--title','erafield Beta '+current,'--notes','Windows x64. Close erafield before installing. Source '+verified.sourceCommit,...verified.assets.map(a=>path.join(dir,a.path))]);
  const draft=JSON.parse(run(['api','--paginate','--slurp',api+'/releases?per_page=100'])).flat().find(r=>r.tag_name===tag);
  requireOk(draft?.draft&&draft.target_commitish===verified.sourceCommit&&draft.prerelease&&draft.tag_name===tag&&exactAssets(draft.assets,verified.assets),'Draft upload verification failed. Leave unpublished.');
  return {draft:draft.html_url,verified:true};
 }
 requireOk(mode==='download','Invalid operation');
 if(!next)return {next:null};
 const release=rows.find(r=>betaVersion(r)===next);
 const names=[manifest,signature,installer(next)];
 requireOk(Array.isArray(release.assets)&&release.assets.length<=67&&names.every(n=>
  release.assets.some(a=>a.name===n&&a.state==='uploaded'&&a.size>0&&a.size<=(n===signature?64:n===manifest?8388608:2147483647))),
  'Missing or unexpected asset');
 fs.mkdirSync(dir);
 const fetchFiles=files=>run(['release','download',tagFor(next),'--repo',repo,'--dir',dir,...files.flatMap(n=>['--pattern',n])]);
 fetchFiles(names);
 const delivery=readDelivery(dir,next,trust);
 const geography=delivery.m.desktop.geography;
 const parts=geography?.parts??[];
 const extra=[];
 if(release.assets.some(a=>a.name==='desktop-index.json')){
  const indexNames=['desktop-index.json','desktop-index.sig'];
  requireOk(indexNames.every(n=>release.assets.some(a=>a.name===n&&a.size>0&&a.size<=(n.endsWith('.sig')?64:262144))),'Invalid desktop metadata');
  fetchFiles(indexNames);
  const bytes=indexNames.map(n=>fs.readFileSync(path.join(dir,n)));
  const index=verifyIndex(bytes[0],bytes[1],tagFor(next),trust.publicKey);
  const win=index.installers['win32-x64'];
  requireOk(index.commit===delivery.m.sourceCommit&&win.sha256===delivery.i.sha256&&win.bytes===delivery.i.bytes,'Cross-release index');
  for(const [key,r] of Object.entries(index.installers))if(key!=='win32-x64')extra.push({path:r.name,bytes:r.bytes,sha256:r.sha256});
  for(const [i,name] of indexNames.entries())delivery.rows.push({path:name,bytes:bytes[i].length,sha256:digest(bytes[i])});
 }
 requireOk(exactAssets(release.assets,[...delivery.rows,...parts,...extra]),'Unexpected release inventory or digest');
 const includeMaps=!!geography&&(current==='fresh'||!await cachedGeography(geography,appData));
 if(includeMaps)fetchFiles(parts.map(r=>r.path));
 const verified=await verifyLocal(dir,next,delivery,includeMaps);
 return {next,mapParts:includeMaps?parts.length:0,installer:verified.installer,sourceCommit:verified.sourceCommit,verified:true,executed:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,current,dir,key]=process.argv.slice(2);
 const trust=mode==='check'?null:{publicKey:fs.readFileSync(key),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256};
 console.log(JSON.stringify(await runTeamBeta({mode,current,dir,trust})));
}
