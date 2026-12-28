// Only the desktop storage owner supplies payloads. The renderer can select
// a campaign or revision, never an archive, account, path or upload URL.
import {createHash,randomUUID} from "node:crypto";
import JSZip from "jszip";
import {uuid} from "./erafieldOrdinaryWorkshopLane.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
const check=(value,code="invalid_save")=>{if(!value)throw Object.assign(Error(code),{code});};
const status=phase=>({phase});
const fingerprint=({bundle,scenario,snapshotsText})=>hash(JSON.stringify([bundle,scenario,snapshotsText]));

export async function encodeBackup(capture,manifest,inspect){
  const zip=new JSZip();
  const add=(name,value,max)=>{
    const text=typeof value==="string"?value:JSON.stringify(value);
    check(Buffer.byteLength(text)<=max,"too_large");
    zip.file(name,text,{createFolders:false,date:new Date("2000-01-01T00:00:00Z")});
  };
  add("cloud.json",manifest,65536);
  add("game.json",capture.bundle,32000000);
  const {scenario}=capture,region=scenario.assets.regionsGeojson;
  // Keep the large region layer in its own bounded slot, as in Workshop.
  if(region?.mode==="embedded"){
    const {data,...descriptor}=region;
    check(data?.type==="FeatureCollection"&&!descriptor.encoding);
    const file="assets/regions.geojson";
    add(file,data,80000000);
    add("scenario.json",{...scenario,assets:{...scenario.assets,
      regionsGeojson:{...descriptor,mode:"file",format:"json",file}}},96000000);
  }else add("scenario.json",scenario,96000000);
  add("snapshots.json",capture.snapshotsText,32000000);
  const bytes=await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",compressionOptions:{level:3}});
  check(bytes.length<=50000000,"too_large");
  await inspect(bytes);
  return bytes;
}

export function createPortableClient({storage,lane,inspect,version}){
  return async function perform(ownerId,operation,id,fence,confirm){
    const send=(action,key,bytes=null)=>lane.portable({ownerId,operation:action,id:key},bytes,fence);
    const current=()=>check(fence(),"session_changed");
    current();
    if(operation==="list")return send("list",null);
    if(operation==="restore"){
      check(uuid(id));
      const history=await send("list",null);
      if(history.phase!=="history")return history;
      const row=history.value.revisions.find(item=>item.revisionId===id);
      check(row,"not_found");
      current();
      if(!await confirm({name:row.name,scenario:row.scenario,bytes:row.bytes}))return status("cancelled");
      current();
      const result=await send("download",id);
      if(result.phase!=="downloaded")return result;
      check(result.bytes.length===row.bytes&&hash(result.bytes)===row.sha256);
      const decoded=await inspect(result.bytes);
      check(decoded.manifest.campaignId===row.campaignId&&decoded.manifest.baseRevisionId===row.baseRevisionId);
      current();
      const restored=storage.restoreBackup(decoded,ownerId,id,fence);
      return {phase:"restored",localGameId:restored.localGameId};
    }
    const capture=storage.captureBackup(id,ownerId,fence);
    const {bundle,scenario,link}=capture;
    const content=fingerprint(capture);
    const same=link?.content===content;
    const campaignId=link?.campaignId??randomUUID(),baseRevisionId=link?.revisionId??null;
    const manifest={schema:"erafield-portable-save/1",campaignId,baseRevisionId,gameVersion:version};
    const bytes=same?null:await encodeBackup(capture,manifest,inspect);
    current();
    const label={identity:hash(JSON.stringify([id,bundle.game.createdAt,scenario.scenario.id])),name:bundle.game.name,scenario:scenario.scenario.name,bytes:bytes?.length??0};
    if(!await confirm(label))return status("cancelled");
    current();
    if(same)return status(link.conflict?"conflict":"unchanged");
    const fresh=storage.captureBackup(id,ownerId,fence);
    check(fingerprint(fresh)===content&&JSON.stringify(fresh.link)===JSON.stringify(link),"selection_changed");
    const sha256=hash(bytes);
    const requestId=link?.pending===sha256?link.requestId:randomUUID();
    const pending={gameId:id,campaignId,revisionId:baseRevisionId,pending:sha256,requestId,content:link?.content??null};
    storage.setBackupLink(id,ownerId,link,pending,fence);
    const result=await send("upload",requestId,bytes);
    if(result.phase!=="uploaded")return result;
    current();
    const {revisionId,outcome}=result.value;
    storage.setBackupLink(id,ownerId,pending,{gameId:id,campaignId,revisionId,content,conflict:outcome==="conflict"},fence);
    return status(outcome);
  };
}
