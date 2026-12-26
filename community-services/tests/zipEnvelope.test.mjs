import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { inspectZipEnvelope as inspect } from '../validation/zipEnvelope.mjs';

// Synthetic classic ZIP fixture builder. Allows intentionally inconsistent metadata;
// not a production writer or source of geography.
function fixture(items) {
  const local=[], central=[], offsets=[], centrals=[];
  let at=0, cat=0;
  for(const item of items) {
    const name=Buffer.from(item.name), data=Buffer.from(item.data??'x');
    const method=item.method??0, encoded=method===8?deflateRawSync(data):data;
    const payload=item.trailing?Buffer.concat([encoded,Buffer.from(item.trailing)]):encoded;
    const crc=item.crc??crc32(data), size=item.size??data.length, flags=item.flags??0;
    const l=Buffer.alloc(30), c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(20,4); l.writeUInt16LE(flags,6);
    l.writeUInt16LE(method,8); l.writeUInt32LE(crc,14);
    l.writeUInt32LE(payload.length,18); l.writeUInt32LE(size,22); l.writeUInt16LE(name.length,26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(0x0314,4); c.writeUInt16LE(20,6);
    c.writeUInt16LE(flags,8); c.writeUInt16LE(method,10); c.writeUInt32LE(crc,16);
    c.writeUInt32LE(payload.length,20); c.writeUInt32LE(size,24); c.writeUInt16LE(name.length,28);
    c.writeUInt32LE(item.attr??0,38); c.writeUInt32LE(at,42);
    offsets.push(at); centrals.push(cat);
    local.push(l,name,payload); central.push(c,name);
    at+=30+name.length+payload.length; cat+=46+name.length;
  }
  const end=Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(items.length,8); end.writeUInt16LE(items.length,10);
  end.writeUInt32LE(cat,12); end.writeUInt32LE(at,16);
  return {bytes:Buffer.concat([...local,...central,end]), offsets, centrals:centrals.map(n=>n+at)};
}
const base=()=>[{name:'scenario.json',data:'{"fixture":true}',method:8},{name:'LICENSE.txt',data:'Synthetic test only'}];
const make=(...extra)=>fixture([...base(),...extra]);
const reject=(bytes,code)=>assert.rejects(inspect(bytes), code?{code}:undefined);
test('real STORE and DEFLATE ZIP bytes, directory and nested asset',async()=>{
  const {bytes}=make({name:'assets/',data:'',attr:0x10},{name:'assets/a.bin',data:'abc'});
  const receipt=await inspect(bytes);
  assert.equal(receipt.bytes,bytes.length);
  assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(receipt.entries.map(e=>e.name),['scenario.json','LICENSE.txt','assets/a.bin']);
});
test('input snapshot prevents caller mutation during inspection',async()=>{
  const {bytes}=make();
  const sha=createHash('sha256').update(bytes).digest('hex');
  const promise=inspect(bytes); bytes.fill(0);
  assert.equal((await promise).sha256,sha);
});
test('reject nonbytes and oversize package before parsing',async()=>{
  await reject('abc','INVALID_INPUT');
  await reject(Buffer.alloc(50_000_001),'TOO_LARGE');
});
test('reject truncated, prefixed, appended and random input',async()=>{
  const {bytes}=make();
  for(const bad of [bytes.subarray(0,-1),Buffer.concat([Buffer.from('x'),bytes]),
    Buffer.concat([bytes,Buffer.from('x')]),Buffer.from('not a zip')]) await reject(bad);
});
test('raw traversal, backslash, reserved and non-ASCII names rejected',async()=>{
  for(const name of ['../escape','assets/../escape','assets\\bad','CON.txt','assets/é.bin']) await reject(make({name}).bytes);
});
test('raw duplicate and case collision rejected',async()=>{
  await reject(make({name:'scenario.json'}).bytes,'DUPLICATE_ENTRY');
  await reject(make({name:'SCENARIO.JSON'}).bytes,'PATH_COLLISION');
});
test('missing mandatory entries rejected',async()=>{
  await reject(fixture([base()[0]]).bytes,'MISSING_REQUIRED_ENTRY');
});
test('symlink, device and directory masquerading as file rejected',async()=>{
  for(const attr of [0xa0000000,0x20000000,0x10]) await reject(make({name:'assets/a',attr}).bytes,'UNSUPPORTED_ENTRY');
});
test('encrypted and unsupported compression rejected',async()=>{
  await reject(make({name:'assets/a',flags:1}).bytes);
  await reject(make({name:'assets/a',method:99}).bytes);
});
test('data descriptor flag rejected in narrow prototype',async()=>{
  await reject(make({name:'assets/a',flags:8}).bytes,'UNSUPPORTED_ZIP');
});
test('local and central filename disagreement rejected',async()=>{
  const {bytes,offsets}=make(); bytes[offsets[0]+30]=0x78;
  await reject(bytes,'LOCAL_NAME_MISMATCH');
});
test('local and central CRC disagreement rejected',async()=>{
  const {bytes,offsets}=make(); bytes.writeUInt32LE(0,offsets[0]+14);
  await reject(bytes,'LOCAL_METADATA_MISMATCH');
});
test('CRC mismatch when both headers agree on wrong value',async()=>{
  await reject(make({name:'assets/a',data:'abc',crc:0}).bytes,'CRC_MISMATCH');
});
test('decoded overrun or underrun rejected even with matching headers',async()=>{
  for(const size of [1,100]) await reject(make({name:'assets/a',method:8,data:'abcdef',size}).bytes);
});
test('declared excessive decoded size rejected before decompression',async()=>{
  await reject(make({name:'assets/a',method:8,size:100_000_001}).bytes,'ENTRY_SIZE_LIMIT');
});
test('invalid local offset rejected',async()=>{
  const {bytes,centrals}=make(); bytes.writeUInt32LE(0xffffffff,centrals[0]+42);
  await reject(bytes);
});
test('archive count and central bounds mismatch rejected',async()=>{
  const {bytes}=make(); const bad=Buffer.from(bytes);
  bad.writeUInt16LE(3,bad.length-22+10); await reject(bad);
  bytes.writeUInt32LE(0,bytes.length-22+12); await reject(bytes,'INVALID_CENTRAL_RANGE');
});
test('unreferenced local record cannot be hidden in gap',async()=>{
  const {bytes,centrals}=make({name:'assets/a'});
  const c0=centrals[2], oldEnd=bytes.length-22;
  const end=Buffer.from(bytes.subarray(oldEnd));
  end.writeUInt16LE(2,8); end.writeUInt16LE(2,10);
  end.writeUInt32LE(c0-centrals[0],12);
  await reject(Buffer.concat([bytes.subarray(0,c0),end]),'OVERLAP_OR_GAP');
});

test('reject hidden trailing bytes after a valid DEFLATE stream',async()=>{
  await reject(make({name:'assets/a',method:8,data:'abc',trailing:'hidden'}).bytes,'TRAILING_COMPRESSED_DATA');
});

import { inspectScenarioPackageStructure as inspectStructure } from '../validation/zipEnvelope.mjs';
import { MANIFEST_LIMITS } from '../validation/scenarioManifest.mjs';
function manifest(){
  const names={cover:'cover-image.bin',cities:'cities.pmtiles',countries:'countries.pmtiles',regions:'regions.pmtiles',
    colors:'colors.json',flags:'flags.json',institutionLogos:'institution-logos.json',tags:'tags.json',stats:'stats.json',
    regionsGeojson:'regions.geojson',citiesGeojson:'cities.geojson',backgroundData:'background.json',ownBasemapsData:'own-basemaps.json'};
  return {schema:'open-historia-scenario-bundle/2',version:2,mode:'full',
    scenario:{id:'qa-only',name:'Synthetic fixture'},data:Object.fromEntries(['actions','advisor','chat','events','game','prompts','world'].map(k=>[k,{}])),
    assets:Object.fromEntries(Object.entries(names).map(([k,fileName])=>[k,{mode:'default',fileName}])),
    license:{id:'synthetic',name:'Synthetic fixture only',url:'https://example.invalid/license'}};
}
const structured=(b=manifest(),extra=[],license='Synthetic test only')=>fixture([
  {name:'scenario.json',data:typeof b==='string'||Buffer.isBuffer(b)?b:JSON.stringify(b),method:8},
  {name:'LICENSE.txt',data:license},...extra]).bytes;
const deny=(bytes,code)=>assert.rejects(inspectStructure(bytes),{code});
test('structure: full current schema with all default slots',async()=>{
  const r=await inspectStructure(structured());
  assert.deepEqual(r.structure.assetCounts,{defaults:13,embedded:0,files:0});
  assert.equal(r.structure.version,2);
  assert.ok(Object.isFrozen(r.structure.assetCounts));
});
test('structure: desktop and browser institution logo filenames accepted',async()=>{
  const b=manifest();b.assets.institutionLogos.fileName='institutionLogos.json';
  assert.equal((await inspectStructure(structured(b))).structure.assetCounts.defaults,13);
});
test('structure: inline JSON and canonical base64 assets accepted structurally',async()=>{
  const b=manifest();b.assets.tags={...b.assets.tags,mode:'embedded',data:{example:['tag']}};
  b.assets.cover={...b.assets.cover,mode:'embedded',encoding:'base64',data:'YQ=='};
  assert.deepEqual((await inspectStructure(structured(b))).structure.assetCounts,{defaults:11,embedded:2,files:0});
});
test('structure: lifted JSON and binary references checked against actual archive',async()=>{
  const b=manifest();
  b.assets.regionsGeojson={...b.assets.regionsGeojson,mode:'file',format:'json',file:'assets/regions.geojson'};
  b.assets.cities={...b.assets.cities,mode:'file',format:'base64',file:'assets/cities.pmtiles'};
  const r=await inspectStructure(structured(b,[{name:'assets/regions.geojson',data:'{}'},{name:'assets/cities.pmtiles',data:'fixture'}]));
  assert.deepEqual(r.structure.assetCounts,{defaults:11,embedded:0,files:2});
});
test('structure: rejects different schema, version and light mode',async()=>{
  for(const delta of [{schema:'other-scenario-bundle/2'},{version:1},{mode:'light'},{version:'2'}])
    await deny(structured({...manifest(),...delta}),'UNSUPPORTED_BUNDLE');
});
test('structure: rejects forged top-level provenance and unknown fields',async()=>{
  for(const field of ['hubOrigin','ownerId','isApproved']) await deny(structured({...manifest(),[field]:'claimed'}),'INVALID_BUNDLE_FIELDS');
});
test('structure: rejects absent or malformed native data slots',async()=>{
  const b=manifest();delete b.data.world;await deny(structured(b),'INVALID_DATA_FIELDS');
  b.data.world=null;await deny(structured(b),'INVALID_DATA_FIELDS');
});
test('structure: rejects missing/unknown asset slots',async()=>{
  const b=manifest();delete b.assets.cover;await deny(structured(b),'INVALID_ASSET_SLOTS');
  b.assets.cover=manifest().assets.cover;b.assets.extra={mode:'default'};await deny(structured(b),'INVALID_ASSET_SLOTS');
});
test('structure: rejects reference mode and noncanonical filenames',async()=>{
  const b=manifest();b.assets.backgroundData.mode='reference';
  await deny(structured(b),'UNSUPPORTED_ASSET_MODE');
  b.assets.backgroundData=manifest().assets.backgroundData;b.assets.cover.fileName='../cover-image.bin';
  await deny(structured(b),'INVALID_ASSET_FILENAME');
});
test('structure: default descriptors cannot carry payloads or pointers',async()=>{
  const b=manifest();b.assets.cover.file='assets/cover-image.bin';
  await deny(structured(b),'INVALID_ASSET_DESCRIPTOR');
});
test('structure: binary base64 must be canonical, nonempty and typed',async()=>{
  for(const data of ['','YQ','YR==','YQ= ','YQ===','!!!!',{}]){
    const b=manifest();b.assets.cover={...b.assets.cover,mode:'embedded',encoding:'base64',data};
    await deny(structured(b),'INVALID_EMBEDDED_ASSET');
  }
});
test('structure: JSON inline asset cannot masquerade as encoded bytes',async()=>{
  const b=manifest();b.assets.tags={...b.assets.tags,mode:'embedded',encoding:'base64',data:'e30='};
  await deny(structured(b),'INVALID_EMBEDDED_ASSET');
});
test('structure: rejects absent, empty, wrong-case or mismatched asset reference',async()=>{
  const b=manifest();b.assets.regionsGeojson={...b.assets.regionsGeojson,mode:'file',format:'json',file:'assets/regions.geojson'};
  await deny(structured(b),'MISSING_ASSET_REFERENCE');
  await deny(structured(b,[{name:'assets/regions.geojson',data:''}]),'MISSING_ASSET_REFERENCE');
  await deny(structured(b,[{name:'assets/Regions.geojson'}]),'MISSING_ASSET_REFERENCE');
  b.assets.regionsGeojson.file='https://example.invalid/regions.geojson';
  await deny(structured(b),'INVALID_ASSET_REFERENCE');
});
test('structure: rejects wrong lifted format and conflicting inline payload',async()=>{
  const b=manifest();b.assets.regionsGeojson={...b.assets.regionsGeojson,mode:'file',format:'base64',file:'assets/regions.geojson'};
  await deny(structured(b),'INVALID_ASSET_FORMAT');
  b.assets.regionsGeojson.format='json';b.assets.regionsGeojson.data={};
  await deny(structured(b),'INVALID_ASSET_DESCRIPTOR');
});
test('structure: rejects orphan entries, including executable or redundant cover sidecars',async()=>{
  for(const name of ['extra.exe','assets/orphan.json','cover.png']) await deny(structured(manifest(),[{name}]),'UNREFERENCED_ARCHIVE_ENTRY');
});
test('structure: malformed JSON, comments, trailing comma and invalid UTF-8 rejected',async()=>{
  for(const raw of ['{','{"x":1,}','/*comment*/{}','{} {}']) await deny(structured(raw),'INVALID_JSON');
  await deny(structured(Buffer.from([0xc3,0x28])),'INVALID_UTF8');
});
test('structure: duplicate JSON keys, escaped equivalents and nested duplicates rejected',async()=>{
  const raw=JSON.stringify(manifest());
  for(const suffix of [',"schema":"other"}',',"s\\u0063hema":"other"}',',"other":{"x":1,"x":2}}'])
    await deny(structured(raw.slice(0,-1)+suffix),'DUPLICATE_JSON_KEY');
});
test('structure: rejects prototype-sensitive keys and nonfinite numbers',async()=>{
  const raw=JSON.stringify(manifest());
  await deny(structured(raw.slice(0,-1)+',"__proto__":{}}'),'UNSAFE_JSON_KEY');
  await deny(structured(raw.slice(0,-1)+',"number":1e999}'),'INVALID_JSON_NUMBER');
});
test('structure: bounds JSON recursion before materializing parsed tree',async()=>{
  await deny(structured('['.repeat(MANIFEST_LIMITS.depth+1)+'0'+']'.repeat(MANIFEST_LIMITS.depth+1)),'JSON_DEPTH_LIMIT');
});
test('structure: validates required license fields and readable notice, not rights',async()=>{
  const b=manifest();delete b.license;await deny(structured(b),'INVALID_LICENSE_METADATA');
  await deny(structured(manifest(),[],'   '),'INVALID_LICENSE_TEXT');
  await deny(structured(manifest(),[],Buffer.from([0xc3,0x28])),'INVALID_UTF8');
});
test('structure: manifest and license capture bounds before decompression',async()=>{
  for(const [name,max,code] of [['scenario.json',MANIFEST_LIMITS.manifestBytes,'MANIFEST_SIZE_LIMIT'],['LICENSE.txt',MANIFEST_LIMITS.licenseBytes,'LICENSE_SIZE_LIMIT']]){
    const items=[{name:'scenario.json',data:JSON.stringify(manifest()),method:8},{name:'LICENSE.txt',data:'fixture',method:8}];
    items.find(e=>e.name===name).size=max+1;
    await deny(fixture(items).bytes,code);
  }
});
test('structure: invalid payload CRC cannot produce receipt even with valid manifest',async()=>{
  const b=manifest();b.assets.cities={...b.assets.cities,mode:'file',format:'base64',file:'assets/cities.pmtiles'};
  await deny(structured(b,[{name:'assets/cities.pmtiles',data:'fixture',crc:0}]),'CRC_MISMATCH');
});
test('structure: exact package snapshot retained despite caller modification',async()=>{
  const bytes=structured();const hash=createHash('sha256').update(bytes).digest('hex');
  const promise=inspectStructure(bytes);bytes.fill(0);
  assert.equal((await promise).sha256,hash);
});

test('structure: bounds JSON value count before materializing parsed tree',async()=>{
  const raw='['+'0,'.repeat(MANIFEST_LIMITS.values)+'0]';
  await deny(structured(raw),'JSON_VALUE_LIMIT');
});
test('structure: rejects empty scenario identity and embedded control characters',async()=>{
  const b=manifest();b.scenario.id=' ';await deny(structured(b),'INVALID_SCENARIO_METADATA');
  b.scenario.id='qa-only';b.scenario.name='bad\u0000name';await deny(structured(b),'INVALID_SCENARIO_METADATA');
});

import { inspectScenarioPackageJsonContent as inspectContent } from '../validation/zipEnvelope.mjs';
import { JSON_CONTENT_LIMITS } from '../validation/scenarioJsonContent.mjs';
const fc=(...geometries)=>({type:'FeatureCollection',features:geometries.map(geometry=>({type:'Feature',properties:{},geometry}))});
const polygon=()=>({type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]});
const point=()=>({type:'Point',coordinates:[1,2]});
const embedded=(b,k,data)=>{b.assets[k]={...b.assets[k],mode:'embedded',data};};
const lifted=(b,k)=>{const d=b.assets[k];b.assets[k]={...d,mode:'file',format:'json',file:'assets/'+d.fileName};return d.fileName;};
const checkContent=(b=manifest(),extra=[])=>inspectContent(structured(b,extra));
const denyContent=(b,code,extra=[])=>assert.rejects(checkContent(b,extra),{code});
test('JSON content: default slots and incomplete verification explicitly reported',async()=>{
  const {structure:{jsonContent:r}}=await checkContent();
  assert.equal(r.status,'partial');assert.equal(r.jsonAssets,0);
  assert.equal(r.defaultSlots.length,13);
  for(const key of ['nativeSemanticsVerified','mediaVerified','rightsVerified','dependenciesVerified'])assert.equal(r[key],false);
});
test('JSON content: actual lifted and embedded JSON geometry checked on same snapshot',async()=>{
  const b=manifest();const name=lifted(b,'regionsGeojson');embedded(b,'citiesGeojson',fc(point()));b.data.world.customCities=true;
  const {structure:{jsonContent:r}}=await checkContent(b,[{name:'assets/'+name,data:JSON.stringify(fc(polygon())),method:8}]);
  assert.equal(r.jsonAssets,2);assert.equal(r.positions,5);
});
test('JSON content: corrupt lifted JSON cannot pass despite valid ZIP CRC',async()=>{
  const b=manifest();const name=lifted(b,'tags');
  await denyContent(b,'INVALID_JSON',[{name:'assets/'+name,data:'{broken'}]);
  await denyContent(b,'DUPLICATE_JSON_KEY',[{name:'assets/'+name,data:'{"A":1,"A":2}'}]);
  await denyContent(b,'INVALID_UTF8',[{name:'assets/'+name,data:Buffer.from([0xc3,0x28])}]);
});
test('JSON content: optional JSON must be object except stats array',async()=>{
  const b=manifest();embedded(b,'tags',[]);await denyContent(b,'INVALID_JSON_ASSET_SHAPE');
  embedded(b,'tags',{});embedded(b,'stats',[]);assert.equal((await checkContent(b)).structure.jsonContent.jsonAssets,2);
});
test('JSON content: region geometry requires feature collection and polygon geometry',async()=>{
  const b=manifest();embedded(b,'regionsGeojson',{});await denyContent(b,'INVALID_FEATURE_COLLECTION');
  embedded(b,'regionsGeojson',fc(point()));await denyContent(b,'INVALID_MAP_GEOMETRY');
  embedded(b,'regionsGeojson',fc({type:'Polygon',coordinates:[]}));await denyContent(b,'INVALID_MAP_GEOMETRY');
});
test('JSON content: region ring must close and positions must be finite numeric tuples',async()=>{
  const b=manifest(),g=polygon();g.coordinates[0][3]=[0,2];embedded(b,'regionsGeojson',fc(g));await denyContent(b,'UNCLOSED_MAP_RING');
  g.coordinates[0][3]=[0,0];g.coordinates[0][1]=['1',0];await denyContent(b,'INVALID_MAP_POSITION');
});
test('JSON content: city feature types and custom city dependency checked',async()=>{
  const b=manifest();b.data.world.customCities=true;await denyContent(b,'MISSING_CUSTOM_CITIES');
  embedded(b,'citiesGeojson',fc(polygon()));await denyContent(b,'INVALID_MAP_GEOMETRY');
  embedded(b,'citiesGeojson',fc(point()));assert.equal((await checkContent(b)).structure.jsonContent.positions,1);
});
test('JSON content: projected coordinate values not restricted to Earth ranges',async()=>{
  const b=manifest();embedded(b,'citiesGeojson',fc({type:'Point',coordinates:[2000,-5000]}));
  assert.equal((await checkContent(b)).structure.jsonContent.positions,1);
});
test('JSON content: image basemap URL syntax, mismatches and orphan payload',async()=>{
  const b=manifest();b.data.world.background={kind:'image'};await denyContent(b,'MISSING_BACKGROUND_PAYLOAD');
  embedded(b,'backgroundData',{geojson:fc(polygon())});await denyContent(b,'MAP_PAYLOAD_KIND_MISMATCH');
  for(const dataUrl of ['https://example.invalid/map.png','javascript:alert(1)','data:image/svg+xml;base64,YQ==','data:image/png;base64,YR==']){
    embedded(b,'backgroundData',{dataUrl});await denyContent(b,'INVALID_RASTER_REFERENCE');
  }
  embedded(b,'backgroundData',{dataUrl:'data:image/png;base64,YQ=='});
  assert.equal((await checkContent(b)).structure.jsonContent.mediaVerified,false);
  delete b.data.world.background;await denyContent(b,'ORPHAN_BACKGROUND_PAYLOAD');
});
test('JSON content: detailed background needs nonempty vector fallback and canonical identity',async()=>{
  const b=manifest();b.data.world.background={kind:'vector',tiled:{id:'qa-map',version:1}};
  embedded(b,'backgroundData',{geojson:fc()});await denyContent(b,'DETAILED_MAP_NEEDS_BASIC_MAP');
  embedded(b,'backgroundData',{geojson:fc(polygon())});
  const r=(await checkContent(b)).structure.jsonContent;assert.deepEqual(r.unresolvedTiled,['background']);
  b.data.world.background.tiled.version=0;await denyContent(b,'INVALID_TILED_MAP_DESCRIPTOR');
});
test('JSON content: own map references must be unique and match actual payloads',async()=>{
  const b=manifest();b.data.world.ownBasemaps=[{id:'one',kind:'vector'}];await denyContent(b,'MISSING_OWN_MAP_PAYLOAD');
  embedded(b,'ownBasemapsData',{one:{geojson:fc(polygon())},orphan:{geojson:fc()}});await denyContent(b,'ORPHAN_OWN_MAP_PAYLOAD');
  delete b.assets.ownBasemapsData.data.orphan;
  assert.equal((await checkContent(b)).structure.jsonContent.positions,4);
  b.data.world.ownBasemaps.push({id:'one',kind:'vector'});await denyContent(b,'INVALID_OWN_MAP_DESCRIPTOR');
});
test('JSON content: own tiled maps remain unresolved, no local payload accepted',async()=>{
  const b=manifest();b.data.world.ownBasemaps=[{id:'qa',kind:'tiled',tiled:{hash:'a'.repeat(64)}}];
  assert.deepEqual((await checkContent(b)).structure.jsonContent.unresolvedTiled,['own:qa']);
  embedded(b,'ownBasemapsData',{qa:{geojson:fc()}});await denyContent(b,'INVALID_TILED_MAP_DESCRIPTOR');
});
test('JSON content: binary slots are explicitly pending, not content-approved',async()=>{
  const b=manifest();b.assets.cities={...b.assets.cities,mode:'file',format:'base64',file:'assets/cities.pmtiles'};
  const r=(await checkContent(b,[{name:'assets/cities.pmtiles',data:'not a tile archive'}])).structure.jsonContent;
  assert.deepEqual(r.pendingBinary,['cities']);assert.equal(r.status,'partial');
});
test('JSON content: per-file JSON capture limit enforced before decode',async()=>{
  const b=manifest();const name=lifted(b,'tags');
  await denyContent(b,'LIFTED_JSON_SIZE_LIMIT',[{name:'assets/'+name,method:8,data:'{}',size:JSON_CONTENT_LIMITS.liftedJsonBytes+1}]);
});
test('JSON content: total capture limit enforced before decode',async()=>{
  const b=manifest();const names=[lifted(b,'tags'),lifted(b,'flags'),lifted(b,'colors')];
  await denyContent(b,'JSON_CAPTURE_LIMIT',names.map(name=>({name:'assets/'+name,method:8,data:'{}',size:22_000_000})));
});
test('JSON content: caller mutation cannot change verified payload snapshot',async()=>{
  const b=manifest();const name=lifted(b,'regionsGeojson');
  const bytes=structured(b,[{name:'assets/'+name,data:JSON.stringify(fc(polygon())),method:8}]);
  const hash=createHash('sha256').update(bytes).digest('hex');const promise=inspectContent(bytes);bytes.fill(0);
  assert.equal((await promise).sha256,hash);
});

import {inspectCloudSavePackage as inspectCloud} from '../validation/zipEnvelope.mjs';
import {CLOUD_SAVE_LIMITS,assertCloudReservationMatches} from '../validation/cloudSaveManifest.mjs';
const cloudId='40000000-0000-4000-8000-000000000001',cloudScenario='40000000-0000-4000-8000-000000000002',cloudVersion='40000000-0000-4000-8000-000000000003';
const cloudManifest=()=>({schema:'erafield-cloud-save/1',version:1,campaignId:cloudId,baseRevisionId:null,gameVersion:'qa-build',
  dependency:{kind:'workshop',scenarioId:cloudScenario,scenarioVersionId:cloudVersion}});
const cloudGame=()=>({schema:'open-historia-game-bundle/1',exportedAt:'2026-12-06T00:00:00Z',
  game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},
  data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:{}},
  scenarioRef:{scenarioId:cloudScenario,scenarioName:'Synthetic fixture'}});
const cloudRaw=v=>typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v);
const cloudZip=(m=cloudManifest(),g=cloudGame(),extra=[])=>fixture([
  {name:'cloud.json',data:cloudRaw(m),method:8},{name:'game.json',data:cloudRaw(g),method:8},...extra]).bytes;
const denyCloud=(bytes,code)=>assert.rejects(inspectCloud(bytes),{code});
test('cloud: exact dedicated profile returns explicitly partial receipt',async()=>{
  const bytes=cloudZip(),r=await inspectCloud(bytes);
  assert.equal(r.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(r.structure.campaignId,cloudId);
  assert.deepEqual(r.structure.dependency,cloudManifest().dependency);
  assert.equal(r.structure.snapshotCount,0);
  assert.equal(r.structure.diagnosticEntriesExcluded,true);
  for(const key of ['credentialExclusionVerified','nativeImportVerified','dependencyAuthorizationVerified'])assert.equal(r.structure[key],false);
});
test('cloud: optional data slots and snapshots retained without assuming native import',async()=>{
  const g=cloudGame();g.data.stats=[];g.data.intercepts={};
  const r=await inspectCloud(cloudZip(cloudManifest(),g,[{name:'snapshots.json',data:'[{"fixture":true}]',method:8}]));
  assert.equal(r.structure.snapshotCount,1);assert.equal(r.structure.nativeImportVerified,false);
});
test('cloud: strict archive allowlist rejects diagnostics, scenario embeds, assets and directories',async()=>{
  for(const name of ['settings.txt','Settings.txt','scenario.json','assets/file.bin','extra.json','assets/']){
    await denyCloud(cloudZip(cloudManifest(),cloudGame(),[{name,data:name.endsWith('/')?'':'fixture'}]),'INVALID_CLOUD_ENTRY');
  }
});
test('cloud: both required entries mandatory, scenario profile remains separate',async()=>{
  await denyCloud(fixture([{name:'cloud.json',data:'{}'}]).bytes,'MISSING_REQUIRED_ENTRY');
  await denyCloud(fixture([{name:'game.json',data:'{}'}]).bytes,'MISSING_REQUIRED_ENTRY');
  await assert.rejects(inspect(cloudZip()),{code:'MISSING_REQUIRED_ENTRY'});
});
test('cloud: rejects legacy and unknown schema or dependency form',async()=>{
  for(const delta of [{schema:'other-cloud/1'},{version:2}]){
    await denyCloud(cloudZip({...cloudManifest(),...delta}),'UNSUPPORTED_CLOUD_SCHEMA');
  }
  for(const kind of ['embedded','built-in','hub']){
    const m=cloudManifest();m.dependency.kind=kind;await denyCloud(cloudZip(m),'INVALID_CLOUD_DEPENDENCY');
  }
});
test('cloud: rejects invalid UUID, missing exact pin, and unknown manifest fields',async()=>{
  await denyCloud(cloudZip({...cloudManifest(),campaignId:'local-name'}),'INVALID_CLOUD_IDENTITY');
  const m=cloudManifest();delete m.dependency.scenarioVersionId;
  await denyCloud(cloudZip(m),'INVALID_CLOUD_DEPENDENCY');
  await denyCloud(cloudZip({...cloudManifest(),ownerId:'claimed'}),'INVALID_CLOUD_MANIFEST');
});
test('cloud: rejects legacy download pointer and mismatched scenario identity',async()=>{
  const g=cloudGame();g.scenarioRef.hubOrigin={url:'https://example.invalid'};
  await denyCloud(cloudZip(cloudManifest(),g),'INVALID_CLOUD_SCENARIO_REF');
  delete g.scenarioRef.hubOrigin;g.scenarioRef.scenarioId=cloudVersion;
  await denyCloud(cloudZip(cloudManifest(),g),'INVALID_CLOUD_SCENARIO_REF');
});
test('cloud: rejects diagnostic root fields, missing data and extra data slot',async()=>{
  const g=cloudGame();g.settings={};await denyCloud(cloudZip(cloudManifest(),g),'INVALID_CLOUD_GAME_FIELDS');
  delete g.settings;delete g.data.world;await denyCloud(cloudZip(cloudManifest(),g),'INVALID_CLOUD_GAME_DATA');
  g.data.world={};g.data.shared={};await denyCloud(cloudZip(cloudManifest(),g),'INVALID_CLOUD_GAME_DATA');
});
test('cloud: known nested credential field spellings rejected in game and snapshots',async()=>{
  for(const key of ['apiKey','API_KEY','access-token','refreshToken','clientSecret','credentials']){
    const g=cloudGame();g.data.world.nested={[key]:'synthetic'};
    await denyCloud(cloudZip(cloudManifest(),g),'CLOUD_CREDENTIAL_FIELD');
  }
  await denyCloud(cloudZip(cloudManifest(),cloudGame(),[{name:'snapshots.json',data:'[{"apiKey":"fixture"}]'}]),'CLOUD_CREDENTIAL_FIELD');
});
test('cloud: strict JSON and UTF8 checks apply to every captured entry',async()=>{
  await denyCloud(cloudZip('{"x":1,"x":2}'),'DUPLICATE_JSON_KEY');
  await denyCloud(cloudZip(cloudManifest(),Buffer.from([0xc3,0x28])),'INVALID_UTF8');
  await denyCloud(cloudZip(cloudManifest(),cloudGame(),[{name:'snapshots.json',data:'[{"x":1,"x":2}]'}]),'DUPLICATE_JSON_KEY');
  await denyCloud(cloudZip(cloudManifest(),cloudGame(),[{name:'snapshots.json',data:'{}'}]),'INVALID_CLOUD_SNAPSHOTS');
});
test('cloud: capture bounds enforced before decompression',async()=>{
  await denyCloud(fixture([{name:'cloud.json',data:'{}',method:8,size:CLOUD_SAVE_LIMITS.manifest+1},{name:'game.json',data:'{}'}]).bytes,'CLOUD_ENTRY_LIMIT');
  await denyCloud(fixture([{name:'cloud.json',data:'{}'},{name:'game.json',data:'{}',method:8,size:32_000_000},{name:'snapshots.json',data:'[]',method:8,size:32_000_000}]).bytes,'CLOUD_CAPTURE_LIMIT');
});
test('cloud: actual CRC checked and caller mutation cannot change verified snapshot',async()=>{
  await denyCloud(cloudZip(cloudManifest(),cloudGame(),[{name:'snapshots.json',data:'[]',crc:0}]),'CRC_MISMATCH');
  const bytes=cloudZip(),sha=createHash('sha256').update(bytes).digest('hex'),promise=inspectCloud(bytes);
  bytes.fill(0);assert.equal((await promise).sha256,sha);
});
test('cloud: reservation match requires exact revision metadata, dependency, bytes and hash',async()=>{
  const r=await inspectCloud(cloudZip()),s=r.structure;
  const reservation={saveSchemaVersion:1,campaignId:cloudId,baseRevisionId:null,gameVersion:s.gameVersion,dependencyKind:'workshop',
    scenarioId:cloudScenario,scenarioVersionId:cloudVersion,saveBytes:r.bytes,saveSha256:r.sha256};
  assert.equal(assertCloudReservationMatches(r,reservation),true);
  for(const delta of [{saveSchemaVersion:2},{campaignId:cloudVersion},{baseRevisionId:cloudVersion},{gameVersion:'other'},
    {dependencyKind:'embedded'},{scenarioId:cloudVersion},{scenarioVersionId:cloudScenario},{saveBytes:r.bytes+1},{saveSha256:'0'.repeat(64)}]){
    assert.throws(()=>assertCloudReservationMatches(r,{...reservation,...delta}),{code:'CLOUD_RESERVATION_MISMATCH'});
  }
});

// CP32: opt-in dependency inventory and exact private registry resolution.
import {inspectScenarioPackageDependencies as inspectDependencies} from '../validation/zipEnvelope.mjs';
import {inspectScenarioDependencyPlan} from '../contracts/scenarioDependencyResolver.mjs';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
const dependencyFixture=()=>{
 const b=manifest();b.data.world.background={kind:'vector',tiled:{id:'qa-map',version:1,hubUrl:'https://example.invalid/never-fetch'}};
 embedded(b,'backgroundData',{geojson:fc(polygon())});
 b.data.world.ownBasemaps=[{id:'one',kind:'tiled',tiled:{hash:'a'.repeat(64)}},{id:'two',kind:'tiled',tiled:{id:'qa-map',version:2}},{id:'three',kind:'tiled',tiled:{id:'qa-map',version:1}}];
 return b;
};
test('dependencies: same verified archive, exact names/versions/hash and no inherited URL',async()=>{
 const b=dependencyFixture();b.scenario.music=[{id:'qa-song',version:1}];
 const bytes=structured(b),sha=createHash('sha256').update(bytes).digest('hex');
 const pending=inspectDependencies(bytes);bytes.fill(0);const r=await pending;
 assert.equal(r.sha256,sha);assert.equal(r.dependencies.defaultSlots.length,12);
 assert.deepEqual(r.dependencies.tiled,[{slot:'background',kind:'named',id:'qa-map',version:1},{slot:'own:one',kind:'hash',sha256:'a'.repeat(64)},{slot:'own:two',kind:'named',id:'qa-map',version:2},{slot:'own:three',kind:'named',id:'qa-map',version:1}]);
 assert.deepEqual(r.dependencies.unsupported,['scenario.music']);assert.equal(r.dependencies.complete,false);
 assert.equal(JSON.stringify(r.dependencies).includes('example.invalid'),false);
 assert.equal(r.structure.jsonContent.dependenciesVerified,false);
});
test('dependencies: reject malformed identities, bounds and invalid geometry before inventory',async()=>{
 const b=dependencyFixture();
 b.data.world.background.tiled.id='qa-map\n';await assert.rejects(inspectDependencies(structured(b)),{code:'INVALID_TILED_MAP_DESCRIPTOR'});
 b.data.world.background.tiled.id='qa-map';b.data.world.ownBasemaps=Array.from({length:64},(_,i)=>({id:'m'+i,kind:'tiled',tiled:{hash:'a'.repeat(64)}}));
 await assert.rejects(inspectDependencies(structured(b)),{code:'TILED_DEPENDENCY_LIMIT'});
 b.data.world.ownBasemaps=[];embedded(b,'backgroundData',{geojson:fc()});await assert.rejects(inspectDependencies(structured(b)),{code:'DETAILED_MAP_NEEDS_BASIC_MAP'});
});
test('dependencies: private registry exact resolution, immutable identity, revocation and no admission',async()=>{
 const {db}=await createInspectionDatabase(),a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
 const q=(s,p=[])=>db.query(s,p),resolve=async(...p)=>(await q('SELECT * FROM erafield_private.resolve_tiled_dependency($1,$2,$3)',p)).rows;
 try{
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',123,$2,$2,$2),($3,'tiled-map',456,$2,$2,$2)",[a,c,b]);
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-map',1,$1),('qa-map',3,$2)",[a,b]);
  assert.equal((await resolve('qa-map',1,null))[0].asset_sha256,a);
  assert.equal((await resolve('qa-map',3,null))[0].asset_sha256,b);
  assert.deepEqual(await resolve('qa-map',2,null),[]);
  assert.deepEqual(await resolve(null,null,c),[]);
  for(const p of [['QA-map',1,null],['qa-map',null,null],['qa-map',1,a],[null,null,null],[null,1,a],[null,null,'x']])await assert.rejects(resolve(...p),{code:'23514',message:'INVALID_DEPENDENCY_SELECTOR'});
  const bytes=structured(dependencyFixture()),plan=await inspectScenarioDependencyPlan(bytes,db);
  assert.equal(plan.packageSha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(plan.packageBytes,bytes.length);
  assert.equal(plan.registryMatches,3);assert.equal(plan.defaults.length,12);assert.ok(plan.defaults.every(x=>x.status==='unresolved-runtime-default'));
  assert.deepEqual(plan.tiled.map(x=>x.status),['registry-match','registry-match','unresolved','registry-match']);
  assert.equal(plan.dependenciesVerified,false);assert.equal(plan.admissionAllowed,false);assert.deepEqual(await inspectScenarioDependencyPlan(bytes,db),plan);
  await assert.rejects(q("UPDATE erafield_private.scenario_tiled_names SET asset_sha256=$1 WHERE map_key='qa-map' AND map_version=1",[b]),{code:'23514'});
  await assert.rejects(q('DELETE FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=$1',[a]),{code:'23514'});
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[a,c]);
  const after=await inspectScenarioDependencyPlan(bytes,db);assert.equal(after.registryMatches,0);assert.notEqual(after.planSha256,plan.planSha256);
  assert.deepEqual(await resolve(null,null,a),[]);assert.deepEqual(await resolve('qa-map',1,null),[]);assert.equal((await resolve('qa-map',3,null)).length,1);
  await assert.rejects(q('DELETE FROM erafield_private.scenario_dependency_revocations WHERE asset_sha256=$1',[a]),{code:'23514'});
  for(const role of ['anon','authenticated','service_role']){
   for(const table of ['scenario_dependency_assets','scenario_tiled_names','scenario_dependency_revocations'])assert.equal((await q("SELECT has_table_privilege($1,$2,'SELECT') AS ok",[role,'erafield_private.'+table])).rows[0].ok,false);
   assert.equal((await q("SELECT has_function_privilege($1,'erafield_private.resolve_tiled_dependency(text,bigint,text)','EXECUTE') AS ok",[role])).rows[0].ok,false);
  }
 }finally{await db.close();}
});

// CP34: complete narrow runtime dependency checks must bind exact version bytes.
import {registerRuntimeDefaultProfile,recordScenarioDependencyBinding} from '../contracts/scenarioDependencyBinding.mjs';
import {inspectRuntimeDependencyPlan,normalizeRuntimeDefaultProfile} from '../contracts/runtimeDefaultProfile.mjs';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
test('dependency binding: actual package/asset bytes, exact immutable profile, revocation fence and no admission',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-dependency-binding-'));
 const {db}=await createInspectionDatabase(),q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
 const hash=b=>createHash('sha256').update(b).digest('hex'),h='c'.repeat(64),paths=new Map();
 const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8'));
 const tile=Buffer.alloc(131);tile.write('PMTiles',0,'ascii');tile[7]=3;
 for(const [i,n] of [[8,127],[16,1],[24,128],[32,1],[40,129],[48,0],[56,129],[64,2]])tile.writeBigUInt64LE(BigInt(n),i);
 try{
  for(const [slot,rule] of Object.entries(profile.slots))if(rule.kind!=='absent-override'){
   const bytes=rule.kind==='pmtiles'?Buffer.from(tile):rule.kind==='palette-json'?Buffer.from('{"QA":[1,2,3]}'):Buffer.from(JSON.stringify(fc(polygon())));
   const p=path.join(root,slot);await writeFile(p,bytes,{flag:'wx'});rule.sha256=hash(bytes);rule.bytes=bytes.length;paths.set(rule.sha256,p);
  }
  // Distinct exact named tiled resource, also referenced by hash.
  const tileBytes=Buffer.from(tile);tileBytes[130]=7;
  const tiledHash=hash(tileBytes),tiledPath=path.join(root,'tiled');await writeFile(tiledPath,tileBytes,{flag:'wx'});paths.set(tiledHash,tiledPath);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',$2,$3,$3,$3)",[tiledHash,tileBytes.length,h]);
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-bound',1,$1)",[tiledHash]);
  const b=manifest();b.data.world.background={kind:'vector',tiled:{id:'qa-bound',version:1}};embedded(b,'backgroundData',{geojson:fc(polygon())});
  b.data.world.ownBasemaps=[{id:'one',kind:'tiled',tiled:{hash:tiledHash}}];
  const bytes=structured(b),owner=(await one("SELECT account_id FROM erafield_private.accounts WHERE username='Atlas_Creator'")).account_id,other=(await one("SELECT account_id FROM erafield_private.accounts WHERE username='History_Creator'")).account_id;
  const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[owner])).scenario_id;
  const stage=async(n,pkg)=>(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'QA bound scenario',$3,$4) RETURNING version_id",[s,n,hash(pkg),pkg.length])).version_id;
  const v=await stage(1,bytes),v2=await stage(2,bytes);
  const input={actorId:owner,scenarioId:s,versionId:v,archive:bytes,profile,paths};
  await assert.rejects(recordScenarioDependencyBinding(db,input),/DEPENDENCY_PROFILE_NOT_REGISTERED/);
  const profileHash=await registerRuntimeDefaultProfile(db,profile);assert.equal(profileHash,normalizeRuntimeDefaultProfile(profile).profileSha256);
  assert.equal(await registerRuntimeDefaultProfile(db,profile),profileHash);
  await assert.rejects(recordScenarioDependencyBinding(db,{...input,paths:new Map()}),/DEPENDENCY_BYTE_CHECK_INCOMPLETE/);
  await assert.rejects(recordScenarioDependencyBinding(db,{...input,actorId:other}),{code:'23514',message:'DEPENDENCY_SCENARIO_NOT_OWNED'});
  const changed=structured({...b,scenario:{...b.scenario,name:'changed bytes'}});
  await assert.rejects(recordScenarioDependencyBinding(db,{...input,archive:changed}),{code:'23514',message:'INVALID_DEPENDENCY_PLAN'});
  const result=await recordScenarioDependencyBinding(db,input);
  assert.deepEqual(await recordScenarioDependencyBinding(db,input),result);
  assert.equal(result.packageSha256,hash(bytes));assert.equal(result.dependenciesVerified,false);assert.equal(result.admissionAllowed,false);
  const row=await one('SELECT * FROM erafield_private.scenario_dependency_bindings WHERE version_id=$1',[v]);
  const plan=JSON.parse(row.plan_json);
  assert.equal(row.profile_sha256,profileHash);assert.equal(row.plan_sha256,hash(Buffer.from(row.plan_json)));assert.equal(row.binding_id,result.bindingId);
  assert.equal(plan.defaults.length,12);assert.deepEqual(plan.tiled.map(t=>t.status),['byte-match','byte-match']);
  assert.deepEqual(row.asset_digests,[...new Set([...Object.values(profile.slots).filter(r=>r.sha256).map(r=>r.sha256),tiledHash])].sort());
  assert.equal((await one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[s])).visibility,'draft');
  assert.equal(await one('SELECT * FROM erafield_private.scenario_admissions WHERE version_id=$1',[v]),undefined);
  assert.equal((await one('SELECT status FROM erafield_private.scenario_dependency_binding_status($1,$2)',[s,v])).status,'diagnostic-bound');
  const next=structuredClone(profile);next.source.desktopStoreSha256=h;await registerRuntimeDefaultProfile(db,next);
  await assert.rejects(recordScenarioDependencyBinding(db,{...input,profile:next}),{code:'23514',message:'DEPENDENCY_BINDING_CONFLICT'});
  await assert.rejects(q("UPDATE erafield_private.runtime_default_profiles SET profile_json='{}' WHERE profile_sha256=$1",[profileHash]),{code:'23514'});
  await assert.rejects(q('DELETE FROM erafield_private.scenario_dependency_bindings WHERE version_id=$1',[v]),{code:'23514'});
  const raw=(p,hashKey=hash(Buffer.from(JSON.stringify(p))),version=v2)=>q('SELECT erafield_private.record_scenario_dependency_binding($1,$2,$3,$4,$5,$6)',[owner,s,version,profileHash,hashKey,JSON.stringify(p)]);
  await assert.rejects(raw(plan,h),{code:'23514',message:'DEPENDENCY_PLAN_DIGEST_MISMATCH'});
  await assert.rejects(raw({...plan,admissionAllowed:true}),{code:'23514',message:'INVALID_DEPENDENCY_PLAN'});
  await assert.rejects(raw({...plan,defaults:[...plan.defaults,plan.defaults[0]]}),{code:'23514',message:'INVALID_DEPENDENCY_PLAN'});
  const fake=structuredClone(plan);fake.defaults.find(x=>x.asset).asset.sha256=h;
  await assert.rejects(raw(fake),{code:'23514',message:'DEPENDENCY_DEFAULT_MISMATCH'});
  const wrongRegistry=structuredClone(plan);wrongRegistry.tiled[0].registry.policySha256='f'.repeat(64);
  await assert.rejects(raw(wrongRegistry),{code:'23514',message:'DEPENDENCY_REGISTRY_CHANGED'});
  assert.equal(await one('SELECT * FROM erafield_private.scenario_dependency_bindings WHERE version_id=$1',[v2]),undefined);
  // A prepared plan cannot be recorded after its digest is revoked.
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA revocation',$2)",[tiledHash,h]);
  await assert.rejects(raw(plan),{code:'23514',message:'DEPENDENCY_REVOKED'});
  assert.equal((await one('SELECT status FROM erafield_private.scenario_dependency_binding_status($1,$2)',[s,v])).status,'revoked-dependency');
  await assert.rejects(recordScenarioDependencyBinding(db,input),/DEPENDENCY_BYTE_CHECK_INCOMPLETE/);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_dependency_bindings WHERE scenario_id=$1',[s])).n,1);
  for(const role of ['anon','authenticated','service_role']){
   for(const table of ['runtime_default_profiles','scenario_dependency_bindings'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS ok",[role,'erafield_private.'+table])).ok,false);
   for(const func of ['record_scenario_dependency_binding(uuid,uuid,uuid,text,text,text)','scenario_dependency_binding_status(uuid,uuid)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[role,'erafield_private.'+func])).ok,false);
  }
 }finally{await db.close();await rm(root,{recursive:true,force:true});}
});

import {inspectScenarioPackageMedia} from '../validation/zipEnvelope.mjs';
import {MEDIA_LIMITS} from '../validation/scenarioBinaryContent.mjs';
import {fixturePng} from './publicContentFixture.mjs';
const mediaTile=()=>{
 const b=Buffer.alloc(131);b.write('PMTiles',0,'ascii');b[7]=3;
 for(const [i,n] of [[8,127],[16,1],[24,128],[32,1],[40,129],[48,0],[56,129],[64,2]])b.writeBigUInt64LE(BigInt(n),i);
 return b;
};
const inlineBinary=(b,k,data,contentType)=>{b.assets[k]={...b.assets[k],mode:'embedded',encoding:'base64',data:data.toString('base64'),...(contentType?{contentType}:{})};};
const liftedBinary=(b,k)=>{const d=b.assets[k];b.assets[k]={...d,mode:'file',format:'base64',file:'assets/'+d.fileName};return b.assets[k].file;};
test('media: native raw lifted binary and inline PNGs, exact bytes and deduplicated image checks',async()=>{
 const b=manifest(),p=fixturePng(),t=mediaTile(),url='data:image/png;base64,'+p.toString('base64');
 inlineBinary(b,'cover',p,'image/png');inlineBinary(b,'countries',t,'application/octet-stream');
 const tilePath=liftedBinary(b,'regions'),flagPath=lifted(b,'flags');
 embedded(b,'institutionLogos',{'qa-institution':url});
 b.data.world.background={kind:'image'};embedded(b,'backgroundData',{dataUrl:url});
 b.data.world.ownBasemaps=[{id:'qa-map',kind:'image'}];embedded(b,'ownBasemapsData',{'qa-map':{dataUrl:url}});
 const bytes=structured(b,[{name:tilePath,data:t},{name:'assets/'+flagPath,data:JSON.stringify({Alpha:url,Beta:url}),method:8}]);
 const sha=createHash('sha256').update(bytes).digest('hex'),pending=inspectScenarioPackageMedia(bytes);bytes.fill(0);
 const r=await pending,m=r.media;assert.equal(r.sha256,sha);
 assert.equal(m.receipts.filter(x=>x.status==='static-png-verified').length,6);
 assert.equal(m.receipts.filter(x=>x.status==='pmtiles-v3-header-only').length,2);
 assert.equal(m.references,8);assert.equal(m.distinctImageBytes,p.length);assert.equal(m.checkedPngPixels,2);assert.equal(m.unresolved,0);
 assert.deepEqual(m.receipts.filter(x=>x.slot==='flags').map(x=>x.key),['Alpha','Beta']);
 for(const k of ['fullPmtilesVerified','allNativeMediaReferencesInspected','mediaVerified','rightsVerified','admissionAllowed'])assert.equal(m[k],false);
});
test('media: lifted raw cover bytes, generic content type and explicit MIME mismatch',async()=>{
 const b=manifest(),p=fixturePng(),file=liftedBinary(b,'cover');b.assets.cover.contentType='application/octet-stream';
 const r=await inspectScenarioPackageMedia(structured(b,[{name:file,data:p}]));
 assert.equal(r.media.receipts[0].status,'static-png-verified');
 b.assets.cover.contentType='image/jpeg';
 await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data:p}])),{code:'MEDIA_TYPE_MISMATCH'});
 b.assets.cover.contentType='image/png';
 await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data:'not PNG'}])),{code:'MEDIA_TYPE_MISMATCH'});
});
test('media: rejects invalid PNG CRC and noncanonical inline image bytes',async()=>{
 const p=fixturePng(),b=manifest(),broken=Buffer.from(p);broken[broken.length-1]^=1;
 embedded(b,'flags',{Alpha:'data:image/png;base64,'+broken.toString('base64')});
 await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'FLAG_PNG_CRC'});
 embedded(b,'flags',{Alpha:'data:image/png;base64,YR=='});
 await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'INVALID_MEDIA_BASE64'});
 embedded(b,'flags',{});embedded(b,'institutionLogos',{Alpha:{url:'x'}});await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'INVALID_MEDIA_REFERENCE'});
});
test('media: external references and unsupported image formats remain unresolved without URL disclosure',async()=>{
 const b=manifest();
 embedded(b,'flags',{Alpha:'https://example.invalid/flag.svg',Beta:'data:image/webp;base64,'+Buffer.from('QA unsupported').toString('base64')});
 embedded(b,'institutionLogos',{'qa-logo':'/legacy/path.svg'});
 const m=(await inspectScenarioPackageMedia(structured(b))).media;
 assert.deepEqual(m.receipts.map(x=>x.status),['unresolved-nonembedded-reference','unsupported-image-format','unresolved-nonembedded-reference']);
 assert.equal(m.unresolved,3);assert.equal(m.admissionAllowed,false);assert.ok(!JSON.stringify(m).includes('example.invalid'));assert.ok(!JSON.stringify(m).includes('/legacy/path.svg'));
});
test('media: raw tile header invalid/truncated and base64 text in lifted binary rejected',async()=>{
 const b=manifest(),p=mediaTile(),file=liftedBinary(b,'cities');
 for(const data of [p.subarray(0,126),Buffer.from(p.toString('base64')),Buffer.from('not PMTiles')])await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data}])),{code:'INVALID_PMTILES_HEADER'});
 const wrong=Buffer.from(p);wrong.writeBigUInt64LE(999999n,64);
 await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data:wrong}])),{code:'INVALID_PMTILES_HEADER'});
 await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data:p,crc:0}])),{code:'CRC_MISMATCH'});
});
test('media: bounds declared lifted binary capture and excessive reference count',async()=>{
 const b=manifest(),file=liftedBinary(b,'cover');
 await assert.rejects(inspectScenarioPackageMedia(structured(b,[{name:file,data:'x',method:8,size:MEDIA_LIMITS.coverBytes+1}])),{code:'MEDIA_BINARY_LIMIT'});
 b.assets.cover=manifest().assets.cover;
 embedded(b,'flags',Object.fromEntries(Array.from({length:MEDIA_LIMITS.references+1},(_,i)=>['qa-'+i,'https://example.invalid/a'])));
 await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'MEDIA_REFERENCE_LIMIT'});
});

test('media: unsupported PNG profile stays unresolved and aggregate pixel budget is enforced before inflation',async()=>{
 const b=manifest(),p=fixturePng();
 const chunk=(tag,data)=>{const a=Buffer.alloc(data.length+12);a.writeUInt32BE(data.length);a.write(tag,4,'ascii');data.copy(a,8);a.writeUInt32BE(crc32(a.subarray(4,a.length-4)),a.length-4);return a;};
 const metadata=Buffer.concat([p.subarray(0,33),chunk('tEXt',Buffer.from('QA\0not supported')),p.subarray(33)]);
 embedded(b,'flags',{Alpha:'data:image/png;base64,'+metadata.toString('base64')});
 const m=(await inspectScenarioPackageMedia(structured(b))).media;assert.equal(m.receipts[0].status,'unsupported-png-profile');assert.equal(m.unresolved,1);
 const header=Buffer.from(p.subarray(16,29));header.writeUInt32BE(4000);header.writeUInt32BE(2000,4);
 const flags={};
 for(let i=0;i<9;i++){
  const raw=Buffer.concat([p.subarray(0,8),chunk('IHDR',header),chunk('tEXt',Buffer.from('QA\0'+i)),p.subarray(33)]);
  flags['qa-'+i]='data:image/png;base64,'+raw.toString('base64');
 }
 embedded(b,'flags',flags);await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'MEDIA_PIXEL_BUDGET'});
 header.writeUInt32BE(0);
 embedded(b,'flags',{Alpha:'data:image/png;base64,'+Buffer.concat([p.subarray(0,8),chunk('IHDR',header),p.subarray(33)]).toString('base64')});
 await assert.rejects(inspectScenarioPackageMedia(structured(b)),{code:'FLAG_PNG_DIMENSIONS'});
});

// CP36: opt-in native authored media declarations. CP35 contract stays intact.
import {inspectScenarioPackageNativeMedia} from '../validation/zipEnvelope.mjs';
test('native media: exact authored legacy flag and all institution image fields use existing byte checks',async()=>{
 const b=manifest(),p=fixturePng(),url='data:image/png;base64,'+p.toString('base64');
 b.data.world.polityOverrides={alpha:{flag:url}};
 b.data.world.institutions={schemaVersion:1,ledgerVersion:1,byId:{league:{id:'league',logoUrl:url,logo:'https://example.invalid/shadowed',emblemUrl:url,emblem:url,logoAsset:true,badgeKey:'qa-badge'}}};
 embedded(b,'institutionLogos',{league:url});
 const bytes=structured(b),base=await inspectScenarioPackageMedia(bytes),r=await inspectScenarioPackageNativeMedia(bytes),m=r.media;
 assert.equal(base.media.references,1);assert.equal(base.media.nativeDeclarations,undefined);
 assert.equal(r.sha256,base.sha256);assert.equal(m.references,8);assert.equal(m.distinctImageBytes,p.length);
 assert.equal(m.nativeDeclarations.declarations,7);assert.equal(m.nativeDeclarations.polityRows,1);assert.equal(m.nativeDeclarations.institutionRows,1);
 assert.equal(m.receipts.find(x=>x.slot==='nativeInstitution.logoAsset').status,'linked-static-png-bytes');
 assert.equal(m.receipts.find(x=>x.slot==='nativeInstitution.logo').status,'unresolved-nonembedded-reference');
 assert.equal(m.receipts.find(x=>x.slot==='nativeInstitution.badgeKey').status,'unresolved-badge-candidate');
 assert.ok(!JSON.stringify(m).includes('example.invalid'));
 assert.equal(m.unresolved,2);assert.equal(m.nativeDeclarations.effectiveResolutionVerified,false);assert.equal(m.admissionAllowed,false);
});
test('native media: exact asset identity only, legacy flat ledger and case-folded flag collisions',async()=>{
 const b=manifest(),url='data:image/png;base64,'+fixturePng().toString('base64');
 embedded(b,'flags',{Alpha:url,alpha:url});
 embedded(b,'institutionLogos',{league:url,other:url});
 b.data.world.institutions={ledgerVersion:1,league:{id:'other',logoAsset:true},missing:{id:'missing',logoAsset:true,shortName:'UN'},legacy:{logoAsset:true}};
 const m=(await inspectScenarioPackageNativeMedia(structured(b))).media;
 assert.deepEqual(m.nativeDeclarations.flagKeyCollisions,[['Alpha','alpha']]);
 assert.equal(m.nativeDeclarations.institutionRows,3);
 assert.deepEqual(m.receipts.filter(x=>x.slot==='nativeInstitution.logoAsset').map(x=>x.status),['unresolved-institution-identity','unresolved-institution-logo-asset','unresolved-institution-identity']);
 assert.equal(m.receipts.find(x=>x.slot==='nativeInstitution.shortName').status,'unresolved-badge-candidate');
 assert.equal(m.nativeDeclarations.stockFlagFallbacksInspected,false);assert.equal(m.mediaVerified,false);
});
test('native media: same PNG malformed-byte rejection and no validation change to CP35',async()=>{
 const b=manifest(),broken=fixturePng();broken[broken.length-1]^=1;
 b.data.world.polityOverrides={alpha:{flag:'data:image/png;base64,'+broken.toString('base64')}};
 const bytes=structured(b);assert.equal((await inspectScenarioPackageMedia(bytes)).media.references,0);
 await assert.rejects(inspectScenarioPackageNativeMedia(bytes),{code:'FLAG_PNG_CRC'});
 b.data.world.polityOverrides={alpha:{flag:123}};
 await assert.rejects(inspectScenarioPackageNativeMedia(structured(b)),{code:'INVALID_NATIVE_MEDIA_DECLARATION'});
 b.data.world.polityOverrides={alpha:null};
 await assert.rejects(inspectScenarioPackageNativeMedia(structured(b)),{code:'INVALID_NATIVE_POLITY_RECORD'});
});
test('native media: authored and asset declarations share aggregate reference cap and immutable ZIP snapshot',async()=>{
 const b=manifest();embedded(b,'flags',Object.fromEntries(Array.from({length:MEDIA_LIMITS.references},(_,i)=>['qa-'+i,'https://example.invalid/a'])));
 b.data.world.polityOverrides={alpha:{flag:'https://example.invalid/b'}};
 await assert.rejects(inspectScenarioPackageNativeMedia(structured(b)),{code:'MEDIA_REFERENCE_LIMIT'});
 b.assets.flags=manifest().assets.flags;
 const bytes=structured(b),sha=createHash('sha256').update(bytes).digest('hex'),pending=inspectScenarioPackageNativeMedia(bytes);bytes.fill(0);
 const r=await pending;assert.equal(r.sha256,sha);assert.equal(r.media.references,1);
 assert.equal(r.media.nativeDeclarations.declarations,1);assert.equal(r.media.admissionAllowed,false);
});


// A raw asset identity is only linked when it is already a fixed-point ASCII
// institution id; never guess the normalized id or a different asset key.
test('native media: malformed or normalization-dependent institution identities stay unlinked',async()=>{
 const b=manifest(),url='data:image/png;base64,'+fixturePng().toString('base64');
 embedded(b,'institutionLogos',{'qa--league':url,'qa-league-':url});
 b.data.world.institutions={byId:{'qa--league':{id:'qa--league',logoAsset:true},'qa-league-':{id:'qa-league-',logoAsset:true}}};
 const m=(await inspectScenarioPackageNativeMedia(structured(b))).media;
 assert.deepEqual(m.receipts.filter(x=>x.slot==='nativeInstitution.logoAsset').map(x=>x.status),['unresolved-institution-identity','unresolved-institution-identity']);
 b.data.world.institutions={byId:null};
 await assert.rejects(inspectScenarioPackageNativeMedia(structured(b)),{code:'INVALID_NATIVE_INSTITUTION_LEDGER'});
});


// CP37: exact declared-region and polity references, never inferred resolution.
import {inspectScenarioPackageNativeReferences,inspectScenarioPackageJsonContent as inspectCP37Json} from '../validation/zipEnvelope.mjs';
import {REFERENCE_LIMITS} from '../validation/scenarioNativeReferences.mjs';
const refFeature=(properties,id)=>({type:'Feature',properties,geometry:polygon(),...(id!==undefined?{id}:{})});
const refGeo=(...features)=>({type:'FeatureCollection',features});
test('native references: exact keys, aliases, legacy owner codes and explicit unowned seed remain distinct',async()=>{
 const b=manifest(),w=b.data.world;
 w.polityOverrides={Alpha:{name:'Alpha State',aliases:['Old Alpha']},Beta:{name:'Beta State',formerNames:['Old Alpha']}};
 w.ownerCodes=['Alpha','Legacy'];
 w.regionOwnershipOverrides={r1:'Alpha',r2:'Legacy',r3:'Old Alpha',r4:'Unknown'};
 b.data.game.country='Alpha State';
 embedded(b,'regionsGeojson',refGeo(refFeature({id:'r1',owner:'',country:'Geographic Country',gid0:'AAA'}),refFeature({id:'r2',owner:'Beta',adjacencies:['r1','r5']})));
 const bytes=structured(b),r=await inspectScenarioPackageNativeReferences(bytes),p=r.nativeReferences;
 assert.deepEqual(p.polityReferences.counts,{'explicit-empty':1,'exact-declared-key':3,'exact-owner-code-only':2,'multiple-exact-declaration-candidates':1,'requires-native-resolution':1,'exact-declared-name-candidate':1});
 assert.deepEqual(p.regionReferences.counts,{'exact-package-region':3,'not-in-package-catalog':3});
 assert.equal(p.identities.counts['shared-exact-identity-term'],1);
 assert.equal(p.stockCatalogInspected,false);assert.equal(p.nativeResolverExecuted,false);assert.equal(p.admissionAllowed,false);
 assert.equal((await inspectCP37Json(bytes)).nativeReferences,undefined);
});
test('native references: native region id precedence, numeric IDs, duplicate and competing fields',async()=>{
 const b=manifest();embedded(b,'regionsGeojson',refGeo(refFeature({id:'x',GID_1:'y'}),refFeature({gid_1:'x'}),refFeature({HASC_1:'z'}),refFeature({},17),refFeature({id:'',GID_1:'hidden'})));
 b.data.world.regionClaimants={x:['A'],z:['B'],'17':['C'],hidden:['D']};
 b.data.world.settledRegionClaims=['x','z'];
 const p=(await inspectScenarioPackageNativeReferences(structured(b))).nativeReferences;
 assert.equal(p.distinctPackageRegionIds,3);assert.equal(p.packageRegionFeatures,5);
 assert.deepEqual(p.regionIdentities.counts,{'conflicting-region-id-fields':1,'missing-or-invalid-region-id':1,'duplicate-region-id':1});
 assert.deepEqual(p.regionReferences.counts,{'exact-package-region':3,'not-in-package-catalog':1,'ambiguous-package-region':2});
});
test('native references: absent stock catalog is not proof of missing region or polity',async()=>{
 const b=manifest();b.data.world.regionOwnershipOverrides={'FRA.1_1':'France'};
 b.data.world.regionSovereigntyOverrides={'FRA.2_1':'France'};
 b.data.world.regionClaimants={'FRA.1_1':['France']};
 const p=(await inspectScenarioPackageNativeReferences(structured(b))).nativeReferences;
 assert.equal(p.packageRegionCatalog,'absent');assert.deepEqual(p.regionReferences.counts,{'catalog-not-in-package':3});
 assert.deepEqual(p.polityReferences.counts,{'requires-native-resolution':3});
 assert.equal(p.nativeSemanticsVerified,false);
});
test('native references: strict bounded ledger shapes and exact snapshot',async()=>{
 const b=manifest();b.data.world.regionClaimants={a:'Alpha'};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b)),{code:'INVALID_REFERENCE_CLAIMANT_LIST'});
 b.data.world.regionClaimants={};
 b.data.world.polityOverrides={Alpha:{aliases:'Alias'}};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b)),{code:'INVALID_REFERENCE_IDENTITY_LIST'});
 b.data.world.polityOverrides={Alpha:{}};
 b.data.world.ownerCodes=Array.from({length:REFERENCE_LIMITS.samples+5},(_,i)=>'Unknown '+i);
 // An ownerCodes entry is itself authored evidence, not canonical resolution.
 b.data.world.regionOwnershipOverrides=Object.fromEntries(Array.from({length:REFERENCE_LIMITS.samples+5},(_,i)=>['r'+i,'other '+i]));
 const bytes=structured(b),sha=createHash('sha256').update(bytes).digest('hex'),pending=inspectScenarioPackageNativeReferences(bytes);bytes.fill(0);
 const r=await pending;assert.equal(r.sha256,sha);assert.equal(r.nativeReferences.polityReferences.samples.length,REFERENCE_LIMITS.samples);
 assert.equal(r.nativeReferences.polityReferences.samplesTruncated,true);
 assert.equal(r.nativeReferences.regionReferences.samplesTruncated,true);
});


// CP38: opt-in extension, shared CP37 exact classification, no native rewrite.
test('institution references: selected member precedence, aliases, duplicates, leader evidence and unchanged CP37 default',async()=>{
 const b=manifest(),w=b.data.world;
 w.polityOverrides={Alpha:{name:'Alpha State'},Beta:{name:'Beta State'}};
 w.ownerCodes=['Legacy'];
 w.institutions={schemaVersion:1,ledgerVersion:1,byId:{league:{id:'league',
  members:[{polity:'Alpha',country:'Beta'},{country:'Alpha State'},{member:'Legacy'},{polity:'Alpha'},{polity:'Missing'},{polity:12},null,{}],
  leaders:['Alpha','Beta','Beta','Unknown']}}};
 const bytes=structured(b),base=await inspectScenarioPackageNativeReferences(bytes),r=await inspectScenarioPackageNativeReferences(bytes,{includeInstitutions:true}),p=r.nativeReferences,i=p.institutionReferences;
 assert.equal(base.nativeReferences.schema,'erafield-scenario-native-references/1');
 assert.equal(base.nativeReferences.institutionReferences,undefined);
 assert.equal(p.schema,'erafield-scenario-native-references/2');
 assert.equal(r.sha256,base.sha256);assert.deepEqual(p.polityReferences,base.nativeReferences.polityReferences);
 assert.equal(i.institutionRows,1);assert.deepEqual(i.identities.counts,{'exact-fixed-point-key':1});
 assert.deepEqual(i.memberReferences.counts,{'exact-declared-key':2,'exact-declared-name-candidate':1,'exact-owner-code-only':1,'requires-native-resolution':1,'invalid-token':3});
 assert.deepEqual(i.leaderReferences.counts,{'exact-declared-key':3,'requires-native-resolution':1});
 assert.deepEqual(i.membershipIssues.counts,{'different-shadowed-member-declaration':1,'duplicate-exact-member-token':1,'malformed-member-record':1,'leader-not-in-authored-member-list':3,'duplicate-exact-leader-token':1});
 assert.equal(p.occurrences,base.nativeReferences.occurrences+12);
 assert.equal(i.effectiveMembershipVerified,false);assert.equal(p.admissionAllowed,false);
});
test('institution references: legacy flat ledger and exact ID candidates, no guessed canonicalization',async()=>{
 const b=manifest();b.data.world.institutions={ledgerVersion:1,alpha:{id:'alpha'},other:{id:'alpha'},fallback:{},'legacy--key':{},invalid:{id:123},normalized:{id:'Upper Case'}};
 const p=(await inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true})).nativeReferences.institutionReferences;
 assert.equal(p.institutionRows,6);
 assert.deepEqual(p.identities.counts,{'exact-fixed-point-key':1,'explicit-id-key-mismatch':1,'fallback-key-candidate':1,'normalization-dependent-institution-id':2,'invalid-institution-id':1,'duplicate-fixed-point-id-candidate':1});
 assert.equal(p.normalizedIdentityVerified,false);
});
test('institution references: missing institutions, malformed ledger/list, same immutable archive',async()=>{
 const b=manifest(),bytes=structured(b),sha=createHash('sha256').update(bytes).digest('hex');
 const pending=inspectScenarioPackageNativeReferences(bytes,{includeInstitutions:true});bytes.fill(0);
 const r=await pending;assert.equal(r.sha256,sha);assert.equal(r.nativeReferences.institutionReferences.institutionRows,0);
 b.data.world.institutions={byId:null};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true}),{code:'INVALID_REFERENCE_INSTITUTION_LEDGER'});
 b.data.world.institutions={byId:{league:{members:{Alpha:true}}}};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true}),{code:'INVALID_REFERENCE_INSTITUTION_MEMBERS'});
 b.data.world.institutions={byId:{league:{leaders:'Alpha'}}};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true}),{code:'INVALID_REFERENCE_INSTITUTION_LEADERS'});
});
test('institution references: same aggregate reference limit, bounded diagnostics',async()=>{
 const b=manifest(),w=b.data.world;
 w.polityOverrides={Alpha:{}};
 const many=Array.from({length:90_000},()=> 'Alpha');
 w.institutions={byId:{one:{leaders:many},two:{leaders:many},three:{leaders:many}}};
 await assert.rejects(inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true}),{code:'NATIVE_REFERENCE_LIMIT'});
 w.institutions={byId:{one:{leaders:Array.from({length:REFERENCE_LIMITS.samples+5},()=> 'Alpha')}}};
 const p=(await inspectScenarioPackageNativeReferences(structured(b),{includeInstitutions:true})).nativeReferences.institutionReferences;
 assert.equal(p.membershipIssues.samples.length,REFERENCE_LIMITS.samples);
 assert.equal(p.membershipIssues.samplesTruncated,true);
});


// CP39: local source-bound native resolver evidence. Synthetic source modules
// exercise transport/profile/closure guards; real native modules in QA smoke.
import {inspectNativeResolverEvidence,normalizeNativeResolverProfile,NATIVE_RESOLVER_SOURCES} from '../contracts/nativeResolverEvidence.mjs';
import {mkdtemp as probeMkdtemp,mkdir as probeMkdir,writeFile as probeWrite,rm as probeRm} from 'node:fs/promises';
import {tmpdir as probeTmpdir} from 'node:os';
import probePath from 'node:path';
const fakeNativeSources={
 'server/nameKey.js':'export const nameKey=v=>String(v);',
 'src/runtime/generated/countryNames.js':'export default {};',
 'src/runtime/generated/officialCountryAliases.js':'export default {};',
 'src/runtime/worldLookups.js':'export const lookedUp=(_w,_q,f)=>f();',
 'src/runtime/ownerNames.js':"import './generated/countryNames.js';import '../../server/nameKey.js';export const buildOwnerAliasMap=()=>new Map();export const canonicalOwnerName=v=>v==='Alias'?'Alpha':v;",
 'src/runtime/polityIdentity.js':"import './generated/officialCountryAliases.js';import './worldLookups.js';import './ownerNames.js';export const buildPolityIdentityIndex=()=>({});export const isStockPolityName=v=>v==='France';export const resolvePolityIdentity=v=>v==='Alias'?{status:'exact-declared',resolved:'Alpha'}:{status:'unresolved',resolved:''};export const resolveScriptedPolityIdentity=(_w,v)=>v==='Alpha'?v:'';"
};
async function probeFixture(t,overrides={}){
 const root=await probeMkdtemp(probePath.join(probeTmpdir(),'erafield-probe-'));t.after(()=>probeRm(root,{recursive:true,force:true}));
 const sources={...fakeNativeSources,...overrides},ids={};
 for(const p of NATIVE_RESOLVER_SOURCES){const f=probePath.join(root,p);await probeMkdir(probePath.dirname(f),{recursive:true});const b=Buffer.from(sources[p]);await probeWrite(f,b);ids[p]={sha256:createHash('sha256').update(b).digest('hex'),bytes:b.length};}
 const profile={schema:'erafield-native-resolver-profile/1',policy:'raw-world-domain-probes/1',gitHead:'a'.repeat(40),sources:ids};
 return {sourceRoot:root,profile,approvedProfileSha256:normalizeNativeResolverProfile(profile).profileSha256};
}
test('native resolver evidence: same archive snapshot, separate domain policies and deterministic digest',async t=>{
 const cfg=await probeFixture(t),b=manifest(),w=b.data.world;
 w.polityOverrides={Alpha:{name:'Alpha State'}};w.ownerCodes=['Alias','France','Unknown'];w.regionOwnershipOverrides={r1:'Alias',r2:'Alias',r3:''};
 w.institutions={byId:{league:{id:'league',members:[{polity:'Alias'},{polity:'Unknown'}],leaders:['Alpha']}}};b.data.game.country='Alpha';
 const bytes=structured(b),sha=createHash('sha256').update(bytes).digest('hex'),original=Buffer.from(bytes);
 const pending=inspectNativeResolverEvidence(bytes,cfg);bytes.fill(0);const r=await pending;
 assert.equal(r.packageSha256,sha);assert.equal(r.profileSha256,cfg.approvedProfileSha256);assert.equal(r.nativeProbeExecuted,true);assert.equal(r.admissionAllowed,false);
 const domains=Object.fromEntries(r.domains.map(d=>[d.domain,d.counts]));
 assert.deepEqual(domains.regionOwnershipOverrides,{'declared-key-canonicalized':2,'explicit-empty':1});
 assert.deepEqual(domains.ownerCodes,{'declared-key-canonicalized':1,'stock-name-unchanged':1,'undeclared-passthrough':1});
 assert.deepEqual(domains['institutions.members'],{'exact-declared':1,unresolved:1});
 assert.deepEqual(domains['institutions.leaders'],{'exact-authored-key':1});assert.deepEqual(domains['game.country'],{'declared-actor':1});
 assert.equal(r.polityReferenceOccurrences,10);
 assert.equal((await inspectNativeResolverEvidence(original,cfg)).evidenceSha256,r.evidenceSha256);
 assert.ok(!JSON.stringify(r).includes('Alpha State'));
});
test('native resolver evidence: unapproved profile and source drift fail closed',async t=>{
 const cfg=await probeFixture(t),bytes=structured();
 await assert.rejects(inspectNativeResolverEvidence(bytes,{...cfg,approvedProfileSha256:'0'.repeat(64)}),{code:'UNAPPROVED_NATIVE_RESOLVER_PROFILE'});
 const p='server/nameKey.js',file=probePath.join(cfg.sourceRoot,p);
 await probeWrite(file,fakeNativeSources[p].replace('String','Number'));
 await assert.rejects(inspectNativeResolverEvidence(bytes,cfg),{code:'NATIVE_SOURCE_HASH_MISMATCH'});
 const bad={...cfg.profile,sources:{...cfg.profile.sources,'../escape.js':cfg.profile.sources[p]}};
 assert.throws(()=>normalizeNativeResolverProfile(bad),{code:'INVALID_NATIVE_RESOLVER_SOURCES'});
});
test('native resolver evidence: closed reviewed module graph and no ambient imports',async t=>{
 const cfg=await probeFixture(t,{'src/runtime/worldLookups.js':"import 'node:fs';export const lookedUp=(_w,_q,f)=>f();"});
 await assert.rejects(inspectNativeResolverEvidence(structured(),cfg),{code:'UNREVIEWED_NATIVE_IMPORT'});
});
test('native resolver evidence: bounded raw projection and native execution failure',async t=>{
 const cfg=await probeFixture(t),b=manifest();b.data.world.polityOverrides={Alpha:{mapRefs:{gadm0:[{}]}}};
 await assert.rejects(inspectNativeResolverEvidence(structured(b),cfg),{code:'INVALID_NATIVE_PROBE_WORLD'});
 b.data.world.polityOverrides={};b.data.world.ownerCodes=Array.from({length:4097},(_,i)=>'id'+i);
 await assert.rejects(inspectNativeResolverEvidence(structured(b),cfg),{code:'NATIVE_PROBE_DISTINCT_LIMIT'});
 const failed=await probeFixture(t,{'src/runtime/worldLookups.js':"throw Error('private data');export const lookedUp=()=>{};"});
 await assert.rejects(inspectNativeResolverEvidence(structured(),failed),{code:'NATIVE_PROBE_EXECUTION_FAILED'});
});

test('native resolver evidence: bounded evaluation deadline, no arbitrary error disclosure',async t=>{
 const cfg=await probeFixture(t,{'src/runtime/worldLookups.js':"for(;;){};export const lookedUp=()=>{};"});
 await assert.rejects(inspectNativeResolverEvidence(structured(),cfg),{code:'NATIVE_PROBE_TIMEOUT'});
});


// CP40 bounded PMTiles v3 directory traversal. Payload bytes deliberately
// arbitrary here; CP40 verifies ranges and metadata, not tile decoding.
import {gzipSync as pmGzip} from 'node:zlib';
import {inspectPmtilesDirectoryStructure,createPmtilesDirectoryInspector,PMTILES_DIRECTORY_LIMITS} from '../validation/pmtilesDirectories.mjs';
import {inspectScenarioPackagePmtilesDirectories} from '../validation/zipEnvelope.mjs';
function pmVar(value){
 let v=BigInt(value),out=[];do{const n=Number(v&127n);v>>=7n;out.push(n|(v?128:0));}while(v);return Buffer.from(out);
}
function pmDir(rows){
 let prev=0;
 return Buffer.concat([pmVar(rows.length),...rows.map(r=>{const delta=r[0]-prev;prev=r[0];return pmVar(delta);}),
  ...rows.map(r=>pmVar(r[1])),...rows.map(r=>pmVar(r[2])),...rows.map(r=>pmVar(r[3]))]);
}
function pmArchive({root=pmDir([[0,1,1,1]]),leaves=[],tiles=Buffer.from([1]),metadata={vector_layers:[{id:'qa',fields:{name:'String'}}]},
 internal=1,tileCompression=1,tileType=1,minZoom=0,maxZoom=0,clustered=1,counts=[1,1,1],encodedRoot=false,encodedLeaves=false}={}){
 const encode=v=>internal===2?pmGzip(v):v;
 const r=encodedRoot?root:encode(root),m=encode(Buffer.from(typeof metadata==='string'?metadata:JSON.stringify(metadata)));
 const leaf=Buffer.concat(leaves.map(v=>encodedLeaves?v:encode(v)));
 const h=Buffer.alloc(127);h.write('PMTiles',0,'ascii');h[7]=3;let at=127;
 for(const [i,section] of [[8,r],[24,m],[40,leaf],[56,tiles]]){h.writeBigUInt64LE(BigInt(at),i);h.writeBigUInt64LE(BigInt(section.length),i+8);at+=section.length;}
 for(const [i,v] of counts.entries())h.writeBigUInt64LE(BigInt(v),72+8*i);
 h.set([clustered,internal,tileCompression,tileType,minZoom,maxZoom],96);
 return Buffer.concat([h,r,m,leaf,tiles]);
}
test('pmtiles directories: root runs, exact deduplicated ranges, sparse zoom and known/unknown counts',()=>{
 const b=pmArchive({root:pmDir([[0,2,2,1],[3,1,1,0],[4,1,2,1]]),tiles:Buffer.from([1,2,3]),minZoom:0,maxZoom:1,counts:[4,3,2],internal:2});
 const r=inspectPmtilesDirectoryStructure(b);
 assert.equal(r.directoryStructureVerified,true);assert.equal(r.addressedTiles,4);assert.equal(r.tileEntries,3);assert.equal(r.tileContents,2);
 assert.equal(r.firstTileId,0);assert.equal(r.lastTileId,4);assert.equal(r.maxDirectoryDepth,1);
 assert.equal(r.archiveSha256,createHash('sha256').update(b).digest('hex'));assert.equal(r.tilePayloadsVerified,false);
 const unknown=pmArchive({counts:[0,0,0]});assert.deepEqual(inspectPmtilesDirectoryStructure(unknown).declaredCountsKnown,{addressedTiles:false,tileEntries:false,tileContents:false});
 const unsupported=pmArchive({internal:3});assert.equal(inspectPmtilesDirectoryStructure(unsupported).status,'unsupported-internal-compression');
});
test('pmtiles directories: compressed root/leaf tree with exact child and tile section coverage',()=>{
 const leaf1=pmGzip(pmDir([[0,1,1,1],[1,1,1,0]])),leaf2=pmGzip(pmDir([[3,2,1,3]]));
 const b=pmArchive({root:pmDir([[0,0,leaf1.length,1],[3,0,leaf2.length,0]]),leaves:[leaf1,leaf2],encodedLeaves:true,
  tiles:Buffer.from([1,2,3]),maxZoom:1,counts:[4,3,3],internal:2});
 const r=inspectPmtilesDirectoryStructure(b);assert.equal(r.leafDirectories,2);assert.equal(r.directories,3);assert.equal(r.directoryEntries,5);
 assert.equal(r.maxDirectoryDepth,2);assert.equal(r.addressedTiles,4);assert.equal(r.tileContents,3);
 const bad=pmArchive({root:pmDir([[0,0,leaf1.length,1],[2,0,leaf2.length,0]]),leaves:[leaf1,leaf2],encodedLeaves:true,tiles:Buffer.from([1,2,3]),maxZoom:1,counts:[4,3,3],internal:2});
 assert.throws(()=>inspectPmtilesDirectoryStructure(bad),{code:'PMTILES_LEAF_START_MISMATCH'});
});
test('pmtiles directories: reject malformed varints, impossible counts, offsets and trailing data',()=>{
 const deny=(root,code)=>assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({root})),{code});
 deny(Buffer.from([128]),'PMTILES_TRUNCATED_VARINT');
 deny(Buffer.from([129,0,0,1,1,1]),'PMTILES_NONCANONICAL_VARINT');
 deny(Buffer.from([2,0,1,1,1]),'INVALID_PMTILES_DIRECTORY_COUNT');
 deny(pmDir([[0,1,0,1]]),'PMTILES_ZERO_ENTRY_LENGTH');
 deny(pmDir([[0,1,1,0]]),'PMTILES_INVALID_FIRST_OFFSET');
 deny(pmDir([[0,1,1,2]]),'PMTILES_ENTRY_RANGE');
 deny(Buffer.concat([pmDir([[0,1,1,1]]),Buffer.from([0])]),'PMTILES_TRAILING_DIRECTORY_BYTES');
 const trailing=pmArchive({root:Buffer.concat([pmGzip(pmDir([[0,1,1,1]])),Buffer.alloc(1)]),internal:2,encodedRoot:true});
 assert.throws(()=>inspectPmtilesDirectoryStructure(trailing),{code:'PMTILES_TRAILING_COMPRESSED_BYTES'});
});
test('pmtiles directories: reject overlapping IDs/ranges, hidden leaf/tile bytes, count and zoom mismatch',()=>{
 const bad=(opt,code)=>assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive(opt)),{code});
 bad({root:pmDir([[0,2,1,1],[1,1,1,0]]),maxZoom:1,tiles:Buffer.from([1,2])},'PMTILES_OVERLAPPING_TILE_IDS');
 bad({root:pmDir([[0,1,2,1],[1,1,1,2]]),maxZoom:1,clustered:0,tiles:Buffer.from([1,2])},'PMTILES_TILE_SECTION_COVERAGE');
 bad({tiles:Buffer.from([1,2])},'PMTILES_TILE_SECTION_COVERAGE');
 bad({leaves:[Buffer.from([1])]},'PMTILES_LEAF_SECTION_COVERAGE');
 bad({counts:[2,1,1]},'PMTILES_HEADER_COUNT_MISMATCH');
 bad({maxZoom:1},'PMTILES_ZOOM_COUNT_MISMATCH');
 bad({root:pmDir([[0,1,1,1],[0,1,1,1]]),maxZoom:1},'PMTILES_UNSORTED_TILE_IDS');
 bad({root:pmDir([[0,1,1,2],[1,1,1,1]]),maxZoom:1,tiles:Buffer.from([1,2])},'PMTILES_CLUSTERED_ORDER');
 const unclustered=inspectPmtilesDirectoryStructure(pmArchive({root:pmDir([[0,1,1,2],[1,1,1,1]]),maxZoom:1,tiles:Buffer.from([1,2]),clustered:0,counts:[2,2,2]}));
 assert.equal(unclustered.directoryStructureVerified,true);
});
test('pmtiles directories: repeated leaf pointers, malformed metadata, internal decoded bounds',()=>{
 const child=pmDir([[0,1,1,1]]);
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({root:pmDir([[0,0,child.length,1],[1,0,child.length,1]]),leaves:[child],maxZoom:1})),{code:'PMTILES_REPEATED_LEAF_RANGE'});
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({metadata:'{"vector_layers":[],"vector_layers":[]}'})),{code:'INVALID_PMTILES_METADATA'});
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({metadata:{vector_layers:[{id:'a',fields:{}},{id:'a',fields:{}}]}})),{code:'INVALID_PMTILES_VECTOR_LAYERS'});
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({internal:2,metadata:{padding:'x'.repeat(PMTILES_DIRECTORY_LIMITS.metadataBytes)}})),{code:'PMTILES_INTERNAL_DECODE_LIMIT'});
 const broken=pmArchive({internal:2,root:Buffer.from([1,2,3]),encodedRoot:true});
 assert.throws(()=>inspectPmtilesDirectoryStructure(broken),{code:'INVALID_PMTILES_INTERNAL_COMPRESSION'});
});
test('pmtiles directories: package opt-in uses same ZIP snapshot, old media profile stays header only',async()=>{
 const b=manifest(),valid=pmArchive({internal:2}),tilePath=liftedBinary(b,'regions');
 inlineBinary(b,'countries',valid,'application/octet-stream');
 inlineBinary(b,'cities',pmArchive({internal:3}),'application/octet-stream');
 const bytes=structured(b,[{name:tilePath,data:valid}]),sha=createHash('sha256').update(bytes).digest('hex'),original=Buffer.from(bytes);
 const pending=inspectScenarioPackagePmtilesDirectories(bytes);bytes.fill(0);const r=await pending,m=r.media;
 assert.equal(r.sha256,sha);assert.equal(m.schema,'erafield-scenario-media-inspection/2');
 assert.equal(m.receipts.filter(x=>x.status==='pmtiles-v3-directories-verified').length,2);
 assert.equal(m.receipts.filter(x=>x.status==='pmtiles-v3-directories-unsupported').length,1);assert.equal(m.unresolved,1);
 assert.equal(m.fullPmtilesVerified,false);assert.equal(m.tilePayloadsVerified,false);assert.equal(m.admissionAllowed,false);
 assert.equal((await inspectScenarioPackageMedia(original)).media.receipts.filter(x=>x.status==='pmtiles-v3-header-only').length,3);
 const malformed=manifest();inlineBinary(malformed,'cities',pmArchive({tiles:Buffer.from([1,2])}),'application/octet-stream');
 await assert.rejects(inspectScenarioPackagePmtilesDirectories(structured(malformed)),{code:'PMTILES_TILE_SECTION_COVERAGE'});
});
test('pmtiles directories: one shared package-level entry budget, not reset per archive',()=>{
 const n=130_000,rows=Array.from({length:n},(_,i)=>[i,1,1,1]);
 const child=pmDir(rows),z=9;
 const leaf=pmGzip(child),b=pmArchive({root:pmDir([[0,0,leaf.length,1]]),leaves:[leaf],encodedLeaves:true,maxZoom:z,counts:[n,n,1],internal:2});
 const inspect=createPmtilesDirectoryInspector();
 assert.equal(inspect(b).directoryEntries,n+1);
 assert.throws(()=>inspect(b),{code:'PMTILES_DIRECTORY_ENTRY_LIMIT'});
});


test('pmtiles directories: native depth limit and maximum safe Hilbert tile IDs',()=>{
 const nested=depth=>{
  const leafPages=Array.from({length:depth-1},(_,i)=>i===depth-2?pmDir([[0,1,1,1]]):pmDir([[0,0,5,(i+1)*5+1]]));
  assert.ok(leafPages.every(v=>v.length===5));return pmArchive({root:pmDir([[0,0,5,1]]),leaves:leafPages});
 };
 const r=inspectPmtilesDirectoryStructure(nested(4));assert.equal(r.maxDirectoryDepth,4);assert.equal(r.leafDirectories,3);
 assert.throws(()=>inspectPmtilesDirectoryStructure(nested(5)),{code:'PMTILES_DIRECTORY_DEPTH_LIMIT'});
 const max=Number((4n**27n-1n)/3n-1n);
 const edge=pmArchive({root:pmDir([[max,1,1,1]]),minZoom:26,maxZoom:26});
 assert.equal(inspectPmtilesDirectoryStructure(edge).lastTileId,max);
 const unsafe=Buffer.concat([pmVar(1),pmVar(2n**53n),pmVar(1),pmVar(1),pmVar(1)]);
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({root:unsafe})),{code:'PMTILES_INTEGER_OVERFLOW'});
 assert.throws(()=>inspectPmtilesDirectoryStructure(pmArchive({root:Buffer.alloc(16258)})),{code:'PMTILES_ROOT_OUTSIDE_PREFIX'});
});
test('pmtiles directories: unclassified archive suffix is explicit partial evidence, not complete coverage',async()=>{
 const b=Buffer.concat([pmArchive(),Buffer.from([0xaa,0xbb])]);
 const receipt=inspectPmtilesDirectoryStructure(b);
 assert.equal(receipt.directoryStructureVerified,true);assert.equal(receipt.declaredSectionsCoverArchive,false);assert.equal(receipt.unclassifiedArchiveBytes,2);
 assert.equal(receipt.status,'directories-verified-with-unclassified-bytes');
 const a=manifest();inlineBinary(a,'cities',b,'application/octet-stream');
 const m=(await inspectScenarioPackagePmtilesDirectories(structured(a))).media;
 assert.equal(m.receipts[0].status,'pmtiles-v3-directories-partial');assert.equal(m.unresolved,1);assert.equal(m.admissionAllowed,false);
});


// CP41 compression is separate from semantic tile format validation.
import {inspectPmtilesTileCompression,createPmtilesTileCompressionInspector} from '../validation/pmtilesDirectories.mjs';
import {PMTILES_TILE_COMPRESSION_LIMITS} from '../validation/pmtilesTileCompression.mjs';
import {inspectScenarioPackagePmtilesTileCompression} from '../validation/zipEnvelope.mjs';
test('pmtiles tile compression: every distinct range decoded once, deterministic length-framed digest',()=>{
 const first=pmGzip(Buffer.from('not yet validated as MVT')),second=pmGzip(Buffer.alloc(0));
 const b=pmArchive({root:pmDir([[0,2,first.length,1],[3,1,second.length,0],[4,1,first.length,1]]),
 tiles:Buffer.concat([first,second]),tileCompression:2,maxZoom:1,counts:[4,3,2]});
 const result=inspectPmtilesTileCompression(b),r=result.payloadCompression;
 assert.equal(r.allStoredPayloadsDecoded,true);assert.equal(r.storedRanges,2);assert.equal(r.decodedRanges,2);
 assert.equal(r.decodedBytes,24);assert.equal(r.emptyDecodedRanges,1);assert.equal(r.maxDecodedRangeBytes,24);
 const h=createHash('sha256').update('erafield-pmtiles-decoded-ranges/1\0');
 for(const [offset,stored,raw] of [[0,first,Buffer.from('not yet validated as MVT')],[first.length,second,Buffer.alloc(0)]]){
  const f=Buffer.alloc(24);f.writeBigUInt64LE(BigInt(offset));f.writeBigUInt64LE(BigInt(stored.length),8);f.writeBigUInt64LE(BigInt(raw.length),16);h.update(f).update(raw);
 }
 assert.equal(r.decodedRangesSha256,h.digest('hex'));
 assert.deepEqual(inspectPmtilesTileCompression(b),result);assert.equal(result.tilePayloadsVerified,false);
 assert.equal(inspectPmtilesDirectoryStructure(b).payloadCompression,undefined);
});
test('pmtiles tile compression: raw and multi-member gzip, unsupported codecs never decode',()=>{
 const raw=Buffer.from([1,2,3]),b=pmArchive({root:pmDir([[0,1,raw.length,1]]),tiles:raw});
 assert.equal(inspectPmtilesTileCompression(b).payloadCompression.decodedBytes,3);
 const multi=Buffer.concat([pmGzip(Buffer.from([1])),pmGzip(Buffer.from([2]))]);
 const c=pmArchive({root:pmDir([[0,1,multi.length,1]]),tiles:multi,tileCompression:2});
 assert.equal(inspectPmtilesTileCompression(c).payloadCompression.decodedBytes,2);
 for(const tileCompression of [0,3,4]){
  const r=inspectPmtilesTileCompression(pmArchive({tileCompression})).payloadCompression;
  assert.equal(r.status,'unsupported-tile-compression');assert.equal(r.allStoredPayloadsDecoded,false);assert.equal(r.decodedRanges,0);
 }
 const noDirectory=inspectPmtilesTileCompression(pmArchive({internal:3}));
 assert.equal(noDirectory.directoryStructureVerified,false);assert.equal(noDirectory.payloadCompression,undefined);
});
test('pmtiles tile compression: reject bad gzip CRC, truncation, hidden bytes and expansion',()=>{
 const good=pmGzip(Buffer.from('abc')),bad=Buffer.from(good);bad[bad.length-8]^=1;
 const pack=tiles=>pmArchive({root:pmDir([[0,1,tiles.length,1]]),tiles,tileCompression:2});
 for(const b of [bad,good.subarray(0,good.length-1),Buffer.from([1,2,3])]){
  assert.throws(()=>inspectPmtilesTileCompression(pack(b)),{code:'INVALID_PMTILES_TILE_COMPRESSION'});
 }
 assert.throws(()=>inspectPmtilesTileCompression(pack(Buffer.concat([good,Buffer.alloc(1)]))),{code:'PMTILES_TILE_TRAILING_COMPRESSED_BYTES'});
 const bomb=pmGzip(Buffer.alloc(PMTILES_TILE_COMPRESSION_LIMITS.oneDecodedTileBytes+1,7));
 assert.throws(()=>inspectPmtilesTileCompression(pack(bomb)),{code:'PMTILES_TILE_DECODE_LIMIT'});
});
test('pmtiles tile compression: aggregate bytes and range budget across archives, no relaxation',()=>{
 const bytes=Buffer.from([1,2,3]),b=pmArchive({root:pmDir([[0,1,3,1]]),tiles:bytes});
 const inspect=createPmtilesTileCompressionInspector({maxDecodedBytes:5,maxStoredRanges:3});
 assert.equal(inspect(b).payloadCompression.decodedBytes,3);
 assert.throws(()=>inspect(b),{code:'PMTILES_TILE_DECODE_LIMIT'});
 const rangeLimited=createPmtilesTileCompressionInspector({maxStoredRanges:1});
 rangeLimited(b);assert.throws(()=>rangeLimited(b),{code:'PMTILES_TILE_RANGE_BUDGET'});
 assert.throws(()=>createPmtilesTileCompressionInspector({maxDecodedBytes:PMTILES_TILE_COMPRESSION_LIMITS.aggregateDecodedTileBytes+1}),{code:'INVALID_PMTILES_TILE_COMPRESSION_LIMITS'});
 const empty=pmGzip(Buffer.alloc(0)),a=pmArchive({root:pmDir([[0,1,empty.length,1]]),tiles:empty,tileCompression:2});
 const exact=createPmtilesTileCompressionInspector({maxDecodedBytes:3});exact(b);assert.equal(exact(a).payloadCompression.emptyDecodedRanges,1);
});
test('pmtiles tile compression: package opt-in immutable lifted/inline bytes, explicit partial and old profiles',async()=>{
 const b=manifest(),valid=pmArchive({tileCompression:1}),file=liftedBinary(b,'regions');
 inlineBinary(b,'countries',Buffer.concat([valid,Buffer.from([0xaa])]),'application/octet-stream');
 inlineBinary(b,'cities',pmArchive({tileCompression:4}),'application/octet-stream');
 const bytes=structured(b,[{name:file,data:valid}]),sha=createHash('sha256').update(bytes).digest('hex'),saved=Buffer.from(bytes);
 const pending=inspectScenarioPackagePmtilesTileCompression(bytes);bytes.fill(0);const r=await pending,m=r.media;
 assert.equal(r.sha256,sha);assert.equal(m.schema,'erafield-scenario-media-inspection/3');
 assert.equal(m.receipts.find(x=>x.slot==='regions').status,'pmtiles-v3-stored-ranges-decoded');
 assert.equal(m.receipts.find(x=>x.slot==='countries').status,'pmtiles-v3-directories-partial');
 assert.equal(m.receipts.find(x=>x.slot==='cities').status,'pmtiles-v3-tile-compression-unsupported');assert.equal(m.unresolved,2);
 assert.equal(m.allEmbeddedTileRangesDecoded,false);assert.equal(m.tilePayloadsVerified,false);assert.equal(m.admissionAllowed,false);
 const old=(await inspectScenarioPackagePmtilesDirectories(saved)).media;
 assert.equal(old.schema,'erafield-scenario-media-inspection/2');assert.equal(old.receipts[0].directories.payloadCompression,undefined);
 const only=manifest();inlineBinary(only,'regions',valid,'application/octet-stream');assert.equal((await inspectScenarioPackagePmtilesTileCompression(structured(only))).media.allEmbeddedTileRangesDecoded,true);
 const none=await inspectScenarioPackagePmtilesTileCompression(structured());assert.equal(none.media.allEmbeddedTileRangesDecoded,false);
});


// CP42 deliberately narrow MVT v2 wire/schema/command subset, plus static PNG.
import {inspectMvtTile,createMvtTileInspector} from '../validation/mvtTile.mjs';
import {inspectPmtilesTileContent} from '../validation/pmtilesDirectories.mjs';
import {inspectScenarioPackagePmtilesTileContent} from '../validation/zipEnvelope.mjs';
const mvtField=(id,wire,body)=>Buffer.concat([pmVar(id*8+wire),...(wire===2?[pmVar(body.length)]:[]),body]);
const mvtNum=(id,v)=>mvtField(id,0,pmVar(v));
const mvtText=(id,v)=>mvtField(id,2,Buffer.from(v));
const mvtPack=(id,values)=>mvtField(id,2,Buffer.concat(values.map(pmVar)));
const mvtFeature=({type=1,geom=[9,2,4],tags=[0,0],id=1,extra=[]}={})=>Buffer.concat([mvtNum(1,id),...(tags===null?[]:[mvtPack(2,tags)]),...(type===null?[]:[mvtNum(3,type)]),...(geom===null?[]:[mvtPack(4,geom)]),...extra]);
const mvtLayer=({name='qa',version=2,extent=4096,features=[mvtFeature()],keys=['name'],values=[mvtText(1,'Example')],extra=[]}={})=>Buffer.concat([
 mvtText(1,name),...features.map(f=>mvtField(2,2,f)),...keys.map(k=>mvtText(3,k)),...values.map(v=>mvtField(4,2,v)),...(extent===null?[]:[mvtNum(5,extent)]),...(version===null?[]:[mvtNum(15,version)]),...extra]);
const mvtTile=(...layers)=>Buffer.concat(layers.map(l=>mvtField(3,2,l)));
const mvtArchive=(raw,opt={})=>{const stored=opt.tileCompression===2?pmGzip(raw):raw;return pmArchive({root:pmDir([[0,1,stored.length,1]]),tiles:stored,...opt});};
test('mvt content: wire, dictionary, point/line/polygon command counts and empty tile',()=>{
 const tile=mvtTile(mvtLayer({extent:null,features:[
  mvtFeature({type:1,geom:[17,2,4,0,0]}),
  mvtFeature({type:2,geom:[9,0,0,10,2,0]}),
  mvtFeature({type:3,geom:[9,0,0,18,4,0,0,4,15]})
 ]}));
 const r=inspectMvtTile(tile);
 assert.deepEqual(r.layerNames,['qa']);assert.equal(r.layers,1);assert.equal(r.features,3);assert.equal(r.positions,7);
 assert.deepEqual(r.geometryTypes,{1:1,2:1,3:1});assert.equal(r.geometryParts,4);assert.equal(r.tagPairs,3);assert.equal(r.defaultedExtents,1);
 assert.equal(inspectMvtTile(Buffer.alloc(0)).layers,0);
 const a=inspectPmtilesTileContent(mvtArchive(tile,{tileCompression:2}));
 assert.equal(a.payloadCompression.allStoredPayloadsDecoded,true);assert.equal(a.payloadCompression.formatEvidence.allStoredRangesChecked,true);
 assert.equal(a.payloadCompression.formatEvidence.positions,7);assert.equal(a.tilePayloadsVerified,false);
});
test('mvt content: strict field ranges and varints, required fields and singular ambiguity',()=>{
 const bad=(raw,code)=>assert.throws(()=>inspectMvtTile(raw),{code});
 bad(Buffer.from([26,127]),'MVT_FIELD_RANGE');
 bad(Buffer.from([154,0,0]),'MVT_NONCANONICAL_VARINT');
 bad(Buffer.from([255,255,255,255,31]),'MVT_UINT32_OVERFLOW');
 bad(mvtTile(mvtLayer({version:null})),'MVT_MISSING_LAYER_FIELDS');
 bad(mvtTile(mvtLayer({features:[mvtFeature({geom:null})]})),'MVT_MISSING_FEATURE_FIELDS');
 bad(mvtTile(mvtLayer({extra:[mvtNum(5,4096)]})),'MVT_DUPLICATE_SINGULAR_FIELD');
 bad(mvtTile(mvtLayer(),mvtLayer()),'MVT_DUPLICATE_LAYER_NAME');
 bad(mvtTile(mvtLayer({keys:['name','name']})),'MVT_DUPLICATE_DICTIONARY_KEY');
 bad(mvtTile(mvtLayer({name:Buffer.from([0xff])})),'MVT_INVALID_UTF8');
});
test('mvt content: attribute index bounds, odd and duplicate pairs, invalid value union',()=>{
 const f=(tags)=>mvtTile(mvtLayer({features:[mvtFeature({tags})]}));
 assert.throws(()=>inspectMvtTile(f([1,0])),{code:'MVT_TAG_INDEX_RANGE'});
 assert.throws(()=>inspectMvtTile(f([0,1])),{code:'MVT_TAG_INDEX_RANGE'});
 assert.throws(()=>inspectMvtTile(f([0])),{code:'MVT_ODD_TAG_COUNT'});
 assert.throws(()=>inspectMvtTile(f([0,0,0,0])),{code:'MVT_DUPLICATE_FEATURE_KEY'});
 assert.throws(()=>inspectMvtTile(mvtTile(mvtLayer({values:[Buffer.concat([mvtText(1,'a'),mvtNum(7,1)])]}))),{code:'MVT_MULTIPLE_VALUE_FIELDS'});
 assert.throws(()=>inspectMvtTile(mvtTile(mvtLayer({values:[mvtNum(7,2)]}))),{code:'MVT_INVALID_BOOLEAN'});
});
test('mvt content: command count, wrong type, close path and zero line delta rejected',()=>{
 const bad=(type,geom,code)=>assert.throws(()=>inspectMvtTile(mvtTile(mvtLayer({features:[mvtFeature({type,geom})]}))),{code});
 bad(1,[1],'MVT_GEOMETRY_COMMAND');bad(1,[17,0,0],'MVT_GEOMETRY_PARAMETER_COUNT');
 bad(1,[9,0,0,10,2,0],'MVT_GEOMETRY_COMMAND');
 bad(2,[9,0,0,10,0,0],'MVT_ZERO_LENGTH_SEGMENT');
 bad(3,[9,0,0,10,2,0,15],'MVT_GEOMETRY_COMMAND');
 bad(3,[9,0,0,18,2,0,0,2,23],'MVT_GEOMETRY_COMMAND');
 bad(1,[9,0xffffffff,0],'MVT_GEOMETRY_DELTA_RANGE');
});
test('mvt content: explicit unsupported profile and metadata/precision gaps remain partial',()=>{
 for(const layer of [mvtLayer({version:1}),mvtLayer({extra:[mvtNum(16,1)]}),mvtLayer({features:[mvtFeature({type:0})]})]){
  const r=inspectPmtilesTileContent(mvtArchive(mvtTile(layer))).payloadCompression.formatEvidence;
  assert.equal(r.unsupportedRanges,1);assert.equal(r.allStoredRangesChecked,false);assert.equal(r.checkedRanges,0);
 }
 const unlisted=inspectPmtilesTileContent(mvtArchive(mvtTile(mvtLayer({name:'other'})))).payloadCompression.formatEvidence;
 assert.equal(unlisted.undeclaredLayerOccurrences,1);assert.equal(unlisted.allStoredRangesChecked,false);
 const unsafe=inspectPmtilesTileContent(mvtArchive(mvtTile(mvtLayer({features:[mvtFeature({id:2n**53n})],values:[mvtNum(5,2n**53n)]})))).payloadCompression.formatEvidence;
 assert.equal(unsafe.unsafeFeatureIds,1);assert.equal(unsafe.unsafeIntegerValues,1);assert.equal(unsafe.allStoredRangesChecked,false);
});
test('mvt content: shared wire/position/feature limits across tiles and no over-budget configuration',()=>{
 const raw=mvtTile(mvtLayer());
 const byPosition=createMvtTileInspector({maxPositions:1});byPosition(raw);assert.throws(()=>byPosition(raw),{code:'MVT_POSITION_LIMIT'});
 const byFeature=createMvtTileInspector({maxFeatures:1});byFeature(raw);assert.throws(()=>byFeature(raw),{code:'MVT_FEATURE_LIMIT'});
 const byWire=createMvtTileInspector({maxWireValues:inspectMvtTile(raw).wireValues});byWire(raw);assert.throws(()=>byWire(raw),{code:'MVT_WIRE_VALUE_LIMIT'});
 assert.throws(()=>createMvtTileInspector({maxWireValues:64_000_001}),{code:'INVALID_MVT_LIMITS'});
});
test('pmtiles tile content: static PNG subset and unsupported raster types, malformed bytes fail',()=>{
 const png=fixturePng(),a=inspectPmtilesTileContent(mvtArchive(png,{tileType:2,metadata:{}}));
 assert.equal(a.payloadCompression.formatEvidence.profile,'static-png-subset');assert.equal(a.payloadCompression.formatEvidence.checkedRanges,1);
 assert.equal(a.payloadCompression.formatEvidence.chargedPngPixels,2);
 const corrupt=Buffer.from(png);corrupt[29]^=1;assert.throws(()=>inspectPmtilesTileContent(mvtArchive(corrupt,{tileType:2,metadata:{}})),{code:'FLAG_PNG_CRC'});
 const r=inspectPmtilesTileContent(mvtArchive(Buffer.from([1]),{tileType:3,metadata:{}}));
 assert.equal(r.payloadCompression.formatEvidence.unsupportedRanges,1);assert.equal(r.payloadCompression.formatEvidence.allStoredRangesChecked,false);
});
test('pmtiles tile content: same immutable ZIP, prior compression profile and nonvacuous completeness',async()=>{
 const b=manifest(),raw=mvtTile(mvtLayer()),good=mvtArchive(raw,{tileCompression:2}),tilePath=liftedBinary(b,'regions');
 inlineBinary(b,'cities',good,'application/octet-stream');inlineBinary(b,'countries',mvtArchive(raw,{tileType:3,metadata:{}}),'application/octet-stream');
 const bytes=structured(b,[{name:tilePath,data:good}]),saved=Buffer.from(bytes),hash=createHash('sha256').update(bytes).digest('hex');
 const pending=inspectScenarioPackagePmtilesTileContent(bytes);bytes.fill(0);const r=await pending,m=r.media;
 assert.equal(r.sha256,hash);assert.equal(m.schema,'erafield-scenario-media-inspection/4');
 assert.equal(m.receipts.filter(x=>x.status==='pmtiles-v3-supported-content-checked').length,2);
 assert.equal(m.receipts.find(x=>x.slot==='countries').status,'pmtiles-v3-content-partial');
 assert.equal(m.allEmbeddedTileContentChecked,false);assert.equal(m.unresolved,1);assert.equal(m.tilePayloadsVerified,false);assert.equal(m.admissionAllowed,false);
 const old=(await inspectScenarioPackagePmtilesTileCompression(saved)).media;
 assert.equal(old.schema,'erafield-scenario-media-inspection/3');assert.equal(old.receipts[0].directories.payloadCompression.formatEvidence,undefined);
 const only=manifest();inlineBinary(only,'regions',good,'application/octet-stream');
 const complete=(await inspectScenarioPackagePmtilesTileContent(structured(only))).media;assert.equal(complete.allEmbeddedTileContentChecked,true);assert.equal(complete.allEmbeddedTileRangesDecoded,true);
 assert.equal((await inspectScenarioPackagePmtilesTileContent(structured())).media.allEmbeddedTileContentChecked,false);
});


// CP43 exact native slot/root and separate canonical-vs-worker region IDs.
import {inspectRegionCatalogIdentity} from '../validation/nativeMapIdentity.mjs';
import {inspectPmtilesNativeMap} from '../validation/pmtilesDirectories.mjs';
import {inspectScenarioPackageNativeMaps} from '../validation/zipEnvelope.mjs';
const nativeMapRaw=(name,ids,{type=name==='cities'?1:3,key='GID_1'}={})=>mvtTile(mvtLayer({name,keys:[key],values:ids.map(id=>typeof id==='number'?mvtNum(5,id):mvtText(1,id)),features:ids.map((_,i)=>mvtFeature({type,geom:type===1?[9,0,0]:[9,0,0,18,4,0,0,4,15],tags:[0,i]}))}));
const nativeMapArchive=(slot,raw,opt={})=>mvtArchive(raw,{metadata:{vector_layers:[{id:slot,fields:{}}]},...opt});
const mapFeature=(p,id)=>({type:'Feature',properties:p,geometry:polygon(),...(id===undefined?{}:{id})});
test('native map profile: exact slot, root via directory (not physical offset), deterministic ID sets',()=>{
 const root=nativeMapRaw('regions',['A','B']),other=nativeMapRaw('regions',['B','C']);
 const b=pmArchive({root:pmDir([[0,1,root.length,other.length+1],[1,1,other.length,1],[2,1,root.length,other.length+1]]),tiles:Buffer.concat([other,root]),metadata:{vector_layers:[{id:'regions',fields:{}}]},maxZoom:1,clustered:0,counts:[3,3,2]});
 const a=inspectPmtilesNativeMap(b,'regions',refGeo(mapFeature({id:'A'}),mapFeature({id:'B'}),mapFeature({id:'reg_authored'})));
 const r=a.payloadCompression.formatEvidence.nativeMap;
 assert.equal(r.slotProfileChecked,true);assert.equal(r.rootDistinctIds,2);assert.equal(r.distinctIdsAcrossCheckedRanges,3);assert.equal(r.idsOutsideRoot,1);
 assert.equal(r.expectedLayerRanges,2);assert.equal(r.rootFeatures,2);assert.equal(r.regionCatalog.stockRecords,2);assert.equal(r.regionCatalog.authoredRecords,1);
 assert.equal(r.regionCatalog.strictStockIdentityMatched,true);assert.equal(r.regionCatalog.exactCanonicalSetMatched,false);assert.equal(r.actualHandoffVerified,false);
 assert.equal(inspectPmtilesTileContent(b).payloadCompression.formatEvidence.nativeMap,undefined);
 assert.equal(r.rootIdSetSha256,createHash('sha256').update('erafield-map-id-set/1\0').update(JSON.stringify(['A','B'])).digest('hex'));
});
test('native map profile: wrong layer, wrong geometry, absent z0 and unsupported type remain partial',()=>{
 const r=b=>inspectPmtilesNativeMap(b,'regions').payloadCompression.formatEvidence.nativeMap;
 const wrong=nativeMapArchive('other',nativeMapRaw('other',['A']));
 assert.equal(r(wrong).expectedLayerDeclared,false);assert.equal(r(wrong).slotProfileChecked,false);
 const point=nativeMapArchive('regions',nativeMapRaw('regions',['A'],{type:1}));assert.equal(r(point).unexpectedGeometry,1);assert.equal(r(point).slotProfileChecked,false);
 const raw=nativeMapRaw('regions',['A']);
 const noRoot=pmArchive({root:pmDir([[1,1,raw.length,1]]),tiles:raw,metadata:{vector_layers:[{id:'regions',fields:{}}]},minZoom:1,maxZoom:1});
 assert.equal(r(noRoot).rootAddressed,false);assert.equal(r(noRoot).slotProfileChecked,false);
 const unsupported=mvtArchive(Buffer.from([1]),{tileType:3,metadata:{}});
 assert.equal(r(unsupported).slotProfileChecked,false);
 assert.throws(()=>inspectPmtilesNativeMap(noRoot,'__proto__'),{code:'INVALID_NATIVE_MAP_SLOT'});
});
test('native map profile: native region fallback and zero numeric fid preserved, invalid token not normalized',()=>{
 const raw=nativeMapRaw('regions',[0,0,17,' A '],{key:'fid'});
 const r=inspectPmtilesNativeMap(nativeMapArchive('regions',raw),'regions').payloadCompression.formatEvidence.nativeMap;
 assert.equal(r.rootDistinctIds,2);assert.equal(r.rootDuplicateIds,1);assert.equal(r.rootInvalidIds,1);assert.equal(r.slotProfileChecked,false);
 assert.equal(r.regionCatalog.status,'root-identity-incomplete');
 const fallback=nativeMapRaw('regions',['A'],{key:'gid_1'});
 assert.equal(inspectPmtilesNativeMap(nativeMapArchive('regions',fallback),'regions').payloadCompression.formatEvidence.nativeMap.rootDistinctIds,1);
 const first=nativeMapRaw('regions',['A'],{key:'id'});
 assert.equal(inspectPmtilesNativeMap(nativeMapArchive('regions',first),'regions').payloadCompression.formatEvidence.nativeMap.rootMissingIds,1);
});
test('native map catalog: canonical ID precedence differs from worker; no vacuous or ambiguous handoff',()=>{
 const ids=new Set(['A','B','17']);
 const r=inspectRegionCatalogIdentity(refGeo(mapFeature({id:'A'}),mapFeature({gid_1:'B'}),mapFeature({id:'',GID_1:'B'}),mapFeature({id:'A',GID_1:'B'}),mapFeature({id:17}),mapFeature({id:'C',edited:true})),ids);
 assert.equal(r.invalidWorker,2);assert.equal(r.invalidCanonical,1);assert.equal(r.canonicalWorkerMismatch,1);assert.equal(r.duplicateCanonical,1);assert.equal(r.duplicateWorker,1);assert.equal(r.conflictingCanonicalFields,1);
 assert.equal(r.nativeWorkerSubsetMatched,true);assert.equal(r.strictStockIdentityMatched,false);assert.equal(r.exactCanonicalSetMatched,false);
 const only=inspectRegionCatalogIdentity(refGeo(mapFeature({id:'reg_new'}),mapFeature({id:'C',geometrySource:'AUTHORED'})),ids);
 assert.equal(only.status,'authored-only');assert.equal(only.nativeWorkerSubsetMatched,false);
 const missing=inspectRegionCatalogIdentity(refGeo(mapFeature({id:'C'})),ids);assert.equal(missing.stockMissingFromRoot,1);assert.equal(missing.strictStockIdentityMatched,false);
 assert.equal(inspectRegionCatalogIdentity(null,ids).status,'geometry-not-inspected');
});
test('native map profile: unsupported late MVT data never commits partial projected features',()=>{
 const raw=Buffer.concat([nativeMapRaw('regions',['A']),mvtNum(4,1)]);
 const r=inspectPmtilesNativeMap(nativeMapArchive('regions',raw),'regions').payloadCompression.formatEvidence.nativeMap;
 assert.equal(r.rootAddressed,true);assert.equal(r.rootContentChecked,false);assert.equal(r.rootDistinctIds,0);assert.equal(r.slotProfileChecked,false);
});
test('native map profile: exact same immutable package geometry, no default inference, prior profile unchanged',async()=>{
 const b=manifest(),raw=nativeMapRaw('regions',['A']),archive=nativeMapArchive('regions',raw,{tileCompression:2}),tilePath=liftedBinary(b,'regions');
 embedded(b,'regionsGeojson',refGeo(mapFeature({id:'A'}),mapFeature({id:'reg_new'})));b.data.world.customRegions=true;
 const bytes=structured(b,[{name:tilePath,data:archive}]),saved=Buffer.from(bytes),sha=createHash('sha256').update(bytes).digest('hex');
 const pending=inspectScenarioPackageNativeMaps(bytes);bytes.fill(0);const r=await pending,m=r.media;
 assert.equal(r.sha256,sha);assert.equal(m.schema,'erafield-scenario-media-inspection/5');assert.equal(m.allEmbeddedNativeMapSlotsChecked,true);
 assert.equal(m.receipts[0].status,'pmtiles-v3-native-slot-profile-checked');assert.equal(m.receipts[0].directories.payloadCompression.formatEvidence.nativeMap.regionCatalog.strictStockIdentityMatched,true);
 assert.equal(m.fullPmtilesVerified,false);assert.equal(m.admissionAllowed,false);
 const old=(await inspectScenarioPackagePmtilesTileContent(saved)).media;assert.equal(old.schema,'erafield-scenario-media-inspection/4');assert.equal(old.receipts[0].directories.payloadCompression.formatEvidence.nativeMap,undefined);
 const only=manifest();inlineBinary(only,'regions',archive,'application/octet-stream');const m2=(await inspectScenarioPackageNativeMaps(structured(only))).media;
 assert.equal(m2.receipts[0].directories.payloadCompression.formatEvidence.nativeMap.regionCatalog.status,'geometry-not-inspected');
 assert.equal((await inspectScenarioPackageNativeMaps(structured())).media.allEmbeddedNativeMapSlotsChecked,false);
});

test('native map profile: full archive IDs may match while native z0 handoff remains incompatible',()=>{
 const root=nativeMapRaw('regions',['A']),higher=nativeMapRaw('regions',['A','B']);
 const b=pmArchive({root:pmDir([[0,1,root.length,1],[1,1,higher.length,0]]),tiles:Buffer.concat([root,higher]),metadata:{vector_layers:[{id:'regions',fields:{}}]},maxZoom:1,counts:[2,2,2]});
 const geo=refGeo(mapFeature({id:'A'}),mapFeature({id:'B'}));
 const r=inspectPmtilesNativeMap(b,'regions',geo).payloadCompression.formatEvidence.nativeMap;
 assert.equal(r.slotProfileChecked,true);assert.equal(r.idsOutsideRoot,1);
 assert.equal(r.regionCatalog.stockMissingFromRoot,1);assert.equal(r.regionCatalog.nativeWorkerSubsetMatched,false);
 assert.equal(r.regionCatalog.strictStockIdentityMatched,false);assert.equal(r.regionCatalog.allRangeComparison.exactCanonicalSetMatched,true);
 assert.equal(r.regionCatalog.allRangeComparison.stockMissingFromAllRanges,0);assert.equal(r.actualHandoffVerified,false);
 const partial=Buffer.concat([higher,mvtNum(4,1)]);
 const a=pmArchive({root:pmDir([[0,1,root.length,1],[1,1,partial.length,0]]),tiles:Buffer.concat([root,partial]),metadata:{vector_layers:[{id:'regions',fields:{}}]},maxZoom:1,counts:[2,2,2]});
 const r2=inspectPmtilesNativeMap(a,'regions',geo).payloadCompression.formatEvidence.nativeMap;
 assert.equal(r2.slotProfileChecked,false);assert.equal(r2.regionCatalog.allRangeComparison,undefined);
});

// CP44: fresh content diagnostics, separate from CP34 byte-only binding.
import {createLocalDependencyContentVerifier,createLocalDependencyVerifier} from '../contracts/localDependencyBytes.mjs';
import {inspectRuntimeMapDependencyEvidence} from '../contracts/runtimeMapDependencyEvidence.mjs';
test('local map content: exact bytes, role-scoped cache and unchanged legacy receipt',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-local-map-'));
 try{
  const bytes=nativeMapArchive('regions',nativeMapRaw('regions',['A']));
  const sha=createHash('sha256').update(bytes).digest('hex'),p=path.join(root,'map.pmtiles');
  await writeFile(p,bytes);
  const a={kind:'pmtiles',sha256:sha,bytes:bytes.length},paths=new Map([[sha,p]]);
  const v=createLocalDependencyContentVerifier(paths);
  const [r,repeat]=await Promise.all([v(a,'regions'),v(a,'regions')]);
  assert.strictEqual(r,repeat);assert.equal(r.status,'byte-match');assert.equal(r.mapContent.checked,true);
  assert.equal(r.mapContent.evidence.archiveSha256,sha);
  assert.equal(r.mapContent.evidence.payloadCompression.formatEvidence.nativeMap.regionCatalog.status,'geometry-not-inspected');
  const wrong=await v(a,'countries');assert.equal(wrong.mapContent.checked,false);assert.equal(wrong.mapContent.status,'partial');
  const generic=await v({...a,kind:'tiled-map'});assert.equal(generic.mapContent.checked,true);assert.equal(generic.mapContent.evidence.payloadCompression.formatEvidence.nativeMap,undefined);
  await assert.rejects(v(a,'__proto__'),/INVALID_LOCAL_MAP_ROLE/);
  const legacy=await createLocalDependencyVerifier(paths)(a);
  assert.deepEqual(legacy,{...a,status:'byte-match',formatCheck:'pmtiles-v3-header-only'});
  const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(p,changed);
  const stale=await createLocalDependencyContentVerifier(paths)(a,'regions');
  assert.equal(stale.status,'hash-mismatch');assert.equal(stale.mapContent,undefined);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('local map content: exact hash does not excuse malformed payload or exhausted capture budget',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-local-map-bounds-'));
 try{
  const good=nativeMapArchive('regions',nativeMapRaw('regions',['A'])),bad=nativeMapArchive('regions',Buffer.from([0]));
  const paths=new Map(),assets=[];
  for(const [i,b] of [good,bad].entries()){
   const sha256=createHash('sha256').update(b).digest('hex'),p=path.join(root,String(i));
   await writeFile(p,b);paths.set(sha256,p);assets.push({kind:'pmtiles',sha256,bytes:b.length});
  }
  const rejected=await createLocalDependencyContentVerifier(paths)(assets[1],'regions');
  assert.equal(rejected.status,'byte-match');assert.equal(rejected.mapContent.status,'rejected');assert.equal(rejected.mapContent.checked,false);
  const v=createLocalDependencyContentVerifier(paths,{maxMapCaptureBytes:good.length});
  assert.equal((await v(assets[0],'regions')).mapContent.checked,true);
  const bounded=await v(assets[0],'countries');assert.equal(bounded.status,'byte-match');assert.equal(bounded.mapContent.status,'capture-budget-exceeded');assert.equal(bounded.mapContent.checked,false);
  assert.throws(()=>createLocalDependencyContentVerifier(paths,{maxMapCaptureBytes:96_000_001}),/INVALID_LOCAL_DEPENDENCY_CONFIG/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('runtime map dependency evidence: combined snapshot, local roles, exact registry and revocation',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-runtime-map-'));
 const {db}=await createInspectionDatabase(),q=(s,p=[])=>db.query(s,p);
 const hash=b=>createHash('sha256').update(b).digest('hex'),h='c'.repeat(64),paths=new Map();
 const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8'));
 try{
  for(const [slot,rule] of Object.entries(profile.slots))if(rule.kind!=='absent-override'){
   const bytes=rule.kind==='pmtiles'?nativeMapArchive(slot,nativeMapRaw(slot,['A'],{key:slot==='countries'?'GID_0':'GID_1'})):rule.kind==='palette-json'?Buffer.from('{"QA":[1,2,3]}'):Buffer.from(JSON.stringify(fc(polygon())));
   const p=path.join(root,slot);await writeFile(p,bytes);rule.sha256=hash(bytes);rule.bytes=bytes.length;paths.set(rule.sha256,p);
  }
  const tiledBytes=mvtArchive(mvtTile(mvtLayer())),tiledHash=hash(tiledBytes),tiledPath=path.join(root,'tiled');
  await writeFile(tiledPath,tiledBytes);paths.set(tiledHash,tiledPath);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',$2,$3,$3,$3)",[tiledHash,tiledBytes.length,h]);
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-content',1,$1)",[tiledHash]);
  const b=manifest();b.data.world.background={kind:'vector',tiled:{id:'qa-content',version:1}};embedded(b,'backgroundData',{geojson:fc(polygon())});
  b.data.world.ownBasemaps=[{id:'one',kind:'tiled',tiled:{hash:tiledHash}}];
  inlineBinary(b,'cities',nativeMapArchive('cities',nativeMapRaw('cities',['A'])),'application/octet-stream');
  const bytes=structured(b),saved=Buffer.from(bytes),pending=inspectRuntimeMapDependencyEvidence(bytes,db,profile,paths);bytes.fill(0);
  const r=await pending;assert.equal(r.packageSha256,hash(saved));assert.equal(r.embeddedMaps.length,1);
  assert.equal(r.embeddedMaps[0].slot,'cities');assert.equal(r.allDeclaredMapContentChecked,true);assert.equal(r.declaredReferencesByteChecked,true);
  assert.equal(r.admissionAllowed,false);assert.equal(r.regionGeometryContentVerified,false);assert.equal(r.rightsVerified,false);
  assert.strictEqual(r.tiled[0].asset,r.tiled[1].asset);
  const {evidenceSha256,...body}=r;assert.equal(evidenceSha256,hash(Buffer.from(JSON.stringify(body))));
  assert.deepEqual(await inspectRuntimeMapDependencyEvidence(saved,db,profile,paths),r);
  const old=await inspectRuntimeDependencyPlan(saved,db,profile,paths);
  assert.equal(old.declaredReferencesByteChecked,true);assert.equal(old.tiled[0].asset.mapContent,undefined);assert.equal(old.schema,'erafield-runtime-dependency-plan/1');
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA revocation',$2)",[tiledHash,h]);
  const revoked=await inspectRuntimeMapDependencyEvidence(saved,db,profile,paths);
  assert.equal(revoked.allDeclaredMapContentChecked,false);assert.equal(revoked.declaredReferencesByteChecked,false);assert.equal(revoked.tiled[0].status,'unresolved');assert.notEqual(revoked.evidenceSha256,r.evidenceSha256);
 }finally{await db.close();await rm(root,{recursive:true,force:true});}
});

// CP45 compares the selected geometry and tile sources, not a detached receipt.
import {inspectRuntimeRegionDependencyEvidence} from '../contracts/runtimeMapDependencyEvidence.mjs';
import {createLocalDependencyRegionVerifier,getLocalRegionCatalogProjection} from '../contracts/localDependencyBytes.mjs';
import {compareVerifiedRegionIdentity,projectRegionCatalogIdentity} from '../validation/nativeMapIdentity.mjs';
test('runtime region identity: all four embedded/default source combinations, exact root and union independently',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-runtime-region-'));
 const {db}=await createInspectionDatabase();
 const hash=b=>createHash('sha256').update(b).digest('hex'),paths=new Map();
 const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8'));
 const geo=refGeo(mapFeature({id:'A'}),mapFeature({id:'B'}));
 const rootTile=nativeMapRaw('regions',['A']),higher=nativeMapRaw('regions',['B']);
 const region=pmArchive({root:pmDir([[0,1,rootTile.length,1],[1,1,higher.length,0]]),tiles:Buffer.concat([rootTile,higher]),metadata:{vector_layers:[{id:'regions',fields:{}}]},maxZoom:1,counts:[2,2,2]});
 try{
  for(const [slot,rule] of Object.entries(profile.slots))if(rule.kind!=='absent-override'){
   const bytes=slot==='regions'?region:slot==='regionsGeojson'?Buffer.from(JSON.stringify(geo)):rule.kind==='pmtiles'?nativeMapArchive(slot,nativeMapRaw(slot,['A'],{key:slot==='countries'?'GID_0':'GID_1'})):Buffer.from('{"QA":[1,2,3]}');
   const p=path.join(root,slot);await writeFile(p,bytes);rule.sha256=hash(bytes);rule.bytes=bytes.length;paths.set(rule.sha256,p);
  }
  for(const tileEmbedded of [false,true])for(const geoEmbedded of [false,true]){
   const b=manifest();if(tileEmbedded)inlineBinary(b,'regions',region,'application/octet-stream');if(geoEmbedded)embedded(b,'regionsGeojson',geo);
   b.data.world.customRegions=geoEmbedded;
   const zip=structured(b),saved=Buffer.from(zip),pending=inspectRuntimeRegionDependencyEvidence(zip,db,profile,paths);zip.fill(0);
   const r=await pending,x=r.regionIdentity,c=x.comparison;
   assert.equal(r.schema,'erafield-runtime-map-dependency-evidence/2');assert.equal(r.packageSha256,hash(saved));
   assert.equal(x.geometrySource,geoEmbedded?'embedded':'default');assert.equal(x.customRegionsRaw,geoEmbedded);
   assert.equal(x.geometrySha256,geoEmbedded?hash(saved):profile.slots.regionsGeojson.sha256);
   assert.equal(x.tileSource,tileEmbedded?'embedded':'runtime-default');assert.equal(x.tileSha256,hash(region));
   assert.equal(x.status,'compared');assert.equal(c.canonicalIds,2);assert.equal(c.stockMissingFromRoot,1);
   assert.equal(c.nativeWorkerSubsetMatched,false);assert.equal(c.allRangeComparison.exactCanonicalSetMatched,true);
   assert.equal(x.actualHandoffVerified,false);assert.equal(r.regionGeometryContentVerified,false);assert.equal(r.admissionAllowed,false);
   assert.equal(r.allDeclaredMapContentChecked,true);
   const {evidenceSha256,...body}=r;assert.equal(evidenceSha256,hash(Buffer.from(JSON.stringify(body))));
   assert.deepEqual(await inspectRuntimeRegionDependencyEvidence(saved,db,profile,paths),r);
   assert.ok(!JSON.stringify(r).includes('"canonical":'));
   assert.equal((await inspectRuntimeMapDependencyEvidence(saved,db,profile,paths)).regionIdentity,undefined);
  }
  // Wrong exact geometry bytes do not fall back to another source.
  const p=paths.get(profile.slots.regionsGeojson.sha256);
  await writeFile(p,Buffer.alloc(profile.slots.regionsGeojson.bytes,32));
  const failed=await inspectRuntimeRegionDependencyEvidence(structured(),db,profile,paths);
  assert.equal(failed.regionIdentity.status,'geometry-unresolved');assert.equal(failed.regionIdentity.comparison,null);
  assert.equal(failed.regionIdentity.geometrySha256,null);assert.equal(failed.declaredReferencesByteChecked,false);
  // A lifted geometry is bound to the exact containing ZIP and not defaults.
  const lifted=manifest(),g=Buffer.from(JSON.stringify(geo));lifted.assets.regionsGeojson={mode:'file',fileName:'regions.geojson',file:'assets/regions.geojson',format:'json'};
  const x=await inspectRuntimeRegionDependencyEvidence(structured(lifted,[{name:'assets/regions.geojson',data:g}]),db,profile,paths);
  assert.equal(x.regionIdentity.geometrySource,'file');assert.equal(x.regionIdentity.status,'compared');assert.equal(x.regionIdentity.comparison.canonicalIds,2);
 }finally{await db.close();await rm(root,{recursive:true,force:true});}
});
test('runtime region identity: missing or partial tiles cannot claim a cross-source comparison',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-region-partial-'));
 const {db}=await createInspectionDatabase();
 try{
  const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8'));
  const b=manifest();embedded(b,'regionsGeojson',refGeo(mapFeature({id:'A'})));
  const missing=await inspectRuntimeRegionDependencyEvidence(structured(b),db,profile,new Map());
  assert.equal(missing.regionIdentity.status,'tile-identity-unresolved');assert.equal(missing.regionIdentity.tileSha256,null);
  const good=nativeMapArchive('regions',nativeMapRaw('regions',['A']));
  inlineBinary(b,'regions',Buffer.concat([good,Buffer.from([1])]),'application/octet-stream');
  const partial=await inspectRuntimeRegionDependencyEvidence(structured(b),db,profile,new Map());
  assert.equal(partial.regionIdentity.status,'tile-identity-unresolved');assert.equal(partial.regionIdentity.comparison,null);
  const receipt=inspectPmtilesNativeMap(good,'regions').payloadCompression.formatEvidence.nativeMap;
  const project=projectRegionCatalogIdentity(refGeo(mapFeature({id:'A'})));
  assert.equal(compareVerifiedRegionIdentity(receipt,project).strictStockIdentityMatched,true);
  assert.equal(compareVerifiedRegionIdentity(structuredClone(receipt),project),null);
 }finally{await db.close();await rm(root,{recursive:true,force:true});}
});
test('runtime region identity: local catalog parsing follows exact hash and rejects ambiguous JSON',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-region-json-'));
 try{
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const geo=Buffer.from(JSON.stringify(refGeo(mapFeature({id:'A'}))));
  const dup=Buffer.from('{"type":"FeatureCollection","features":[],"features":[]}');
  for(const [i,b] of [geo,dup].entries()){
   const p=path.join(root,String(i));await writeFile(p,b);const a={kind:'regions-geojson',sha256:hash(b),bytes:b.length},paths=new Map([[a.sha256,p]]);
   const r=await createLocalDependencyRegionVerifier(paths)(a);
   assert.equal(r.status,'byte-match');assert.equal(r.formatCheck,'geojson-bytes-only');
   if(i===0){assert.equal(r.regionCatalogContent.status,'identity-projected');assert.equal(getLocalRegionCatalogProjection(r).canonical.size,1);assert.equal(getLocalRegionCatalogProjection(structuredClone(r)),null);}
   else{assert.equal(r.regionCatalogContent.status,'rejected');assert.equal(r.regionCatalogContent.errorCode,'DUPLICATE_JSON_KEY');assert.equal(getLocalRegionCatalogProjection(r),null);}
   assert.equal((await createLocalDependencyContentVerifier(paths)(a)).regionCatalogContent,undefined);
  }
 }finally{await rm(root,{recursive:true,force:true});}
});

// CP46: exact license/asset obligations and operator-pinned policy readiness.
import {inspectScenarioPackagePublicationDependencies} from '../validation/zipEnvelope.mjs';
import {inspectScenarioPublicationPolicyReadiness,normalizePublicationPolicyProfile} from '../contracts/scenarioPublicationPolicyReadiness.mjs';
const cp46hash=b=>createHash('sha256').update(b).digest('hex');
const cp46profile=(runtimeProfileSha256,reviewEvidenceSha256='a'.repeat(64))=>({schema:'erafield-publication-policy-profile/1',status:'blocked',runtimeProfileSha256,reviewEvidenceSha256,licenses:[],sharedAssets:[],assetHolds:[]});
test('publication inventory: exact notice and parsed declaration, lifted bytes, inline media and immutable ZIP',async()=>{
 const b=manifest(),png=fixturePng();
 inlineBinary(b,'cover',png,'image/png');
 embedded(b,'flags',{QA:'data:image/png;base64,'+png.toString('base64')});
 b.assets.regionsGeojson={mode:'file',fileName:'regions.geojson',file:'assets/regions.geojson',format:'json'};
 const g=Buffer.from(JSON.stringify(refGeo(mapFeature({id:'A'}))));
 const note='Synthetic notice only\n';
 const zip=structured(b,[{name:'assets/regions.geojson',data:g}],note),saved=Buffer.from(zip),pending=inspectScenarioPackagePublicationDependencies(zip);zip.fill(0);
 const r=await pending,i=r.publicationInventory;
 assert.equal(r.sha256,cp46hash(saved));assert.equal(i.license.declarationSha256,cp46hash(JSON.stringify(b.license)));assert.equal(i.license.noticeSha256,cp46hash(note));
 assert.equal(i.license.noticeBytes,Buffer.byteLength(note));assert.equal(i.license.declaredId,'synthetic');
 assert.deepEqual(i.assets.map(x=>[x.slot,x.digestScope]),[['cover','asset-bytes'],['flags','parsed-json-utf8'],['regionsGeojson','asset-bytes']]);
 assert.equal(i.assets[2].sha256,cp46hash(g));assert.equal(i.assets[0].sha256,cp46hash(png));
 assert.equal(i.containedMedia.filter(x=>x.sha256===cp46hash(png)).length,2);
 assert.equal(i.exhaustiveProvenanceVerified,false);assert.equal(i.rightsVerified,false);assert.equal(i.admissionAllowed,false);
 assert.equal((await inspectScenarioPackageNativeMaps(saved)).publicationInventory,undefined);
 const changed=await inspectScenarioPackagePublicationDependencies(structured(b,[{name:'assets/regions.geojson',data:g}],note+'changed'));
 assert.notEqual(changed.publicationInventory.license.noticeSha256,i.license.noticeSha256);
 assert.equal(changed.publicationInventory.license.declarationSha256,i.license.declarationSha256);
});
test('publication policy: canonical exact operator profile, no malformed or ambiguous rules',()=>{
 const h='a'.repeat(64),b=cp46profile(h);
 b.sharedAssets=[{scope:'runtime-default',slot:'regions',sha256:h,bytes:4,registryPolicySha256:null,decision:'hold',reviewEvidenceSha256:h},
 {scope:'runtime-default',slot:'cities',sha256:h,bytes:4,registryPolicySha256:null,decision:'allow',reviewEvidenceSha256:h}];
 const normalized=normalizePublicationPolicyProfile(b);
 assert.deepEqual(normalizePublicationPolicyProfile({...b,sharedAssets:[...b.sharedAssets].reverse()}),normalized);
 assert.throws(()=>normalizePublicationPolicyProfile({...b,reviewEvidenceSha256:h+'\n'}),{code:'INVALID_PUBLICATION_POLICY_PROFILE'});
 assert.throws(()=>normalizePublicationPolicyProfile({...b,sharedAssets:[...b.sharedAssets,b.sharedAssets[0]]}),{code:'DUPLICATE_PUBLICATION_POLICY_RULE'});
 assert.throws(()=>normalizePublicationPolicyProfile({...b,assetHolds:[{sha256:h,reviewEvidenceSha256:h,allow:true}]}),{code:'INVALID_PUBLICATION_ASSET_HOLD'});
 assert.throws(()=>normalizePublicationPolicyProfile({...b,sharedAssets:[{...b.sharedAssets[0],slot:'flags'}]}),{code:'INVALID_PUBLICATION_SHARED_RULE'});
 assert.throws(()=>normalizePublicationPolicyProfile({...b,sharedAssets:[{...b.sharedAssets[0],scope:'registry-tiled',slot:null}]}),{code:'INVALID_PUBLICATION_SHARED_RULE'});
 assert.throws(()=>normalizePublicationPolicyProfile({...b,licenses:[{declarationSha256:h,noticeSha256:h,reviewEvidenceSha256:h},{declarationSha256:h,noticeSha256:h,reviewEvidenceSha256:h}]}),{code:'DUPLICATE_PUBLICATION_POLICY_RULE'});
});
test('publication policy: blocked by default, exact license pairs, scoped dependency rules, holds and revocation',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-publication-policy-'));
 const {db}=await createInspectionDatabase(),q=(s,p=[])=>db.query(s,p);
 const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8')),paths=new Map(),h='c'.repeat(64);
 const geo=refGeo(mapFeature({id:'A'}));
 try{
  for(const [slot,rule] of Object.entries(profile.slots))if(rule.kind!=='absent-override'){
   const bytes=rule.kind==='pmtiles'?nativeMapArchive(slot,nativeMapRaw(slot,['A'],{key:slot==='countries'?'GID_0':'GID_1'})):rule.kind==='palette-json'?Buffer.from('{"QA":[1,2,3]}'):Buffer.from(JSON.stringify(geo));
   const p=path.join(root,slot);await writeFile(p,bytes);rule.sha256=cp46hash(bytes);rule.bytes=bytes.length;paths.set(rule.sha256,p);
  }
  const tile=mvtArchive(mvtTile(mvtLayer())),tileHash=cp46hash(tile),tilePath=path.join(root,'tiled');
  await writeFile(tilePath,tile);paths.set(tileHash,tilePath);
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',$2,$3,$3,$3)",[tileHash,tile.length,h]);
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-policy',1,$1)",[tileHash]);
  const b=manifest();b.data.world.background={kind:'vector',tiled:{id:'qa-policy',version:1}};embedded(b,'backgroundData',{geojson:fc(polygon())});
  const png=fixturePng();inlineBinary(b,'cover',png,'image/png');
  const bytes=structured(b),saved=Buffer.from(bytes);
  const cfg=cp46profile(normalizeRuntimeDefaultProfile(profile).profileSha256,h);
  const inspect=(p,archive=saved,local=paths)=>inspectScenarioPublicationPolicyReadiness(archive,db,profile,local,{policyProfile:p,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(p).policyProfileSha256});
  await assert.rejects(inspectScenarioPublicationPolicyReadiness(saved,db,profile,paths),{code:'INVALID_PUBLICATION_POLICY_PROFILE'});
  await assert.rejects(inspectScenarioPublicationPolicyReadiness(saved,db,profile,paths,{policyProfile:cfg,expectedPolicyProfileSha256:'0'.repeat(64)}),{code:'UNPINNED_PUBLICATION_POLICY_PROFILE'});
  const blocked=await inspect(cfg);assert.equal(blocked.status,'blocked');assert.equal(blocked.licenseStatus,'review-required');assert.equal(blocked.policyPrerequisitesMatched,false);
  assert.equal(blocked.shared.filter(x=>x.status==='review-required').length,6);
  cfg.status='reviewed-policy';
  cfg.licenses.push({declarationSha256:blocked.inventory.license.declarationSha256,noticeSha256:blocked.inventory.license.noticeSha256,reviewEvidenceSha256:h});
  cfg.sharedAssets=Object.entries(profile.slots).filter(([,r])=>r.kind!=='absent-override').map(([slot,r])=>({scope:'runtime-default',slot,sha256:r.sha256,bytes:r.bytes,registryPolicySha256:null,decision:'allow',reviewEvidenceSha256:h}));
  cfg.sharedAssets.push({scope:'registry-tiled',slot:null,sha256:tileHash,bytes:tile.length,registryPolicySha256:h,decision:'allow',reviewEvidenceSha256:h});
  const pending=inspect(cfg,bytes);bytes.fill(0);
  const r=await pending;assert.equal(r.packageSha256,cp46hash(saved));assert.equal(r.status,'creator-policy-assessment-required');
  assert.equal(r.policyPrerequisitesMatched,true);assert.equal(r.narrowMapChecksPassed,true);assert.equal(r.shared.length,6);
  assert.equal(r.shared.at(-1).requirementSlot,'background');
  assert.equal(r.creatorAttestationVerified,false);assert.equal(r.fullTechnicalValidationVerified,false);assert.equal(r.rightsVerified,false);assert.equal(r.admissionAllowed,false);
  const {readinessSha256,...body}=r;assert.equal(readinessSha256,cp46hash(JSON.stringify(body)));assert.deepEqual(await inspect(cfg),r);
  const changed=await inspect(cfg,structured(b,[],'Different notice'));
  assert.equal(changed.licenseStatus,'review-required');assert.equal(changed.status,'blocked');
  const wrong=structuredClone(cfg);wrong.sharedAssets.at(-1).registryPolicySha256='b'.repeat(64);
  assert.equal((await inspect(wrong)).shared.at(-1).status,'review-required');
  const held=structuredClone(cfg);held.assetHolds.push({sha256:cp46hash(png),reviewEvidenceSha256:h},{sha256:profile.slots.regions.sha256,reviewEvidenceSha256:h});
  const hold=await inspect(held);assert.equal(hold.status,'blocked');assert.equal(hold.containedHolds.length,1);assert.equal(hold.containedHolds[0].slot,'cover');
  assert.equal(hold.shared.find(x=>x.slot==='regions').status,'held');
  const embeddedHold=structuredClone(b);inlineBinary(embeddedHold,'regions',await readFile(paths.get(profile.slots.regions.sha256)),'application/octet-stream');
  const hold2=await inspect(held,structured(embeddedHold));assert.ok(hold2.containedHolds.some(x=>x.slot==='regions'));assert.equal(hold2.status,'blocked');
  const noBytes=await inspect(cfg,saved,new Map());assert.equal(noBytes.status,'blocked');assert.equal(noBytes.narrowMapChecksPassed,false);
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[tileHash,h]);
  const revoked=await inspect(cfg);assert.equal(revoked.shared.at(-1).status,'registry-unresolved');assert.equal(revoked.status,'blocked');
 }finally{await db.close();await rm(root,{recursive:true,force:true});}
});

// CP47 isolated publication lifecycle (synthetic policy only).
import {createQaScenarioPublicationHarness} from '../admin/qaScenarioPublication.mjs';
import {randomUUID as cp47uuid} from 'node:crypto';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
async function cp47setup({blocked=false,approve=true,storeLimits,creatorFixture=null}={}){
 const root=await mkdtemp(path.join(tmpdir(),'erafield-publication-lifecycle-'));
 let harness;
 try{
  const profile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url),'utf8')),paths=new Map(),h='c'.repeat(64),geo=refGeo(mapFeature({id:'A'}));
  for(const [slot,rule] of Object.entries(profile.slots))if(rule.kind!=='absent-override'){
   const bytes=rule.kind==='pmtiles'?nativeMapArchive(slot,nativeMapRaw(slot,['A'],{key:slot==='countries'?'GID_0':'GID_1'})):rule.kind==='palette-json'?Buffer.from('{"QA":[1,2,3]}'):Buffer.from(JSON.stringify(geo));
   const p=path.join(root,slot);await writeFile(p,bytes);rule.sha256=cp46hash(bytes);rule.bytes=bytes.length;paths.set(rule.sha256,p);
  }
  const tile=mvtArchive(mvtTile(mvtLayer())),tileHash=cp46hash(tile),tilePath=path.join(root,'tiled');
  await writeFile(tilePath,tile);paths.set(tileHash,tilePath);
  const b=manifest();b.scenario.name='CP47 synthetic publication';b.data.world.background={kind:'vector',tiled:{id:'qa-lifecycle',version:1}};embedded(b,'backgroundData',{geojson:fc(polygon())});
  const first=structured(b),next=structured({...b,scenario:{...b.scenario,name:'CP47 synthetic update'}}),extra=structured({...b,scenario:{...b.scenario,name:'CP47 not approved'}});
  const independentBundle=structuredClone(b);delete independentBundle.data.world.background;independentBundle.assets.backgroundData=manifest().assets.backgroundData;independentBundle.scenario.name='CP49 independent fixture';const independent=structured(independentBundle);
  const policy=cp46profile(normalizeRuntimeDefaultProfile(profile).profileSha256,h);
  if(!blocked){
   policy.status='reviewed-policy';
   policy.licenses=[{declarationSha256:cp46hash(JSON.stringify(b.license)),noticeSha256:cp46hash('Synthetic test only'),reviewEvidenceSha256:h}];
   if(creatorFixture)policy.licenses.push({declarationSha256:cp46hash(JSON.stringify(creatorFixture.license)),noticeSha256:cp46hash(creatorFixture.notice),reviewEvidenceSha256:h});
   policy.sharedAssets=Object.entries(profile.slots).filter(([,r])=>r.kind!=='absent-override').map(([slot,r])=>({scope:'runtime-default',slot,sha256:r.sha256,bytes:r.bytes,registryPolicySha256:null,decision:'allow',reviewEvidenceSha256:h}));
   policy.sharedAssets.push({scope:'registry-tiled',slot:null,sha256:tileHash,bytes:tile.length,registryPolicySha256:h,decision:'allow',reviewEvidenceSha256:h});
  }
  harness=await createQaScenarioPublicationHarness({runtimeProfile:profile,paths,policyProfile:policy,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(policy).policyProfileSha256,syntheticPackages:approve?[cp46hash(first),cp46hash(next),cp46hash(independent),...(creatorFixture?[creatorFixture.sha256]:[])]:[],storeLimits});
  const {db,sessions}=harness,q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
  await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',$2,$3,$3,$3)",[tileHash,tile.length,h]);
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-lifecycle',1,$1)",[tileHash]);
  const account=async(name)=> (await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name])).account_id;
  const owner=await account('QA_Creator'),other=await account('QA_Other');
  const issue=(id,overrides={})=>sessions.issue({accountId:id,governanceRevision:'0',...overrides});
  const token=issue(owner),otherToken=issue(other);
  const meta=(zip,overrides={})=>({requestId:cp47uuid(),scenarioId:null,expectedVersionId:null,title:'CP47 synthetic fixture',sha256:cp46hash(zip),bytes:zip.length,categories:['historical'],tags:['fixture','qa'],...overrides});
  return {...harness,harness,root,q,one,owner,other,issue,token,otherToken,first,next,extra,independent,meta,tileHash,h,profile,policy,paths,cleanup:async()=>{await harness.close();await rm(root,{recursive:true,force:true});}};
 }catch(e){if(harness)await harness.close();await rm(root,{recursive:true,force:true});throw e;}
}
test('QA publication lifecycle: reserve, exact object, admission and audit atomically; discover, deliver, update and replay',async()=>{
 const x=await cp47setup();
 try{
  const {reserve,finalize,token,otherToken,first,next,meta,one,db,store}=x,m=meta(first);
  const r=await reserve(token,m);
  assert.deepEqual(await reserve(token,{...m,tags:[...m.tags].reverse()}),r);
  await assert.rejects(reserve(token,{...m,title:'Different'}),{code:'IDEMPOTENCY_CONFLICT'});
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
  assert.equal(store.stats().objects,0);
  const delivery=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository:createPostgresPublicDeliveryRepository(db),store});
  const get=(s,v)=>delivery(new Request('http://127.0.0.1/v1/workshop/'+s+'/versions/'+v+'/package'));
  assert.equal((await get(r.scenarioId,r.versionId)).status,404);
  await assert.rejects(finalize(otherToken,r.reservationId,first),{code:'RESERVATION_NOT_FOUND'});
  const changed=Buffer.from(first);changed[changed.length-1]^=1;
  await assert.rejects(finalize(token,r.reservationId,changed),{code:'PACKAGE_IDENTITY_MISMATCH'});
  assert.equal(store.stats().objects,0);
  const input=Buffer.from(first),pending=finalize(token,r.reservationId,input);input.fill(0);
  const p=await pending;assert.equal(p.simulation,true);assert.equal(p.productionAdmissionAllowed,false);
  assert.equal(p.versionId,r.versionId);assert.equal(p.sha256,cp46hash(first));assert.deepEqual(await finalize(token,r.reservationId,first),p);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,1);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_dependency_bindings')).n,1);
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE event_kind='scenario-publication' AND target_id=$1",[r.scenarioId])).n,1);
  const read=createPostgresCommunityReadRepository(db);
  const list=await read.searchWorkshop('new','',null,null,24);assert.equal(list.length,1);assert.equal(list[0].versionId,r.versionId);assert.equal(list[0].creatorId,x.owner);
  const got=await get(r.scenarioId,r.versionId);assert.equal(got.status,200);assert.deepEqual(Buffer.from(await got.arrayBuffer()),first);
  await assert.rejects(reserve(otherToken,meta(next,{scenarioId:r.scenarioId,expectedVersionId:r.versionId})),{code:'NOT_OWNER'});
  const u=await reserve(token,meta(next,{scenarioId:r.scenarioId,expectedVersionId:r.versionId}));
  assert.equal((await get(r.scenarioId,u.versionId)).status,404);
  const v=await finalize(token,u.reservationId,next);assert.equal(v.versionId,u.versionId);
  assert.equal((await get(r.scenarioId,r.versionId)).status,404);
  const got2=await get(r.scenarioId,u.versionId);assert.equal(got2.status,200);assert.deepEqual(Buffer.from(await got2.arrayBuffer()),next);
  assert.deepEqual(await finalize(token,r.reservationId,first),p); // no pointer rewind
  assert.equal((await one('SELECT current_version_id FROM erafield_private.scenarios WHERE scenario_id=$1',[r.scenarioId])).current_version_id,u.versionId);
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE event_kind='scenario-publication' AND target_id=$1",[r.scenarioId])).n,2);
  assert.equal(store.stats().objects,2);
 }finally{await x.cleanup();}
});
test('QA publication lifecycle: auth, exact approval, cancellation, revocation and no side effects on denial',async()=>{
 const x=await cp47setup();
 try{
  const {reserve,finalize,token,first,extra,meta,one,q,store}=x;
  await assert.rejects(reserve(null,meta(first)),{code:'SESSION_INVALID'});
  await assert.rejects(reserve(x.issue(x.owner,{emailVerified:false}),meta(first)),{code:'EMAIL_VERIFICATION_REQUIRED'});
  const unknown=await reserve(token,meta(extra));
  await assert.rejects(finalize(token,unknown.reservationId,extra),{code:'QA_SYNTHETIC_PACKAGE_NOT_APPROVED'});
  const cancelled=await reserve(token,meta(first));
  await q('SELECT erafield_private.cancel_publication($1,$2)',[x.owner,cancelled.reservationId]);
  await assert.rejects(finalize(token,cancelled.reservationId,first),{code:'RESERVATION_INACTIVE'});
  const stale=await reserve(token,meta(first));
  const revokedToken=x.issue(x.owner);x.sessions.revoke(revokedToken);
  await assert.rejects(finalize(revokedToken,stale.reservationId,first),{code:'SESSION_INVALID'});
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[x.owner]);
  await assert.rejects(finalize(token,stale.reservationId,first),{code:'SESSION_INVALID'});
  const fresh=async()=>x.issue(x.owner,{governanceRevision:(await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[x.owner])).rev});
  await assert.rejects(finalize(await fresh(),stale.reservationId,first),{code:'PUBLISHING_RESTRICTED'});
  await q('UPDATE erafield_private.accounts SET publishing_restricted_until=NULL WHERE account_id=$1',[x.owner]);
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  await assert.rejects(finalize(await fresh(),stale.reservationId,first),{code:'PUBLICATION_POLICY_BLOCKED'});
  assert.equal(store.stats().objects,0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_dependency_bindings')).n,0);
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.scenarios WHERE visibility='published'")).n,0);
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE event_kind='scenario-publication'")).n,0);
 }finally{await x.cleanup();}
});
test('QA publication lifecycle: blocked policy and storage failure never finalize',async()=>{
 for(const config of [{blocked:true},{storeLimits:{maxBytes:1}}]){
  const x=await cp47setup(config);
  try{
   const r=await x.reserve(x.token,x.meta(x.first));
   await assert.rejects(x.finalize(x.token,r.reservationId,x.first),{code:config.blocked?'PUBLICATION_POLICY_BLOCKED':'STORE_CAPACITY'});
   assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
   assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.scenario_dependency_bindings')).n,0);
   assert.equal((await x.one('SELECT finalized_at FROM erafield_private.publication_reservations WHERE reservation_id=$1',[r.reservationId])).finalized_at,null);
   assert.equal(x.store.stats().objects,0);
  }finally{await x.cleanup();}
 }
});

test('QA publication lifecycle: failed finalization rolls back admission, binding, pointer and audit; staged bytes stay inaccessible',async()=>{
 const x=await cp47setup();
 try{
  const {db,token,first,meta,reserve,finalize,one,store}=x;
  const r=await reserve(token,meta(first));
  // Isolated fixture injects a database failure at the final audit write.
  await db.exec("CREATE FUNCTION erafield_private.qa_fail_publication_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA injected final audit failure'; END; $$; CREATE TRIGGER qa_fail_publication_audit BEFORE INSERT ON erafield_private.community_audit_intents FOR EACH ROW EXECUTE FUNCTION erafield_private.qa_fail_publication_audit()");
  await assert.rejects(finalize(token,r.reservationId,first),/QA injected final audit failure/);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_dependency_bindings')).n,0);
  assert.equal((await one('SELECT finalized_at FROM erafield_private.publication_reservations WHERE reservation_id=$1',[r.reservationId])).finalized_at,null);
  assert.equal((await one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[r.scenarioId])).visibility,'draft');
  assert.equal(store.stats().objects,1);
  const delivery=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository:createPostgresPublicDeliveryRepository(db),store});
  const get=()=>delivery(new Request('http://127.0.0.1/v1/workshop/'+r.scenarioId+'/versions/'+r.versionId+'/package'));
  assert.equal((await get()).status,404);
  await db.exec('DROP TRIGGER qa_fail_publication_audit ON erafield_private.community_audit_intents; DROP FUNCTION erafield_private.qa_fail_publication_audit()');
  await finalize(token,r.reservationId,first);
  assert.equal(store.stats().objects,1);
  assert.equal((await get()).status,200);
  assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE event_kind='scenario-publication'")).n,1);
 }finally{await x.cleanup();}
});

import {createQaScenarioPublicationRequestHandler} from '../admin/qaScenarioPublicationHttp.mjs';
test('QA publication request: authenticated reservation, exact ZIP upload, discovery and guest download, revocation fence',async()=>{
 const x=await cp47setup();
 try{
  assert.throws(()=>createQaScenarioPublicationRequestHandler({...x.harness}),/INVALID_QA_PUBLICATION_HARNESS/);
  const handle=createQaScenarioPublicationRequestHandler(x.harness),origin='http://127.0.0.1',base='/v1/qa/workshop/publications';
  const req=(url,method='GET',token=null,bytes=null,media='application/json',headers={})=>new Request(origin+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(bytes?{'Content-Type':media,'Content-Length':String(bytes.length)}:{}),...headers},...(bytes?{body:bytes}:{})});
  const m=x.meta(x.first),body=Buffer.from(JSON.stringify(m));
  const denied=await handle(req(base+'/reserve','POST',null,body));assert.equal(denied.status,401);
  assert.equal((await handle(req(base+'/reserve','POST',x.token,body,'application/json',{Origin:'https://example.invalid'}))).status,403);
  assert.equal((await handle(req(base+'/reserve','POST',x.token,body,'application/json',{Cookie:'qa=x'}))).status,403);
  assert.equal((await handle(req(base+'/reserve','POST',x.token,body,'application/json',{'Content-Length':'16385'}))).status,413);
  assert.equal((await handle(req(base+'/reserve','POST',x.token,Buffer.from(JSON.stringify({...m,actorId:x.other}))))).status,400);
  const reserved=await handle(req(base+'/reserve','POST',x.token,body));assert.equal(reserved.status,200);
  const r=await reserved.json(),upload=base+'/'+r.reservationId+'/package',download='/v1/workshop/'+r.scenarioId+'/versions/'+r.versionId+'/package';
  assert.equal(r.simulation,true);assert.equal(x.store.stats().objects,0);
  assert.equal((await handle(req(download))).status,404);
  assert.equal((await handle(req(upload,'PUT',x.otherToken,x.first,'application/zip'))).status,404);
  assert.equal((await handle(req(upload,'PUT',x.token,x.first,'application/json'))).status,415);
  assert.equal((await handle(req(upload,'PUT',x.token,x.first,'application/zip',{'Content-Length':String(x.first.length+1)}))).status,409);
  assert.equal((await handle(req(upload,'PUT',x.token,x.first.subarray(0,-1),'application/zip',{'Content-Length':String(x.first.length)}))).status,400);
  assert.equal((await handle(req(upload,'PUT',x.token,Buffer.concat([x.first,Buffer.from([1])]),'application/zip',{'Content-Length':String(x.first.length)}))).status,400);
  const bad=Buffer.from(x.first);bad[bad.length-1]^=1;
  assert.equal((await handle(req(upload,'PUT',x.token,bad,'application/zip'))).status,409);
  assert.equal(x.store.stats().objects,0);
  const good=await handle(req(upload,'PUT',x.token,x.first,'application/zip'));assert.equal(good.status,200);
  const p=await good.json();assert.equal(p.productionAdmissionAllowed,false);
  const catalogue=await handle(req('/v1/workshop'));assert.equal(catalogue.status,200);assert.equal((await catalogue.json()).items[0].versionId,r.versionId);
  const got=await handle(req(download));assert.equal(got.status,200);assert.equal(got.headers.get('x-content-sha256'),cp46hash(x.first));assert.deepEqual(Buffer.from(await got.arrayBuffer()),x.first);
  assert.deepEqual(await (await handle(req(upload,'PUT',x.token,x.first,'application/zip'))).json(),p);
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA distribution hold',$2)",[x.tileHash,x.h]);
  assert.equal((await handle(req(download))).status,404);
  assert.equal((await handle(req(upload,'PUT',x.token,x.first,'application/zip'))).status,403);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,1);
  assert.equal(x.store.stats().objects,1);
 }finally{await x.cleanup();}
});
test('QA publication request: cancellation, canonical request constraints and redacted errors',async()=>{
 const x=await cp47setup();
 try{
  const handle=createQaScenarioPublicationRequestHandler(x.harness),base='http://127.0.0.1/v1/qa/workshop/publications',body=Buffer.from(JSON.stringify(x.meta(x.first)));
  const headers={Authorization:'Bearer '+x.token,'Content-Type':'application/json','Content-Length':String(body.length)};
  assert.equal((await handle(new Request(base+'/reserve',{method:'GET'}))).status,405);
  assert.equal((await handle(new Request(base+'/reserve?actor=x',{method:'POST',headers,body}))).status,400);
  assert.equal((await handle(new Request(base+'/reserve',{method:'POST',headers:{Authorization:'Bearer '+x.token,'Content-Type':'application/json'},body}))).status,411);
  const r=await (await handle(new Request(base+'/reserve',{method:'POST',headers,body}))).json();
  const cancel=base+'/'+r.reservationId+'/cancel',upload=base+'/'+r.reservationId+'/package';
  assert.equal((await handle(new Request(cancel,{method:'POST',headers:{Authorization:'Bearer '+x.otherToken}}))).status,404);
  const c=await handle(new Request(cancel,{method:'POST',headers:{Authorization:'Bearer '+x.token}}));assert.equal(c.status,200);assert.equal((await c.json()).cancelled,true);
  assert.equal((await handle(new Request(cancel,{method:'POST',headers:{Authorization:'Bearer '+x.token}}))).status,200);
  const denial=await handle(new Request(upload,{method:'PUT',headers:{Authorization:'Bearer '+x.token,'Content-Type':'application/zip','Content-Length':String(x.first.length)},body:x.first}));
  assert.equal(denial.status,409);assert.deepEqual(await denial.json(),{error:{code:'RESERVATION_INACTIVE'}});
  assert.equal(x.store.stats().objects,0);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
 }finally{await x.cleanup();}
});

test('QA distribution: bound current version, revoke before limit, Featured continuity and bookmark retention',async()=>{
 const x=await cp47setup();
 try{
  const {db,q,one,token,otherToken,first,independent,meta,reserve,finalize}=x;
  const u=await reserve(otherToken,meta(independent,{title:'Independent'}));await finalize(otherToken,u.reservationId,independent);
  const a=await reserve(token,meta(first,{title:'Affected'}));await finalize(token,a.reservationId,first);
  const moderator=(await one("INSERT INTO erafield_private.accounts(username) VALUES('QA_Feature_Mod') RETURNING account_id")).account_id;
  await q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[moderator]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[moderator,'500000000000000099',cp47uuid(),x.h]);
  const assignment=(await one("SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour','Synthetic') AS id",[moderator,cp47uuid(),a.scenarioId,a.versionId])).id;
  await q('SELECT erafield_private.set_workshop_bookmark($1,$2,true)',[x.other,a.scenarioId]);
  await q('SELECT erafield_private.set_workshop_bookmark($1,$2,true)',[x.owner,u.scenarioId]);
  await q('SELECT erafield_private.set_workshop_rating($1,$2,5)',[x.other,a.scenarioId]);
  await q('SELECT erafield_private.set_workshop_rating($1,$2,4)',[x.owner,u.scenarioId]);
  for(const [actor,r] of [[x.other,a],[x.owner,u]])await q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[actor,r.scenarioId,r.versionId,cp47uuid()]);
  const legacyScenario=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[x.owner])).scenario_id;
  const legacyVersion=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,'Legacy unbound',$2,1000) RETURNING version_id",[legacyScenario,x.h])).version_id;
  const rr=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS id',[x.owner,cp47uuid(),legacyScenario,legacyVersion])).id;
  await q('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[legacyScenario,legacyVersion,x.h]);
  await q('SELECT erafield_private.finalize_publication($1,$2)',[x.owner,rr]);
  const legacy=createPostgresCommunityReadRepository(db),read=createPostgresCommunityReadRepository(db,{requireDependencyBinding:true});
  assert.equal((await legacy.searchWorkshop('new','',null,null,24)).length,3);
  assert.equal((await read.searchWorkshop('new','',null,null,24)).length,2);
  assert.equal((await read.searchWorkshop('new','',null,null,1))[0].scenarioId,a.scenarioId);
  assert.equal((await read.listFeatured())[0].versionId,a.versionId);
  assert.equal((await read.listBookmarks(x.other,24))[0].scenarioId,a.scenarioId);
  const handler=createQaScenarioPublicationRequestHandler(x.harness),get=p=>handler(new Request('http://127.0.0.1'+p));
  const pkg=r=>'/v1/workshop/'+r.scenarioId+'/versions/'+r.versionId+'/package';
  assert.equal((await get(pkg({scenarioId:legacyScenario,versionId:legacyVersion}))).status,404);
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  for(const sort of ['new','updated','top_rated','trending','most_downloaded']){
   const list=await read.searchWorkshop(sort,'',null,null,1);assert.equal(list.length,1,sort);assert.equal(list[0].scenarioId,u.scenarioId,sort);
  }
  assert.equal((await read.searchWorkshop('new','Affected',null,null,24)).length,0);
  assert.equal((await read.listFeatured()).length,0);assert.equal((await read.listBookmarks(x.other,24)).length,0);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_bookmarks WHERE account_id=$1 AND scenario_id=$2',[x.other,a.scenarioId])).n,1);
  assert.equal((await get(pkg(a))).status,404);assert.equal((await get(pkg(u))).status,200);
  assert.equal((await (await get('/v1/workshop?limit=1')).json()).items[0].scenarioId,u.scenarioId);
  assert.equal((await (await get('/v1/workshop/featured')).json()).items.length,0);
  const replacement=await reserve(token,meta(independent,{scenarioId:a.scenarioId,expectedVersionId:a.versionId,title:'Affected repaired'}));await finalize(token,replacement.reservationId,independent);
  assert.equal((await read.listFeatured())[0].versionId,replacement.versionId);
  assert.equal((await read.listBookmarks(x.other,24))[0].versionId,replacement.versionId);
  assert.equal((await one('SELECT version_id FROM erafield_private.featured_assignments WHERE assignment_id=$1',[assignment])).version_id,a.versionId);
  assert.equal((await get(pkg(a))).status,404);assert.equal((await get(pkg(replacement))).status,200);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,4);
  for(const role of ['anon','authenticated','service_role']){
   const p=await one("SELECT has_table_privilege($1,'erafield_private.workshop_distributable_publications','SELECT') AS v,has_function_privilege($1,'erafield_private.search_distributable_workshop(text,text,text,text,integer)','EXECUTE') AS f",[role]);assert.deepEqual(p,{v:false,f:false});
  }
 }finally{await x.cleanup();}
});

import {createQaCloudRevisionHarness} from '../admin/qaCloudRevision.mjs';
function cp50save(p,campaignId,baseRevisionId=null,label='Synthetic fixture',opts={}){
 const m={...cloudManifest(),campaignId,baseRevisionId,dependency:{kind:'workshop',scenarioId:p.scenarioId,scenarioVersionId:p.versionId}};
 const g=cloudGame();g.game.name=label;g.scenarioRef.scenarioId=p.scenarioId;
 if(opts.credential)g.data.game.apiKey='fixture-only';
 const bytes=cloudZip(m,g);
 const metadata={requestId:cp47uuid(),campaignId,baseRevisionId,saveSha256:cp46hash(bytes),saveBytes:bytes.length,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId:p.scenarioId,scenarioVersionId:p.versionId};
 return {bytes,metadata};
}
test('QA cloud lifecycle: shared synthetic account, private bytes, divergent revisions, exact replay and explicit resolution',async()=>{
 const x=await cp47setup();
 try{
  const {token,otherToken,first,independent,meta,one}=x;
  const r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first);
  const c=cp47uuid(),initial=cp50save(p,c);
  const cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[initial.metadata.saveSha256]});
  assert.throws(()=>createQaCloudRevisionHarness(x.harness),{code:'INVALID_QA_CLOUD_HARNESS'});
  assert.throws(()=>createQaCloudRevisionHarness({...x.harness}),{code:'INVALID_QA_CLOUD_HARNESS'});
  const root=await cloud.reserve(token,initial.metadata);
  assert.deepEqual(await cloud.reserve(token,initial.metadata),root);
  assert.equal((await cloud.list(token)).chargedBytes,initial.bytes.length);
  assert.equal((await cloud.list(token)).revisions.length,0);
  await assert.rejects(cloud.read(token,root.revisionId),{code:'CLOUD_REVISION_NOT_FOUND'});
  await assert.rejects(cloud.finalize(otherToken,root.revisionId,initial.bytes),{code:'CLOUD_REVISION_NOT_FOUND'});
  const altered=Buffer.from(initial.bytes);altered[altered.length-1]^=1;
  await assert.rejects(cloud.finalize(token,root.revisionId,altered),{code:'CLOUD_INTEGRITY_MISMATCH'});
  assert.equal(cloud.retainedBytes(),0);
  const input=Buffer.from(initial.bytes),pending=cloud.finalize(token,root.revisionId,input);input.fill(0);
  const committed=await pending;assert.equal(committed.outcome,'advanced');assert.equal(committed.productionAdmissionAllowed,false);
  assert.equal(committed.credentialExclusionVerified,false);assert.equal(committed.nativeImportVerified,false);
  assert.deepEqual(await cloud.finalize(token,root.revisionId,initial.bytes),committed);
  const device2=x.issue(x.owner),left=cp50save(p,c,root.revisionId,'Left'),right=cp50save(p,c,root.revisionId,'Right');
  for(const z of [left,right])cloud.approveSyntheticFixture(z.metadata.saveSha256);
  const l=await cloud.reserve(token,left.metadata),rr=await cloud.reserve(device2,right.metadata);
  assert.equal((await cloud.finalize(token,l.revisionId,left.bytes)).outcome,'advanced');
  assert.equal((await cloud.finalize(device2,rr.revisionId,right.bytes)).outcome,'conflict');
  const list=await cloud.list(token);assert.equal(list.revisions.length,3);assert.equal(list.campaigns[0].headRevisionId,l.revisionId);assert.equal(list.chargedBytes,initial.bytes.length+left.bytes.length+right.bytes.length);
  assert.deepEqual(await cloud.list(otherToken),{simulation:true,chargedBytes:0,quotaBytes:50_000_000,campaigns:[],revisions:[]});
  await assert.rejects(cloud.read(otherToken,rr.revisionId),{code:'CLOUD_REVISION_NOT_FOUND'});
  const got=await cloud.read(device2,rr.revisionId);assert.deepEqual(got.bytes,right.bytes);got.bytes.fill(0);assert.deepEqual((await cloud.read(token,rr.revisionId)).bytes,right.bytes);
  const pick={requestId:cp47uuid(),campaignId:c,expectedHead:l.revisionId,alternateRevision:rr.revisionId,selectedRevision:rr.revisionId};
  await assert.rejects(cloud.resolve(otherToken,pick),{code:'CLOUD_REVISION_NOT_FOUND'});
  const chosen=await cloud.resolve(token,pick);assert.equal(chosen.selectedRevisionId,rr.revisionId);assert.deepEqual(await cloud.resolve(device2,pick),chosen);
  assert.equal((await cloud.list(token)).campaigns[0].headRevisionId,rr.revisionId);
  assert.equal((await cloud.list(token)).revisions.length,3);
  const v=await x.reserve(token,meta(independent,{scenarioId:p.scenarioId,expectedVersionId:p.versionId}));await x.finalize(token,v.reservationId,independent);
  const continuation=cp50save(p,c,rr.revisionId,'Pinned old scenario version');cloud.approveSyntheticFixture(continuation.metadata.saveSha256);
  const continued=await cloud.reserve(device2,continuation.metadata);assert.equal((await cloud.finalize(device2,continued.revisionId,continuation.bytes)).outcome,'advanced');
  assert.equal((await cloud.read(token,continued.revisionId)).metadata.scenarioVersionId,p.versionId);
  const staleRoot=cp50save(p,cp47uuid());await assert.rejects(cloud.reserve(token,staleRoot.metadata),{code:'CLOUD_DEPENDENCY_UNAVAILABLE'});
  const changedPin=cp50save({scenarioId:p.scenarioId,versionId:v.versionId},c,continued.revisionId);
  await assert.rejects(cloud.reserve(token,changedPin.metadata),{code:'CLOUD_BASE_DEPENDENCY_MISMATCH'});
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_receipts')).n,4);
 }finally{await x.cleanup();}
});
test('QA cloud lifecycle: credential check, exact fixture approval, reservation metadata, quota and dependency revocation',async()=>{
 const x=await cp47setup();
 try{
  const {token,first,meta,q,one}=x,r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first),cloud=createQaCloudRevisionHarness(x.harness);
  const initial=cp50save(p,cp47uuid());
  await assert.rejects(cloud.reserve(null,initial.metadata),{code:'SESSION_INVALID'});
  await assert.rejects(cloud.reserve(x.issue(x.owner,{emailVerified:false}),initial.metadata),{code:'EMAIL_VERIFICATION_REQUIRED'});
  const r1=await cloud.reserve(token,initial.metadata);
  await assert.rejects(cloud.finalize(token,r1.revisionId,initial.bytes),{code:'QA_SYNTHETIC_SAVE_NOT_APPROVED'});
  const credential=cp50save(p,cp47uuid(),null,'Credential fixture',{credential:true});
  cloud.approveSyntheticFixture(credential.metadata.saveSha256);const bad=await cloud.reserve(token,credential.metadata);
  await assert.rejects(cloud.finalize(token,bad.revisionId,credential.bytes),{code:'CLOUD_CREDENTIAL_FIELD'});
  const mismatch={...initial.metadata,requestId:cp47uuid(),campaignId:cp47uuid()};
  cloud.approveSyntheticFixture(initial.metadata.saveSha256);const wrong=await cloud.reserve(token,mismatch);
  await assert.rejects(cloud.finalize(token,wrong.revisionId,initial.bytes),{code:'CLOUD_RESERVATION_MISMATCH'});
  assert.equal(cloud.retainedBytes(),0);
  await cloud.finalize(token,r1.revisionId,initial.bytes);
  const available=50_000_000-(await cloud.list(token)).chargedBytes;
  const huge=cp50save(p,cp47uuid());await cloud.reserve(token,{...huge.metadata,saveBytes:available});
  await assert.rejects(cloud.reserve(token,cp50save(p,cp47uuid()).metadata),e=>e.code==='23514'&&e.message==='CLOUD_QUOTA_EXCEEDED');
  assert.equal((await cloud.list(token)).chargedBytes,50_000_000);
  await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[x.owner]);
  await assert.rejects(cloud.list(token),{code:'SESSION_INVALID'});
  const fresh=x.issue(x.owner,{governanceRevision:(await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[x.owner])).rev});
  assert.equal((await cloud.list(fresh)).chargedBytes,50_000_000);
  assert.deepEqual((await cloud.read(fresh,r1.revisionId)).bytes,initial.bytes);
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  await assert.rejects(cloud.reserve(fresh,cp50save(p,initial.metadata.campaignId,r1.revisionId,'After hold').metadata),{code:'CLOUD_DEPENDENCY_UNAVAILABLE'});
  assert.deepEqual((await cloud.read(fresh,r1.revisionId)).bytes,initial.bytes); // own recovery, not scenario download
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_receipts')).n,1);
 }finally{await x.cleanup();}
});
test('QA cloud lifecycle: failed commit keeps private staged bytes hidden; retry and queued revision protection',async()=>{
 const x=await cp47setup();
 try{
  const {token,first,meta,q,one,db}=x,r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first),initial=cp50save(p,cp47uuid()),cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[initial.metadata.saveSha256]});
  const a=await cloud.reserve(token,initial.metadata);
  await db.exec("CREATE FUNCTION erafield_private.qa_fail_cloud_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA injected cloud commit failure'; END; $$; CREATE TRIGGER qa_fail_cloud_receipt BEFORE INSERT ON erafield_private.cloud_revision_receipts FOR EACH ROW EXECUTE FUNCTION erafield_private.qa_fail_cloud_receipt()");
  await assert.rejects(cloud.finalize(token,a.revisionId,initial.bytes),/QA injected cloud commit failure/);
  assert.equal(cloud.retainedBytes(),initial.bytes.length);assert.equal((await cloud.list(token)).revisions.length,0);
  await assert.rejects(cloud.read(token,a.revisionId),{code:'CLOUD_REVISION_NOT_FOUND'});
  await db.exec('DROP TRIGGER qa_fail_cloud_receipt ON erafield_private.cloud_revision_receipts; DROP FUNCTION erafield_private.qa_fail_cloud_receipt()');
  await cloud.finalize(token,a.revisionId,initial.bytes);assert.equal(cloud.retainedBytes(),initial.bytes.length);
  const next=cp50save(p,initial.metadata.campaignId,a.revisionId,'Next');cloud.approveSyntheticFixture(next.metadata.saveSha256);
  const b=await cloud.reserve(token,next.metadata);await cloud.finalize(token,b.revisionId,next.bytes);
  await q('SELECT erafield_private.request_cloud_revision_deletion($1,$2,$3,true)',[x.owner,a.revisionId,cp47uuid()]);
  await assert.rejects(cloud.read(token,a.revisionId),{code:'CLOUD_REVISION_UNAVAILABLE'});
  assert.equal((await cloud.list(token)).revisions.length,1);assert.equal((await cloud.list(token)).chargedBytes,initial.bytes.length+next.bytes.length);
  assert.equal(cloud.retainedBytes(),initial.bytes.length+next.bytes.length);
  assert.equal((await one('SELECT head_revision_id FROM erafield_private.cloud_campaigns WHERE owner_id=$1 AND campaign_id=$2',[x.owner,initial.metadata.campaignId])).head_revision_id,b.revisionId);
 }finally{await x.cleanup();}
});

import {createQaCloudRevisionRequestHandler} from '../admin/qaCloudRevisionHttp.mjs';
test('QA cloud request: same account Workshop and private saves, isolated download and explicit conflict selection',async()=>{
 const x=await cp47setup();
 try{
  const {token,otherToken,first,meta}=x,r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first);
  const c=cp47uuid(),initial=cp50save(p,c),cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[initial.metadata.saveSha256]});
  assert.throws(()=>createQaCloudRevisionRequestHandler(x.harness,{...cloud}),/INVALID_QA_CLOUD_HARNESS/);
  const handle=createQaCloudRevisionRequestHandler(x.harness,cloud),base='/v1/qa/cloud';
  const req=(url,method='GET',token=null,body=null,type='application/json',headers={})=>new Request('http://127.0.0.1'+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':type,'Content-Length':String(body.length)}:{}),...headers},...(body?{body}:{})});
  const send=(path,token,data)=>handle(req(base+path,'POST',token,Buffer.from(JSON.stringify(data))));
  const get=(path,token)=>handle(req(base+path,'GET',token));
  const pkg=id=>base+'/revisions/'+id+'/package';
  const put=(id,t,b,headers={})=>handle(req(pkg(id),'PUT',t,b,'application/zip',headers));
  assert.equal((await handle(req('/v1/workshop'))).status,200);
  assert.equal((await get('/saves',null)).status,401);
  assert.equal((await send('/revisions/reserve',null,initial.metadata)).status,401);
  assert.equal((await send('/revisions/reserve',token,{...initial.metadata,ownerId:x.other})).status,400);
  const reservation=await send('/revisions/reserve',token,initial.metadata);assert.equal(reservation.status,200);const a=await reservation.json();
  assert.equal((await get('/revisions/'+a.revisionId+'/package',token)).status,404);
  assert.equal((await put(a.revisionId,otherToken,initial.bytes)).status,404);
  assert.equal((await put(a.revisionId,token,initial.bytes,{'Content-Length':String(initial.bytes.length+1)})).status,409);
  assert.equal((await put(a.revisionId,token,initial.bytes.subarray(0,-1),{'Content-Length':String(initial.bytes.length)})).status,400);
  const uploaded=await put(a.revisionId,token,initial.bytes);assert.equal(uploaded.status,200);assert.equal((await uploaded.json()).outcome,'advanced');
  const device2=x.issue(x.owner);
  const got=await handle(req(pkg(a.revisionId),'GET',device2));assert.equal(got.status,200);assert.equal(got.headers.get('cache-control'),'no-store');assert.equal(got.headers.get('x-content-sha256'),initial.metadata.saveSha256);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()),initial.bytes);
  assert.equal((await handle(req(pkg(a.revisionId),'GET',null))).status,401);
  assert.equal((await handle(req(pkg(a.revisionId),'GET',otherToken))).status,404);
  assert.equal((await handle(req('/v1/workshop/'+c+'/versions/'+a.revisionId+'/package'))).status,404);
  const left=cp50save(p,c,a.revisionId,'left'),right=cp50save(p,c,a.revisionId,'right');
  for(const z of [left,right])cloud.approveSyntheticFixture(z.metadata.saveSha256);
  const b=await (await send('/revisions/reserve',token,left.metadata)).json(),d=await (await send('/revisions/reserve',device2,right.metadata)).json();
  assert.equal((await (await put(b.revisionId,token,left.bytes)).json()).outcome,'advanced');
  assert.equal((await (await put(d.revisionId,device2,right.bytes)).json()).outcome,'conflict');
  const pick={requestId:cp47uuid(),campaignId:c,expectedHead:b.revisionId,alternateRevision:d.revisionId,selectedRevision:d.revisionId};
  assert.equal((await send('/resolve',otherToken,pick)).status,404);
  const resolved=await send('/resolve',token,pick);assert.equal(resolved.status,200);assert.equal((await resolved.json()).selectedRevisionId,d.revisionId);
  const list=await (await get('/saves',device2)).json();assert.equal(list.campaigns[0].headRevisionId,d.revisionId);assert.equal(list.revisions.length,3);assert.ok(!JSON.stringify(list).includes('private-saves/'));
  assert.equal((await (await get('/saves',otherToken)).json()).revisions.length,0);
  assert.equal((await send('/approve',token,{sha256:initial.metadata.saveSha256})).status,404);
 }finally{await x.cleanup();}
});
test('QA cloud request: fail closed on body constraints, credential fields, unapproved saves and stale sessions',async()=>{
 const x=await cp47setup();
 try{
  const {token,first,meta}=x,r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first),cloud=createQaCloudRevisionHarness(x.harness);
  const handle=createQaCloudRevisionRequestHandler(x.harness,cloud),base='http://127.0.0.1/v1/qa/cloud',initial=cp50save(p,cp47uuid()),body=Buffer.from(JSON.stringify(initial.metadata));
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(body.length)};
  const reserve=(data,extra={})=>handle(new Request(base+'/revisions/reserve',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(data.length),...extra},body:data}));
  assert.equal((await handle(new Request(base+'/revisions/reserve',{method:'GET'}))).status,405);
  assert.equal((await reserve(body,{Origin:'https://example.invalid'})).status,403);
  assert.equal((await reserve(body,{Cookie:'qa=x'})).status,403);
  assert.equal((await reserve(body,{'Content-Length':'16385'})).status,413);
  assert.equal((await reserve(body,{'Content-Encoding':'gzip'})).status,400);
  assert.equal((await handle(new Request(base+'/revisions/reserve?owner=bad',{method:'POST',headers,body}))).status,400);
  const a=await (await reserve(body)).json(),pkg=id=>base+'/revisions/'+id+'/package';
  const upload=(id,bytes)=>handle(new Request(pkg(id),{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/zip','Content-Length':String(bytes.length)},body:bytes}));
  const unapproved=await upload(a.revisionId,initial.bytes);assert.equal(unapproved.status,403);assert.deepEqual(await unapproved.json(),{error:{code:'QA_SYNTHETIC_SAVE_NOT_APPROVED'}});
  const credential=cp50save(p,cp47uuid(),null,'credential',{credential:true});cloud.approveSyntheticFixture(credential.metadata.saveSha256);
  const b=await (await reserve(Buffer.from(JSON.stringify(credential.metadata)))).json(),bad=await upload(b.revisionId,credential.bytes);
  assert.equal(bad.status,400);assert.deepEqual(await bad.json(),{error:{code:'CLOUD_CREDENTIAL_FIELD'}});
  assert.equal(cloud.retainedBytes(),0);assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_receipts')).n,0);
  x.sessions.revoke(token);assert.equal((await handle(new Request(base+'/saves',{headers:{Authorization:'Bearer '+token}}))).status,401);
 }finally{await x.cleanup();}
});

import {createQaCommunityClient} from '../admin/qaCommunityClient.mjs';
test('QA community client: same authenticated account, derived reservation identities and exact guest/private downloads',async()=>{
 const x=await cp47setup();
 try{
  const cloud=createQaCloudRevisionHarness(x.harness),handle=createQaCloudRevisionRequestHandler(x.harness,cloud),requests=[];
  const request=async r=>{requests.push({path:new URL(r.url).pathname,auth:r.headers.has('authorization')});return handle(r);};
  const creator=createQaCommunityClient({request,token:x.token}),guest=createQaCommunityClient({request}),other=createQaCommunityClient({request,token:x.otherToken});
  const {sha256,bytes,...meta}=x.meta(x.first);
  await assert.rejects(guest.reservePublication(meta,x.first),{code:'CLIENT_AUTH_REQUIRED'});
  const r=await creator.reservePublication(meta,x.first);assert.equal(r.sha256,sha256);assert.equal(r.bytes,bytes);
  const bad=Buffer.from(x.first);bad[0]^=1;await assert.rejects(creator.uploadPublication(r,bad),{code:'CLIENT_RESERVATION_MISMATCH'});
  const p=await creator.uploadPublication(r,x.first);
  const rows=await guest.searchWorkshop({limit:1});assert.equal(rows[0].versionId,p.versionId);
  assert.deepEqual((await creator.downloadScenario(rows[0])).bytes,x.first);
  assert.deepEqual((await guest.downloadScenario(p)).bytes,x.first);
  const save=cp50save(p,cp47uuid()),{saveSha256,saveBytes,...sm}=save.metadata;
  cloud.approveSyntheticFixture(saveSha256);
  const sr=await creator.reserveSave(sm,save.bytes);assert.equal(sr.saveSha256,saveSha256);assert.equal(sr.saveBytes,saveBytes);
  await creator.uploadSave(sr,save.bytes);
  const ls=await creator.listSaves();assert.equal(ls.revisions.length,1);
  assert.deepEqual((await creator.downloadSave(ls.revisions[0])).bytes,save.bytes);
  await assert.rejects(other.downloadSave(ls.revisions[0]),e=>e.code==='CLOUD_REVISION_NOT_FOUND'&&e.status===404);
  assert.ok(requests.filter(r=>r.path.startsWith('/v1/workshop')).every(r=>!r.auth));
  assert.ok(requests.filter(r=>r.path.startsWith('/v1/qa/')).every(r=>r.auth));
 }finally{await x.cleanup();}
});
test('QA community client: reject tampered bytes, length, stale response identity and redirects without fallback',async()=>{
 const bytes=Buffer.from('abc'),sha256=cp46hash(bytes),row={scenarioId:cp47uuid(),versionId:cp47uuid(),packageBytes:bytes.length,sha256};
 const reply=(data=bytes,headers={})=>new Response(data,{status:200,headers:{'Content-Type':'application/zip','Content-Length':String(bytes.length),'X-Content-SHA256':sha256,...headers}});
 const client=r=>createQaCommunityClient({request:async()=>r,token:'synthetic'});
 await assert.rejects(client(reply(Buffer.from('abd'))).downloadScenario(row),{code:'CLIENT_DOWNLOAD_DIGEST'});
 await assert.rejects(client(reply(Buffer.from('ab'))).downloadScenario(row),{code:'CLIENT_RESPONSE_LENGTH'});
 await assert.rejects(client(reply(Buffer.from('abcd'))).downloadScenario(row),{code:'CLIENT_RESPONSE_LIMIT'});
 await assert.rejects(client(reply(bytes,{'X-Content-SHA256':'0'.repeat(64)})).downloadScenario(row),{code:'CLIENT_DOWNLOAD_HEADERS'});
 await assert.rejects(client(reply(bytes,{'Content-Type':'text/html'})).downloadScenario(row),{code:'CLIENT_DOWNLOAD_HEADERS'});
 await assert.rejects(client(Response.redirect('https://example.invalid')).downloadScenario(row),e=>e.status===302);
 const r={reservationId:cp47uuid(),scenarioId:row.scenarioId,versionId:row.versionId,sha256,bytes:bytes.length};
 const wrong=Response.json({...r,versionId:cp47uuid(),simulation:true,productionAdmissionAllowed:false});
 await assert.rejects(client(wrong).uploadPublication(r,bytes),{code:'CLIENT_PUBLICATION_MISMATCH'});
 const bad=Response.json({error:{code:'untrusted path C:/secret'}},{status:503});
 await assert.rejects(client(bad).downloadScenario(row),e=>e.code==='COMMUNITY_UNAVAILABLE'&&e.status===503);
});

import {createQaNativePackageBridge} from '../admin/qaNativePackageBridge.mjs';
// Test codec double: actual CRC-checked fixture ZIPs, in-memory entry
// accessor for bytes generated here. Native JSZip and native store are
// exercised independently in the source-pinned CP53 smoke.
function cp53codec(){
 const archived=new Map();
 return {
  async zipBundle(files){
   const entries=Object.entries(files).map(([name,value])=>({name,data:typeof value==='string'?value:Buffer.from(value),method:typeof value==='string'?8:0}));
   const bytes=fixture(entries).bytes;archived.set(cp46hash(bytes),new Map(entries.map(e=>[e.name,Buffer.from(e.data)])));return new Blob([bytes]);
  },
  async unzipBundle(bytes){
   const entries=archived.get(cp46hash(bytes));assert.ok(entries);
   return {has:p=>entries.has(p),names:()=>[...entries.keys()],text:async p=>entries.has(p)?entries.get(p).toString('utf8'):null,bytes:async p=>entries.has(p)?Uint8Array.from(entries.get(p)):null};
  },
  splitBundleFiles(b){
   const bundle=structuredClone(b),files={};
   if(bundle.assets.regionsGeojson.mode==='embedded'){
    const a=bundle.assets.regionsGeojson,p='assets/'+a.fileName;files[p]=JSON.stringify(a.data);
    const {data,...rest}=a;bundle.assets.regionsGeojson={...rest,mode:'file',format:'json',file:p};
   }
   return {bundle,files};
  },
  async restoreBundleFiles(b,z){
   const bundle=structuredClone(b);
   for(const [k,a] of Object.entries(bundle.assets))if(a.mode==='file'){
    const {file,format,...rest}=a;bundle.assets[k]={...rest,mode:'embedded',data:JSON.parse(await z.text(file))};
   }
   return bundle;
  }
 };
}
async function cp53fixture(){
 const codec=cp53codec(),bridge=createQaNativePackageBridge(codec),b=manifest();
 embedded(b,'regionsGeojson',refGeo(mapFeature({id:'A'})));
 inlineBinary(b,'regions',nativeMapArchive('regions',nativeMapRaw('regions',['A'])),'application/octet-stream');
 const p=await bridge.buildWorkshopPackage(b,'Synthetic notice');
 const pin={scenarioId:cp47uuid(),versionId:cp47uuid(),sha256:p.sha256,bytes:p.packageBytes};
 const stage=await bridge.stageWorkshop(p.bytes,pin),local=bridge.stagedScenarioBundle(stage);local.scenario.id='qa-local-copy';
 const binding=bridge.bindScenario(stage,local);
 const game=cloudGame();game.scenarioRef={scenarioId:local.scenario.id,scenarioName:local.scenario.name,builtIn:false,missing:false,hubOrigin:null,scenarioBytes:0};
 return {codec,bridge,b,p,pin,stage,local,binding,game};
}
test('QA native package bridge: lifted bytes and exact local scenario identity, never name or tile-size alone',async()=>{
 const x=await cp53fixture(),{bridge,p,pin,stage,local,binding,b,codec}=x;
 assert.equal(stage.dependenciesVerified,false);assert.equal(binding.nativeRuntimeVerified,false);
 const z=await codec.unzipBundle(p.bytes);assert.ok(z.has('assets/regions.geojson'));assert.equal(await z.text('LICENSE.txt'),'Synthetic notice');
 assert.deepEqual(bridge.stagedScenarioBundle(stage).assets,b.assets);
 await assert.rejects(bridge.stageWorkshop(p.bytes,{...pin,sha256:'0'.repeat(64)}),{code:'QA_NATIVE_PACKAGE_IDENTITY'});
 assert.throws(()=>bridge.stagedScenarioBundle({...stage}),{code:'QA_NATIVE_STAGE_REQUIRED'});
 const sameSize=structuredClone(local),tile=Buffer.from(sameSize.assets.regions.data,'base64');tile[tile.length-1]^=1;sameSize.assets.regions.data=tile.toString('base64');
 assert.equal(sameSize.assets.regions.data.length,local.assets.regions.data.length);
 assert.throws(()=>bridge.bindScenario(stage,sameSize),{code:'QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH'});
 const metadata=structuredClone(local);metadata.scenario.name+=' edited';
 assert.throws(()=>bridge.bindScenario(stage,metadata),{code:'QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH'});
 const altered=bridge.stagedScenarioBundle(stage);altered.data.world.changed=true;assert.equal(bridge.stagedScenarioBundle(stage).data.world.changed,undefined);
 const tiled=manifest();tiled.data.world.background={kind:'vector',tiled:{id:'qa-map',version:1}};embedded(tiled,'backgroundData',{geojson:fc(polygon())});
 const t=await bridge.buildWorkshopPackage(tiled,'Synthetic notice');
 await assert.rejects(bridge.stageWorkshop(t.bytes,{...pin,sha256:t.sha256,bytes:t.packageBytes}),{code:'QA_NATIVE_DEPENDENCY_INSTALL_REQUIRED'});
});
test('QA native package bridge: separate cloud projection, exact version/local pin and explicit snapshots',async()=>{
 const {bridge,codec,binding,local,game,pin,p}=await cp53fixture();
 const m={campaignId:cp47uuid(),baseRevisionId:null,gameVersion:'qa-build'},snapshots='[{"id":"qa","state":{"world":{}}}]';
 const make=(overrides={})=>bridge.buildCloudPackage({gameBundle:game,snapshotsText:snapshots,binding,localScenarioExport:local,metadata:m,...overrides});
 const save=await make(),z=await codec.unzipBundle(save.bytes);
 assert.deepEqual(z.names().sort(),['cloud.json','game.json','snapshots.json']);
 assert.equal(await z.text('snapshots.json'),snapshots);
 const projected=JSON.parse(await z.text('game.json'));assert.deepEqual(projected.scenarioRef,{scenarioId:pin.scenarioId,scenarioName:local.scenario.name});
 assert.deepEqual(projected.data,game.data);assert.equal(save.credentialExclusionVerified,false);
 const row={campaignId:m.campaignId,baseRevisionId:null,revisionId:cp47uuid(),sha256:save.sha256,bytes:save.saveBytes};
 const stage=await bridge.stageCloud(save.bytes,row,binding,local);
 const restored=bridge.stagedCloudBundle(stage,local);assert.equal(restored.bundle.scenarioRef.scenarioId,local.scenario.id);assert.equal(restored.snapshotsText,snapshots);assert.deepEqual(restored.bundle.data,game.data);
 restored.bundle.data.world.changed=true;assert.equal(bridge.stagedCloudBundle(stage,local).bundle.data.world.changed,undefined);
 const edited=structuredClone(local);edited.data.world.changed=true;
 assert.throws(()=>bridge.stagedCloudBundle(stage,edited),{code:'QA_NATIVE_LOCAL_SCENARIO_CHANGED'});
 assert.throws(()=>bridge.stagedCloudBundle({...stage},local),{code:'QA_NATIVE_STAGE_REQUIRED'});
 await assert.rejects(make({binding:{...binding}}),{code:'QA_NATIVE_BINDING_REQUIRED'});
 await assert.rejects(make({localScenarioExport:edited}),{code:'QA_NATIVE_LOCAL_SCENARIO_CHANGED'});
 await assert.rejects(make({snapshotsText:undefined}),{code:'QA_NATIVE_SNAPSHOT_EXPLICIT'});
 await assert.rejects(make({gameBundle:{...game,settings:{apiKey:'fixture'}}}),{code:'QA_NATIVE_GAME_DEPENDENCY'});
 const legacy=structuredClone(game);legacy.scenarioRef.hubOrigin={postId:1};await assert.rejects(make({gameBundle:legacy}),{code:'QA_NATIVE_GAME_DEPENDENCY'});
 const secret=structuredClone(game);secret.data.game.apiKey='fixture-only';await assert.rejects(make({gameBundle:secret}),{code:'CLOUD_CREDENTIAL_FIELD'});
 await assert.rejects(bridge.stageCloud(save.bytes,{...row,campaignId:cp47uuid()},binding,local),{code:'QA_NATIVE_CLOUD_PIN_MISMATCH'});
 const other=await bridge.stageWorkshop(p.bytes,{...pin,versionId:cp47uuid()});const otherBinding=bridge.bindScenario(other,local);
 await assert.rejects(bridge.stageCloud(save.bytes,row,otherBinding,local),{code:'QA_NATIVE_CLOUD_PIN_MISMATCH'}); // identical bytes do not replace exact version identity
 const noSnap=await make({snapshotsText:null});assert.deepEqual((await codec.unzipBundle(noSnap.bytes)).names().sort(),['cloud.json','game.json']);
});

import {createQaSyncRegistry,openQaSyncRegistry} from '../admin/qaSyncRegistry.mjs';
import {mkdir as cp54mkdir,rmdir as cp54rmdir} from 'node:fs/promises';
test('QA sync registry: persistence, fresh proofs, exact version mapping and independent local copies',async()=>{
 const x=await cp53fixture(),scope={accountId:cp47uuid(),profileId:cp47uuid()},a=await createQaSyncRegistry(scope,x.bridge);
 try{
  const row=await a.recordScenario(x.binding,x.local);
  assert.equal(row.packageBytes,x.p.packageBytes);assert.equal((await a.snapshot()).generation,1);
  assert.deepEqual(await a.recordScenario(x.binding,x.local),row);assert.equal((await a.snapshot()).generation,1);
  const bridge=createQaNativePackageBridge(x.codec),b=await openQaSyncRegistry(a.root,scope,bridge);
  assert.deepEqual(await b.snapshot(),await a.snapshot());
  await assert.rejects(openQaSyncRegistry(a.root,{...scope,accountId:cp47uuid()},bridge),{code:'QA_SYNC_STATE'});
  const binding=await b.reopenScenario(x.local.scenario.id,x.p.bytes,x.local);
  assert.equal(binding.versionId,x.pin.versionId);
  const edited=structuredClone(x.local);edited.data.world.changed=true;
  await assert.rejects(b.reopenScenario(row.localScenarioId,x.p.bytes,edited),{code:'QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH'});
  await assert.rejects(b.recordScenario({...binding},x.local),{code:'QA_NATIVE_BINDING_REQUIRED'});
  const stage=await bridge.stageWorkshop(x.p.bytes,{...x.pin,versionId:cp47uuid()});
  await assert.rejects(b.recordScenario(bridge.bindScenario(stage,x.local),x.local),{code:'QA_SYNC_LOCAL_BINDING_CONFLICT'});
  const copy=structuredClone(x.local);copy.scenario.id='qa-second-copy';
  const original=await bridge.stageWorkshop(x.p.bytes,x.pin);
  await b.recordScenario(bridge.bindScenario(original,copy),copy);assert.equal((await a.snapshot()).scenarios.length,2);
  const lock=path.join(a.root,'.writer');await cp54mkdir(lock);
  try{await assert.rejects(b.recordScenario(binding,x.local),{code:'QA_SYNC_BUSY'});}finally{await cp54rmdir(lock);}
  const file=path.join(a.root,'qa-sync-registry.json'),raw=await readFile(file),bad=JSON.parse(raw);
  bad.state.generation++;
  await writeFile(file,JSON.stringify(bad));
  await assert.rejects(openQaSyncRegistry(a.root,scope,bridge),{code:'QA_SYNC_CHECKSUM'});
  assert.equal((await readFile(file,'utf8')),JSON.stringify(bad));
  await writeFile(file,raw);
  assert.equal((await b.snapshot()).generation,2);
 }finally{await rm(a.root,{recursive:true,force:true});}
});
test('QA sync registry: revision branch cursor, exact rehydration, stale local data and explicit base CAS',async()=>{
 const x=await cp53fixture(),scope={accountId:cp47uuid(),profileId:cp47uuid()},a=await createQaSyncRegistry(scope,x.bridge);
 try{
  await a.recordScenario(x.binding,x.local);
  const campaignId=cp47uuid(),snapshotsText='[{"id":"qa","state":{"world":{}}}]';
  const make=async(baseRevisionId,game=x.game)=>{
   const p=await x.bridge.buildCloudPackage({gameBundle:game,snapshotsText,binding:x.binding,localScenarioExport:x.local,metadata:{campaignId,baseRevisionId,gameVersion:'qa'}});
   const row={campaignId,baseRevisionId,revisionId:cp47uuid(),sha256:p.sha256,bytes:p.saveBytes};
   return {p,row,stage:await x.bridge.stageCloud(p.bytes,row,x.binding,x.local),game};
  };
  const initial=await make(null);
  const args=(z,expectedRevisionId,overrides={})=>({localGameId:'qa-campaign',stage:z.stage,binding:x.binding,localExport:x.local,game:z.game,snapshotsText,expectedRevisionId,...overrides});
  const first=await a.recordRevision(args(initial,null));
  assert.equal(first.revisionId,initial.row.revisionId);assert.equal((await a.snapshot()).generation,2);
  assert.deepEqual(await a.recordRevision(args(initial,null)),first);
  await assert.rejects(a.recordRevision(args(initial,null,{stage:{...initial.stage}})),{code:'QA_NATIVE_STAGE_REQUIRED'});
  await assert.rejects(a.recordRevision(args(initial,null,{snapshotsText:'[]'})),{code:'QA_NATIVE_LOCAL_GAME_CHANGED'});
  const changed=structuredClone(x.game);changed.data.world.changed=true;
  await assert.rejects(a.recordRevision(args(initial,null,{game:changed})),{code:'QA_NATIVE_LOCAL_GAME_CHANGED'});
  const next=await make(first.revisionId,changed),alternate=await make(first.revisionId);
  const r=await a.recordRevision(args(next,first.revisionId));assert.equal(r.revisionId,next.row.revisionId);
  await assert.rejects(a.recordRevision(args(alternate,first.revisionId)),{code:'QA_SYNC_STALE_CURSOR'});
  await assert.rejects(a.recordRevision(args(alternate,r.revisionId)),{code:'QA_SYNC_BRANCH_MISMATCH'});
  const branch=await a.recordRevision(args(alternate,null,{localGameId:'qa-conflict-copy'}));assert.equal(branch.revisionId,alternate.row.revisionId);
  const bridge=createQaNativePackageBridge(x.codec),b=await openQaSyncRegistry(a.root,scope,bridge),binding=await b.reopenScenario(x.local.scenario.id,x.p.bytes,x.local);
  const verify={localGameId:'qa-campaign',packageBytes:next.p.bytes,binding,localExport:x.local,game:changed,snapshotsText};
  const verified=await b.verifyRevision(verify);assert.equal(verified.localDataProjectionMatched,true);assert.equal(verified.productionSyncVerified,false);
  await assert.rejects(b.verifyRevision({...verify,game:x.game}),{code:'QA_NATIVE_LOCAL_GAME_CHANGED'});
  await assert.rejects(b.verifyRevision({...verify,packageBytes:initial.p.bytes}),{code:'QA_NATIVE_PACKAGE_IDENTITY'});
  assert.equal((await b.snapshot()).generation,4);
 }finally{await rm(a.root,{recursive:true,force:true});}
});

import {createQaNativeCommunityWorkflow} from '../admin/qaNativeCommunityWorkflow.mjs';
import {candidateSource as cp55CandidateSource} from '../admin/qaNativeStorageOverlay.mjs';
test('QA native storage candidate: never apply to an unpinned native source',()=>{
 assert.throws(()=>cp55CandidateSource(Buffer.from('not the reviewed source')),/QA_NATIVE_SOURCE_DRIFT/);
});
async function cp56fixture(){
 const x=await cp53fixture(),scope={accountId:cp47uuid(),profileId:cp47uuid()},registry=await createQaSyncRegistry(scope,x.bridge);
 try{
  await registry.recordScenario(x.binding,x.local);
  const localGameId='qa-source-game',snapshotsText='[{"id":"qa","state":{"world":{}}}]',games=new Map([[localGameId,{bundle:structuredClone(x.game),snapshotsText}]]),imports=new Map(),reservations=new Map(),remote=new Map();
  const stable=v=>JSON.stringify(v,(_k,y)=>y&&typeof y==='object'&&!Array.isArray(y)?Object.fromEntries(Object.keys(y).sort().map(k=>[k,y[k]])):y);
  const store={
   captureQaCommunityGame(id){const g=games.get(id);assert.ok(g);return {simulation:true,localGameId:id,...structuredClone(g)};},
   exportScenarioBundle(id){assert.equal(id,x.local.scenario.id);return structuredClone(x.local);},
   importQaCommunityGame(bundle,snapshots,receipt){
    const id='cloud-'+receipt.requestId,prior=imports.get(id);
    const record={schema:'erafield-qa-native-import/1',receipt:{...receipt},localGameId:id,localContentSha256:cp46hash(stable({scenarioId:receipt.localScenarioId,data:bundle.data,snapshots}))};
    if(prior){assert.deepEqual(prior,record);return {simulation:true,localGameId:id,importReceipt:prior,replayed:true};}
    const game=structuredClone(bundle);game.scenarioRef={...game.scenarioRef,builtIn:false,missing:false,hubOrigin:null};
    games.set(id,{bundle:game,snapshotsText:JSON.stringify(snapshots)});imports.set(id,record);
    return {simulation:true,localGameId:id,importReceipt:record,replayed:false};
   }
  };
  let afterUpload=null,outcome='advanced',uploadCount=0;
  const client={
   async reserveSave(m,bytes){
    const p={...m,saveSha256:cp46hash(bytes),saveBytes:bytes.length};
    if(reservations.has(m.requestId)){const r=reservations.get(m.requestId);assert.deepEqual({...r,revisionId:null},{...p,revisionId:null});return r;}
    const r={...p,revisionId:cp47uuid()};reservations.set(m.requestId,r);return r;
   },
   async uploadSave(r,bytes){
    if(remote.has(r.revisionId))return remote.get(r.revisionId).receipt;
    const receipt={...r,simulation:true,productionAdmissionAllowed:false,outcome};
    remote.set(r.revisionId,{receipt,bytes:Buffer.from(bytes)});uploadCount++;
    if(afterUpload)await afterUpload();return receipt;
   },
   async listSaves(){return {revisions:[...remote.values()].map(({receipt:r})=>({campaignId:r.campaignId,revisionId:r.revisionId,baseRevisionId:r.baseRevisionId,sha256:r.saveSha256,bytes:r.saveBytes}))};},
   async downloadSave(r){return {...r,bytes:Buffer.from(remote.get(r.revisionId).bytes)};}
  };
  const workflow=createQaNativeCommunityWorkflow({store,client,bridge:x.bridge,registry});
  const newMeta=()=>({localGameId,requestId:cp47uuid(),newCampaignId:cp47uuid(),gameVersion:'qa-build'});
  return {...x,registry,store,client,workflow,localGameId,games,imports,remote,newMeta,setAfterUpload:f=>{afterUpload=f;},setOutcome:v=>{outcome=v;},uploadCount:()=>uploadCount,cleanup:()=>rm(registry.root,{recursive:true,force:true})};
 }catch(e){await rm(registry.root,{recursive:true,force:true});throw e;}
}
test('QA native workflow: explicit campaign cursor, immutable preparation, divergent remote outcome and stale branch denial',async()=>{
 const x=await cp56fixture();
 try{
  const {workflow:w,registry,p,localGameId}=x,m=x.newMeta();
  const stage=await w.prepareUpload(m,p.bytes);assert.equal(stage.campaignId,m.newCampaignId);assert.equal(stage.baseRevisionId,null);
  const b=w.preparedBytes(stage);assert.equal(cp46hash(b),stage.sha256);b.fill(0);assert.equal(cp46hash(w.preparedBytes(stage)),stage.sha256);
  await assert.rejects(w.commitUpload({...stage}),{code:'QA_WORKFLOW_PREPARED_REQUIRED'});
  const first=await w.commitUpload(stage);assert.equal(first.remoteAccepted,true);assert.equal(first.registryRecorded,true);
  assert.deepEqual(await w.commitUpload(stage),first);assert.equal(x.uploadCount(),1);
  const cursor=(await registry.snapshot()).revisions[0];assert.equal(cursor.revisionId,first.revisionId);
  await assert.rejects(w.prepareUpload(x.newMeta(),p.bytes),{code:'QA_WORKFLOW_CAMPAIGN_CURSOR'});
  const next=()=>({localGameId,requestId:cp47uuid(),newCampaignId:null,gameVersion:'qa-build'});
  const left=await w.prepareUpload(next(),p.bytes),right=await w.prepareUpload(next(),p.bytes);
  assert.equal(left.baseRevisionId,first.revisionId);
  x.setOutcome('conflict');const conflict=await w.commitUpload(left);assert.equal(conflict.outcome,'conflict');assert.equal(conflict.registryRecorded,true);
  assert.equal((await registry.snapshot()).revisions[0].revisionId,conflict.revisionId);
  await assert.rejects(w.commitUpload(right),{code:'QA_WORKFLOW_STALE_CURSOR'});assert.equal(x.uploadCount(),2);
 }finally{await x.cleanup();}
});
test('QA native workflow: remote acceptance distinct from failed local cursor update; exact retry reconciles without reupload',async()=>{
 const x=await cp56fixture();
 try{
  const {workflow:w,p,registry,localGameId,games}=x,original=structuredClone(games.get(localGameId)),stage=await w.prepareUpload(x.newMeta(),p.bytes);
  x.setAfterUpload(()=>{games.get(localGameId).bundle.data.world.localTurn=true;});
  const partial=await w.commitUpload(stage);assert.equal(partial.remoteAccepted,true);assert.equal(partial.registryRecorded,false);assert.equal(partial.localError,'QA_NATIVE_LOCAL_GAME_CHANGED');
  assert.equal(x.remote.size,1);assert.equal((await registry.snapshot()).revisions.length,0);assert.equal(games.get(localGameId).bundle.data.world.localTurn,true);
  games.set(localGameId,original);
  const repaired=await w.commitUpload(stage);assert.equal(repaired.revisionId,partial.revisionId);assert.equal(repaired.registryRecorded,true);assert.equal(x.uploadCount(),1);
 }finally{await x.cleanup();}
});
test('QA native workflow: committed local import survives registry failure and exact operation replay reconciles',async()=>{
 const x=await cp56fixture();
 try{
  const {workflow:w,p,registry,localGameId,games,imports}=x,stage=await w.prepareUpload(x.newMeta(),p.bytes),saved=await w.commitUpload(stage);
  const m={localScenarioId:x.local.scenario.id,revisionId:saved.revisionId,requestId:cp47uuid()},lock=path.join(registry.root,'.writer');
  await assert.rejects(w.restoreRevision({...m,revisionId:cp47uuid()},p.bytes),{code:'QA_WORKFLOW_REVISION_NOT_LISTED'});
  await cp54mkdir(lock);
  let partial;
  try{partial=await w.restoreRevision(m,p.bytes);}finally{await cp54rmdir(lock);}
  assert.equal(partial.localImportCommitted,true);assert.equal(partial.registryRecorded,false);assert.equal(partial.localError,'QA_SYNC_BUSY');
  assert.equal(imports.size,1);assert.equal(games.size,2);assert.equal((await registry.snapshot()).revisions.length,1);
  const again=await w.restoreRevision(m,p.bytes);assert.equal(again.replayed,true);assert.equal(again.localGameId,partial.localGameId);assert.equal(again.registryRecorded,true);
  assert.equal(imports.size,1);assert.equal((await registry.snapshot()).revisions.length,2);
  assert.deepEqual(games.get(localGameId).bundle,x.game);
  games.get(again.localGameId).bundle.data.world.localEdit=true;
  const changed=await w.restoreRevision(m,p.bytes);assert.equal(changed.registryRecorded,false);assert.equal(changed.localError,'QA_NATIVE_LOCAL_GAME_CHANGED');assert.equal(games.get(again.localGameId).bundle.data.world.localEdit,true);
 }finally{await x.cleanup();}
});

test('QA native scenario install receipt: exact UTF-8 notice bytes and genuine stage/scope',async()=>{
 const x=await cp53fixture(),scope={accountId:cp47uuid(),profileId:cp47uuid()},requestId=cp47uuid(),notice='\uFEFFSynthetic notice\r\nSecond line\r\n';
 const p=await x.bridge.buildWorkshopPackage(x.b,notice),pin={...x.pin,sha256:p.sha256,bytes:p.packageBytes};
 const stage=await x.bridge.stageWorkshop(p.bytes,pin),install=x.bridge.stagedScenarioInstall(stage,scope,requestId);
 assert.equal(install.notice,notice);assert.equal(install.receipt.noticeSha256,cp46hash(Buffer.from(notice)));
 assert.deepEqual(install.receipt,{requestId,...scope,scenarioId:pin.scenarioId,versionId:pin.versionId,packageSha256:pin.sha256,packageBytes:pin.bytes,noticeSha256:cp46hash(Buffer.from(notice))});
 assert.deepEqual(install.bundle.license,x.b.license);install.bundle.scenario.name='changed';
 assert.notEqual(x.bridge.stagedScenarioInstall(stage,scope,requestId).bundle.scenario.name,'changed');
 assert.throws(()=>x.bridge.stagedScenarioInstall({...stage},scope,requestId),{code:'QA_NATIVE_STAGE_REQUIRED'});
 assert.throws(()=>x.bridge.stagedScenarioInstall(stage,{...scope,other:1},requestId),{code:'QA_NATIVE_INSTALL_SCOPE'});
});
test('QA native Workshop workflow: explicit pin, install receipt, partial metadata recovery and no overwrite',async()=>{
 const x=await cp56fixture();
 try{
  const {p,pin,bridge,registry}=x,localCopies=new Map(),receipts=new Map();let calls=0;
  const store={...x.store,exportScenarioBundle(id){if(localCopies.has(id))return structuredClone(localCopies.get(id));return x.store.exportScenarioBundle(id);},
   importQaCommunityScenario(bundle,notice,receipt){
    calls++;const id='workshop-'+receipt.requestId,previous=receipts.get(id);
    if(previous)return {simulation:true,localScenarioId:id,importReceipt:previous,replayed:true};
    const local=structuredClone(bundle);local.scenario.id=id;
    const binding=bridge.bindScenario(x.stage,local),r={schema:'erafield-qa-native-scenario-import/1',receipt:{...receipt},localScenarioId:id,localProjectionSha256:binding.localProjectionSha256};
    localCopies.set(id,local);receipts.set(id,r);
    return {simulation:true,localScenarioId:id,importReceipt:r,replayed:false};
   }};
  const client={...x.client,async downloadScenario(row){assert.equal(row.scenarioId,pin.scenarioId);assert.equal(row.versionId,pin.versionId);return {scenarioId:pin.scenarioId,versionId:pin.versionId,sha256:pin.sha256,bytes:Buffer.from(p.bytes)};}};
  const workflow=createQaNativeCommunityWorkflow({store,client,bridge,registry}),m={requestId:cp47uuid(),scenarioId:pin.scenarioId,versionId:pin.versionId,packageBytes:pin.bytes,sha256:null};
  await assert.rejects(workflow.installWorkshop({...m,sha256:'0'.repeat(64)}),{code:'QA_WORKFLOW_REMOTE_RECEIPT'});assert.equal(calls,0);
  const lock=path.join(registry.root,'.writer');await cp54mkdir(lock);
  let partial;try{partial=await workflow.installWorkshop(m);}finally{await cp54rmdir(lock);}
  assert.equal(partial.localImportCommitted,true);assert.equal(partial.registryRecorded,false);assert.equal(partial.localError,'QA_SYNC_BUSY');
  const fixed=await workflow.installWorkshop({...m,sha256:pin.sha256});
  assert.equal(fixed.replayed,true);assert.equal(fixed.registryRecorded,true);assert.equal(fixed.localScenarioId,partial.localScenarioId);assert.equal(localCopies.size,1);
  assert.equal((await registry.snapshot()).scenarios.length,2);
  localCopies.get(fixed.localScenarioId).data.world.localEdit=true;
  const changed=await workflow.installWorkshop(m);
  assert.equal(changed.registryRecorded,false);assert.equal(changed.localError,'QA_NATIVE_SCENARIO_ROUNDTRIP_MISMATCH');
  assert.equal(localCopies.get(fixed.localScenarioId).data.world.localEdit,true);
 }finally{await x.cleanup();}
});

test('QA cloud dependency listing: exact version pins are scoped and the legacy response stays unchanged',async()=>{
 const x=await cp47setup();
 try{
  const {token,otherToken,first,meta}=x,r=await x.reserve(token,meta(first)),p=await x.finalize(token,r.reservationId,first);
  const initial=cp50save(p,cp47uuid()),cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[initial.metadata.saveSha256]});
  const reserved=await cloud.reserve(token,initial.metadata);await cloud.finalize(token,reserved.revisionId,initial.bytes);
  const normal=await cloud.list(token),pinned=await cloud.listWithDependencies(token);
  assert.equal(normal.revisions[0].scenarioId,undefined);assert.equal(pinned.revisions[0].scenarioId,p.scenarioId);assert.equal(pinned.revisions[0].scenarioVersionId,p.versionId);
  const {scenarioId,scenarioVersionId,...legacy}=pinned.revisions[0];assert.deepEqual(legacy,normal.revisions[0]);assert.deepEqual(pinned.campaigns,normal.campaigns);assert.equal(pinned.chargedBytes,normal.chargedBytes);
  assert.deepEqual(await cloud.listWithDependencies(otherToken),{simulation:true,chargedBytes:0,quotaBytes:50_000_000,campaigns:[],revisions:[]});
  await assert.rejects(cloud.listWithDependencies(null),{code:'SESSION_INVALID'});
  const unverified=x.issue(x.owner,{emailVerified:false});await assert.rejects(cloud.listWithDependencies(unverified),{code:'EMAIL_VERIFICATION_REQUIRED'});
 }finally{await x.cleanup();}
});

test('QA reviewed publication package: exact native source, declaration and notice without remote version identity',async()=>{
 const x=await cp53fixture(),notice='\uFEFFExplicit synthetic review\r\nOriginal notice\r\n';
 const p=await x.bridge.buildWorkshopPackage(x.b,notice);
 const expected={sha256:p.sha256,bytes:p.packageBytes,localScenarioId:x.b.scenario.id,licenseDeclarationSha256:cp46hash(Buffer.from(JSON.stringify(x.b.license))),licenseNoticeSha256:cp46hash(Buffer.from(notice))};
 const fresh=structuredClone(x.b);delete fresh.license;
 const proof=await x.bridge.inspectReviewedWorkshopPackage(p.bytes,expected,fresh);
 assert.equal(proof.simulation,true);assert.equal(proof.productionAdmissionAllowed,false);
 assert.equal(proof.localScenarioId,x.b.scenario.id);assert.equal(proof.notice,notice);assert.deepEqual(proof.license,x.b.license);assert.equal(proof.licenseNoticeSha256,expected.licenseNoticeSha256);assert.equal(proof.versionId,undefined);assert.equal(proof.bundle,undefined);assert.equal(proof.bytes,undefined);
 await assert.rejects(x.bridge.inspectReviewedWorkshopPackage(p.bytes,{...expected,licenseNoticeSha256:'0'.repeat(64)},fresh),{code:'QA_NATIVE_REVIEW_LICENSE_MISMATCH'});
 await assert.rejects(x.bridge.inspectReviewedWorkshopPackage(p.bytes,{...expected,licenseDeclarationSha256:'0'.repeat(64)},fresh),{code:'QA_NATIVE_REVIEW_LICENSE_MISMATCH'});
 await assert.rejects(x.bridge.inspectReviewedWorkshopPackage(p.bytes,expected,x.local),{code:'QA_NATIVE_LOCAL_SCENARIO_CHANGED'});
 const changed=structuredClone(fresh);changed.scenario.name='Different source';
 await assert.rejects(x.bridge.inspectReviewedWorkshopPackage(p.bytes,expected,changed),{code:'QA_NATIVE_LOCAL_SCENARIO_CHANGED'});
 await assert.rejects(x.bridge.inspectReviewedWorkshopPackage(p.bytes,{...expected,sha256:'0'.repeat(64)},fresh),{code:'QA_NATIVE_PACKAGE_IDENTITY'});
});

import {inspectScenarioPackagePresentation} from '../validation/zipEnvelope.mjs';
test('presentation: exact verified description and native date precedence, inline and lifted PNG',async()=>{
 const b=manifest(),png=fixturePng();
 b.scenario.description='A synthetic historical world.\nSecond line.';
 b.scenario.secret='not a public field';b.data.game={startDate:'-0218-03-01',gameDate:'1912-01-01',apiKey:'never project'};
 inlineBinary(b,'cover',png,'image/png');
 const zip=structured(b),r=await inspectScenarioPackagePresentation(zip);
 assert.equal(r.sha256,createHash('sha256').update(zip).digest('hex'));
 assert.deepEqual(Object.keys(r.presentation),['description','startDate','cover']);
 assert.equal(r.presentation.description,b.scenario.description);assert.equal(r.presentation.startDate,'-0218-03-01');
 assert.equal(r.presentation.cover.sha256,createHash('sha256').update(png).digest('hex'));assert.equal(r.presentation.cover.base64,png.toString('base64'));
 assert.ok(!JSON.stringify(r.presentation).includes('never project'));assert.ok(!JSON.stringify(r.presentation).includes('not a public field'));
 const file=liftedBinary(b,'cover');delete b.assets.cover.data;delete b.assets.cover.encoding;
 const lifted=await inspectScenarioPackagePresentation(structured(b,[{name:file,data:png}]));
 assert.deepEqual(lifted.presentation,r.presentation);
 assert.equal((await inspectStructure(zip)).presentation,undefined);
});
test('presentation: bad, oversized, untyped metadata and unsupported artwork are held without inventing fields',async()=>{
 const b=manifest();b.scenario.description='x'.repeat(4001);b.data.game={startDate:{toString:0},gameDate:'1912-01-01'};
 assert.deepEqual((await inspectScenarioPackagePresentation(structured(b))).presentation,{description:null,startDate:null,cover:null});
 b.scenario.description='Line\u0000bad';b.data.game={gameDate:'1912-1-2'};
 inlineBinary(b,'cover',Buffer.alloc(64001),'image/png');
 assert.deepEqual((await inspectScenarioPackagePresentation(structured(b))).presentation,{description:null,startDate:'1912-1-2',cover:null});
 inlineBinary(b,'cover',fixturePng(),'image/jpeg');
 assert.equal((await inspectScenarioPackagePresentation(structured(b))).presentation.cover,null);
 const invalid=Buffer.from(fixturePng());invalid[invalid.length-1]^=1;inlineBinary(b,'cover',invalid,'image/png');
 assert.equal((await inspectScenarioPackagePresentation(structured(b))).presentation.cover,null);
 const zip=structured(b),pending=inspectScenarioPackagePresentation(zip);zip.fill(0);assert.equal((await pending).presentation.startDate,'1912-1-2');
});

const cp68cProof=(profileId,localScenarioId='native-source',over={})=>({profileId,localScenarioId,reviewId:cp47uuid(),reviewEvidenceSha256:'c'.repeat(64),localProjectionSha256:'d'.repeat(64),licenseDeclarationSha256:cp46hash(JSON.stringify(manifest().license)),licenseNoticeSha256:cp46hash('Synthetic test only'),...over});
test('creator source: atomic reservation identity, exact replay, no duplicate creation or cross-profile adoption, forward versions only',async()=>{
 const x=await cp47setup();try{
  const {token,otherToken,first,next,meta,reserveCreator,creatorState,creatorAttempt,finalize,reserve,one,q}=x;
  const profile=cp47uuid(),proof=cp68cProof(profile),m=meta(first);
  assert.equal(await creatorState(token,profile,proof.localScenarioId),null);
  const r=await reserveCreator(token,m,proof);
  assert.deepEqual(await reserveCreator(token,m,proof),r);
  const pending=await creatorState(token,profile,proof.localScenarioId);
  assert.equal(pending.currentVersionId,null);assert.equal(pending.acceptedVersionId,null);assert.equal(pending.latest.requestId,m.requestId);
  assert.equal(pending.latest.finalized,false);assert.equal(pending.latest.live,true);
  await assert.rejects(reserveCreator(token,m,{...proof,localProjectionSha256:'a'.repeat(64)}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserveCreator(token,meta(first),proof),e=>e.code==='23514'&&e.message==='SCENARIO_RESERVATION_ACTIVE');
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenarios')).n,1);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_versions')).n,1);
  assert.equal(await creatorState(otherToken,profile,proof.localScenarioId),null);
  await assert.rejects(creatorAttempt(token,cp47uuid(),m.requestId),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  assert.equal(await creatorAttempt(otherToken,profile,m.requestId),null);
  await assert.rejects(reserve(token,m),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  const p=await finalize(token,r.reservationId,first);
  assert.deepEqual(await finalize(token,r.reservationId,first),p);
  const accepted=await creatorState(token,profile,proof.localScenarioId);
  assert.equal(accepted.acceptedVersionId,p.versionId);assert.equal(accepted.currentVersionId,p.versionId);assert.equal(accepted.latest.finalized,true);
  await assert.rejects(reserveCreator(token,meta(first),proof),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  const updateMeta=meta(next,{scenarioId:p.scenarioId,expectedVersionId:p.versionId}),nextProof=cp68cProof(profile,proof.localScenarioId,{localProjectionSha256:'e'.repeat(64)});
  await assert.rejects(reserveCreator(token,updateMeta,{...nextProof,profileId:cp47uuid()}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserveCreator(token,updateMeta,{...nextProof,localScenarioId:'other-local'}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserve(token,updateMeta),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  const u=await reserveCreator(token,updateMeta,nextProof);assert.equal(u.scenarioId,p.scenarioId);
  const v=await finalize(token,u.reservationId,next);assert.notEqual(v.versionId,p.versionId);
  const current=await creatorState(token,profile,proof.localScenarioId);assert.equal(current.currentVersionId,v.versionId);assert.equal(current.acceptedVersionId,v.versionId);assert.equal(current.latest.localProjectionSha256,nextProof.localProjectionSha256);
  assert.equal((await creatorAttempt(token,profile,m.requestId)).versionId,p.versionId);
  assert.deepEqual(await finalize(token,r.reservationId,first),p);
  assert.equal((await creatorState(token,profile,proof.localScenarioId)).currentVersionId,v.versionId);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.creator_sources')).n,1);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.creator_source_attempts')).n,2);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenarios')).n,1);
  await assert.rejects(q('UPDATE erafield_private.creator_sources SET local_scenario_id=$1',['replaced']),/IMMUTABLE_CREATOR_SOURCE/);
  await assert.rejects(q('DELETE FROM erafield_private.creator_source_attempts'),/IMMUTABLE_CREATOR_ATTEMPT/);
  for(const role of ['anon','authenticated','service_role'])for(const table of ['creator_sources','creator_source_attempts'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE']){
   assert.equal((await one('SELECT has_table_privilege($1,$2,$3) AS allowed',[role,'erafield_private.'+table,privilege])).allowed,false);
  }
 }finally{await x.cleanup();}
});
test('creator source: failed or cancelled first attempt stays a draft, next explicit attempt reuses identity and exact license evidence',async()=>{
 const x=await cp47setup();try{
  const {token,first,meta,reserveCreator,creatorState,creatorAttempt,finalize,one,cancel}=x,profile=cp47uuid(),proof=cp68cProof(profile);
  const m=meta(first),bad={...proof,licenseNoticeSha256:'0'.repeat(64)},r=await reserveCreator(token,m,bad);
  await assert.rejects(finalize(token,r.reservationId,first),{code:'QA_NATIVE_REVIEW_LICENSE_MISMATCH'});
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,0);
  assert.equal((await creatorState(token,profile,proof.localScenarioId)).acceptedVersionId,null);
  await cancel(token,r.reservationId);
  assert.equal((await creatorAttempt(token,profile,m.requestId)).live,false);
  await assert.rejects(reserveCreator(token,m,bad),{code:'RESERVATION_INACTIVE'});
  const n=meta(first),nextProof={...proof,reviewId:cp47uuid()},again=await reserveCreator(token,n,nextProof);
  assert.equal(again.scenarioId,r.scenarioId);assert.notEqual(again.versionId,r.versionId);
  const p=await finalize(token,again.reservationId,first);assert.equal((await creatorState(token,profile,proof.localScenarioId)).acceptedVersionId,p.versionId);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.scenarios')).n,1);
  x.sessions.revoke(token);await assert.rejects(creatorState(token,profile,proof.localScenarioId),{code:'SESSION_INVALID'});
 }finally{await x.cleanup();}
});

test('creator source: private collection has genuine draft, current-version and held states with real aggregate metrics',async()=>{
 const x=await cp47setup();try{
  const {token,otherToken,first,next,meta,reserveCreator,creatorCollection,finalize,q,other,cancel}=x,profile=cp47uuid(),proof=cp68cProof(profile),m=meta(first);
  assert.deepEqual(await creatorCollection(token,profile),[]);
  const r=await reserveCreator(token,m,proof);
  const draft=(await creatorCollection(token,profile))[0];
  assert.deepEqual(draft,{localScenarioId:proof.localScenarioId,scenarioId:r.scenarioId,versionId:null,title:m.title,ordinal:null,packageBytes:first.length,status:'draft',pending:true,metrics:null});
  assert.deepEqual(await creatorCollection(otherToken,profile),[]);assert.deepEqual(await creatorCollection(token,cp47uuid()),[]);
  const p=await finalize(token,r.reservationId,first);
  await q('SELECT erafield_private.set_workshop_rating($1,$2,4)',[other,p.scenarioId]);
  await q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[other,p.scenarioId,p.versionId,cp47uuid()]);
  const published=(await creatorCollection(token,profile))[0];
  assert.deepEqual(published,{...draft,versionId:p.versionId,ordinal:1,status:'published',pending:false,metrics:{ratingCount:1,averageRating:4,verifiedDownloadAccounts:1}});
  const u=await reserveCreator(token,meta(next,{scenarioId:p.scenarioId,expectedVersionId:p.versionId,title:'New revision'}),cp68cProof(profile));
  assert.deepEqual((await creatorCollection(token,profile))[0],{...published,pending:true});
  await cancel(token,u.reservationId);
  assert.deepEqual((await creatorCollection(token,profile))[0],published);
  await q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  assert.deepEqual((await creatorCollection(token,profile))[0],{...published,status:'unavailable',metrics:null});
  await q("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[p.scenarioId]);
  assert.deepEqual((await creatorCollection(token,profile))[0],{...published,status:'unlisted',metrics:null});
  x.sessions.revoke(token);await assert.rejects(creatorCollection(token,profile),{code:'SESSION_INVALID'});
 }finally{await x.cleanup();}
});

test('creator native identity: submitted declaration is separate from review; reused local slug and cross-profile identity are fenced',async()=>{
 const x=await cp47setup();try{
  const {token,first,next,meta,reserveCreator,creatorState,creatorAttempt,finalize,one,q}=x;
  const profile=cp47uuid(),nativeSourceId=cp47uuid(),old=cp68cProof(profile),{reviewEvidenceSha256,...base}=old,proof={...base,nativeSourceId,submissionEvidenceSha256:'f'.repeat(64)};
  const m=meta(first),r=await reserveCreator(token,m,proof);
  assert.deepEqual(await reserveCreator(token,m,proof),r);
  const a=await creatorAttempt(token,profile,m.requestId);assert.equal(a.nativeSourceId,nativeSourceId);assert.equal(a.reviewEvidenceSha256,null);assert.equal(a.submissionEvidenceSha256,proof.submissionEvidenceSha256);
  await assert.rejects(reserveCreator(token,m,{...proof,submissionEvidenceSha256:'e'.repeat(64)}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserveCreator(token,m,old),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserveCreator(token,meta(first),{...proof,profileId:cp47uuid()}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  const p=await finalize(token,r.reservationId,first);
  assert.equal((await creatorState(token,profile,proof.localScenarioId)).nativeSourceId,nativeSourceId);
  const u=meta(next,{scenarioId:p.scenarioId,expectedVersionId:p.versionId});
  await assert.rejects(reserveCreator(token,u,{...proof,nativeSourceId:cp47uuid()}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  await assert.rejects(reserveCreator(token,u,old),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  const np={...proof,reviewId:cp47uuid(),submissionEvidenceSha256:'a'.repeat(64)},v=await reserveCreator(token,u,np);await finalize(token,v.reservationId,next);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.creator_sources')).n,1);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.creator_source_attempts WHERE review_evidence_sha256 IS NULL AND submission_evidence_sha256 IS NOT NULL')).n,2);
  await assert.rejects(q('UPDATE erafield_private.creator_sources SET native_source_id=$1',[cp47uuid()]),/IMMUTABLE_CREATOR_SOURCE/);
  const legacy=await reserveCreator(token,meta(first),cp68cProof(profile,'legacy-source'));
  await finalize(token,legacy.reservationId,first);
  await assert.rejects(reserveCreator(token,meta(next,{scenarioId:legacy.scenarioId,expectedVersionId:legacy.versionId}),{...proof,localScenarioId:'legacy-source',nativeSourceId:cp47uuid()}),{code:'QA_CREATOR_SOURCE_CONFLICT'});
 }finally{await x.cleanup();}
});

import {createQaCreatorSubmission} from '../admin/qaCreatorSubmission.mjs';
test('creator journal: sealed recovery after committed acceptance and lost response, exact independent fixture approval, no duplicate',async()=>{
 const codec=cp53codec(),bridge=createQaNativePackageBridge(codec),bundle=manifest(),sourceId=cp47uuid();
 bundle.scenario={id:'qa-native-creator',name:'Synthetic creator recovery'};
 const license={id:'CC-BY-4.0',name:'Creative Commons Attribution 4.0 International',url:'https://creativecommons.org/licenses/by/4.0/',notice:'The creator licenses only contributions they have authority to license under CC BY 4.0. Third-party content retains its own terms.'};
 // Independently configured exact synthetic fixture, not admission from declaration.
 const notice=['LICENCE','',license.name,license.url,'',license.notice,'Creator attribution: Synthetic author','','Native origin: native-built-in-seed','Seed reference: default','Creator-provided credits (claims, not verified permissions):','','Slot: seed','Attribution: Synthetic seed','Source: Synthetic fixture','Declared rights: third-party','Terms: Synthetic terms','','Default runtime dependencies and underlying third-party material remain subject to independent review. This declaration is not a rights clearance.',''].join('\n');
 const pkg=await bridge.buildWorkshopPackage({...bundle,license},notice);
 const x=await cp47setup({creatorFixture:{sha256:pkg.sha256,license,notice}});let registry;
 try{
  const scope={accountId:x.owner,profileId:cp47uuid()};registry=await createQaSyncRegistry(scope,bridge);
  let arm=false,failed=false,source={status:'candidate',localScenarioId:bundle.scenario.id,sourceId,origin:'native-built-in-seed',seedScenarioId:'default'};
  const store={assertQaCommunityStorageAvailable(){if(arm&&!failed&&x.store.stats().objects>0){failed=true;throw Error('QA_SIMULATED_LOST_AFTER_COMMIT');}},getScenarioCatalog:()=>({scenarios:[{id:bundle.scenario.id,name:bundle.scenario.name}]}),inspectQaCreatorSource:()=>structuredClone(source),captureQaCreatorScenario:()=>({source:structuredClone(source),bundle:structuredClone(bundle),simulation:true,rightsVerified:false})};
  const reopen=async()=>createQaCreatorSubmission({publication:x.harness,store,bridge,registry:await openQaSyncRegistry(registry.root,scope,bridge),token:x.token});
  let a=await reopen(),d=await a.describe({localScenarioId:bundle.scenario.id});
  const m={requestId:cp47uuid(),localScenarioId:bundle.scenario.id,sourceSnapshotSha256:d.sourceSnapshotSha256,title:'Synthetic listing',categories:['historical'],tags:['qa'],author:'Synthetic author',credits:[{slot:'seed',rights:'third-party',attribution:'Synthetic seed',source:'Synthetic fixture',terms:'Synthetic terms'}],acknowledge:'author-rights-declaration'};
  bundle.scenario.name+=' changed';await assert.rejects(a.prepare(m),{code:'QA_CREATOR_SOURCE_STALE'});bundle.scenario.name='Synthetic creator recovery';
  const p=await a.prepare(m);assert.equal(p.sha256,pkg.sha256);assert.equal(p.rightsVerified,false);
  const c={requestId:m.requestId,sha256:p.sha256,submissionEvidenceSha256:p.submissionEvidenceSha256,acknowledge:'public-workshop'};
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations')).n,0);
  a=await reopen();assert.deepEqual((await a.recover()).pending.preview,p);
  bundle.scenario.name+=' later edit';
  arm=true;await assert.rejects(a.confirm(c),/QA_SIMULATED_LOST_AFTER_COMMIT/);assert.equal(failed,true);arm=false;
  const before=await x.creatorAttempt(x.token,scope.profileId,m.requestId);assert.equal(before.finalized,true);
  a=await reopen();assert.equal((await a.recover()).pending.phase,'confirmed');
  await assert.rejects(a.cancel({requestId:m.requestId}),{code:'QA_TRANSFER_CANNOT_CANCEL'});
  const receipt=await a.confirm(c);assert.equal(receipt.versionId,before.versionId);assert.equal(receipt.scenarioId,before.scenarioId);
  a=await reopen();assert.deepEqual(await a.confirm(c),receipt);assert.deepEqual((await a.recover()).pending.receipt,receipt);
  assert.equal((await a.stop({requestId:m.requestId,acknowledge:'no-rollback'})).publicQaAccepted,true);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations')).n,1);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).n,1);
  assert.equal(bundle.scenario.name,'Synthetic creator recovery later edit');
  x.sessions.revoke(x.token);await assert.rejects(a.recover(),{code:'SESSION_INVALID'});
 }finally{if(registry)await rm(registry.root,{recursive:true,force:true});await x.cleanup();}
});

import {readFileSync as cp68eReadFileSync} from 'node:fs';
test('creator journal: changed native incarnation denied; interrupted write-ahead confirmation without ledger row never creates a replacement',async()=>{
 const x=await cp47setup({approve:false}),bridge=createQaNativePackageBridge(cp53codec()),bundle=manifest(),sourceId=cp47uuid();
 bundle.scenario={id:'qa-recovery-gap',name:'Synthetic recovery gap'};
 let registry;
 try{
  const scope={accountId:x.owner,profileId:cp47uuid()};registry=await createQaSyncRegistry(scope,bridge);
  let arm=false,failed=false,source={status:'candidate',localScenarioId:bundle.scenario.id,sourceId,origin:'native-built-in-seed',seedScenarioId:'default'};
  const store={assertQaCommunityStorageAvailable(){
   if(!arm||failed)return;
   const b=cp68eReadFileSync(path.join(registry.root,'qa-creator-journal.bin')),s=JSON.parse(b.subarray(12,12+b.readUInt32LE(8))).body.state;
   if(s.records.find(([id])=>id===s.pending)?.[1].attempted){failed=true;throw Error('QA_SIMULATED_INTERRUPTION_BEFORE_RESERVATION');}
  },getScenarioCatalog:()=>({scenarios:[{id:bundle.scenario.id,name:bundle.scenario.name}]}),inspectQaCreatorSource:()=>structuredClone(source),captureQaCreatorScenario:()=>({source:structuredClone(source),bundle:structuredClone(bundle),simulation:true,rightsVerified:false})};
  const reopen=async()=>createQaCreatorSubmission({publication:x.harness,store,bridge,registry:await openQaSyncRegistry(registry.root,scope,bridge),token:x.token});
  let a=await reopen(),d=await a.describe({localScenarioId:bundle.scenario.id});
  const m={requestId:cp47uuid(),localScenarioId:bundle.scenario.id,sourceSnapshotSha256:d.sourceSnapshotSha256,title:'Synthetic listing',categories:['historical'],tags:[],author:'Synthetic author',credits:[{slot:'seed',rights:'third-party',attribution:'Synthetic seed',source:'Synthetic fixture',terms:'Synthetic terms'}],acknowledge:'author-rights-declaration'};
  const p=await a.prepare(m),c={requestId:m.requestId,sha256:p.sha256,submissionEvidenceSha256:p.submissionEvidenceSha256,acknowledge:'public-workshop'};
  source={...source,sourceId:cp47uuid()};await assert.rejects(a.confirm(c),{code:'QA_CREATOR_SOURCE_CONFLICT'});
  assert.equal((await a.recover()).pending.phase,'prepared');assert.equal(await x.creatorAttempt(x.token,scope.profileId,m.requestId),null);
  source={...source,sourceId};arm=true;await assert.rejects(a.confirm(c),/QA_SIMULATED_INTERRUPTION_BEFORE_RESERVATION/);assert.equal(failed,true);arm=false;
  a=await reopen();assert.equal((await a.recover()).pending.phase,'confirmed');assert.equal(await x.creatorAttempt(x.token,scope.profileId,m.requestId),null);
  await assert.rejects(a.confirm(c),{code:'QA_CREATOR_RECOVERY_REQUIRED'});await assert.rejects(a.cancel({requestId:m.requestId}),{code:'QA_TRANSFER_CANNOT_CANCEL'});
  const stopped=await a.stop({requestId:m.requestId,acknowledge:'no-rollback'});assert.equal(stopped.publicQaAccepted,null);assert.equal(stopped.rollbackPerformed,false);
  a=await reopen();assert.deepEqual(await a.stop({requestId:m.requestId,acknowledge:'no-rollback'}),stopped);assert.equal((await a.recover()).pending,null);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.publication_reservations')).n,0);
 }finally{if(registry)await rm(registry.root,{recursive:true,force:true});await x.cleanup();}
});

import {createQaWorkshopSocial} from '../admin/qaWorkshopSocial.mjs';
test('QA Workshop social: canonical ratings and private bookmarks, exact current version and genuine creator metrics',async()=>{
 const x=await cp47setup();try{
  const service=createQaWorkshopSocial(x.harness),reserve=await x.reserve(x.token,x.meta(x.first)),published=await x.finalize(x.token,reserve.reservationId,x.first),m={scenarioId:published.scenarioId,versionId:published.versionId};
  const publicProfile=await service.run('socialCreator',m,null);assert.equal(publicProfile.scenarioCount,1);assert.equal(publicProfile.ratingCount,0);assert.equal(publicProfile.scenarioDownloadSignals,0);assert.equal(publicProfile.items[0].scenarioId,m.scenarioId);assert.equal(Object.hasOwn(publicProfile.items[0],'creatorId'),false);
  await assert.rejects(service.run('socialState',m,null),{code:'SESSION_INVALID'});
  await assert.rejects(service.run('socialRate',{...m,stars:5},x.token),{code:'SELF_RATING_DENIED'});
  const unverified=x.issue(x.other,{emailVerified:false});await assert.rejects(service.run('socialState',m,unverified),{code:'EMAIL_VERIFICATION_REQUIRED'});
  assert.equal((await service.run('socialState',m,x.otherToken)).ownRating,null);
  await assert.rejects(service.run('socialRate',{...m,stars:0},x.otherToken),{code:'INVALID_SOCIAL_METADATA'});
  await assert.rejects(service.run('socialRate',{...m,stars:5,accountId:x.owner},x.otherToken),{code:'INVALID_SOCIAL_METADATA'});
  const first=await service.run('socialRate',{...m,stars:5},x.otherToken);assert.deepEqual(first.metrics,{ratingCount:1,averageRating:5,verifiedDownloadAccounts:0});
  assert.deepEqual(await service.run('socialRate',{...m,stars:5},x.otherToken),first);
  const changed=await service.run('socialRate',{...m,stars:3},x.otherToken);assert.equal(changed.metrics.ratingCount,1);assert.equal(changed.metrics.averageRating,3);
  assert.equal((await service.run('socialBookmark',{...m,enabled:true},x.otherToken)).bookmarked,true);
  assert.equal((await service.run('socialBookmarks',{},x.otherToken)).items.length,1);assert.deepEqual((await service.run('socialBookmarks',{},x.token)).items,[]);
  await x.q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[x.other,m.scenarioId,m.versionId,cp47uuid()]);
  const profile=await service.run('socialCreator',m,null);assert.equal(profile.ratingCount,1);assert.equal(profile.scenarioDownloadSignals,1);assert.equal(profile.items[0].averageRating,3);
  assert.equal(JSON.stringify(profile).includes('bookmarked'),false);
  const next=await x.reserve(x.token,x.meta(x.next,{scenarioId:m.scenarioId,expectedVersionId:m.versionId})),v2=await x.finalize(x.token,next.reservationId,x.next),n={scenarioId:m.scenarioId,versionId:v2.versionId};
  for(const [op,body] of [['socialState',m],['socialRate',{...m,stars:1}],['socialBookmark',{...m,enabled:false}],['socialCreator',m]])await assert.rejects(service.run(op,body,x.otherToken),{code:'QA_SOCIAL_VERSION_UNAVAILABLE'});
  assert.equal((await service.run('socialState',n,x.otherToken)).ownRating,3);assert.equal((await service.run('socialBookmarks',{},x.otherToken)).items[0].versionId,n.versionId);
  assert.equal((await service.run('socialBookmark',{...n,enabled:false},x.otherToken)).bookmarked,false);
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  await assert.rejects(service.run('socialRate',{...n,stars:1},x.otherToken),{code:'QA_SOCIAL_VERSION_UNAVAILABLE'});
  await assert.rejects(service.run('socialCreator',n,null),{code:'QA_SOCIAL_VERSION_UNAVAILABLE'});
  x.sessions.revoke(x.otherToken);await assert.rejects(service.run('socialBookmarks',{},x.otherToken),{code:'SESSION_INVALID'});
 }finally{await x.cleanup();}
});

import {createQaWorkshopReviews} from '../admin/qaWorkshopReviews.mjs';
test('QA written reviews: immutable version attribution, exact replay, withdrawal and independent moderation',async()=>{
 const x=await cp47setup();try{
  const service=createQaWorkshopReviews(x.harness),run=(op,m,t=x.otherToken)=>service.run(op,m,t);
  const a=await x.reserve(x.token,x.meta(x.first)),v1=await x.finalize(x.token,a.reservationId,x.first),m={scenarioId:v1.scenarioId,versionId:v1.versionId};
  const user=async(name,role='player',linked=false)=>{
   const id=(await x.one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',[name])).account_id;
   if(role!=='player')await x.q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,id]);
   if(linked)await x.q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[id,String(700000000000000000n+BigInt(name.length)),cp47uuid(),x.h]);
   const rev=(await x.one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[id])).rev;
   return {id,token:x.issue(id,{governanceRevision:rev,mfaSatisfied:true}),noMfa:x.issue(id,{governanceRevision:rev})};
  };
  const mod=await user('QA_ReviewModerator','moderator',true),unlinked=await user('QA_UnlinkedMod','moderator'),third=await user('QA_ReviewReader');
  const list=()=>run('reviewList',m,null);
  assert.deepEqual((await list()).items,[]);assert.equal((await list()).total,0);
  assert.deepEqual(await run('reviewOwn',{scenarioId:m.scenarioId}),{simulation:true,scenarioId:m.scenarioId,head:null,held:false,canWrite:true});
  const first={requestId:cp47uuid(),...m,expectedRevisionId:null,body:'A compelling scenario.\nThe borders need attention. <script>alert(1)</script>'};
  await assert.rejects(run('reviewWrite',first,null),{code:'SESSION_INVALID'});
  await assert.rejects(run('reviewWrite',first,x.issue(x.other,{emailVerified:false})),{code:'EMAIL_VERIFICATION_REQUIRED'});
  await assert.rejects(run('reviewWrite',first,x.token),{code:'SELF_REVIEW_DENIED'});
  for(const body of ['','\n ','a'.repeat(2001),'a\u0000b','a\u202eb'])await assert.rejects(run('reviewWrite',{...first,body}),{code:'INVALID_REVIEW_METADATA'});
  const saved=await run('reviewWrite',first);assert.equal(saved.head.revisionId,first.requestId);assert.equal(saved.head.body,first.body);
  assert.deepEqual(await run('reviewWrite',first),saved);
  await assert.rejects(run('reviewWrite',{...first,body:'Different'}),{code:'IDEMPOTENCY_CONFLICT'});
  await assert.rejects(run('reviewWrite',{...first,requestId:cp47uuid()}),{code:'STALE_REVIEW_HEAD'});
  const shown=await list();assert.equal(shown.total,1);assert.equal(shown.items[0].reviewedVersionOrdinal,1);assert.equal(shown.items[0].body,first.body);assert.deepEqual(Object.keys(shown.items[0]).sort(),['revisionId','reviewedVersionId','reviewedVersionOrdinal','authorUsername','body','createdAt'].sort());
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.workshop_ratings')).n,0);
  const report={requestId:cp47uuid(),...m,revisionId:first.requestId,category:'content',explanation:'Synthetic test report'};
  await assert.rejects(run('reviewReport',report),{code:'SELF_REPORT_DENIED'});
  const reported=await run('reviewReport',report,x.token);assert.deepEqual(await run('reviewReport',report,x.token),reported);
  await assert.rejects(run('reviewReport',{...report,requestId:cp47uuid()},x.token),{code:'REVIEW_ALREADY_REPORTED'});
  await assert.rejects(run('reviewModerationList',{},x.token),{code:'STAFF_REQUIRED'});
  await assert.rejects(run('reviewModerationList',{},mod.noMfa),{code:'STAFF_MFA_REQUIRED'});
  await assert.rejects(run('reviewModerationList',{},unlinked.token),{code:'STAFF_DISCORD_REQUIRED'});
  const queue=await run('reviewModerationList',{},mod.token);assert.equal(queue.items[0].body,first.body);
  const second={...first,requestId:cp47uuid(),expectedRevisionId:first.requestId,body:'Revised review'};
  await run('reviewWrite',second);
  const decision={requestId:cp47uuid(),reportId:reported.reportId,outcome:'hide',reason:'Synthetic decision'};
  await assert.rejects(run('reviewModerationDecide',decision,x.token),{code:'STAFF_REQUIRED'});
  // Synthetic governance fixture: creator promoted, linked, but cannot adjudicate own scenario.
  await x.q("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[x.owner]);
  await x.q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[x.owner,'700000000000000099',cp47uuid(),x.h]);
  const rev=(await x.one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[x.owner])).rev,ownerStaff=x.issue(x.owner,{governanceRevision:rev,mfaSatisfied:true});
  await assert.rejects(run('reviewModerationDecide',decision,ownerStaff),{code:'MODERATION_CONFLICT_OF_INTEREST'});
  const decided=await run('reviewModerationDecide',decision,mod.token);assert.deepEqual(await run('reviewModerationDecide',decision,mod.token),decided);
  assert.equal((await list()).items[0].body,second.body); // old revision decision cannot hide replacement
  assert.equal((await run('reviewOwn',{scenarioId:m.scenarioId})).held,true);
  await assert.rejects(run('reviewWrite',{...second,requestId:cp47uuid(),expectedRevisionId:second.requestId}),{code:'REVIEW_MODERATION_HOLD'});
  const report2={...report,requestId:cp47uuid(),revisionId:second.requestId};const r2=await run('reviewReport',report2,third.token);
  await run('reviewModerationDecide',{...decision,requestId:cp47uuid(),reportId:r2.reportId},mod.token);
  assert.equal((await list()).total,0);assert.equal((await x.one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[m.scenarioId])).visibility,'published');
  const withdrawal={...second,requestId:cp47uuid(),expectedRevisionId:second.requestId,body:null};assert.equal((await run('reviewWrite',withdrawal)).head.body,null);
  await assert.rejects(run('reviewWrite',{...first,requestId:cp47uuid(),expectedRevisionId:withdrawal.requestId}),{code:'REVIEW_MODERATION_HOLD'});
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.workshop_review_revisions')).n,3);
  assert.equal((await run('reviewModerationList',{},mod.token)).items.length,0);
  await assert.rejects(x.q('UPDATE erafield_private.workshop_review_revisions SET body=$1 WHERE revision_id=$2',['tamper',first.requestId]),{code:'23514'});
  x.sessions.revoke(x.otherToken);await assert.rejects(run('reviewOwn',{scenarioId:m.scenarioId}),{code:'SESSION_INVALID'});
 }finally{await x.cleanup();}
});
test('QA written reviews: current version fence, historical attribution, dependency revocation and own withdrawal',async()=>{
 const x=await cp47setup();try{
  const service=createQaWorkshopReviews(x.harness),run=(op,m,t=x.otherToken)=>service.run(op,m,t);
  const a=await x.reserve(x.token,x.meta(x.first)),v1=await x.finalize(x.token,a.reservationId,x.first),m={scenarioId:v1.scenarioId,versionId:v1.versionId};
  const first={requestId:cp47uuid(),...m,expectedRevisionId:null,body:'Review of the original version'};await run('reviewWrite',first);
  const b=await x.reserve(x.token,x.meta(x.next,{scenarioId:m.scenarioId,expectedVersionId:m.versionId})),v2=await x.finalize(x.token,b.reservationId,x.next),n={scenarioId:m.scenarioId,versionId:v2.versionId};
  await assert.rejects(run('reviewList',m,null),{code:'REVIEW_VERSION_UNAVAILABLE'});
  assert.equal((await run('reviewList',n,null)).items[0].reviewedVersionId,m.versionId);assert.equal((await run('reviewList',n,null)).items[0].reviewedVersionOrdinal,1);
  await assert.rejects(run('reviewWrite',{...first,requestId:cp47uuid(),expectedRevisionId:first.requestId}),{code:'REVIEW_VERSION_UNAVAILABLE'});
  const edited={...first,...n,requestId:cp47uuid(),expectedRevisionId:first.requestId,body:'Review updated for version two'};await run('reviewWrite',edited);
  assert.equal((await run('reviewList',n,null)).items[0].reviewedVersionOrdinal,2);
  assert.equal((await run('reviewWrite',first)).revisionId,first.requestId);assert.equal((await run('reviewOwn',{scenarioId:n.scenarioId})).head.revisionId,edited.requestId);
  const report={requestId:cp47uuid(),...n,revisionId:edited.requestId,category:'other',explanation:'Synthetic report'};await run('reviewReport',report,x.token);
  await assert.rejects(run('reviewReport',{...report,versionId:m.versionId},x.token),{code:'IDEMPOTENCY_CONFLICT'});
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  await assert.rejects(run('reviewList',n,null),{code:'REVIEW_VERSION_UNAVAILABLE'});
  await assert.rejects(run('reviewWrite',{...edited,requestId:cp47uuid(),expectedRevisionId:edited.requestId}),{code:'REVIEW_VERSION_UNAVAILABLE'});
  assert.equal((await run('reviewOwn',{scenarioId:n.scenarioId})).head.revisionId,edited.requestId);
  const withdraw={...edited,requestId:cp47uuid(),expectedRevisionId:edited.requestId,body:null};assert.equal((await run('reviewWrite',withdraw)).head.body,null);
  assert.equal((await x.one('SELECT count(*)::int AS n FROM erafield_private.workshop_visible_reviews')).n,0);
  for(const role of ['anon','authenticated','service_role']){
   const p=await x.one("SELECT has_table_privilege($1,'erafield_private.workshop_review_revisions','SELECT') AS read,has_function_privilege($1,'erafield_private.write_workshop_review(uuid,uuid,uuid,uuid,uuid,text)','EXECUTE') AS exec",[role]);assert.deepEqual(p,{read:false,exec:false});
  }
 }finally{await x.cleanup();}
});

import {inspectCloudSavePackagePresentation} from '../validation/zipEnvelope.mjs';
test('Cabinet presentation: opt-in projection of exact CRC-checked cloud bytes, no raw state or legacy receipt change',async()=>{
 const g=cloudGame();g.game.name='A campaign across centuries';g.game.description='Private notes';g.data.game={gameDate:'-0218-03-01',round:12,country:'Roman Republic'};g.data.chat=[{text:'Private correspondence'}];
 const b=cloudZip(cloudManifest(),g),ordinary=await inspectCloud(b),extra=await inspectCloudSavePackagePresentation(b);
 const {presentation,...structure}=extra.structure;assert.deepEqual({...extra,structure},ordinary);
 assert.deepEqual(presentation,{name:g.game.name,scenarioName:g.scenarioRef.scenarioName,gameDate:'-0218-03-01',round:12});
 assert.equal(JSON.stringify(extra).includes('Private notes'),false);assert.equal(JSON.stringify(extra).includes('Private correspondence'),false);
 g.game.name='Unsafe\u202ename';g.data.game={gameDate:{date:'1912-01-01'},round:0};
 assert.deepEqual((await inspectCloudSavePackagePresentation(cloudZip(cloudManifest(),g))).structure.presentation,{name:null,scenarioName:g.scenarioRef.scenarioName,gameDate:null,round:null});
});
test('Cabinet listing: names from committed snapshots, exact version availability, private scope and retained branches',async()=>{
 const x=await cp47setup();try{
  const {token,otherToken,first,independent,meta}=x,res=await x.reserve(token,meta(first)),p=await x.finalize(token,res.reservationId,first);
  const c=cp47uuid(),z=cp50save(p,c,null,'Original campaign'),cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[z.metadata.saveSha256]});
  const root=await cloud.reserve(token,z.metadata);assert.equal((await cloud.listForCabinet(token)).revisions.length,0);
  await cloud.finalize(token,root.revisionId,z.bytes);const left=cp50save(p,c,root.revisionId,'Western campaign'),right=cp50save(p,c,root.revisionId,'Eastern campaign');
  for(const z of [left,right])cloud.approveSyntheticFixture(z.metadata.saveSha256);
  const a=await cloud.reserve(token,left.metadata),b=await cloud.reserve(token,right.metadata);await cloud.finalize(token,a.revisionId,left.bytes);await cloud.finalize(token,b.revisionId,right.bytes);
  const list=await cloud.listForCabinet(token),byId=new Map(list.revisions.map(r=>[r.revisionId,r.cabinet]));
  assert.equal(list.campaigns[0].headRevisionId,a.revisionId);assert.equal(byId.get(a.revisionId).presentation.name,'Western campaign');assert.equal(byId.get(b.revisionId).presentation.name,'Eastern campaign');assert.equal(byId.get(b.revisionId).outcome,'conflict');assert.equal(byId.get(root.revisionId).versionOrdinal,1);assert.equal(byId.get(root.revisionId).dependencyStatus,'current');assert.equal(new Date(byId.get(root.revisionId).savedAt).toISOString(),byId.get(root.revisionId).savedAt);
  assert.deepEqual(list.revisions.map(({cabinet,...r})=>r),(await cloud.listWithDependencies(token)).revisions);
  assert.deepEqual(await cloud.listForCabinet(otherToken),{simulation:true,chargedBytes:0,quotaBytes:50_000_000,campaigns:[],revisions:[]});
  await cloud.resolve(token,{requestId:cp47uuid(),campaignId:c,expectedHead:a.revisionId,alternateRevision:b.revisionId,selectedRevision:b.revisionId});
  assert.equal((await cloud.listForCabinet(token)).campaigns[0].headRevisionId,b.revisionId);
  const next=await x.reserve(token,meta(independent,{scenarioId:p.scenarioId,expectedVersionId:p.versionId}));await x.finalize(token,next.reservationId,independent);
  assert.ok((await cloud.listForCabinet(token)).revisions.every(r=>r.cabinet.dependencyStatus==='historical'));
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,x.h]);
  assert.ok((await cloud.listForCabinet(token)).revisions.every(r=>r.cabinet.dependencyStatus==='unavailable'));
  x.sessions.revoke(token);await assert.rejects(cloud.listForCabinet(token),{code:'SESSION_INVALID'});
 }finally{await x.cleanup();}
});

import {PGlite as CabinetRecoveryDb} from '@electric-sql/pglite';
test('Cabinet persistence: owner-bound committed presentation survives database snapshot reopen',async()=>{
 const x=await cp47setup();let reopened;try{
  const {token,otherToken,first,meta,db,q,one}=x,res=await x.reserve(token,meta(first)),p=await x.finalize(token,res.reservationId,first);
  const c=cp47uuid(),z=cp50save(p,c,null,'Private durable name'),cloud=createQaCloudRevisionHarness(x.harness,{syntheticPackages:[z.metadata.saveSha256]});
  const a=await cloud.reserve(token,z.metadata);
  assert.equal((await cloud.findAttempt(token,z.metadata.requestId)).outcome,null);assert.equal(await cloud.findAttempt(otherToken,z.metadata.requestId),null);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.cloud_revision_presentations')).n,0);
  const accepted=await cloud.finalize(token,a.revisionId,z.bytes);assert.deepEqual(await cloud.finalize(token,a.revisionId,z.bytes),accepted);
  const row=await cloud.findAttempt(token,z.metadata.requestId);assert.equal(row.outcome,'advanced');assert.equal(row.revisionId,a.revisionId);assert.equal(row.saveSha256,z.metadata.saveSha256);
  const projection=(await cloud.listForCabinet(token)).revisions[0].cabinet.presentation;assert.equal(projection.name,'Private durable name');
  const record=(owner=x.owner,digest=z.metadata.saveSha256,name=projection.name)=>q('SELECT erafield_private.record_cloud_presentation($1,$2,$3,$4,$5,$6,$7,$8)',[owner,a.revisionId,digest,z.bytes.length,name,projection.scenarioName,projection.gameDate,projection.round]);
  await record();await assert.rejects(record(x.other),/CLOUD_PRESENTATION_BINDING/);await assert.rejects(record(x.owner,'f'.repeat(64)),/CLOUD_PRESENTATION_BINDING/);await assert.rejects(record(x.owner,z.metadata.saveSha256,'Different name'),/IDEMPOTENCY_CONFLICT/);
  const dump=await db.dumpDataDir();reopened=new CabinetRecoveryDb({loadDataDir:dump});
  assert.equal((await reopened.query('SELECT campaign_name FROM erafield_private.cloud_revision_presentations WHERE owner_id=$1 AND revision_id=$2',[x.owner,a.revisionId])).rows[0].campaign_name,projection.name);
  for(const role of ['anon','authenticated','service_role'])assert.deepEqual(await one("SELECT has_table_privilege($1,'erafield_private.cloud_revision_presentations','SELECT') AS read,has_function_privilege($1,'erafield_private.record_cloud_presentation(uuid,uuid,text,integer,text,text,text,bigint)','EXECUTE') AS exec",[role]),{read:false,exec:false});
 }finally{if(reopened)await reopened.close();await x.cleanup();}
});


import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createPackageReadClient} from '../client/packageReadClient.mjs';
test('bound public delivery uses real persistent bytes and canonical SQL revocation fence',async()=>{
 const x=await cp47setup();let disk;
 try{
  const {scenarioId,versionId}=await x.reserve(x.token,x.meta(x.first));
  const reservation=await x.one('SELECT reservation_id FROM erafield_private.publication_reservations WHERE scenario_id=$1 AND version_id=$2',[scenarioId,versionId]);
  await x.finalize(x.token,reservation.reservation_id,x.first);
  const root=path.join(x.root,'persistent-delivery');await probeMkdir(root);
  disk=await createFilesystemObjectStore({root,kind:'public'});
  const expected={scenarioId,versionId,sha256:cp46hash(x.first),bytes:x.first.length};
  await disk.stageScenario(expected,x.first);await disk.close();disk=await createFilesystemObjectStore({root,kind:'public'});
  let reads=0;
  const delivery=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository:createPostgresPublicDeliveryRepository(x.db,{requireDependencyBinding:true}),store:{readScenario:r=>{reads++;return disk.readScenario(r);},readFlag:r=>disk.readFlag(r)}});
  const client=createPackageReadClient({origin:'https://alpha.invalid',publicRequest:delivery,privateRequest:()=>assert.fail()});
  const target={scenarioId,versionId,packageBytes:expected.bytes};
  const got=await client.workshop(target);assert.equal(got.phase,'verified_bytes');assert.deepEqual(got.bytes,x.first);assert.equal(reads,1);
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA persistent delivery hold',$2)",[x.tileHash,x.h]);
  assert.equal((await client.workshop(target)).phase,'not_available');assert.equal(reads,1);
  assert.deepEqual((await disk.readScenario(expected)).bytes,x.first);
 }finally{if(disk)await disk.close();await x.cleanup();}
});


import {createWorkshopAdmissionInspector} from '../api/workshopAdmissionInspector.mjs';
test('writer admission inspector binds real archive, local dependency plan and independent assessment; partial and revoked evidence fails closed',async()=>{
 const x=await cp47setup();try{
  const a=await x.reserve(x.token,x.meta(x.first));
  const license=x.policy.licenses[0],h=x.h;
  const r={...x.meta(x.first),scenarioId:a.scenarioId,versionId:a.versionId,reservationId:a.reservationId,ownerId:x.owner,profileId:cp47uuid(),localScenarioId:'fixture-world',nativeSourceId:cp47uuid(),reviewId:cp47uuid(),localProjectionSha256:h,licenseDeclarationSha256:license.declarationSha256,licenseNoticeSha256:license.noticeSha256,submissionEvidenceSha256:h,kind:'new',finalized:false,live:true,cancelled:false,visibility:'draft',currentVersionId:null};
  const permanentHoldProfile=JSON.parse(await readFile(new URL('../qa-fixtures/cp46-publication-policy-blocked.json',import.meta.url)));
  let approved=false,calls=0;
  const inspect=createWorkshopAdmissionInspector({db:x.db,runtimeProfile:x.profile,paths:x.paths,policyProfile:x.policy,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(x.policy).policyProfileSha256,permanentHoldProfile,assess:async({binding,readiness,plan})=>{
   calls++;assert.equal(plan.admissionAllowed,false);assert.equal(readiness.policyPrerequisitesMatched,true);
   return {schema:'erafield-workshop-admission-assessment/1',...binding,validationEvidenceSha256:h,policyEvidenceSha256:h,creatorAttestationVerified:approved,fullTechnicalValidationVerified:approved,rightsVerified:approved,nativeImportVerified:approved};
  }});
  await assert.rejects(inspect(r,x.first),{code:'WORKSHOP_ADMISSION_UNVERIFIED'});
  approved=true;const e=await inspect(r,x.first);assert.equal(cp46hash(e.planText),e.planSha256);assert.match(e.validationSha256,/^[a-f0-9]{64}$/);assert.match(e.policySha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(await inspect(r,x.first),e);assert.equal(calls,3);
  await assert.rejects(inspect({...r,licenseNoticeSha256:'f'.repeat(64)},x.first),{code:'WORKSHOP_LICENSE_MISMATCH'});
  await assert.rejects(inspect(r,x.next),{code:'PACKAGE_IDENTITY_MISMATCH'});
  await x.q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[x.tileHash,h]);
  await assert.rejects(inspect(r,x.first),{code:'PUBLICATION_POLICY_BLOCKED'});assert.equal(calls,3);
 }finally{await x.cleanup();}
});

import {readdir as writerReaddir} from 'node:fs/promises';
import {createPostgresContentWriterRepository as writerRepository} from '../api/postgresContentWriterRepository.mjs';
import {createContentWriterCoordinator as writerCoordinator} from '../api/contentWriterService.mjs';
import {createContentWriterRequestHandler as writerHandler} from '../api/contentWriterRequestHandler.mjs';

test('release writer Workshop HTTP lifecycle: restricted SQL, actual admission inspection, persistent immutable bytes, lost commit recovery, update and revoked delivery',async()=>{
 const x=await cp47setup();let db,restored,pub,priv;
 try{
  db=new CabinetRecoveryDb();
  const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',ownerRole='erafield_migration_owner';
  const sqlDir=new URL('../database/',import.meta.url),accessDir=new URL('../database/access/',import.meta.url);
  await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
  for(const name of (await writerReaddir(sqlDir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(name,sqlDir),'utf8'));
  const subject=cp47uuid(),sessionId=cp47uuid(),otherSubject=cp47uuid(),otherSession=cp47uuid();
  const q=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await q(s,p)).rows[0];
  const owner=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Writer_QA') RETURNING account_id")).account_id;
  const other=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Writer_Other_QA') RETURNING account_id")).account_id;
  for(const [sub,id] of [[subject,owner],[otherSubject,other]])await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,sub,id]);
  await registerRuntimeDefaultProfile(db,x.profile);
  const registry=await x.one('SELECT asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=$1',[x.tileHash]);
  await q('INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,$2,$3,$4,$5,$6)',Object.values(registry));
  await q("INSERT INTO erafield_private.scenario_tiled_names(map_key,map_version,asset_sha256) VALUES('qa-lifecycle',1,$1)",[x.tileHash]);
  await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
  const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
  const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
  assert.ok(shape);await db.exec(JSON.parse(shape[1]));
  for(const [sub,sid] of [[subject,sessionId],[otherSubject,otherSession]]){
   await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[sub]);
   await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sid,sub]);
   await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sid]);
  }
  for(const name of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql','content_writer_candidate.sql'])await db.exec(await readFile(new URL(name,accessDir),'utf8'));
  assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_content_login'")).rolcanlogin,false);
  // Only this disposable DB is enabled. No password, network or hosted role.
  await db.exec('ALTER ROLE erafield_content_login LOGIN; SET SESSION AUTHORIZATION erafield_content_login;');
  let dropped=false;
  const pool={connect:async()=>{
   let finalizing=false;
   return {async query(sql,args=[]){
    if(sql.includes('erafield_content_bridge.finalize_workshop('))finalizing=true;
    if(sql.startsWith('SET LOCAL statement_timeout')){await db.exec(sql);return {rows:[]};}
    const result=await db.query(sql,args);
    if(sql==='COMMIT'){
     if(finalizing&&!dropped){dropped=true;throw Error('fixture lost commit acknowledgement');}
     return {...result,command:'COMMIT'};
    }
    return result;
   },release(){}};
  }};
  const context=(accountId,sub,sid)=>({issuer,subject:sub,sessionId:sid,accountId,governanceRevision:'0',aal2:false,expiresEpoch:Math.floor(Date.now()/1000)+300});
  const contexts=new Map([['qa.owner.token',context(owner,subject,sessionId)],['qa.other.token',context(other,otherSubject,otherSession)]]);
  const snapshots=new Map([...contexts].map(([k,v])=>[k,{accountId:v.accountId,governanceRevision:v.governanceRevision}]));
  const authority={resolve:async t=>snapshots.get(t)??null,isCurrent:async(t,s)=>snapshots.get(t)===s,currentWriteContext:async(t,s)=>snapshots.get(t)===s?contexts.get(t):null};
  const publicRoot=path.join(x.root,'writer-public'),privateRoot=path.join(x.root,'writer-private');await probeMkdir(publicRoot);await probeMkdir(privateRoot);
  pub=await createFilesystemObjectStore({root:publicRoot,kind:'public'});priv=await createFilesystemObjectStore({root:privateRoot,kind:'private'});
  const permanentHoldProfile=JSON.parse(await readFile(new URL('../qa-fixtures/cp46-publication-policy-blocked.json',import.meta.url)));
  let approved=false,assessments=0;
  // The actual inspector reads a separate disposable registry initialized with
  // identical pinned profile/asset rows. Writer SQL rechecks its own registry.
  const inspectWorkshop=createWorkshopAdmissionInspector({db:x.db,runtimeProfile:x.profile,paths:x.paths,policyProfile:x.policy,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(x.policy).policyProfileSha256,permanentHoldProfile,assess:async({binding,plan})=>{
   assessments++;assert.equal(plan.admissionAllowed,false);
   return {schema:'erafield-workshop-admission-assessment/1',...binding,validationEvidenceSha256:x.h,policyEvidenceSha256:x.h,creatorAttestationVerified:approved,fullTechnicalValidationVerified:approved,rightsVerified:approved,nativeImportVerified:approved};
  }});
  const writer=writerCoordinator({repository:writerRepository(pool),sessionAuthority:authority,publicStore:pub,privateStore:priv,inspectWorkshop,assessCloud:()=>assert.fail('no cloud writes')});
  const origin='https://alpha.invalid',prefix='/v1/workshop/publications',handle=writerHandler({origin,writer});
  const call=(target,method,input=null,token='qa.owner.token',media='application/json',headers={})=>handle(new Request(origin+target,{method,headers:{Authorization:'Bearer '+token,...(input?{'Content-Type':media,'Content-Length':String(input.length)}:{}),...headers},...(input?{body:input}:{})}));
  const reserve=async m=>{const r=await call(prefix+'/reserve','POST',Buffer.from(JSON.stringify(m)));const value=await r.json();assert.equal(r.status,200,JSON.stringify(value));return value;};
  const license=x.policy.licenses[0],m={...x.meta(x.first),profileId:cp47uuid(),localScenarioId:'writer-fixture',nativeSourceId:cp47uuid(),reviewId:cp47uuid(),localProjectionSha256:x.h,licenseDeclarationSha256:license.declarationSha256,licenseNoticeSha256:license.noticeSha256,submissionEvidenceSha256:x.h};
  const first=await reserve(m),firstPath=prefix+'/'+first.reservationId+'/package',firstAttempt=prefix+'/attempts/'+m.requestId;
  assert.equal(first.phase,'reserved');assert.deepEqual(await reserve(m),first);
  assert.equal((await call(firstPath,'PUT',x.first,'qa.other.token','application/zip')).status,404);
  assert.equal((await call(firstPath,'PUT',x.first,'qa.owner.token','application/zip',{'Content-Length':String(x.first.length+1)})).status,409);
  assert.equal((await call(firstPath,'PUT',x.first,'qa.owner.token','application/zip')).status,403);
  assert.equal(pub.stats().objects,0);approved=true;
  const uncertain=await call(firstPath,'PUT',x.first,'qa.owner.token','application/zip');
  assert.equal(uncertain.status,503);assert.deepEqual(await uncertain.json(),{error:{code:'WRITE_RECONCILIATION_REQUIRED'}});
  const committed=await (await call(firstAttempt,'GET')).json();assert.equal(committed.phase,'committed');assert.equal(committed.currentVersionId,first.versionId);
  assert.deepEqual(await (await call(firstPath,'PUT',x.first,'qa.owner.token','application/zip')).json(),committed);
  assert.equal(pub.stats().objects,1);assert.equal(assessments,2);
  assert.equal((await call(firstAttempt,'GET',null,'qa.other.token')).status,404);
  const updateMeta={...m,requestId:cp47uuid(),reviewId:cp47uuid(),scenarioId:first.scenarioId,expectedVersionId:first.versionId,sha256:cp46hash(x.next),bytes:x.next.length};
  const update=await reserve(updateMeta);
  assert.equal(update.scenarioId,first.scenarioId);assert.notEqual(update.versionId,first.versionId);
  const updateResult=await call(prefix+'/'+update.reservationId+'/package','PUT',x.next,'qa.owner.token','application/zip');
  const updated=await updateResult.json();assert.equal(updateResult.status,200,JSON.stringify(updated));assert.equal(updated.phase,'committed');assert.equal(updated.currentVersionId,update.versionId);
  const prior=await (await call(firstAttempt,'GET')).json();assert.equal(prior.phase,'committed');assert.equal(prior.currentVersionId,update.versionId);
  assert.equal(pub.stats().objects,2);assert.equal(priv.stats().objects,0);assert.equal(assessments,3);
  // Close the restricted SQL session, reopen the persisted engine snapshot
  // as local administrative fixture for independent delivery/revocation checks.
  const persisted=await db.dumpDataDir();await db.close();db=null;
  restored=new CabinetRecoveryDb({loadDataDir:persisted});await restored.waitReady;
  await restored.exec('ALTER ROLE erafield_content_login NOLOGIN;');
  await pub.close();pub=await createFilesystemObjectStore({root:publicRoot,kind:'public'});
  assert.equal((await restored.query('SELECT count(*)::int AS n FROM erafield_private.scenario_admissions')).rows[0].n,2);
  const delivery=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository:createPostgresPublicDeliveryRepository(restored,{requireDependencyBinding:true}),store:pub});
  const client=createPackageReadClient({origin,publicRequest:delivery,privateRequest:()=>assert.fail()});
  const target=r=>({scenarioId:r.scenarioId,versionId:r.versionId,packageBytes:r.bytes});
  assert.equal((await client.workshop(target(first))).phase,'not_available');
  const got=await client.workshop(target(update));assert.equal(got.phase,'verified_bytes');assert.deepEqual(got.bytes,x.next);
  await restored.query("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'Synthetic release writer hold',$2)",[x.tileHash,x.h]);
  assert.equal((await client.workshop(target(update))).phase,'not_available');
  assert.deepEqual((await pub.readScenario({scenarioId:update.scenarioId,versionId:update.versionId,sha256:update.sha256,bytes:update.bytes})).bytes,x.next);
 }finally{if(db)await db.close();if(restored)await restored.close();if(pub)await pub.close();if(priv)await priv.close();await x.cleanup();}
});

test('Beta lifted region budget is specific, bounded, and retains strict geometry and JSON checks',async()=>{
 const b=manifest(),name=lifted(b,'regionsGeojson'),g=fc(polygon());
 g.features[0].properties.padding='x'.repeat(32_000_000);
 const extra=[{name:'assets/'+name,data:JSON.stringify(g),method:8}];
 const r=await checkContent(b,extra);assert.equal(r.structure.jsonContent.rightsVerified,false);
 await denyContent(b,'LIFTED_JSON_SIZE_LIMIT',[{name:'assets/'+name,data:'{}',method:8,size:JSON_CONTENT_LIMITS.regionBytes+1}]);
 g.features[0].geometry.coordinates[0][0]=[0,'bad'];
 await denyContent(b,'INVALID_MAP_POSITION',[{name:'assets/'+name,data:JSON.stringify(g),method:8}]);
});
test('Beta silent native playlist carries no external music dependency',async()=>{
 const b=manifest();b.scenario.music={loading:[],game:[],atWar:[],battle:[],volume:{loading:0,game:0,atWar:0,battle:0}};
 const {collectScenarioDependencyRequirements}=await import('../validation/scenarioDependencies.mjs');
 assert.deepEqual(collectScenarioDependencyRequirements(b).unsupported,[]);
 b.scenario.music.battle.push('https://example.invalid/audio');assert.deepEqual(collectScenarioDependencyRequirements(b).unsupported,['scenario.music']);
});
