import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {runTeamBeta,selectBeta,verifyAssets} from '../scripts/erafield-team-beta.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const v='0.1.0-beta.2',repo='erafield/erafield';
const release=x=>({tag_name:'v'+x,draft:false,prerelease:true});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ef-team-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'assets');fs.mkdirSync(dir);
 const keys=generateKeyPairSync('ed25519'),trust={publicKey:keys.publicKey.export({format:'pem',type:'spki'}),expectedKeySha256:hash(keys.publicKey.export({format:'der',type:'spki'}))};
 const sourceCommit='a'.repeat(40),identity={schemaVersion:1,gameVersion:v,stage:'beta',channel:'beta',platform:'desktop',build:'2',sourceCommit,baseCommit:sourceCommit,sourceState:'clean'};
 const b=Buffer.alloc(64);b.write('MZ');const installer={path:'erafield-beta-'+v+'-setup.exe',bytes:b.length,sha256:hash(b)};
 const m=Buffer.from(JSON.stringify({schema:'erafield-release-delivery/1',channel:'beta',gameVersion:v,sourceCommit,desktop:{identity,installer},web:null,evidence:{runtimeSha256:hash('r'),geographyRightsSha256:hash('g'),packagingSha256:hash('p'),installerSignatureSha256:hash('s'),webAcceptanceSha256:null}}));
 const assets=Object.entries({[installer.path]:b,'release-manifest.json':m,'release-manifest.sig':sign(null,m,keys.privateKey)}).map(([name,data])=>{fs.writeFileSync(path.join(dir,name),data);return {name,state:'uploaded',size:data.length,digest:'sha256:'+hash(data)};});
 return {dir,root,trust,assets};
}
test('fresh uses newest beta, upgrades take next numeric version and ignore drafts/stable',()=>{
 const rows=[release('0.1.0-beta.10'),release(v),release('0.1.0-beta.1'),release('0.1.0'),{...release('0.1.0-beta.11'),draft:true}];
 assert.equal(selectBeta(rows,'fresh'),'0.1.0-beta.10');assert.equal(selectBeta(rows,'0.1.0-beta.1'),v);
 assert.equal(selectBeta(rows,'0.1.0-beta.10'),null);assert.throws(()=>selectBeta(rows,'0.1.0-beta.5'));
});
test('private authenticated download stages only a verified installer',async t=>{
 const f=fixture(t),dir=path.join(f.root,'new');const run=args=>{
 if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?[[{...release(v),assets:f.assets}]]:{private:true,full_name:repo});
 assert.equal(args[args.indexOf('--repo')+1],repo);assert.equal(args[1],'download');assert.equal(args[2],'v'+v);for(const a of f.assets)fs.copyFileSync(path.join(f.dir,a.name),path.join(dir,a.name));};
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
 const run=args=>{if(args[0]==='api')return JSON.stringify(args.includes('--paginate')?(created?[[{...release(v),draft:true,target_commitish:target,assets:f.assets,html_url:'fixture'}]]:[[]]):{private:true,full_name:repo});
 if(args[1]==='create'){assert.equal(args[args.indexOf('--target')+1],'a'.repeat(40));assert.equal(args[args.indexOf('--repo')+1],repo);assert(args.includes('--draft')&&args.includes('--prerelease'));created=true;return '';}
 return JSON.stringify({isDraft:true,isPrerelease:true,tagName:'v'+v,assets:f.assets,url:'fixture'});};
 assert((await runTeamBeta({...f,mode:'draft',current:v,run})).verified&&created);
 created=false;target='main';await assert.rejects(runTeamBeta({...f,mode:'draft',current:v,run}),/verification failed/);
 created=false;target='a'.repeat(40);f.assets[0].digest='bad';await assert.rejects(runTeamBeta({...f,mode:'draft',current:v,run}),/verification failed/);
});
