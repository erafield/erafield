// Private gateway worker. Only archive bytes and an internal sequence number
// cross this boundary. The gateway retains authentication and storage access.
import { parentPort } from "node:worker_threads";
import { inspectPortableSave } from "../validation/zipEnvelope.mjs";

if (!parentPort) throw Error("Restore worker requires a parent port");
parentPort.on("message", async message => {
  const {id, archive} = message ?? {};
  try {
    if (!Number.isSafeInteger(id) || !(archive instanceof ArrayBuffer) ||
        archive.byteLength < 1 || archive.byteLength > 50_000_000) throw Error();
    const {manifest,bundle,scenario,snapshots} = await inspectPortableSave(Buffer.from(archive));
    // Match the existing JSON response byte for byte. Never clone the parsed
    // object graph to the request thread or expose additional archive fields.
    const body = new TextEncoder().encode(JSON.stringify({
      phase:"downloaded",value:{manifest,bundle,scenario,snapshots}
    })).buffer;
    if (body.byteLength > 200_000_000) throw Error();
    parentPort.postMessage({id,body},[body]);
  } catch {
    parentPort.postMessage({id:Number.isSafeInteger(id) ? id : null,error:true});
  }
});
