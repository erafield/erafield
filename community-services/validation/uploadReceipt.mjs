// erafield E001: offline intake receipt prototype; not archive admission.
import { createHash } from 'node:crypto';

// Owner-confirmed 50 MB per published version, expressed in decimal bytes.
export const HOSTED_COMPRESSED_LIMIT_BYTES = 50_000_000;

function fail(code) {
  const err = new Error(code);
  err.code = code;
  throw err;
}

/** Consume byte chunks without accumulating the payload. Receipt is only
 * meaningful if the iterable represents the exact immutable stored bytes.
 * Real transport, deadlines, cancellation, storage/commit and validation
 * must be separately enforced. Never use as authorization to publish.
 */
export async function inspectCompressedBytes(chunks, {
  maxBytes = HOSTED_COMPRESSED_LIMIT_BYTES,
  expectedBytes,
} = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 ||
      maxBytes > HOSTED_COMPRESSED_LIMIT_BYTES) fail('INVALID_LIMIT');
  if (expectedBytes !== undefined &&
      (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0)) fail('INVALID_DECLARED_SIZE');
  if (expectedBytes !== undefined && expectedBytes > maxBytes) fail('TOO_LARGE');
  let bytes = 0;
  const hash = createHash('sha256');
  for await (const chunk of chunks) {
    if (!(chunk instanceof Uint8Array)) fail('INVALID_CHUNK');
    if (chunk.byteLength > maxBytes - bytes) fail('TOO_LARGE');
    bytes += chunk.byteLength;
    hash.update(chunk);
  }
  if (bytes === 0) fail('EMPTY_PAYLOAD');
  if (expectedBytes !== undefined && expectedBytes !== bytes) fail('SIZE_MISMATCH');
  return Object.freeze({ bytes, sha256: hash.digest('hex') });
}
