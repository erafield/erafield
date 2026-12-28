// Private worker protocol. No user identity, authorization or storage handles.
import {parentPort} from "node:worker_threads";
import {inspectPortableSave} from "./zipEnvelope.mjs";

if (!parentPort) throw Error("Upload worker requires a parent port");
parentPort.on("message",async message => {
  const {id,archive}=message??{};
  try {
    if (!Number.isSafeInteger(id) || !(archive instanceof ArrayBuffer) ||
        archive.byteLength < 1 || archive.byteLength > 50_000_000) throw Error();
    const {manifest,sha256,bytes,presentation}=await inspectPortableSave(Buffer.from(archive));
    const body=new TextEncoder().encode(JSON.stringify({manifest,sha256,bytes,presentation})).buffer;
    if (body.byteLength > 65_536) throw Error();
    parentPort.postMessage({id,body},[body]);
  } catch {
    parentPort.postMessage({id:Number.isSafeInteger(id)?id:null,error:true});
  }
});
