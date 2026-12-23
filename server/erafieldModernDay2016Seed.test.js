import fs from 'node:fs';
import {packRegions} from '../scripts/desktop/packed-map.mjs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {validateStyleMin} from '@maplibre/maplibre-gl-style-spec';
import {buildPhysicalAtlasStyle,PHYSICAL_ATLAS_STYLES} from '../src/Game/Map/physicalAtlas.js';
import {hasExactRegionTileIdentity} from '../src/Game/Map/vnext/regionTileAuthority.js';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),seed=path.join(root,'server/seed/default'),sha=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const geoHash='f66640688913f256deb1d23699b4459a688df38f8843153b6656daddea759acd',oldHash='34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a',stamp='erafield-modern-day-2016-v2';
const legacyFile=path.join(root,'server/seed/earlier/modern-day-world-2026-10-v1.geojson');
const storeUrl=pathToFileURL(path.join(root,'server/libraryStore.js')).href;
const sourceGeo=()=>read(path.join(seed,'modern-day-2016','regions.geojson'));
const writeJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
const profile=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'erafield-modern2016-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const run=(dir,body,seedDir=seed)=>{
 const s='import fs from "node:fs"; import path from "node:path"; import assert from "node:assert/strict"; import {createHash} from "node:crypto"; const sha=b=>createHash("sha256").update(b).digest("hex"); const store=await import('+JSON.stringify(storeUrl)+'); const dir=process.env.OH_DATA_DIR; '+body;
 return execFileSync(process.execPath,['--input-type=module','-e',s],{cwd:root,env:{...process.env,OH_DATA_DIR:dir,OH_BUILT_IN_SEED_DIR:seedDir},encoding:'utf8',maxBuffer:8*1024*1024});
};
test('authored default bytes, complete identity and ownership correspondence, original licensing',()=>{
 const bytes=fs.readFileSync(path.join(seed,'modern-day-2016','regions.geojson')),g=JSON.parse(bytes),w=read(path.join(seed,'world.json')),game=read(path.join(seed,'game.json'));
 assert.equal(sha(bytes),geoHash);assert.equal(g.features.length,4719);assert.equal(w.builtInMap,stamp);assert.equal(game.startDate,'2016-01-01');assert.equal(game.gameDate,game.startDate);
 const ids=new Set(g.features.map(f=>f.properties.id));assert.equal(ids.size,4719);assert.equal(Object.keys(w.regionOwnershipOverrides).length,4687);
 for(const f of g.features){const p=f.properties;assert.equal(w.regionOwnershipOverrides[p.id]??'',p.owner);if(p.owner){assert.ok(w.ownerCodes.includes(p.owner));assert.ok(w.polityOverrides[p.owner]);}}
 assert.ok(Object.keys(w.regionOwnershipOverrides).every(id=>ids.has(id)));
 assert.equal(sha(fs.readFileSync(legacyFile)),oldHash);
 const cityBytes=fs.readFileSync(path.join(seed,"modern-day-2016/cities.geojson"));
 assert.equal(sha(cityBytes),"02c2fc6b86777ceb6a21268f14a8d0d7a5f8858653cbf6352b6bcf9381868564");
 const cities=JSON.parse(cityBytes).features;
 assert.equal(cities.length,5000);
 const capitals=cities.filter(city=>city.properties.capital==='primary');
 assert.equal(w.ownerCodes.length,202);
 assert.deepEqual(capitals.map(c=>c.properties.country).sort(),[...w.ownerCodes].sort());
 assert.deepEqual(Object.keys(w.countryStats).sort(),[...w.ownerCodes].sort());
 for(const {properties:city} of capitals)assert.equal(city.name,w.countryStats[city.country].capital,city.country);
 assert.equal(Object.hasOwn(w,'nationalTreasury'),false);
 const stats=read(path.join(seed,'stats.json'));
 assert.ok(!stats.sections.flatMap(section=>section.stats).some(s=>s.key==='nationalTreasury'||s.nativeMetric==='treasuryCash'));
 assert.ok(!stats.layout.widgets.some(widget=>widget.metricKey==='nationalTreasury'));
 assert.ok(cities.every(city=>Number.isFinite(city.properties.population)&&city.properties.population>0));
 assert.equal(sha(fs.readFileSync(path.join(seed,"cover-image.bin"))),"b112a82e527be4e87bce5ae38addf216771a46bd1b09d78ecdee5e41c85b1972");
 const provenance=read(path.join(seed,'MODERN_DAY_SOURCE.json'));assert.equal(provenance.sourceArchiveSha256,'5149f3de3faed978e54eeb4a1b3b57fab5ddb4cf56843205c42abb085ec1da93');
 assert.equal(sha(fs.readFileSync(path.join(seed,'LICENSE.txt'))),'80942bcaad041e6f09ab48e3c0609e3e8990170f08ee35c95e85ddfcba26df5b');
 assert.equal(hasExactRegionTileIdentity(g.features.map(f=>({id:f.properties.id})),ids,geoHash),false);
});
test('the previous 2016 map and its attribution match their original receipt',()=>{
 const base=path.join(seed,'../earlier/erafield-modern-day-2016-v1');
 const receipt=read(base+'.json');
 for(const [suffix,source] of [['.geojson','assets/regions.geojson'],['.LICENSE.txt','LICENSE.txt']]){
   const bytes=fs.readFileSync(base+suffix);
   const pin=receipt.sourceFiles.find(row=>row.path===source);
   assert.equal(bytes.length,pin.bytes);
   assert.equal(sha(bytes),pin.sha256);
 }
});
test('native fresh default campaign reads exact authored geometry, dates and accompanying data',t=>{
 const dir=profile(t);
 run(dir, String.raw`
 store.ensureScenarioStore();const d=store.getScenarioDetails("default");
 assert.equal(d.scenario.name,"modern day");assert.equal(d.data.game.gameDate,"2016-01-01");assert.equal(d.data.world.builtInMap,"erafield-modern-day-2016-v2");assert.equal(Object.keys(d.data.world.regionOwnershipOverrides).length,4687);
 assert.equal(d.scenario.heroTitle,"modern day");
 assert.equal(Object.keys(d.data.world.politicalActors.byPolity).length,202);
 assert.equal(Object.keys(d.data.world.institutions.byId).length,29);
 assert.equal(Object.keys(d.data.world.startingStatBaselines).length,202);
 const sd=path.join(dir,"scenarios/default");const seed=process.env.OH_BUILT_IN_SEED_DIR;
 for(const f of ["regions.geojson","cities.geojson","flags.json","colors.json","tags.json","stats.json","institution-logos.json","cover-image.bin","prompts.json"])assert.equal(sha(fs.readFileSync(path.join(sd,f))),sha(fs.readFileSync(path.join(seed,f.endsWith(".geojson")?"modern-day-2016":"",f))),f);
 const g=store.createGame({id:"qa-new-2016",scenarioId:"default",name:"QA 2016",setActive:true,gamePatch:{country:"Latvia",difficulty:"hard",economicDisplayCurrency:"EUR"}});
 assert.equal(g.data.game.economicDisplayCurrency,"EUR");
 assert.equal(store.getGameDetails("qa-new-2016").data.game.economicDisplayCurrency,"EUR");
 assert.equal(g.data.game.country,"Republic of Latvia");assert.equal(g.data.game.gameDate,"2016-01-01");assert.equal(g.data.game.round,1);
 const asset=store.resolveRuntimeGeojsonAsset("regionsGeojson");assert.equal(sha(fs.readFileSync(asset.sourcePath)),"f66640688913f256deb1d23699b4459a688df38f8843153b6656daddea759acd");
 assert.equal(Object.keys(g.data.world.regionOwnershipOverrides).length,4687);
 const clone=store.createScenario({id:"qa-new-workshop",name:"QA new workshop"});
 const cloneMap=path.join(dir,"scenarios",clone.scenario.id,"regions.geojson");assert.equal(sha(fs.readFileSync(cloneMap)),sha(fs.readFileSync(asset.sourcePath)));
 const keys=["actions","chat","events","game","colors","world"];
 const base=Object.fromEntries(keys.map(key=>[key,store.readRuntimeJsonAsset(key).data]));
 assert.deepEqual(base.events,[]);
 const stamp={country:base.game.country,revision:0,round:1,gameDate:base.game.gameDate};
 const committed=store.writeRuntimeTurnState({...base,expectedGameId:"qa-new-2016",expectedTurnActor:stamp,
   game:{...base.game,round:2,gameDate:"2016-02-01"},events:[{id:"check",date:"2016-02-01",title:"QA event"}]});
 assert.deepEqual(committed.assets.colors,base.colors);
 assert.deepEqual(store.readRuntimeJsonAsset("events").data,committed.assets.events);
 assert.equal(store.readRuntimeJsonAsset("game").data.round,2);
 assert.equal(store.readRuntimeJsonAsset("world").data.builtInMap,"erafield-modern-day-2016-v2");
 `);
});
for (const previousStamp of ['modern-day-world-2026-10-v1','erafield-modern-day-2026-v2','erafield-modern-day-2026-v3','erafield-modern-day-2016-v1'])
test('previous default with explicit map is forked and existing campaign content remains intact: '+previousStamp,t=>{
 let installerSeed=seed;
 if(previousStamp==='erafield-modern-day-2016-v1'){
  installerSeed=path.join(profile(t),'seed');
  const raw=path.join(seed,'modern-day-2016/regions.geojson');
  fs.cpSync(seed,installerSeed,{recursive:true,filter:file=>file!==raw});
  fs.writeFileSync(path.join(installerSeed,'modern-day-2016/regions.geojson.gz'),packRegions(fs.readFileSync(raw)));
 }
 const dir=profile(t),old=path.join(dir,'scenarios/default'),gameDir=path.join(dir,'games/qa-old');fs.mkdirSync(old,{recursive:true});
 const previousMap=previousStamp==='erafield-modern-day-2016-v1'?path.join(seed,'../earlier',previousStamp+'.geojson'):previousStamp==='erafield-modern-day-2026-v3'?path.join(seed,'regions.geojson'):legacyFile;
 const previousHash=sha(fs.readFileSync(previousMap));
 fs.copyFileSync(previousMap,path.join(old,'regions.geojson'));
 const when='2026-10-01T00:00:00.000Z';
 writeJson(path.join(old,'scenario.json'),{id:'default',name:'Modern Day',createdAt:when,updatedAt:when});
 const oldWorld={ownerSchema:4,builtInMap:previousStamp,customRegions:true,regionOwnershipOverrides:{'LVA.3_1':'Latvia'}};
 writeJson(path.join(old,'world.json'),oldWorld);
 writeJson(path.join(old,'game.json'),{country:'Latvia',startDate:'2026-01-01',gameDate:'2026-01-01'});
 writeJson(path.join(dir,'scenario-manifest.json'),{order:['default'],selectedScenarioId:'default',version:2});
 writeJson(path.join(gameDir,'game-instance.json'),{id:'qa-old',scenarioId:'default',name:'QA old',createdAt:when,updatedAt:when});
 writeJson(path.join(gameDir,'game.json'),{country:'Latvia',startDate:'2026-01-01',gameDate:'2027-03-01',round:12});
 writeJson(path.join(gameDir,'world.json'),oldWorld);
 writeJson(path.join(dir,'game-manifest.json'),{activeGameId:'qa-old',order:['qa-old'],version:2});
 const gameBefore=fs.readFileSync(path.join(gameDir,'game.json')),worldBefore=fs.readFileSync(path.join(gameDir,'world.json'));
 run(dir, String.raw`store.ensureScenarioStore();const gameMeta=JSON.parse(fs.readFileSync(path.join(dir,"games/qa-old/game-instance.json")));assert.equal(gameMeta.scenarioId,"modern-day-classic");assert.equal(sha(fs.readFileSync(path.join(dir,"scenarios/modern-day-classic/regions.geojson"))),"${previousHash}");assert.equal(sha(fs.readFileSync(path.join(dir,"scenarios/default/regions.geojson"))),"f66640688913f256deb1d23699b4459a688df38f8843153b6656daddea759acd");`,installerSeed);
 assert.deepEqual(fs.readFileSync(path.join(gameDir,'game.json')),gameBefore);assert.deepEqual(fs.readFileSync(path.join(gameDir,'world.json')),worldBefore);
});
test('Overture physical layers are decorative, below political layers and independent of scenario identity',()=>{
 const dem='http://127.0.0.1:4180/assets/physical-relief.pmtiles',visual='http://127.0.0.1:4180/assets/overture-physical.pmtiles';
 const oceanOpacity = { "midnight-terrain": .035, "slate-atlas": .08, "ocean-dark": .045 };
 for(const atlas of PHYSICAL_ATLAS_STYLES){
  const style=buildPhysicalAtlasStyle(atlas.id,dem,visual);assert.deepEqual(validateStyleMin(style),[]);
  assert.deepEqual(style.layers.map(l=>l.id),['strategy-map-base','physical-relief-color','overture-visual-land','overture-visual-cover','physical-relief-shade','overture-visual-ocean','overture-visual-water','overture-visual-rivers']);
  const source=style.sources['visual-physical'];assert.equal(source.url,'pmtiles://'+visual);assert.equal(source.maxzoom,8);assert.ok(!('promoteId' in source));
  const layers=style.layers.filter(l=>l.source==='visual-physical');
  assert.deepEqual(layers.map(l=>l['source-layer']),['land','land_cover','ocean','inland_water','river']);
  assert.ok(layers.filter(l=>l.type==='fill').every(l=>l.paint['fill-antialias']===false));
  assert.ok(layers.every(l=>!JSON.stringify(l).includes('division_area')&&!JSON.stringify(l).includes('owner')));
  assert.ok(source.attribution.includes('ESA WorldCover project 2020'));
  assert.equal(style.layers.find(l=>l.id==='overture-visual-ocean').paint['fill-opacity'],oceanOpacity[atlas.id] ?? .30);
  assert.equal(buildPhysicalAtlasStyle(atlas.id,dem).sources['visual-physical'],undefined);
 }
});

test("Modern Day institutions have authored identities and a canonical NATO adversary",()=>{
 const byId=read(path.join(seed,"world.json")).institutions.byId;
 assert.equal(Object.keys(byId).length,29);
 for(const [id,inst] of Object.entries(byId)){
  const identity=inst.charter.lifecycle.identity;
  assert.ok(identity.politicalCharacter.trim(),id);
  assert.ok(identity.geographicScope.length && identity.geographicScope.every(x=>x.trim()),id);
 }
 assert.equal(byId.nato.members.filter(m=>m.status==="member").length,28);
 assert.equal(byId.nato.members.find(m=>m.polity==="Montenegro").status,"candidate");
 assert.equal(byId.eu.members.find(m=>m.polity==="United Kingdom").status,"member");
 const threats=byId.nato.charter.lifecycle.identity.primaryThreatModel;
 assert.ok(threats.includes("Russian Federation"));
 assert.ok(byId.un.members.some(member=>member.polity===threats[0]));
 assert.deepEqual(byId.un.charter.lifecycle.identity.primaryThreatModel,[]);
});

test("incorrect map or city data cannot replace an existing default",t=>{
 const dir=profile(t), staged=path.join(dir,"staged"), old=path.join(dir,"scenarios/default");
 const assets=path.join(staged,"modern-day-2016");
 fs.mkdirSync(assets,{recursive:true});
 for(const name of ["world.json","MODERN_DAY_SOURCE.json"])fs.copyFileSync(path.join(seed,name),path.join(staged,name));
 writeJson(path.join(old,"world.json"),{builtInMap:"previous"});
 for(const name of ["regions.geojson","cities.geojson"]){
  const file=path.join(assets,name);
  const bytes=fs.readFileSync(path.join(seed,"modern-day-2016",name));
  bytes[0]^=1;
  fs.writeFileSync(file,bytes);
  run(dir,'assert.throws(()=>store.ensureScenarioStore(),/does not match the scenario receipt/);',staged);
  assert.deepEqual(read(path.join(old,"world.json")),{builtInMap:"previous"});
  fs.copyFileSync(path.join(seed,"modern-day-2016",name),file);
 }
});
