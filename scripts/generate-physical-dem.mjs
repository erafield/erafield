// Deterministic isolated DEM candidate compiler. Requires existing lockfile deps.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
const [repo,source,output,zarg='6']=process.argv.slice(2);
assert.ok([repo,source,output].every(p=>p&&path.isAbsolute(p)));
const max=Number(zarg);assert.ok(Number.isInteger(max)&&max>=0&&max<=6);
assert.ok(!fs.existsSync(output),'Preserve prior candidate');
fs.mkdirSync(output,{recursive:true});
const req=createRequire(path.join(repo,'package.json'));
const {fromFile}=await import(pathToFileURL(req.resolve('geotiff')).href);
const sharp=req('sharp'),{PMTiles,zxyToTileId}=req('pmtiles');
const sha=b=>createHash('sha256').update(b).digest('hex');
const sourceHash=sha(fs.readFileSync(source));
assert.equal(sourceHash,'9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e');
const tif=await fromFile(source),img=await tif.getImage();
const W=img.getWidth(),H=img.getHeight();assert.deepEqual([W,H],[21600,10800]);
assert.deepEqual(img.getBoundingBox(),[-180,-90,180,90]);
const a=await img.readRasters({samples:[0],interleave:true});
assert.equal(a.length,W*H);
let sourceMin=Infinity,sourceMax=-Infinity;
for(const v of a){assert.ok(Number.isFinite(v)&&v>=-12000&&v<=10000,'Invalid source elevation');if(v<sourceMin)sourceMin=v;if(v>sourceMax)sourceMax=v}
console.log(JSON.stringify({phase:'source-read',sourceMin,sourceMax}));
const N=256*2**max,rad=Math.PI/180;
const wrap=x=>((x%W)+W)%W;
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
const xi=new Int32Array(N),xj=new Int32Array(N),xt=new Float64Array(N);
for(let x=0;x<N;x++){const f=(x+.5)*W/N-.5,i=Math.floor(f);xi[x]=wrap(i);xj[x]=wrap(i+1);xt[x]=f-i}
let level=new Int16Array(N*N);
for(let y=0;y<N;y++){
 const lat=Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/N)))/rad;
 const f=(90-lat)*H/180-.5,j=Math.floor(f),t=f-j,r0=clamp(j,0,H-1)*W,r1=clamp(j+1,0,H-1)*W;
 for(let x=0;x<N;x++){const u=xt[x],i=xi[x],k=xj[x];level[y*N+x]=Math.round((1-t)*((1-u)*a[r0+i]+u*a[r0+k])+t*((1-u)*a[r1+i]+u*a[r1+k]))}
}
console.log(JSON.stringify({phase:'projected',width:N,height:N}));
function varint(v){assert.ok(Number.isSafeInteger(v)&&v>=0);const b=[];while(v>=128){b.push((v%128)|128);v=Math.floor(v/128)}b.push(v);return b}
function dir(es){
 const b=[...varint(es.length)];let last=0;
 for(const e of es){b.push(...varint(e.id-last));last=e.id}
 for(const e of es)b.push(...varint(e.run));
 for(const e of es)b.push(...varint(e.length));
 for(let i=0;i<es.length;i++){const e=es[i],p=es[i-1];b.push(...varint(p&&e.offset===p.offset+p.length?0:e.offset+1))}
 return gzipSync(Buffer.from(b));
}
const tilesFile=path.join(output,'tiles.partial'),fd=fs.openSync(tilesFile,'wx');
const entries=[],levels=[];let offset=0;
try{
 for(let z=max;z>=0;z--){
  const n=2**z,w=n*256;assert.equal(level.length,w*w);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const raw=Buffer.allocUnsafe(256*256*3);let i=0;
   for(let j=0;j<256;j++)for(let k=0;k<256;k++){const q=level[(y*256+j)*w+x*256+k]+32768;raw[i++]=q>>8;raw[i++]=q&255;raw[i++]=0}
   const png=await sharp(raw,{raw:{width:256,height:256,channels:3}}).png({compressionLevel:5,adaptiveFiltering:false,palette:false}).toBuffer();
   assert.equal(fs.writeSync(fd,png),png.length);
   entries.push({id:zxyToTileId(z,x,y),run:1,offset,length:png.length,z,x,y,rawSha:sha(raw),pngSha:sha(png)});
   offset+=png.length;
  }
  levels.push({zoom:z,tiles:n*n});
  console.log(JSON.stringify({phase:'tiles',zoom:z,tiles:entries.length,bytes:offset}));
  if(z>0){const s=w/2,next=new Int16Array(s*s);for(let y=0;y<s;y++)for(let x=0;x<s;x++){const i=2*y*w+2*x;next[y*s+x]=Math.round((level[i]+level[i+1]+level[i+w]+level[i+w+1])/4)}level=next}
 }
}finally{fs.closeSync(fd)}
entries.sort((a,b)=>a.id-b.id);
assert.equal(entries.length,(4**(max+1)-1)/3);
for(let i=0;i<entries.length;i++)assert.equal(entries[i].id,i,'Complete tile addressing');
let root=dir(entries),leaf=Buffer.alloc(0);
if(root.length>16257){const leaves=[],roots=[];let off=0;for(let i=0;i<entries.length;i+=512){const b=dir(entries.slice(i,i+512));roots.push({id:entries[i].id,run:0,offset:off,length:b.length});leaves.push(b);off+=b.length}root=dir(roots);leaf=Buffer.concat(leaves)}
assert.ok(root.length<=16257);
const limit=85.05112878;
const metadata=gzipSync(Buffer.from(JSON.stringify({name:'erafield ETOPO 2022 physical DEM',description:'Ice-surface global relief; signed metres, Terrarium; no political geometry',attribution:'NOAA NCEI ETOPO 2022 (CC0 1.0); not for navigation',doi:'10.25921/fd45-gt74',sourceSha256:sourceHash,encoding:'terrarium',tileSize:256,format:'png',minzoom:0,maxzoom:max,bounds:[-180,-limit,180,limit],type:'baselayer'})));
const h=Buffer.alloc(127);h.write('PMTiles',0);h[7]=3;
const ro=127,mo=ro+root.length,lo=mo+metadata.length,to=lo+leaf.length;
[ro,root.length,mo,metadata.length,lo,leaf.length,to,offset,entries.length,entries.length,entries.length].forEach((v,i)=>h.writeBigUInt64LE(BigInt(v),8+8*i));
h[96]=0;h[97]=2;h[98]=1;h[99]=2;h[100]=0;h[101]=max;
[-180,-limit,180,limit].forEach((v,i)=>h.writeInt32LE(Math.round(v*1e7),102+4*i));h[118]=0;
const archive=path.join(output,'physical-relief.pmtiles'),part=archive+'.partial';
fs.writeFileSync(part,Buffer.concat([h,root,metadata,leaf]),{flag:'wx'});
await pipeline(fs.createReadStream(tilesFile),fs.createWriteStream(part,{flags:'a'}));
const ar=fs.openSync(part,'r');
try{
 const reader=new PMTiles({getKey:()=>part,getBytes:async(o,l)=>{const b=Buffer.alloc(l),n=fs.readSync(ar,b,0,l,o);assert.ok(n<=l);return {data:b.subarray(0,n).buffer.slice(b.byteOffset,b.byteOffset+n)}}});
 const header=await reader.getHeader(),meta=await reader.getMetadata();
 assert.equal(header.maxZoom,max);assert.equal(header.numAddressedTiles,entries.length);assert.equal(header.tileType,2);assert.equal(meta.sourceSha256,sourceHash);
 let checked=0;
 for(const e of entries){const t=await reader.getZxy(e.z,e.x,e.y);assert.ok(t);const b=Buffer.from(t.data);assert.equal(sha(b),e.pngSha);const {data,info}=await sharp(b).raw().toBuffer({resolveWithObject:true});assert.deepEqual([info.width,info.height,info.channels],[256,256,3]);assert.equal(sha(data),e.rawSha);checked++;if(checked%1024===0)console.log(JSON.stringify({phase:'readback',checked}))}
 const receipt={status:'verified-dem-candidate-not-integrated',sourceSha256:sourceHash,sourceBytes:fs.statSync(source).size,sourceDimensions:[W,H],sourceMin,sourceMax,sourceDOI:'10.25921/fd45-gt74',license:'CC0-1.0',archive:'physical-relief.pmtiles',bytes:fs.statSync(part).size,sha256:sha(fs.readFileSync(part)),encoding:'terrarium',tileSize:256,maxZoom:max,tiles:entries.length,decodedVerified:checked,levels,method:'Bilinear pixel-centre sampling at finest Web Mercator grid; lower levels 2x2 mean; integer metres; longitude wrap; latitude clipped to Mercator limit.',limitations:['No separate water mask; native colour styles still need acceptance.','No renderer or performance acceptance from archive readback.','True source detail limited to 60 arc seconds.']};
 fs.closeSync(ar);fs.renameSync(part,archive);fs.writeFileSync(path.join(output,'dem-receipt.json'),JSON.stringify(receipt,null,2));fs.unlinkSync(tilesFile);console.log(JSON.stringify(receipt));
}catch(e){try{fs.closeSync(ar)}catch{}throw e}
