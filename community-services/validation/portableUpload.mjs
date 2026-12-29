import {AsyncLocalStorage} from "node:async_hooks";
import {createHash} from "node:crypto";
import {inspectPortableSave} from "./zipEnvelope.mjs";

// A receipt exists only on the async chain of one already authenticated upload.
// It conveys no authorization. Neither HTTP headers nor request fields can supply it.
const uploads=new AsyncLocalStorage();
let queue;
function matches(input,proof) {
  return input instanceof Uint8Array && input.byteLength===proof.bytes &&
    createHash("sha256").update(input).digest("hex")===proof.sha256;
}

export async function withVerifiedUpload(bytes,signal,operation) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength<1 || bytes.byteLength>50_000_000) {
    throw Object.assign(Error("Invalid upload"),{code:"RESTORE_INVALID_ARCHIVE"});
  }
  signal?.throwIfAborted();
  // Only gateways start workers. Standalone storage/API requests still do the
  // full local inspection, including in processes without a browser gateway.
  if (!queue) {
    const {createRestoreQueue}=await import("../browser/restoreQueue.mjs");
    queue??=createRestoreQueue({workerUrl:new URL("./uploadWorker.mjs",import.meta.url)});
  }
  const archive=new Uint8Array(bytes).buffer;
  const result=await queue.run(archive,signal);
  signal?.throwIfAborted();
  if (result.byteLength>65_536) throw Error("Invalid upload receipt");
  const proof=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(result));
  if (!proof?.manifest || !proof.presentation || !matches(bytes,proof)) throw Error("Upload mismatch");
  Object.freeze(proof.manifest);
  Object.freeze(proof.presentation);
  const scope={proof:Object.freeze(proof),signal};
  try {
    return await uploads.run(scope,operation);
  } finally {
    // A descendant timer must not extend the receipt's lifetime.
    scope.proof=null;
    scope.signal=null;
  }
}

export async function inspectPortableUpload(bytes) {
  const scope=uploads.getStore();
  if (!scope?.proof) return inspectPortableSave(bytes);
  scope.signal?.throwIfAborted();
  // Independently bind each API and object-store snapshot to the inspected ZIP.
  if (!matches(bytes,scope.proof)) throw Error("Upload mismatch");
  return scope.proof;
}
