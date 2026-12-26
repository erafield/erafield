import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,readFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {normalizeRuntimeDefaultProfile} from '../contracts/runtimeDefaultProfile.mjs';
import {createLocalDependencyVerifier} from '../contracts/localDependencyBytes.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const h='a'.repeat(64),profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8'));
let root;
before(async()=>{root=await mkdtemp(path.join(tmpdir(),'erafield-dependency-test-'));});
after(async()=>{if(root)await rm(root,{recursive:true,force:true});});
const asset=(b,kind)=>({sha256:hash(b),bytes:b.length,kind});
async function file(name,b,kind){const p=path.join(root,name);await writeFile(p,b,{flag:'wx'});return {p,a:asset(b,kind)};}
function tile(){
 const b=Buffer.alloc(131);b.write('PMTiles',0,'ascii');b[7]=3;
 for(const [i,n] of [[8,127],[16,1],[24,128],[32,1],[40,129],[48,0],[56,129],[64,2]])b.writeBigUInt64LE(BigInt(n),i);
 return b;
}
test('profile has canonical ordering, exact complete slot rules and immutable normalized identity',()=>{
 const first=normalizeRuntimeDefaultProfile(profile);
 const reversed={slots:Object.fromEntries(Object.entries(profile.slots).reverse()),source:{...profile.source},target:profile.target,schema:profile.schema};
 assert.deepEqual(normalizeRuntimeDefaultProfile(reversed),first);
 assert.equal(Object.keys(first.profile.slots).length,13);assert.ok(Object.isFrozen(first.profile.slots.cities));
 const changed=structuredClone(profile);changed.source.desktopStoreSha256=h;assert.notEqual(normalizeRuntimeDefaultProfile(changed).profileSha256,first.profileSha256);
});
test('profile refuses browser equivalence, missing slots, invented absence, raw paths and unsafe identifiers',()=>{
 for(const change of [
  p=>p.target='browser',p=>delete p.slots.cities,p=>p.slots.regions={kind:'absent-override'},p=>p.slots.cover={kind:'pmtiles',sha256:h,bytes:1},
  p=>p.slots.colors.path='C:/private',p=>p.slots.cities.sha256=h.toUpperCase(),p=>p.slots.regions.bytes=0,p=>p.source.gitHead='not-head'
 ]){const p=structuredClone(profile);change(p);assert.throws(()=>normalizeRuntimeDefaultProfile(p),/INVALID_RUNTIME_PROFILE/);}
});
test('byte verifier exact PMTiles v3 header and complete hash, no full-format claim',async()=>{
 const b=tile(),{p,a}=await file('good.pmtiles',b,'pmtiles');
 const v=createLocalDependencyVerifier(new Map([[a.sha256,p]]));
 const r=await v(a);assert.deepEqual(r,{...a,status:'byte-match',formatCheck:'pmtiles-v3-header-only'});
 assert.equal(await v(a),r);assert.ok(Object.isFrozen(r));
 assert.deepEqual(await createLocalDependencyVerifier(new Map([[a.sha256,p]]))(a),r);
 assert.throws(()=>createLocalDependencyVerifier(new Map([[a.sha256,'relative/path']])),/INVALID_LOCAL_DEPENDENCY_CONFIG/);
});
test('byte verifier detects missing, unconfigured, changed digest, length and budget',async()=>{
 const b=tile(),{p,a}=await file('mismatch.pmtiles',b,'pmtiles');
 assert.equal((await createLocalDependencyVerifier(new Map())(a)).status,'not-configured');
 assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,path.join(root,'not-present')]]))(a)).status,'missing');
 assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,p]]),{maxTotalBytes:1})(a)).status,'verification-budget-exceeded');
 assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,p]]))({...a,bytes:a.bytes+1})).status,'size-mismatch');
 b[b.length-1]=1;await writeFile(p,b);
 assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,p]]))(a)).status,'hash-mismatch');
});
test('hash match alone does not accept bad PMTiles range/magic or palette shape',async()=>{
 const variants=[['magic',b=>b[0]=0],['overflow',b=>b.writeBigUInt64LE(2n**63n,64)],['overlap',b=>b.writeBigUInt64LE(127n,56)],['version',b=>b[7]=2]];
 for(const [name,mutate] of variants){const b=tile();mutate(b);const {p,a}=await file(name,b,'tiled-map');assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,p]]))(a)).status,'format-rejected');}
 for(const [i,b] of [Buffer.from('{"A":[1,2,256]}'),Buffer.from('{"A":[1,2,3],"A":[1,2,3]}'),Buffer.from('[]')].entries()){
  const {p,a}=await file('bad-palette-'+i,b,'palette-json');assert.equal((await createLocalDependencyVerifier(new Map([[a.sha256,p]]))(a)).status,'format-rejected');
 }
});
test('palette syntax/shape and stock geometry bytes have distinct narrow receipt scopes',async()=>{
 const c=await file('palette',Buffer.from('{"A":[1,2,3]}'),'palette-json'),g=await file('geometry',Buffer.from('QA bytes only'),'regions-geojson');
 const v=createLocalDependencyVerifier(new Map([[c.a.sha256,c.p],[g.a.sha256,g.p]]),{maxTotalBytes:c.a.bytes});
 assert.equal((await v(c.a)).formatCheck,'rgb-json-shape');assert.equal((await v(g.a)).status,'verification-budget-exceeded');
 const fresh=createLocalDependencyVerifier(new Map([[g.a.sha256,g.p]]));assert.equal((await fresh(g.a)).formatCheck,'geojson-bytes-only');
 await assert.rejects(fresh({...g.a,sha256:'bad'}),/INVALID_LOCAL_DEPENDENCY_IDENTITY/);
 const dir=path.join(root,'directory');await mkdir(dir);assert.equal((await createLocalDependencyVerifier(new Map([[g.a.sha256,dir]]))(g.a)).status,'not-regular-file');
});

import {mkdtemp as qaTemp,mkdir as qaDir,writeFile as qaWrite,symlink as qaLink,rm as qaRm} from 'node:fs/promises';
import {tmpdir as qaTmp} from 'node:os';
import {join as qaJoin} from 'node:path';
test('dependency verification rejects a parent junction or symlink even with exact bytes and hash',async()=>{
 const dir=await qaTemp(qaJoin(qaTmp(),'erafield-dependency-alias-'));try{
  const actual=qaJoin(dir,'actual'),alias=qaJoin(dir,'alias'),bytes=Buffer.from('{"QA":[1,2,3]}');await qaDir(actual);await qaWrite(qaJoin(actual,'palette.json'),bytes);
  await qaLink(actual,alias,process.platform==='win32'?'junction':'dir');const asset={sha256:hash(bytes),bytes:bytes.length,kind:'palette-json'};
  assert.equal((await createLocalDependencyVerifier(new Map([[asset.sha256,qaJoin(actual,'palette.json')]]))(asset)).status,'byte-match');
  assert.equal((await createLocalDependencyVerifier(new Map([[asset.sha256,qaJoin(alias,'palette.json')]]))(asset)).status,'noncanonical-path');
 }finally{await qaRm(dir,{recursive:true,force:true});}
});
