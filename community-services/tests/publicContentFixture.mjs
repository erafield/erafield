// QA ONLY: create synthetic admission/policy records around actual technical
// byte receipts. Never imported by production API. No rights determination.
import {createHash,randomUUID} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
const hash=b=>createHash('sha256').update(b).digest('hex');
const receiptHash=r=>hash(Buffer.from(JSON.stringify(r)));
const policy=hash(Buffer.from('QA ONLY synthetic policy assertion; no distribution rights'));
const one=async(db,s,p=[])=>(await db.query(s,p)).rows[0];
export async function publishFixtureVersion(db,store,owner,zip,scenarioId=null,ordinal=1,previous=null){
 const s=scenarioId??(await one(db,'INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[owner])).scenario_id;
 const sha256=hash(zip),bytes=zip.length;
 const v=(await one(db,"INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'QA actual bytes',$3,$4) RETURNING version_id",[s,ordinal,sha256,bytes])).version_id;
 const reservation=(await one(db,'SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[owner,randomUUID(),s,v,previous])).id;
 const receipt=await store.stageScenario({scenarioId:s,versionId:v,sha256,bytes},zip);
 if(receipt.technical.structure.jsonContent.status!=='partial')throw Error('EXPECTED_PARTIAL_QA_RECEIPT');
 await db.query('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$4,$5)',[s,v,receiptHash(receipt.technical),policy,receiptHash(receipt)]);
 await db.query('SELECT erafield_private.finalize_publication($1,$2)',[owner,reservation]);
 return {scenarioId:s,versionId:v,sha256,bytes,receipt};
}
export async function publishFixtureFlag(db,store,owner,png,title='QA actual flag'){
 const receipt=store.stageFlag(png),t=receipt.technical;
 const subject=(await one(db,"SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='demo-polity'")).subject_id;
 await db.query('INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(asset_sha256) DO NOTHING',[t.sha256,t.bytes,t.mediaType,t.widthPx,t.heightPx,receiptHash(t),receiptHash(receipt)]);
 const flagId=(await one(db,"SELECT erafield_private.publish_community_flag($1,$2,$3,$4,$5,'historical','national','republic',1900,1950,ARRAY['history','national','fixture'],'QA fixture only','Private test asset','No publication authorization',$6) AS id",[owner,randomUUID(),subject,t.sha256,title,policy])).id;
 return {flagId,sha256:t.sha256,bytes:t.bytes,widthPx:t.widthPx,heightPx:t.heightPx,mediaType:t.mediaType,receipt};
}
function chunk(tag,data=Buffer.alloc(0)){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(tag,4,'ascii');data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,b.length-4)),b.length-4);return b;
}
export function fixturePng(){
 const h=Buffer.alloc(13);h.writeUInt32BE(2);h.writeUInt32BE(1,4);h[8]=8;h[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.from([0,255,0,0,255,255,255]))),chunk('IEND')]);
}
// Minimal classic STORE fixture, intentionally not a production ZIP writer.
export function fixtureScenarioZip(name='QA test'){
 const names={cover:'cover-image.bin',cities:'cities.pmtiles',countries:'countries.pmtiles',regions:'regions.pmtiles',colors:'colors.json',flags:'flags.json',institutionLogos:'institution-logos.json',tags:'tags.json',stats:'stats.json',regionsGeojson:'regions.geojson',citiesGeojson:'cities.geojson',backgroundData:'background.json',ownBasemapsData:'own-basemaps.json'};
 const bundle={schema:'open-historia-scenario-bundle/2',version:2,mode:'full',scenario:{id:'qa-only',name},data:Object.fromEntries(['actions','advisor','chat','events','game','prompts','world'].map(k=>[k,{}])),assets:Object.fromEntries(Object.entries(names).map(([k,fileName])=>[k,{mode:'default',fileName}])),license:{id:'QA',name:'Private fixture only',url:'https://example.invalid/fixture'}};
 const items=[['scenario.json',JSON.stringify(bundle)],['LICENSE.txt','Private test only; no distribution permission']];
 const local=[],central=[];let offset=0,centralSize=0;
 for(const [name,text] of items){
  const n=Buffer.from(name),d=Buffer.from(text),l=Buffer.alloc(30),c=Buffer.alloc(46),crc=crc32(d);
  l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(d.length,18);l.writeUInt32LE(d.length,22);l.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(d.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,d);central.push(c,n);offset+=l.length+n.length+d.length;centralSize+=c.length+n.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(items.length,8);end.writeUInt16LE(items.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,...central,end]);
}
