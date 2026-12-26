import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {promisify} from "node:util";
import {markAsUntransferable} from "node:worker_threads";
import {createRestoreQueue} from "./restoreQueue.mjs";

const workerUrl = new URL("data:text/javascript," + encodeURIComponent(`
  import {parentPort, resourceLimits, threadId} from "node:worker_threads";
  parentPort.on("message", ({id, archive}) => {
    const command = new TextDecoder().decode(archive);
    if (command === "hold") return;
    if (command === "crash") throw Error("internal worker details");
    if (command === "exit") process.exit(0);
    if (command === "invalid") {
      parentPort.postMessage({id, error: true, reason: "internal parser details"});
      return;
    }
    if (command === "malformed") {
      parentPort.postMessage({id: id + 1, body: "internal protocol details"});
      return;
    }
    const body = new TextEncoder().encode(JSON.stringify({
      threadId, command, byteLength: archive.byteLength,
      execArgv: process.execArgv, env: Object.keys(process.env),
      maxHeap: resourceLimits.maxOldGenerationSizeMb
    })).buffer;
    parentPort.postMessage({id, body}, [body]);
  });
`));

const archive = command => new TextEncoder().encode(command).buffer;
const read = bytes => JSON.parse(new TextDecoder().decode(bytes));

function setup(t, options) {
  const queue = createRestoreQueue({workerUrl, ...options});
  t.after(() => queue.close());
  return queue;
}

test("transfers exact buffers and reuses a single isolated worker in order", async t => {
  const queue = setup(t);
  const a = archive("καλημέρα");
  const b = archive("second");
  const expectedSize = a.byteLength;
  const first = queue.run(a);
  const second = queue.run(b);
  assert.equal(a.byteLength, 0);
  assert.equal(b.byteLength, 6);
  await assert.rejects(queue.run(archive("third")), {code: "RESTORE_BUSY"});

  const firstBytes = await first;
  const firstResult = read(firstBytes);
  assert.ok(firstBytes instanceof ArrayBuffer);
  assert.equal(firstBytes.byteLength, archive(JSON.stringify(firstResult)).byteLength);
  assert.deepEqual(firstResult, {
    threadId: firstResult.threadId, command: "καλημέρα", byteLength: expectedSize,
    execArgv: [], env: [], maxHeap: 512
  });
  const secondResult = read(await second);
  assert.equal(secondResult.command, "second");
  assert.equal(secondResult.threadId, firstResult.threadId);
  assert.equal(b.byteLength, 0);
});

test("rejects invalid archives and signals before starting work", async t => {
  const queue = setup(t);
  const invalidArchives = [undefined, new ArrayBuffer(0), new SharedArrayBuffer(1), Buffer.from("a"),
    new ArrayBuffer(1, {maxByteLength: 2})];
  for (const invalid of invalidArchives) {
    await assert.rejects(queue.run(invalid), {code: "RESTORE_INVALID_ARCHIVE"});
  }
  await assert.rejects(queue.run(archive("valid"), {}), {name: "TypeError"});
  const bytes = archive("unused");
  await assert.rejects(queue.run(bytes, AbortSignal.abort("private reason")), {
    code: "RESTORE_ABORTED", message: "Restore was cancelled."
  });
  assert.equal(bytes.byteLength, 6);
});

test("keeps a healthy worker after strict archive validation fails", async t => {
  const queue = setup(t);
  const first = read(await queue.run(archive("first")));
  await assert.rejects(queue.run(archive("invalid")), {
    code: "RESTORE_INVALID_ARCHIVE", message: "Invalid restore archive."
  });
  const next = read(await queue.run(archive("next")));
  assert.equal(next.threadId, first.threadId);
});

test("queued abort releases capacity without transferring the cancelled archive", async t => {
  const queue = setup(t);
  const first = queue.run(archive("first"));
  const bytes = archive("waiting");
  const signal = new AbortController();
  signal.signal.addEventListener("abort", event => event.stopImmediatePropagation());
  const waiting = assert.rejects(queue.run(bytes, signal.signal), {code: "RESTORE_ABORTED"});
  signal.abort("private reason");
  const replacement = queue.run(archive("replacement"));
  await waiting;
  assert.equal(bytes.byteLength, 7);
  assert.equal(read(await replacement).threadId, read(await first).threadId);
});

test("active abort retires the worker and keeps the queued job", async t => {
  const queue = setup(t);
  const signal = new AbortController();
  const first = read(await queue.run(archive("first")));
  const stalled = assert.rejects(queue.run(archive("hold"), signal.signal), {code: "RESTORE_ABORTED"});
  const waiting = queue.run(archive("waiting"));
  signal.abort();
  await stalled;
  assert.notEqual(read(await waiting).threadId, first.threadId);
});

test("times out active work and completes the queued job in a new worker", async t => {
  const queue = setup(t, {timeoutMs: 1_000});
  const first = read(await queue.run(archive("first")));
  const stalled = assert.rejects(queue.run(archive("hold")), {code: "RESTORE_TIMEOUT"});
  const waiting = queue.run(archive("waiting"));
  await stalled;
  assert.notEqual(read(await waiting).threadId, first.threadId);
});

for (const command of ["crash", "exit", "malformed"]) {
  test("recovers safely from worker " + command, async t => {
    const queue = setup(t);
    const first = read(await queue.run(archive("first")));
    const failed = assert.rejects(queue.run(archive(command)), {
      code: "RESTORE_WORKER_FAILED", message: "Restore worker failed."
    });
    const waiting = queue.run(archive("waiting"));
    await failed;
    assert.notEqual(read(await waiting).threadId, first.threadId);
  });
}

test("recovers after a transfer failure", async t => {
  const queue = setup(t);
  const bytes = archive("untransferable");
  markAsUntransferable(bytes);
  await assert.rejects(queue.run(bytes), {code: "RESTORE_WORKER_FAILED"});
  assert.equal(read(await queue.run(archive("next"))).command, "next");
});

test("retires the idle worker after the configured delay", async t => {
  const queue = setup(t, {idleMs: 30});
  const first = read(await queue.run(archive("first")));
  await delay(100);
  assert.notEqual(read(await queue.run(archive("next"))).threadId, first.threadId);
});

test("an idle queue does not keep a process alive", async () => {
  const queueUrl = new URL("./restoreQueue.mjs", import.meta.url);
  const child = `
    import {createRestoreQueue} from ${JSON.stringify(queueUrl.href)};
    const queue = createRestoreQueue({workerUrl: new URL(${JSON.stringify(workerUrl.href)}), idleMs: 60_000});
    await queue.run(new TextEncoder().encode("first").buffer);
    console.log("complete");
  `;
  const result = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", child], {timeout: 5_000});
  assert.equal(result.stdout.trim(), "complete");
});

test("close rejects active and queued jobs and is safe to repeat", async t => {
  const queue = setup(t);
  const running = assert.rejects(queue.run(archive("hold")), {code: "RESTORE_CLOSED"});
  const waiting = assert.rejects(queue.run(archive("waiting")), {code: "RESTORE_CLOSED"});
  const closed = queue.close();
  assert.equal(queue.close(), closed);
  await Promise.all([closed, running, waiting]);
  await assert.rejects(queue.run(archive("late")), {code: "RESTORE_CLOSED"});
});
