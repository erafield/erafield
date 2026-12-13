import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateSync} from 'node:zlib';
import {inspectFlagPng} from '../validation/flagPng.mjs';
import {createHash} from 'node:crypto';
const sig=Buffer.from([137,80,78,71,13,10,26,10]);
function chunk(tag,data=Buffer.alloc(0)){
 const t=Buffer.from(tag),b=Buffer.alloc(data.length+12);
 b.writeUInt32BE(data.length);t.copy(b,4);data.copy(b,8);
 b.writeUInt32BE(crc32(b.subarray(4,b.length-4)),b.length-4);return b;
}
function header(width=2,height=1,depth=8,type=3,interlace=0){
 const h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=depth;h[9]=type;h[12]=interlace;return chunk('IHDR',h);
}
const pal=chunk('PLTE',Buffer.from([0,0,0,255,255,255]));
const data=(raw)=>chunk('IDAT',deflateSync(Buffer.from(raw)));
const end=chunk('IEND');
const png=(...parts)=>Buffer.concat([sig,...parts]);
const valid=()=>png(header(),pal,data([0,0,1]),end);
const deny=(bytes,code)=>assert.throws(()=>inspectFlagPng(bytes),{code});
test('indexed image byte receipt exact dimensions and hash, no rights assertion',()=>{
 const b=valid(),r=inspectFlagPng(b);
 assert.equal(r.widthPx,2);assert.equal(r.heightPx,1);assert.equal(r.bytes,b.length);
 assert.equal(r.sha256,createHash('sha256').update(b).digest('hex'));assert.equal(r.rightsVerified,false);
});
test('RGB, RGBA, grayscale and packed indexed profiles',()=>{
 for(const [depth,type,raw] of [[8,2,[0,1,2,3,4,5,6]],[8,6,[0,1,2,3,4,5,6,7,8]],[1,0,[0,128]],[8,4,[0,1,2,3,4]],[1,3,[0,64]],[2,3,[0,16]],[4,3,[0,1]]]){
  const r=inspectFlagPng(png(header(2,1,depth,type),...(type===3?[pal]:[]),data(raw),end));assert.equal(r.colorType,type);
 }
});
test('actual unfilter of all five scanline filter modes',()=>{
 const encoded=[0,0,1,1,1,0,2,0,255,3,1,0,4,255,1];
 // rows reconstruct respectively 0,1 / 1,1 / 1,0 / 1,1 / 0,1
 assert.equal(inspectFlagPng(png(header(2,5),pal,data(encoded),end)).heightPx,5);
});
test('valid transparency and split IDAT stream',()=>{
 const z=deflateSync(Buffer.from([0,0,1]));
 assert.ok(inspectFlagPng(png(header(),pal,chunk('tRNS',Buffer.from([0,255])),chunk('IDAT',z.subarray(0,4)),chunk('IDAT',z.subarray(4)),end)));
});
test('bad signature, truncation, appended payload and invalid CRC',()=>{
 const b=valid(),c=Buffer.from(b);c[0]=0;deny(c,'FLAG_PNG_SIGNATURE');
 deny(b.subarray(0,b.length-1),'FLAG_PNG_CHUNK_BOUNDS');
 deny(Buffer.concat([b,Buffer.from('x')]),'FLAG_PNG_END');
 const d=Buffer.from(b);d[16]^=1;deny(d,'FLAG_PNG_CRC');
});
test('dimensions, interlace, bit depth and unsupported media fail closed',()=>{
 deny(png(header(0),pal,data([0]),end),'FLAG_PNG_DIMENSIONS');
 deny(png(header(4096,4096),pal,data([0]),end),'FLAG_PNG_DIMENSIONS');
 deny(png(header(2,1,8,3,1),pal,data([0,0,1]),end),'FLAG_PNG_UNSUPPORTED_PROFILE');
 deny(png(header(2,1,16,2),data([0,0,1]),end),'FLAG_PNG_UNSUPPORTED_PROFILE');
 deny(Buffer.alloc(2_000_001),'FLAG_PNG_SIZE');
});
test('metadata, animation, unknown chunk and duplicate header denied',()=>{
 for(const tag of ['tEXt','iCCP','acTL','eXIf','sRGB'])deny(png(header(),pal,chunk(tag),data([0,0,1]),end),'FLAG_PNG_UNSUPPORTED_CHUNK');
 deny(png(header(),header(),pal,data([0,0,1]),end),'FLAG_PNG_HEADER');
});
test('invalid palette count, order, index and transparency denied',()=>{
 deny(png(header(),data([0,0,1]),end),'FLAG_PNG_PALETTE');
 deny(png(header(),pal,pal,data([0,0,1]),end),'FLAG_PNG_PALETTE');
 deny(png(header(),pal,data([0,0,2]),end),'FLAG_PNG_PALETTE_INDEX');
 deny(png(header(),pal,data([1,1,1]),end),'FLAG_PNG_PALETTE_INDEX');
 deny(png(header(),pal,chunk('tRNS',Buffer.from([0,1,2])),data([0,0,1]),end),'FLAG_PNG_TRANSPARENCY');
});
test('invalid filters, incomplete rows, bounded decompression and trailing zlib bytes',()=>{
 deny(png(header(),pal,data([5,0,1]),end),'FLAG_PNG_FILTER');
 deny(png(header(),pal,data([0,0]),end),'FLAG_PNG_SCANLINE_SIZE');
 deny(png(header(),pal,data(Buffer.alloc(1000)),end),'FLAG_PNG_DEFLATE');
 const z=deflateSync(Buffer.from([0,0,1]));
 deny(png(header(),pal,chunk('IDAT',Buffer.concat([z,Buffer.from('extra')])),end),'FLAG_PNG_TRAILING_DEFLATE');
});
