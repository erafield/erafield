// Internal, bounded extraction; never resolve an external URL or file path.
export const COVER_INPUT_LIMIT=8_000_000;
const paths=new Set(['assets/cover-image.bin','assets/cover/cover-image.bin']);
export function ordinaryCoverInput(bundle,captured=new Map()){
 const d=bundle?.assets?.cover;
 if(!d||!['embedded','file'].includes(d.mode)||!['image/png','image/jpeg','image/webp','application/octet-stream',undefined].includes(d.contentType))return null;
 let b;
 if(d.mode==='file'){if(!paths.has(d.file)||d.format!=='base64')return null;b=captured.get(d.file);}
 else{if(typeof d.data!=='string'||d.data.length>4*Math.ceil(COVER_INPUT_LIMIT/3)||d.data.length%4!==0)return null;b=Buffer.from(d.data,'base64');if(b.toString('base64')!==d.data)return null;}
 return Buffer.isBuffer(b)&&b.length>0&&b.length<=COVER_INPUT_LIMIT?b:null;
}
