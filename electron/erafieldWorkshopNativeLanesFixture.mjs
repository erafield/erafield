// Isolated test worker: synthetic bytes, no network/credentials.
import {workerData} from "node:worker_threads";
import {createHash} from "node:crypto";
import {serveWorkshopArchiveLane} from "./erafieldWorkshopArchiveLane.mjs";
const {port,ownerEpoch}=workerData;
let staged;
const content={async stageWorkshop(selection){const bytes=Buffer.alloc(selection.packageBytes,0x53),sha256=createHash("sha256").update(bytes).digest("hex"),receipt={...selection,sha256},handle={};staged={bytes,inspection:{sha256,bytes:bytes.length,dependencies:{tiled:[],unsupported:[]}},receipt,handle};return {phase:"verified_archive",handle};},takeArchive(h){if(staged?.handle!==h)return null;const v=staged;staged=null;return v;}};
serveWorkshopArchiveLane({port,ownerEpoch,content,assertCustody:()=>true,reviewSelection:()=>true,reviewArchive:()=>true});
