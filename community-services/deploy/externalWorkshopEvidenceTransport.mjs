// Only the independently reviewed Linux runtime may use the fixed private
// broker endpoint. No arbitrary network/path or writable evidence root.
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {check} from '../api/contentWriterContracts.mjs';
import {requestWorkshopEvidence,createWorkshopEvidenceWireServer} from '../api/workshopEvidenceWire.mjs';
const endpoint='/run/erafield-workshop-evidence/current.sock',fail='WORKSHOP_EVIDENCE_SOCKET_CUSTODY_FAILED',require=v=>check(v,fail);
async function identity(){
 for(let dir=path.dirname(endpoint);;dir=path.dirname(dir)){const s=await lstat(dir);require(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o022)===0&&await realpath(dir)===dir);if(path.dirname(dir)===dir)break;}
 const s=await lstat(endpoint);require(s.isSocket()&&!s.isSymbolicLink()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o660&&await realpath(endpoint)===endpoint);return [s.dev,s.ino,s.uid,s.gid,s.mode,s.ctimeMs].join(':');
}
export async function createExternalWorkshopEvidenceRequest(){
 require(process.platform==='linux'&&process.getuid()!==0);const pinned=await identity();
 return async(input,signal)=>{require(signal instanceof AbortSignal&&!signal.aborted&&await identity()===pinned);const r=await requestWorkshopEvidence(endpoint,input,signal);require(!signal.aborted&&await identity()===pinned);return r;};
}
// Owner's existing service may adopt an explicitly socket-activated fd.
// Socket group membership and distinct process credentials are commissioning
// requirements, not created or inferred by this module.
export async function openActivatedWorkshopEvidenceBroker(read){
 require(process.platform==='linux'&&process.getuid()!==0&&process.env.LISTEN_PID===String(process.pid)&&process.env.LISTEN_FDS==='1'&&process.env.LISTEN_FDNAMES==='workshop-evidence');
 const pin=await identity(),pending=new Set(),sockets=new Set();let closing=false;
 const server=createWorkshopEvidenceWireServer({read:(input,signal)=>{require(!closing);const task=Promise.resolve().then(()=>read(input,signal));pending.add(task);return task.finally(()=>pending.delete(task));}});
 server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));if(closing)s.destroy();});
 async function close(){closing=true;if(server.listening)await new Promise(r=>{server.close(r);for(const s of sockets)s.destroy();});await Promise.allSettled([...pending]);}
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({fd:3},resolve);});require(server.address()===endpoint&&await identity()===pin);return Object.freeze({close});}catch(e){await close();throw e;}
}
