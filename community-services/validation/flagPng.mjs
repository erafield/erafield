// Strict static PNG subset. No SVG, WebP, animation, metadata or external fetch.
// Technical byte validation only; no rights decision or publication authority.
import {crc32,inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
export const FLAG_PNG_LIMITS=Object.freeze({bytes:2_000_000,width:4096,height:4096,pixels:8_000_000,chunks:1024});
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const fail=code=>{throw Object.assign(Error(code),{code});};
const check=(condition,code)=>{if(!condition)fail(code);};
const allowed=new Set(['IHDR','PLTE','tRNS','IDAT','IEND']);
const sha=b=>createHash('sha256').update(b).digest('hex');
const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
export function inspectFlagPng(input){
 const limits=FLAG_PNG_LIMITS;
 check(input instanceof Uint8Array&&input.byteLength>=57&&input.byteLength<=limits.bytes,'FLAG_PNG_SIZE');
 const b=Buffer.from(input);
 check(b.subarray(0,8).equals(signature),'FLAG_PNG_SIGNATURE');
 let i=8,count=0,width,height,depth,type,channels,palette=0,transparency=false,seenHeader=false,seenData=false,ended=false;
 const parts=[];
 while(i<b.length){
  check(++count<=limits.chunks&&i+12<=b.length,'FLAG_PNG_CHUNK_BOUNDS');
  const n=b.readUInt32BE(i);check(n<=b.length-i-12,'FLAG_PNG_CHUNK_BOUNDS');
  const tag=b.toString('latin1',i+4,i+8),d=b.subarray(i+8,i+8+n);
  check(allowed.has(tag),'FLAG_PNG_UNSUPPORTED_CHUNK');
  check(crc32(b.subarray(i+4,i+8+n))===b.readUInt32BE(i+8+n),'FLAG_PNG_CRC');
  i+=n+12;
  check(seenHeader||tag==='IHDR','FLAG_PNG_ORDER');
  if(tag==='IHDR'){
   check(!seenHeader&&count===1&&n===13,'FLAG_PNG_HEADER');
   seenHeader=true;width=d.readUInt32BE(0);height=d.readUInt32BE(4);depth=d[8];type=d[9];
   check(width>0&&height>0&&width<=limits.width&&height<=limits.height&&width*height<=limits.pixels,'FLAG_PNG_DIMENSIONS');
   // Static non-interlaced grayscale/indexed/RGB/GA/RGBA <=8 bits per sample.
   const depths={0:[1,2,4,8],2:[8],3:[1,2,4,8],4:[8],6:[8]};
   check(Object.hasOwn(depths,type)&&depths[type].includes(depth)&&d[10]===0&&d[11]===0&&d[12]===0,'FLAG_PNG_UNSUPPORTED_PROFILE');
   channels=({0:1,2:3,3:1,4:2,6:4})[type];
  }else if(tag==='PLTE'){
   check(!seenData&&!palette&&!transparency&&[2,3,6].includes(type)&&n>0&&n%3===0&&n<=768,'FLAG_PNG_PALETTE');
   palette=n/3;check(type!==3||palette<=2**depth,'FLAG_PNG_PALETTE');
  }else if(tag==='tRNS'){
   check(!seenData&&!transparency,'FLAG_PNG_TRANSPARENCY');
   if(type===3)check(palette>0&&n>0&&n<=palette,'FLAG_PNG_TRANSPARENCY');
   else if(type===0)check(n===2&&d.readUInt16BE(0)<2**depth,'FLAG_PNG_TRANSPARENCY');
   else if(type===2)check(n===6&&[0,2,4].every(x=>d.readUInt16BE(x)<=255),'FLAG_PNG_TRANSPARENCY');
   else fail('FLAG_PNG_TRANSPARENCY');
   transparency=true;
  }else if(tag==='IDAT'){
   check(type!==3||palette>0,'FLAG_PNG_PALETTE');seenData=true;parts.push(d);
  }else{
   check(seenData&&n===0&&i===b.length,'FLAG_PNG_END');ended=true;break;
  }
 }
 check(ended&&parts.some(p=>p.length>0),'FLAG_PNG_END');
 const packed=Buffer.concat(parts),rowBytes=Math.ceil(width*channels*depth/8),stride=rowBytes+1,expected=stride*height;
 let raw;
 try{
  const result=inflateSync(packed,{maxOutputLength:expected,info:true});
  check(result.engine.bytesWritten===packed.length,'FLAG_PNG_TRAILING_DEFLATE');raw=result.buffer;
 }catch(e){if(e.code==='FLAG_PNG_TRAILING_DEFLATE')throw e;fail('FLAG_PNG_DEFLATE');}
 check(raw.length===expected,'FLAG_PNG_SCANLINE_SIZE');
 const bpp=Math.max(1,Math.ceil(channels*depth/8));
 // Reconstruct scanlines to validate filter bytes and indexed sample ranges.
 let prev=Buffer.alloc(rowBytes),row=Buffer.alloc(rowBytes);
 for(let y=0;y<height;y++){
  const at=y*stride,filter=raw[at];check(filter<=4,'FLAG_PNG_FILTER');
  for(let x=0;x<rowBytes;x++){
   const a=x>=bpp?row[x-bpp]:0,c=x>=bpp?prev[x-bpp]:0,p=prev[x];
   const prediction=filter===0?0:filter===1?a:filter===2?p:filter===3?Math.floor((a+p)/2):paeth(a,p,c);
   row[x]=(raw[at+1+x]+prediction)&255;
  }
  if(type===3){for(let x=0;x<width;x++){const bit=x*depth,v=(row[bit>>3]>>(8-depth-(bit&7)))&((1<<depth)-1);check(v<palette,'FLAG_PNG_PALETTE_INDEX');}}
  [row,prev]=[prev,row];
 }
 return Object.freeze({profile:'erafield-static-png/1',sha256:sha(b),bytes:b.length,mediaType:'image/png',widthPx:width,heightPx:height,bitDepth:depth,colorType:type,rightsVerified:false});
}
