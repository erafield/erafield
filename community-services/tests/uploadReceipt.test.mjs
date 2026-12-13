import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectCompressedBytes, HOSTED_COMPRESSED_LIMIT_BYTES } from '../validation/uploadReceipt.mjs';

const b = (s) => Buffer.from(s);
test('confirmed hosted cap is 50 decimal MB', () => {
  assert.equal(HOSTED_COMPRESSED_LIMIT_BYTES, 50_000_000);
});
test('accept actual default limit of 50 MB', async () => {
  async function* chunks() {
    const chunk = Buffer.alloc(1_000_000);
    for (let i = 0; i < 50; i++) yield chunk;
  }
  const receipt = await inspectCompressedBytes(chunks(), {expectedBytes:50_000_000});
  assert.equal(receipt.bytes, 50_000_000);
});
test('reject actual default limit plus one byte', async () => {
  async function* chunks() {
    const chunk = Buffer.alloc(1_000_000);
    for (let i = 0; i < 50; i++) yield chunk;
    yield Buffer.alloc(1);
  }
  await assert.rejects(inspectCompressedBytes(chunks()), {code:'TOO_LARGE'});
});
test('digest is independent of chunk boundaries', async () => {
  const a = await inspectCompressedBytes([b('abc')]);
  const c = await inspectCompressedBytes([b('a'), b('bc')]);
  assert.deepEqual(a, c);
  assert.deepEqual(a, {bytes:3, sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'});
});
test('accept exact boundary with correct declared bytes', async () => {
  const receipt = await inspectCompressedBytes([b('abc')], {maxBytes:3, expectedBytes:3});
  assert.equal(receipt.bytes, 3);
});
test('reject actual bytes beyond cap even without declaration', async () => {
  await assert.rejects(inspectCompressedBytes([b('ab'), b('cd')], {maxBytes:3}), {code:'TOO_LARGE'});
});
test('reject declaration above limit before iterating', async () => {
  async function* unused() { throw new Error('must not consume'); }
  await assert.rejects(inspectCompressedBytes(unused(), {maxBytes:3, expectedBytes:4}), {code:'TOO_LARGE'});
});
test('reject misleading declared length', async () => {
  await assert.rejects(inspectCompressedBytes([b('abc')], {expectedBytes:2}), {code:'SIZE_MISMATCH'});
});
test('reject empty input', async () => {
  await assert.rejects(inspectCompressedBytes([]), {code:'EMPTY_PAYLOAD'});
});
test('reject non-byte chunk', async () => {
  await assert.rejects(inspectCompressedBytes(['abc']), {code:'INVALID_CHUNK'});
});
test('reject invalid or elevated cap', async () => {
  for (const maxBytes of [0, -1, 1.5, Infinity, 50_000_001]) {
    await assert.rejects(inspectCompressedBytes([b('a')], {maxBytes}), {code:'INVALID_LIMIT'});
  }
});
test('reject invalid declared size', async () => {
  for (const expectedBytes of [0, -1, 1.5, '3', Infinity]) {
    await assert.rejects(inspectCompressedBytes([b('abc')], {expectedBytes}), {code:'INVALID_DECLARED_SIZE'});
  }
});
test('propagate failed stream without receipt', async () => {
  async function* broken() { yield b('a'); throw new Error('broken stream'); }
  await assert.rejects(inspectCompressedBytes(broken()), /broken stream/);
});
test('close async iterator on size rejection', async () => {
  let closed = false;
  async function* source() { try { yield b('ab'); yield b('cd'); } finally { closed = true; } }
  await assert.rejects(inspectCompressedBytes(source(), {maxBytes:3}), {code:'TOO_LARGE'});
  assert.equal(closed, true);
});
