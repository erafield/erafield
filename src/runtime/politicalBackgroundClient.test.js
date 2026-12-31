import test from "node:test";
import assert from "node:assert/strict";

import { advancePoliticalBackgroundBatchInWorker } from "./politicalBackgroundClient.js";

test("a crashed political worker is rebuilt on the next request; an unconstructible one stays off", async () => {
  const originalWorker = globalThis.Worker;
  const built = [];
  try {
    globalThis.Worker = class FakeWorker {
      constructor() {
        built.push(this);
        this.crashes = built.length === 1;
      }

      postMessage({ id, payload }) {
        queueMicrotask(() => {
          if (this.crashes || payload?.crash) this.onerror?.({ message: "worker blew up" });
          else this.onmessage?.({ data: { id, result: { echoed: payload.value } } });
        });
      }

      terminate() {
        this.terminated = true;
      }
    };

    await assert.rejects(advancePoliticalBackgroundBatchInWorker({ value: 1 }), /worker blew up/);
    assert.equal(built[0].terminated, true);

    assert.deepEqual(await advancePoliticalBackgroundBatchInWorker({ value: 2 }), { echoed: 2 });
    assert.deepEqual(await advancePoliticalBackgroundBatchInWorker({ value: 3 }), { echoed: 3 });
    assert.equal(built.length, 2, "a healthy worker is reused");

    await assert.rejects(advancePoliticalBackgroundBatchInWorker({ crash: true }), /worker blew up/);

    let constructions = 0;
    globalThis.Worker = class ThrowingWorker {
      constructor() {
        constructions += 1;
        throw new Error("no module workers here");
      }
    };
    assert.deepEqual(await advancePoliticalBackgroundBatchInWorker({ value: 4 }), { skipped: true, reason: "worker-unavailable" });
    assert.deepEqual(await advancePoliticalBackgroundBatchInWorker({ value: 5 }), { skipped: true, reason: "worker-unavailable" });
    assert.equal(constructions, 1);
  } finally {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  }
});

test("silence, failed dispatch and unreadable replies cannot strand this turn or a later one",async()=>{
  const mod=await import("./politicalBackgroundClient.js?recovery");
  const original=globalThis.Worker;
  let mode="silent";
  const built=[];
  try {
    globalThis.Worker=class {
      constructor(){built.push(this);}
      postMessage({id}){
        if (mode==="clone") throw new Error("not cloneable");
        if (mode==="broken") this.onmessageerror({});
        if (mode==="empty") this.onmessage({data:{id,result:{}}});
        if (mode==="echo") this.onmessage({data:{id,result:{id}}});
      }
      terminate(){this.stopped=true;}
    };
    const worker=mod.advancePoliticalBackgroundBatchInWorker;
    const run=mod.advancePoliticalBackgroundSafely;
    const p={actorsByPolity:{A:{polityKey:"A",government:{approval:46}}}};
    assert.equal((await run(p,{timeoutMs:8})).recovery,"worker-failure");
    assert.ok(built[0].stopped);
    mode="clone";
    assert.equal((await run(p)).recovery,"worker-failure");
    mode="broken";
    assert.equal((await run(p)).recovery,"worker-failure");
    mode="empty";
    assert.equal((await run(p)).recovery,"invalid-worker-reply");
    mode="silent";
    const controller=new AbortController();
    const waiting=run(p,{signal:controller.signal});
    controller.abort();
    await assert.rejects(waiting,{name:"AbortError"});
    assert.ok(built.at(-1).stopped);
    built[0].onmessage({data:{id:6,result:"stale"}});
    mode="echo";
    assert.deepEqual(await worker(p),{id:6});
  } finally {
    if(original===undefined) delete globalThis.Worker;
    else globalThis.Worker=original;
  }
});
