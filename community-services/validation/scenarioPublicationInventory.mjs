// Same-snapshot publication obligations. No license approval or source URL fetch.
import {createHash} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const binary=new Set(['cities','countries','regions','cover']);
export function collectPublicationInventory(bundle,payloads,licenseBytes,media){
 const assets=[];
 for(const slot of Object.keys(bundle.assets).sort()){
  const d=bundle.assets[slot];if(d.mode==='default')continue;
  const raw=d.mode==='file'?payloads.get(d.file):binary.has(slot)?Buffer.from(d.data,'base64'):Buffer.from(JSON.stringify(d.data),'utf8');
  if(!Buffer.isBuffer(raw))throw Error('PUBLICATION_ASSET_CAPTURE_MISSING');
  assets.push(Object.freeze({slot,mode:d.mode,sha256:hash(raw),bytes:raw.length,digestScope:d.mode==='file'||binary.has(slot)?'asset-bytes':'parsed-json-utf8'}));
 }
 // Media receipts may represent the same bytes more than once. Preserve
 // the slot and receipt ordinal, but do not return user-authored raw keys.
 const containedMedia=media.receipts.flatMap((r,i)=>r.sha256?[Object.freeze({ordinal:i,slot:r.slot,sha256:r.sha256,bytes:r.bytes})]:[]);
 return Object.freeze({schema:'erafield-scenario-publication-inventory/1',
  license:Object.freeze({declaredId:bundle.license.id,declarationSha256:hash(JSON.stringify(bundle.license)),noticeSha256:hash(licenseBytes),noticeBytes:licenseBytes.length}),
  assets:Object.freeze(assets),containedMedia:Object.freeze(containedMedia),unresolvedInspectedMedia:media.unresolved,
  exhaustiveProvenanceVerified:false,rightsVerified:false,admissionAllowed:false});
}
