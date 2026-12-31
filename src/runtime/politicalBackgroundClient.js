/*! Open Historia — non-blocking political background worker client (Continuum) */

import { advancePoliticalBackgroundKernel } from "./politicalBackgroundKernel.js";

let politicalWorker = null;
// Only a Worker that cannot be constructed at all stays off for the session. A
// worker that crashes is dropped, and the next turn's request builds a fresh one,
// so at most one re-creation happens per turn.
let politicalWorkerUnsupported = false;
let politicalRequestId = 0;
const politicalPending = new Map();

const stopWorker = ({ reason = null } = {}) => {
  politicalWorker?.terminate?.();
  politicalWorker = null;
  for (const pending of politicalPending.values()) {
    pending.reject(reason instanceof Error ? reason : new Error("Political background worker stopped."));
  }
  politicalPending.clear();
};

const getPoliticalWorker = () => {
  if (politicalWorkerUnsupported || typeof Worker === "undefined") return null;
  if (politicalWorker) return politicalWorker;

  try {
    const worker = new Worker(
      new URL("./politicalBackgroundWorker.js", import.meta.url),
      { type: "module", name: "openhistoria-political-background" },
    );

    worker.onmessage = (event) => {
      if (politicalWorker !== worker) return;
      const id = Number(event?.data?.id);
      const pending = politicalPending.get(id);
      if (!pending) return;
      politicalPending.delete(id);
      if (event?.data?.error) pending.reject(new Error(event.data.error));
      else pending.resolve(event?.data?.result);
    };

    worker.onmessageerror = worker.onerror = (event) => {
      if (politicalWorker !== worker) return;
      stopWorker({
        reason: new Error(event?.message || "Political background worker failed."),
      });
    };

    politicalWorker = worker;
    return worker;
  } catch {
    politicalWorkerUnsupported = true;
    return null;
  }
};

const cancelled = signal => signal?.reason instanceof Error
  ? signal.reason : new DOMException("Political background update cancelled.", "AbortError");

export const advancePoliticalBackgroundBatchInWorker = async (payload, { signal, timeoutMs = 10000 } = {}) => {
  if (signal?.aborted) throw cancelled(signal);
  const worker = getPoliticalWorker();
  if (!worker) return { skipped: true, reason: "worker-unavailable" };

  const id = ++politicalRequestId;
  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      clearTimeout(timer);
      politicalPending.delete(id);
      signal?.removeEventListener?.("abort", abort);
      settle(value);
    };
    const abort = () => {
      finish(reject, cancelled(signal));
      if (!politicalPending.size && worker === politicalWorker) stopWorker();
    };
    const timer = setTimeout(() => {
      if (worker === politicalWorker && politicalPending.has(id))
        stopWorker({reason:new Error("Political background worker timed out.")});
    }, timeoutMs);
    politicalPending.set(id, {
      resolve: value => finish(resolve, value),
      reject: error => finish(reject, error),
    });
    signal?.addEventListener?.("abort", abort, { once: true });
    try {
      worker.postMessage({ id, payload });
    } catch (error) {
      finish(reject, error);
    }
  });
};

export const completePoliticalBatch = result => !!result && !result.skipped &&
  !!result.pressurePatchesByPolity && typeof result.pressurePatchesByPolity === "object" &&
  !Array.isArray(result.pressurePatchesByPolity) && Array.isArray(result.responseOperations) &&
  Array.isArray(result.dispositionOperations) &&
  ["pressureChangedPolities","responseChangedEntities","responseChangedPolities","dispositionChangedPolities"]
    .every(key => Number.isSafeInteger(result[key]) && result[key] >= 0);

// Signals have already been collected across borders. Each polity's kernel
// is independent from here on. Yield between slices and commit only once.
export async function advancePoliticalBackgroundSafely(payload, options = {}) {
  const {signal} = options;
  let recovery;
  try {
    const result = await advancePoliticalBackgroundBatchInWorker(payload, options);
    if (signal?.aborted) throw cancelled(signal);
    if (completePoliticalBatch(result)) return result;
    recovery = result?.skipped ? "worker-unavailable" : "invalid-worker-reply";
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    recovery = "worker-failure";
  }
  const combined = {...advancePoliticalBackgroundKernel(), recovery};
  const actors = Object.entries(payload.actorsByPolity).sort(([a],[b]) => a.localeCompare(b));
  const patches = [];
  for (let i = 0; i < actors.length; i += 6) {
    if (i) await new Promise(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) throw cancelled(signal);
    const slice = advancePoliticalBackgroundKernel({...payload,actorsByPolity:Object.fromEntries(actors.slice(i,i+6))});
    patches.push(...Object.entries(slice.pressurePatchesByPolity));
    combined.responseOperations.push(...slice.responseOperations);
    combined.dispositionOperations.push(...slice.dispositionOperations);
    combined.pressureChangedPolities += slice.pressureChangedPolities;
    combined.responseChangedEntities += slice.responseChangedEntities;
    combined.responseChangedPolities += slice.responseChangedPolities;
    combined.dispositionChangedPolities += slice.dispositionChangedPolities;
  }
  combined.pressurePatchesByPolity = Object.fromEntries(patches);
  return combined;
}
