// The reviewed beta-v0.2.3 desktop index supplies immutable geography only.
// Single-part hashes are the map hashes. Recheck the signed index when maps change.
import assert from "node:assert/strict";
export const geographyTag="beta-v0.2.3";
export const geographyPin="c3f4905a49eba2ae6cf17683e7e3c56064d55233477df2d22541bfaace8876c4";
export const partSize=1024**3;
const splitHashes={
 "c32b384f6c7e2c29c32070b408c425ddad531d682e227a60007caa5731f2ae68":[
  "c262bb9e265e7b0c0080773479d2d8ebafa1356fe42a734fad6f9648b2c6b936",
  "afa11285c1e55cf57223690e2af19c07474ef3e62c3ad6647efb62e63d9e0471",
  "a693387fa30a150e601d9791957d63068031d0b08fecd30b10fd28fc09747811"
 ]
};

export function mapParts({sha256,bytes},splits=splitHashes){
 assert.match(sha256,/^[a-f0-9]{64}$/);
 assert(Number.isSafeInteger(bytes)&&bytes>0&&bytes<=8*partSize);
 const hashes=bytes<=partSize?[sha256]:splits[sha256];
 assert(Array.isArray(hashes)&&hashes.length===Math.ceil(bytes/partSize),"Unreviewed map part inventory");
 return hashes.map((hash,i)=>{
  assert.match(hash,/^[a-f0-9]{64}$/);
  return {path:"erafield-geo-"+sha256+"-"+String(i).padStart(4,"0")+".part",
   bytes:Math.min(partSize,bytes-i*partSize),sha256:hash};
 });
}
