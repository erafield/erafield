import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {runTeamBeta,selectBeta,verifyAssets} from '../scripts/erafield-team-beta.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
import {privateRepository} from "../scripts/erafield-private-repository.mjs";
const v='0.1.3',legacy='0.1.0-beta.2',repo=privateRepository();
const release=x=>({tag_name:(x.includes('-')?'v':'beta-v')+x,draft:false,prerelease:true});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ef-team-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'assets');fs.mkdirSync(dir);
 const keys=generateKeyPairSync('ed25519'),trust={publicKey:keys.publicKey.export({format:'pem',type:'spki'}),expectedKeySha256:hash(keys.publicKey.export({format:'der',type:'spki'}))};
 const sourceCommit='a'.repeat(40),identity={schemaVersion:1,gameVersion:v,stage:'beta',channel:'beta',platform:'desktop',build:'2',sourceCommit,baseCommit:sourceCommit,sourceState:'clean'};
 const b=Buffer.alloc(64);b.write('MZ');const installer={path:'erafield-beta-'+v+'-setup.exe',bytes:b.length,sha256:hash(b)};
 const m=Buffer.from(JSON.stringify({schema:'erafield-release-delivery/1',channel:'beta',gameVersion:v,sourceCommit,desktop:{identity,installer},web:null,evidence:{runtimeSha256:hash('r'),geographyRightsSha256:hash('g'),packagingSha256:hash('p'),installerSignatureSha256:hash('s'),webAcceptanceSha256:null}}));
 const assets=Object.entries({[installer.path]:b,'release-manifest.json':m,'release-manifest.sig':sign(null,m,keys.privateKey)}).map(([name,data])=>{fs.writeFileSync(path.join(dir,name),data);return {name,state:'uploaded',size:data.length,digest:'sha256:'+hash(data)};});
 return {dir,root,trust,assets,keys};
}
test('fresh uses newest beta, upgrades take next numeric version and ignore drafts/stable',()=>{
 const rows=[release('0.1.0-beta.10'),release(legacy),release('0.1.0-beta.1'),{...release(v),tag_name:'v0.1.0'},{...release('0.1.0-beta.11'),draft:true}];
 assert.equal(selectBeta(rows,'fresh'),'0.1.0-beta.10');assert.equal(selectBeta(rows,'0.1.0-beta.1'),legacy);
 assert.equal(selectBeta(rows,'0.1.0-beta.10'),null);assert.throws(()=>selectBeta(rows,'0.1.0-beta.5'));
});
test('private authenticated download stages only a verified installer',async t=>{
 const f=fixture(t),dir=path.join(f.root,'new');const run=args=>{
 if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?[[{...release(v),assets:f.assets}]]:{id:1481630439,private:true,full_name:repo});
 assert.equal(args[args.indexOf('--repo')+1],repo);assert.equal(args[1],'download');assert.equal(args[2],'beta-v'+v);for(const a of f.assets)fs.copyFileSync(path.join(f.dir,a.name),path.join(dir,a.name));};
 const r=await runTeamBeta({mode:'download',current:'fresh',dir,trust:f.trust,run});assert(r.verified&&!r.executed);
});
test('wrong authority, wrong tag, extra files and changed bytes fail closed',async t=>{
 const f=fixture(t);await assert.rejects(verifyAssets(f.dir,v,{...f.trust,expectedKeySha256:hash('bad')}));
 await assert.rejects(verifyAssets(f.dir,'0.1.0-beta.3',f.trust));
 const extra=path.join(f.dir,'extra');fs.writeFileSync(extra,'x');await assert.rejects(verifyAssets(f.dir,v,f.trust));fs.unlinkSync(extra);
 fs.writeFileSync(path.join(f.dir,f.assets[0].name),Buffer.alloc(64));await assert.rejects(verifyAssets(f.dir,v,f.trust));
});
test('public destination blocked before upload',async()=>{await assert.rejects(runTeamBeta({mode:'draft',current:v,run:()=>JSON.stringify({full_name:repo,private:false})}),/non-private/);});
test('draft only, verify uploaded digests',async t=>{
 const f=fixture(t);let created=false,target='a'.repeat(40);
 const run=args=>{if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?(created?[[{...release(v),draft:true,target_commitish:target,assets:f.assets,html_url:'fixture'}]]:[[]]):{id:1481630439,private:true,full_name:repo});
 if(args[1]==='create'){assert.equal(args[2],'beta-v0.1.3');assert.equal(args[args.indexOf('--target')+1],'a'.repeat(40));assert.equal(args[args.indexOf('--repo')+1],repo);assert(args.includes('--draft')&&args.includes('--prerelease'));created=true;return '';}
 return JSON.stringify({isDraft:true,isPrerelease:true,tagName:'beta-v'+v,assets:f.assets,url:'fixture'});};
 assert((await runTeamBeta({...f,mode:'draft',current:v,run})).verified&&created);
 created=false;target='main';await assert.rejects(runTeamBeta({...f,mode:'draft',current:v,run}),/verification failed/);
 created=false;target='a'.repeat(40);f.assets[0].digest='bad';await assert.rejects(runTeamBeta({...f,mode:'draft',current:v,run}),/verification failed/);
});


import {addBetaMaps} from '../scripts/erafield-beta-maps.mjs';
import {prepareReleaseDelivery} from '../scripts/erafield-release-delivery.mjs';

async function mapped(t){
 const f=fixture(t), first=path.join(f.root,'bundle','desktop');
 fs.mkdirSync(first,{recursive:true});
 const source=JSON.parse(fs.readFileSync(new URL('../scripts/map-assets.json',import.meta.url)));
 const files=source.assets.map(({path:name,sha256})=>{
  const data=Buffer.from(sha256),h=hash(data);
  fs.writeFileSync(path.join(first,'erafield-geo-'+h+'-0000.part'),data);
  return {path:name,bytes:data.length,sha256:h};
 });
 const copy=n=>fs.readFileSync(path.join(f.dir,n));
 const manifest='release-manifest.json',signature='release-manifest.sig';
 const exe=f.assets[0].name;
 fs.writeFileSync(path.join(first,exe),copy(exe));
 const expected={channel:'beta',gameVersion:v,sourceCommit:'a'.repeat(40)};
 const base={...f.trust,expected,firstInstall:first,mapManifest:Buffer.from(JSON.stringify({assets:files})),
  manifestBytes:copy(manifest),signature:copy(signature)};
 const bytes=await addBetaMaps(base);
 const opts={...f.trust,expected,bundleRoot:path.dirname(first),manifestBytes:bytes,signature:sign(null,bytes,f.keys.privateKey)};
 const dst=path.join(f.root,'delivery');
 const receipt=await prepareReleaseDelivery(opts,dst);
 assert.equal(receipt.tag,'beta-v0.1.3');
 const dir=path.join(dst,'release-assets');
 const assets=receipt.assets.map(name=>{
  const b=fs.readFileSync(path.join(dir,name));
  return {name,size:b.length,digest:'sha256:'+hash(b),state:'uploaded'};
 });
 const geo=JSON.parse(bytes).desktop.geography;
 const appData=path.join(f.root,'appData');
 const cache=path.join(appData,'erafield-geography-cache',geo.manifestSha256);
 function populate(){
  for(const file of geo.files){
   const filePath=path.join(cache,file.path);
   fs.mkdirSync(path.dirname(filePath),{recursive:true});
   fs.copyFileSync(path.join(dir,'erafield-geo-'+file.sha256+'-0000.part'),filePath);
  }
 }
 async function download(current='fresh',remote=assets){
  const output=path.join(f.root,'download-'+attempt++);
  function run(args){
   if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?
    [[release(legacy),{...release(v),assets:remote}]]:{id:1481630439,private:true,full_name:repo});
   for(const [i,arg] of args.entries())if(arg==='--pattern'){
    const name=args[i+1];
    fs.copyFileSync(path.join(dir,name),path.join(output,name));
   }
  }
  return runTeamBeta({mode:'download',current,dir:output,trust:f.trust,run,appData});
 }
 let attempt=0;
 return {...f,base,opts,dir,assets,geo,cache,populate,download};
}

test('single beta draft and fresh download carry one copy of each required map',async t=>{
 const f=await mapped(t);
 assert.equal(f.geo.parts.length,7);
 const r=await f.download();
 assert.equal(r.mapParts,7);
 assert.equal(fs.readdirSync(path.dirname(r.installer)).length,10);
 let created=false;
 const run=args=>{
  if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?
   [created?[{...release(v),draft:true,target_commitish:'a'.repeat(40),assets:f.assets}]:[]]:{id:1481630439,private:true,full_name:repo});
  assert.equal(args[1],'create');
  assert.equal(args.filter(x=>x.endsWith('.part')).length,7);
  created=true;
 };
 assert((await runTeamBeta({mode:'draft',current:v,dir:f.dir,trust:f.trust,run})).verified);
});
test('upgrades fetch unavailable maps, reuse an exact cache and reject corrupted cache',async t=>{
 const f=await mapped(t),old=legacy;
 assert.equal((await f.download(old)).mapParts,7);
 f.populate();
 const update=await f.download(old);
 assert.equal(update.mapParts,0);
 assert.equal(fs.readdirSync(path.dirname(update.installer)).length,3);
 fs.writeFileSync(path.join(f.cache,f.geo.files[0].path),Buffer.alloc(64));
 await assert.rejects(f.download(old),/Hash mismatch/);
});
test('reject unexpected, missing, duplicate or corrupted map parts even on a cache hit',async t=>{
 const f=await mapped(t),old=legacy;
 f.populate();
 const a=f.assets;
 for(const rows of [a.slice(0,-1),[...a,a.at(-1)],[...a,{...a.at(-1),name:'extra.exe'}],
  [...a.slice(0,-1),{...a.at(-1),digest:'sha256:'+hash('changed')}]]){
  await assert.rejects(f.download(old,rows),/inventory/);
 }
 const part=f.geo.parts[0];
 fs.writeFileSync(path.join(f.dir,part.path),Buffer.alloc(part.bytes));
 await assert.rejects(f.download(),/Hash mismatch/);
 fs.writeFileSync(path.join(f.base.firstInstall,part.path),Buffer.alloc(part.bytes));
 await assert.rejects(addBetaMaps(f.base),/differs/);
});
test('unsafe or incomplete signed geography cannot redefine the installation layout',async t=>{
 const f=await mapped(t);
 for(const change of [g=>g.parts.pop(),g=>g.files.pop(),g=>g.parts[0].path='../x.part',g=>g.parts[0].bytes++,
  g=>g.files[0].path='private/profile',g=>g.parts[0].sha256=hash('different')]){
  const m=JSON.parse(f.opts.manifestBytes);change(m.desktop.geography);
  const bytes=Buffer.from(JSON.stringify(m));
  fs.writeFileSync(path.join(f.dir,'release-manifest.json'),bytes);
  fs.writeFileSync(path.join(f.dir,'release-manifest.sig'),sign(null,bytes,f.keys.privateKey));
  await assert.rejects(verifyAssets(f.dir,v,f.trust));
 }
});

test('legacy history leads to numeric betas only, even when stable is ahead or equal',()=>{
 const rows=[release(legacy),release(v),release('0.1.10'),release('0.1.4'),
  {...release('0.1.12'),draft:true},{...release('0.1.13'),prerelease:false},
  {...release('0.1.14'),tag_name:'v0.1.14'},
  {...release('0.1.15'),tag_name:'beta-v0.1.15-beta.1'},
  {tag_name:'v0.1.3',draft:false,prerelease:false}];
 assert.equal(selectBeta(rows,legacy),v);
 assert.equal(selectBeta(rows,v),'0.1.4');
 assert.equal(selectBeta(rows,'fresh'),'0.1.10');
 assert.equal(selectBeta(rows,'0.1.10'),null);
 assert.throws(()=>selectBeta([...rows,release(v)],legacy),/Duplicate/);
});
