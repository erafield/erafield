import {addAbortListener} from "node:events";
import {types} from "node:util";
import {Worker} from "node:worker_threads";

const workerModule = new URL("./restoreWorker.mjs", import.meta.url);

const messages = {
  RESTORE_INVALID_ARCHIVE: "Invalid restore archive.",
  RESTORE_BUSY: "Restore queue is full.",
  RESTORE_ABORTED: "Restore was cancelled.",
  RESTORE_TIMEOUT: "Restore timed out.",
  RESTORE_WORKER_FAILED: "Restore worker failed.",
  RESTORE_CLOSED: "Restore queue is closed."
};

function restoreError(code) {
  return Object.assign(new Error(messages[code]), {code});
}

function isFixedBuffer(value) {
  return types.isArrayBuffer(value) && value.byteLength > 0 && !value.resizable;
}

export function createRestoreQueue({workerUrl = workerModule, timeoutMs = 45_000, idleMs = 15_000} = {}) {
  let worker = null;
  let retiring = false;
  let idleTimer;
  let active = null;
  let waiting = null;
  let nextId = 0;
  let closed;
  let resolveClosed;

  function settle(job, code, body) {
    clearTimeout(job.timer);
    job.abortListener?.[Symbol.dispose]();
    job.archive = null;
    if (code) job.reject(restoreError(code));
    else job.resolve(body);
  }

  function finishActive(code, body) {
    const job = active;
    active = null;
    settle(job, code, body);
  }

  function retireWorker() {
    if (!worker || retiring) return;
    clearTimeout(idleTimer);
    retiring = true;
    // The exit event releases the slot. Keep queued work referenced until then.
    if (waiting || closed) worker.ref();
    void worker.terminate().catch(() => {
      // Only the exit event establishes that this worker is gone.
    });
  }

  function failWorker(code) {
    retireWorker();
    if (active) finishActive(code);
  }

  function startWorker() {
    const instance = new Worker(workerUrl, {
      env: {},
      execArgv: [],
      resourceLimits: {maxOldGenerationSizeMb: 512}
    });
    instance.on("message", message => {
      if (retiring) return;
      if (!active || message?.id !== active.id) {
        failWorker("RESTORE_WORKER_FAILED");
        return;
      }
      if (message.error === true) finishActive("RESTORE_INVALID_ARCHIVE");
      else if (isFixedBuffer(message.body)) finishActive(null, message.body);
      else {
        failWorker("RESTORE_WORKER_FAILED");
        return;
      }
      pump();
    });
    instance.on("messageerror", () => failWorker("RESTORE_WORKER_FAILED"));
    instance.on("error", () => failWorker("RESTORE_WORKER_FAILED"));
    instance.once("exit", () => {
      clearTimeout(idleTimer);
      if (active) finishActive("RESTORE_WORKER_FAILED");
      worker = null;
      retiring = false;
      if (closed) resolveClosed();
      else pump();
    });
    return instance;
  }

  function pump() {
    if (closed || active) return;
    if (retiring) {
      if (waiting) worker.ref();
      else worker.unref();
      return;
    }
    if (!waiting) {
      if (worker) {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(retireWorker, idleMs);
        idleTimer.unref();
        worker.unref();
      }
      return;
    }

    clearTimeout(idleTimer);
    active = waiting;
    waiting = null;
    try {
      worker ??= startWorker();
      worker.ref();
      const {id, archive} = active;
      worker.postMessage({id, archive}, [archive]);
      if (archive.byteLength !== 0) {
        failWorker("RESTORE_WORKER_FAILED");
        return;
      }
      active.archive = null;
      active.timer = setTimeout(() => failWorker("RESTORE_TIMEOUT"), timeoutMs);
    } catch {
      failWorker("RESTORE_WORKER_FAILED");
    }
  }

  // The caller supplies a dedicated buffer containing exactly the archive bytes.
  function run(archive, signal) {
    if (closed) return Promise.reject(restoreError("RESTORE_CLOSED"));
    if (!isFixedBuffer(archive)) return Promise.reject(restoreError("RESTORE_INVALID_ARCHIVE"));
    if (signal !== undefined && !(signal instanceof AbortSignal)) {
      return Promise.reject(new TypeError("Expected a restore AbortSignal."));
    }
    if (signal?.aborted) return Promise.reject(restoreError("RESTORE_ABORTED"));
    if (waiting) return Promise.reject(restoreError("RESTORE_BUSY"));
    return new Promise((resolve, reject) => {
      const job = {id: ++nextId, archive, resolve, reject};
      if (signal) {
        job.abortListener = addAbortListener(signal, () => {
          if (job === active) failWorker("RESTORE_ABORTED");
          else if (job === waiting) {
            waiting = null;
            settle(job, "RESTORE_ABORTED");
            pump();
          }
        });
      }
      waiting = job;
      pump();
    });
  }

  function close() {
    if (closed) return closed;
    closed = new Promise(resolve => {
      resolveClosed = resolve;
    });
    if (waiting) {
      settle(waiting, "RESTORE_CLOSED");
      waiting = null;
    }
    if (active) finishActive("RESTORE_CLOSED");
    if (worker) {
      worker.ref();
      retireWorker();
    } else resolveClosed();
    return closed;
  }

  return {run, close};
}
