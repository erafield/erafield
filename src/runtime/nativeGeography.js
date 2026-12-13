// erafield's single canonical Modern Day geographic baseline.
// Legacy codes are opaque identity fields, not ownership or geometry provenance.
import COUNTRY_NAMES from "./generated/countryNames.js";
import { worldFileUrl } from "./worldFiles.js";
import { resolveRegionName } from "./regionNameFixes.js";

export const NATIVE_GEOGRAPHY = Object.freeze({
  version:"erafield-modern-day-2026-12-07-v1",
  sourceSha256:"34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a",
  sourceBytes:5432730,
  regionCount:3662,
  geographicCodeCount:240,
  regionArchiveSha256:"6395855c7ed12858c361436e5f6ab7c1022c847b370da378478167c09536f191",
  regionArchiveBytes:8334356,
});
export const sha256Bytes = async bytes => {
  if(!globalThis.crypto?.subtle)throw new Error("Geographic SHA-256 verification unavailable");
  const digest=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
};
export const nativeGeographicName = code =>
  Object.hasOwn(COUNTRY_NAMES,code)?COUNTRY_NAMES[code]:String(code);

// Called only after byte verification. Reject duplicate/missing ids or malformed
// identity rows; never interpret a simplified overview tile as a full catalogue.
export function nativeCatalogues(collection){
  if(collection?.type!=="FeatureCollection"||!Array.isArray(collection.features)||collection.features.length!==NATIVE_GEOGRAPHY.regionCount)throw new Error("Unexpected native geography feature count");
  const regions=new Map(),groups=new Map();
  for(const f of collection.features){
    const p=f?.properties,id=p?.id,code=p?.gid0;
    if(typeof id!=="string"||!id||regions.has(id)||typeof code!=="string"||!code||typeof p?.owner!=="string"||typeof p?.name!=="string"||!["Polygon","MultiPolygon"].includes(f?.geometry?.type)||!Array.isArray(f.geometry.coordinates)||!f.geometry.coordinates.length)throw new Error("Invalid native region identity");
    const name=resolveRegionName(id,p.name)||id;
    regions.set(id,{id,name,country:p.country||p.owner,bakedOwner:p.owner,countryCode:code,geographicName:nativeGeographicName(code),typeId:p.typeId||"land",tags:Array.isArray(p.tags)?p.tags.slice():[],adjacencies:Array.isArray(p.adjacencies)?p.adjacencies.slice():[],claimants:Array.isArray(p.claimants)?p.claimants.slice():[]});
    if(!groups.has(code))groups.set(code,{code,name:nativeGeographicName(code)});
  }
  if(groups.size!==NATIVE_GEOGRAPHY.geographicCodeCount)throw new Error("Unexpected native geographic code count");
  return {regions:[...regions.values()],countries:[...groups.values()]};
}
export async function verifyNativeGeographyBytes(bytes){
  if(bytes.byteLength!==NATIVE_GEOGRAPHY.sourceBytes||await sha256Bytes(bytes)!==NATIVE_GEOGRAPHY.sourceSha256)throw new Error("Native geographic source hash mismatch");
  const collection=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  return {collection,...nativeCatalogues(collection)};
}
let nativePromise=null;
// All consumers share the same verified file, not the politically mutable
// default scenario endpoint. A failed read is retried, never substituted.
export function loadNativeGeography(){
  if(!nativePromise){
    const request=(async()=>{
      const response=await fetch(worldFileUrl("seed"),{cache:"no-cache",credentials:"same-origin"});
      if(!response.ok)throw new Error("Native geography unavailable: "+response.status);
      return verifyNativeGeographyBytes(await response.arrayBuffer());
    })();
    nativePromise=request;
    request.catch(()=>{if(nativePromise===request)nativePromise=null;});
  }
  return nativePromise;
}
