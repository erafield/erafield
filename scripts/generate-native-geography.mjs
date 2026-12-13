// erafield isolated Modern Day geographic candidate generator; private QA only.
// Uses installed MapLibre tile libraries and PMTiles v3 format. No stock polygon input.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [sourceArg,outArg]=process.argv.slice(2);
if(process.argv.length!==4||!path.isAbsolute(sourceArg)||!path.isAbsolute(outArg))throw Error('Usage: node scripts/generate-native-geography.mjs <absolute Modern Day source> <absolute isolated output>');
const out=path.resolve(outArg);
const rel=path.relative(root,out);if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw Error('Generate outside the checkout; verify before integration.');
fs.mkdirSync(out,{recursive:true});if(fs.lstatSync(out).isSymbolicLink())throw Error('Output must not be a symlink.');
const req=createRequire(root+'/package.json');
const {GeoJSONVT}=await import(pathToFileURL(req.resolve('@maplibre/geojson-vt').replace(/\.js$/,'.mjs')).href);
const {fromGeojsonVt}=req('@maplibre/vt-pbf');
const {PMTiles,zxyToTileId}=req('pmtiles');
const {VectorTile}=await import(pathToFileURL(req.resolve('@mapbox/vector-tile')).href);
const {default:Pbf}=await import(pathToFileURL(req.resolve('pbf')).href);
const clip=req('polygon-clipping');
const hash=b=>createHash('sha256').update(b).digest('hex');
const source=path.resolve(sourceArg);
const raw=fs.readFileSync(source);
const sourceHash=hash(raw);
if(sourceHash!=='34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a')throw Error('Unexpected source hash');
const fc=JSON.parse(raw);
const names=JSON.parse(fs.readFileSync(root+'/server/country-names.json'));
const write=(p,b)=>{const f=path.join(out,p);fs.mkdirSync(path.dirname(f),{recursive:true});if(fs.existsSync(f)){if(!fs.readFileSync(f).equals(Buffer.from(b)))throw Error('Existing candidate differs '+f);}else fs.writeFileSync(f,b,{flag:'wx'});return f};
const json=(p,v)=>write(p,JSON.stringify(v,null,2)+'\n');
const compact=(p,v)=>write(p,JSON.stringify(v));
const ids=new Set(), groups=new Map(), anomalies=[], antimeridian=[];const tileFeatures=[];
let rings=0,vertices=0;
for(const f of fc.features){
 const p=f.properties,id=String(p.id);
 if(!p.id||ids.has(id)||!p.gid0||!p.name||!p.owner)throw Error('Invalid/duplicate identity '+id);
 ids.add(id);
 const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:null;
 if(!polys)throw Error('Unexpected geometry '+id);
 for(const poly of polys)for(const ring of poly){rings++;vertices+=ring.length;if(ring.length<4||ring.some(c=>c.length<2||!Number.isFinite(c[0])||!Number.isFinite(c[1])||Math.abs(c[0])>180.1||Math.abs(c[1])>90.00001)||ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1])anomalies.push(id);}
 let tilePolys=polys;if(polys.some(poly=>poly.some(r=>r.some(c=>Math.abs(c[0])>180)))){tilePolys=clip.intersection(polys,[[[-180,-90],[180,-90],[180,90],[-180,90],[-180,-90]]]);if(!tilePolys.length)throw Error('antimeridian clip removed '+id);antimeridian.push(id);}tileFeatures.push({type:'Feature',geometry:{type:'MultiPolygon',coordinates:tilePolys},properties:p});const g=groups.get(p.gid0)||{polys:[],owners:new Set()};g.polys.push(...tilePolys);g.owners.add(p.owner);groups.set(p.gid0,g);
}
if(ids.size!==3662||groups.size!==240||anomalies.length)throw Error('Source structural validation failed '+JSON.stringify({ids:ids.size,groups:groups.size,anomalies:anomalies.slice(0,20)}));
console.log('Source verified: '+ids.size+' regions, '+groups.size+' legacy geographic codes, '+vertices+' vertices');
write('assets/server/data/stock/regions.geojson',raw);
write('assets/public/assets/regions-seed.geojson',raw);
json('evidence/antimeridian.json',{sourceUnchanged:true,tileInputOnly:true,clippedIds:antimeridian,method:'intersection with longitude/latitude domain'});const regionTileFC={type:'FeatureCollection',features:tileFeatures.map(f=>({type:'Feature',geometry:f.geometry,properties:{GID_1:String(f.properties.id),GID_0:f.properties.gid0,NAME_1:f.properties.name,COUNTRY:names[f.properties.gid0]||f.properties.owner,owner:f.properties.owner}}))};
const countries=[],countryErrors=[],multiOwner=[];
for(const [code,g] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
 if(g.owners.size>1)multiOwner.push({code,owners:[...g.owners].sort()});
 // Merge geographic polygons for index/bounds, never reinterpret current sovereignty.
 // Union in batches to limit sweep input.
 let acc=[];
 try {for(let n=0;n<g.polys.length;n+=32){const batch=g.polys.slice(n,n+32).map(p=>[p]);acc=clip.union(...(acc.length?[acc]:[]),...batch);}if(!acc.length)throw Error('empty union');}
 catch(e){countryErrors.push({code,error:String(e)});acc=g.polys;}
 countries.push({type:'Feature',geometry:{type:'MultiPolygon',coordinates:acc},properties:{GID_0:code,Country:names[code]||[...g.owners][0],NAME:names[code]||[...g.owners][0]}});
}
compact('evidence/country-geography.geojson',{type:'FeatureCollection',features:countries});
json('evidence/country-union.json',{grouping:'source gid0, not sovereignty',countryErrors,multiOwner});
console.log('Country geometry: '+countries.length+' groups, union errors '+countryErrors.length);
const vi=(n)=>{if(!Number.isSafeInteger(n)||n<0)throw Error('varint');const a=[];while(n>=128){a.push(n%128+128);n=Math.floor(n/128)}a.push(n);return a};
const dir=(e)=>{const a=[...vi(e.length)];let last=0;for(const x of e){a.push(...vi(x.id-last));last=x.id}for(const x of e)a.push(...vi(x.run));for(const x of e)a.push(...vi(x.length));for(let i=0;i<e.length;i++)a.push(...vi(i&&e[i].offset===e[i-1].offset+e[i-1].length?0:e[i].offset+1));return gzipSync(Buffer.from(a));};
const makeArchive=async(layer,data,maxzoom,key,expected,file)=>{
 const index=new GeoJSONVT(data,{maxZoom:maxzoom,indexMaxZoom:maxzoom,indexMaxPoints:0,tolerance:1,extent:4096,buffer:64});
 const coords=[];for(let z=0;z<=maxzoom;z++)for(let x=0;x<2**z;x++)for(let y=0;y<2**z;y++)coords.push({z,x,y,id:zxyToTileId(z,x,y)});coords.sort((a,b)=>a.id-b.id);
 const entries=[],chunks=[],byHash=new Map();let off=0,addr=0;
 const levels=Array.from({length:maxzoom+1},(_,zoom)=>({zoom,tiles:0,ids:new Set()}));
 const seen=new Set(),minmax=[180,90,-180,-90];
 const boundsScan=c=>{if(typeof c[0]==='number'){minmax[0]=Math.min(minmax[0],c[0]);minmax[1]=Math.min(minmax[1],c[1]);minmax[2]=Math.max(minmax[2],c[0]);minmax[3]=Math.max(minmax[3],c[1]);}else for(const a of c)boundsScan(a)};
 for(const f of data.features)boundsScan(f.geometry.coordinates);
 for(const c of coords){
  const t=index.getTile(c.z,c.x,c.y);if(!t?.features?.length)continue;
  const bytes=Buffer.from(fromGeojsonVt({[layer]:t},{version:2,extent:4096}));
  const l=new VectorTile(new Pbf(bytes)).layers[layer];
  if(!l?.length)continue;
  for(let i=0;i<l.length;i++){const id=String(l.feature(i).properties[key]);if(!expected.has(id))throw Error('unknown tile id '+id);seen.add(id);levels[c.z].ids.add(id);}
  levels[c.z].tiles++;addr++;
  const b=gzipSync(bytes,{level:6});const digest=hash(b);
  let loc=byHash.get(digest);if(!loc){loc={offset:off,length:b.length};chunks.push(b);off+=b.length;byHash.set(digest,loc);}
  const prev=entries.at(-1);
  if(prev&&prev.id+prev.run===c.id&&prev.offset===loc.offset&&prev.length===loc.length)prev.run++;
  else entries.push({id:c.id,run:1,...loc});
 }
 let rootDir=dir(entries),leaves=Buffer.alloc(0);
 if(rootDir.length>16257){for(let size=2048;;size*=2){let offset=0;const leafChunks=[],refs=[];for(let i=0;i<entries.length;i+=size){const e=entries.slice(i,i+size),b=dir(e);refs.push({id:e[0].id,run:0,length:b.length,offset});leafChunks.push(b);offset+=b.length;}rootDir=dir(refs);if(rootDir.length<=16257){leaves=Buffer.concat(leafChunks);break;}if(size>=entries.length)throw Error('root directory too large');}}
 const fields={};for(const k of Object.keys(data.features[0].properties))fields[k]='String';
 const metadata=gzipSync(Buffer.from(JSON.stringify({name:'erafield Modern Day '+layer+' (private candidate)',description:'Generated from pinned Modern Day seed; rights unresolved; not approved for distribution',format:'pbf',type:'overlay',version:'1',generator:'erafield candidate generator / @maplibre/geojson-vt',source_sha256:sourceHash,vector_layers:[{id:layer,fields,minzoom:0,maxzoom}]})));
 const h=Buffer.alloc(127);h.write('PMTiles',0);h[7]=3;
 const nums=[127,rootDir.length,127+rootDir.length,metadata.length,127+rootDir.length+metadata.length,leaves.length,127+rootDir.length+metadata.length+leaves.length,off,addr,entries.length,byHash.size];
 nums.forEach((v,i)=>h.writeBigUInt64LE(BigInt(v),8+8*i));
 h[96]=1;h[97]=2;h[98]=2;h[99]=1;h[100]=0;h[101]=maxzoom;
 minmax.forEach((v,i)=>h.writeInt32LE(Math.round(v*1e7),102+i*4));h[118]=2;h.writeInt32LE(0,119);h.writeInt32LE(0,123);
 const bytes=Buffer.concat([h,rootDir,metadata,leaves,...chunks]);const fn=write(file,bytes);
 const arc=new PMTiles({getKey:()=>fn,getBytes:async(o,l)=>({data:Uint8Array.from(bytes.subarray(o,o+l)).buffer})});
 const header=await arc.getHeader(),meta=await arc.getMetadata();
 if(header.maxZoom!==maxzoom||header.numAddressedTiles!==addr||meta.vector_layers[0].id!==layer)throw Error('header verification');
 // Verify all addressed tiles via the native archive reader, decoded independently.
 const coordsById=new Map(coords.map(c=>[c.id,c]));const roundtrip=new Set();let readCount=0;
 for(const e of entries)for(let k=0;k<e.run;k++){
  const cId=e.id+k;const c=coordsById.get(cId);if(!c)throw Error('missing coordinate');
  const tile=await arc.getZxy(c.z,c.x,c.y);if(!tile?.data)throw Error('unreadable tile');
  const l=new VectorTile(new Pbf(new Uint8Array(tile.data))).layers[layer];if(!l?.length)throw Error('missing layer');
  for(let i=0;i<l.length;i++)roundtrip.add(String(l.feature(i).properties[key]));
  readCount++;
 }
 const report={layer,file,sha256:hash(bytes),bytes:bytes.length,addressed:addr,readCount,levels:levels.map(l=>({zoom:l.zoom,tiles:l.tiles,ids:l.ids.size})),expected:expected.size,covered:roundtrip.size,missing:[...expected].filter(x=>!roundtrip.has(x)),extra:[...roundtrip].filter(x=>!expected.has(x)),z0Missing:[...expected].filter(x=>!levels[0].ids.has(x)),header};
 json('evidence/'+layer+'-tiles.json',report);
 console.log(JSON.stringify({layer,bytes:report.bytes,tiles:addr,readCount,expected:expected.size,covered:roundtrip.size,z0Missing:report.z0Missing.length,missing:report.missing.length,extra:report.extra.length}));
 return report;
 // Note: coordinate lookup is populated immediately below before validation.
};

const r=await makeArchive('regions',regionTileFC,8,'GID_1',ids,'assets/public/assets/regions.pmtiles');
const c=await makeArchive('countries',{type:'FeatureCollection',features:countries},8,'GID_0',new Set(groups.keys()),'assets/public/assets/countries.pmtiles');
const assets=['public/assets/regions.pmtiles','public/assets/countries.pmtiles','public/assets/regions-seed.geojson','server/data/stock/regions.geojson'].map(p=>{const b=fs.readFileSync(path.join(out,'assets',p));return {path:p,bytes:b.length,sha256:hash(b)}});
const receipt={status:'PRIVATE_QA_CANDIDATE_ONLY',source,sourceHash,sourceBytes:raw.length,sourceRegionCount:ids.size,sourceGeographicCodes:groups.size,sourceOwners:new Set(fc.features.map(f=>f.properties.owner)).size,rings,vertices,sourceGeometryUnchanged:true,assets,regionTileCoverage:{expected:r.expected,covered:r.covered,missing:r.missing.length,z0Missing:r.z0Missing.length},countryTileCoverage:{expected:c.expected,covered:c.covered,missing:c.missing.length,z0Missing:c.z0Missing.length},countryUnionErrors:countryErrors.length,antimeridianTileClipIds:antimeridian,notes:['No stock GADM polygon file consumed. Existing Modern Day source retains legacy identifiers and unresolved provenance.','No city assets generated; separate rights and coverage issue.','No live runtime, visual, topology or release acceptance.','No manifest or source changes. Review geometry version before tile handoff.']};
json('MANIFEST.candidate.json',receipt);
console.log('CANDIDATE_COMPLETE '+JSON.stringify(receipt));
