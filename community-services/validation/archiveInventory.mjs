// erafield E001 - offline archive inventory policy prototype.
// Input must come from an independently verified ZIP parser, not user JSON.
// This does not parse ZIP bytes, verify CRCs or authorize publication.
import { HOSTED_COMPRESSED_LIMIT_BYTES } from './uploadReceipt.mjs';

// Provisional defensive engineering bounds; measure lawful native exports
// before adopting as production policy. Never exceed them in this prototype.
export const PROTOTYPE_LIMITS = Object.freeze({
  maxEntries: 1024, maxDecodedBytes: 250_000_000,
  maxEntryBytes: 100_000_000, maxPathBytes: 240,
});
const required = ['scenario.json', 'LICENSE.txt'];
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function size(n) { return Number.isSafeInteger(n) && n >= 0; }

function pathParts(name, kind) {
  if (typeof name !== 'string' || name.length === 0 ||
      name.length > PROTOTYPE_LIMITS.maxPathBytes) fail('INVALID_PATH');
  // Portable ASCII-only names; do not normalize an unsafe input into a safe one.
  const path = kind === 'directory' && name.endsWith('/') ? name.slice(0, -1) : name;
  if (kind === 'directory' && !name.endsWith('/')) fail('INVALID_PATH');
  const parts = path.split('/');
  for (const part of parts) {
    if (!/^[A-Za-z0-9_@.-]+$/.test(part) || part === '.' || part === '..' ||
        part.endsWith('.') || reserved.test(part)) fail('INVALID_PATH');
  }
  return parts;
}

/** Validate a raw parser's complete, unsanitized entry inventory.
 * No disk extraction, no metadata-only approval, no network.
 * An adapter must verify local/central headers, flags, CRC and actual
 * payload bytes before these results can be used as archive admission.
 */
function inspectInventory(entries, requiredNames) {
  if (!Array.isArray(entries) || entries.length === 0) fail('INVALID_INVENTORY');
  if (entries.length > PROTOTYPE_LIMITS.maxEntries) fail('ENTRY_COUNT_LIMIT');
  const paths = new Map(), explicit = new Set(), files = [];
  let decoded = 0, compressed = 0;
  for (const entry of entries) {
    if (!entry || !['file', 'directory'].includes(entry.kind)) fail('UNSUPPORTED_ENTRY');
    const { name, kind, compressedBytes, decodedBytes } = entry;
    if (!size(compressedBytes) || !size(decodedBytes)) fail('INVALID_ENTRY_SIZE');
    if (kind === 'directory' && (compressedBytes !== 0 || decodedBytes !== 0)) fail('INVALID_DIRECTORY');
    if (decodedBytes > PROTOTYPE_LIMITS.maxEntryBytes) fail('ENTRY_SIZE_LIMIT');
    if (decodedBytes > PROTOTYPE_LIMITS.maxDecodedBytes - decoded) fail('DECODED_SIZE_LIMIT');
    if (compressedBytes > HOSTED_COMPRESSED_LIMIT_BYTES - compressed) fail('COMPRESSED_SIZE_LIMIT');
    if (kind === 'file' && decodedBytes > 0 && compressedBytes === 0) fail('INVALID_ENTRY_SIZE');
    const parts = pathParts(name, kind);
    for (let i = 1; i <= parts.length; i++) {
      const exact = parts.slice(0, i).join('/');
      const key = exact.toLowerCase();
      const last = i === parts.length;
      const type = last ? kind : 'directory';
      const previous = paths.get(key);
      if (previous && (previous.exact !== exact || previous.kind !== type)) fail('PATH_COLLISION');
      if (last && explicit.has(key)) fail('DUPLICATE_ENTRY');
      if (!previous) paths.set(key, { exact, kind: type });
      if (last) explicit.add(key);
    }
    compressed += compressedBytes;
    decoded += decodedBytes;
    if (kind === 'file') files.push(Object.freeze({ name, compressedBytes, decodedBytes }));
  }
  for (const name of requiredNames) {
    const found = files.find(f => f.name === name);
    if (!found || found.decodedBytes === 0) fail('MISSING_REQUIRED_ENTRY');
  }
  return Object.freeze({ entries: Object.freeze(files), compressedBytes: compressed, declaredDecodedBytes: decoded });
}

export const inspectArchiveInventory=entries=>inspectInventory(entries,required);
export const inspectOrdinaryArchiveInventory=entries=>inspectInventory(entries,['scenario.json']);
// Dedicated cloud profile; the existing scenario profile is unchanged.
export function inspectCloudArchiveInventory(entries){
  if(!Array.isArray(entries)||entries.some(e=>!e||e.kind!=='file'||!['cloud.json','game.json','snapshots.json'].includes(e.name)))fail('INVALID_CLOUD_ENTRY');
  return inspectInventory(entries,['cloud.json','game.json']);
}

/** Check actual decompressed bytes against one verified inventory entry.
 * Consume stream without retaining its contents. Adapter must enforce decoder
 * output chunk/memory limits, cancellation, deadline and CRC separately.
 */
export async function inspectDecodedEntry(chunks, declaredBytes) {
  if (!size(declaredBytes) || declaredBytes > PROTOTYPE_LIMITS.maxEntryBytes) fail('INVALID_ENTRY_SIZE');
  let actual = 0;
  for await (const chunk of chunks) {
    if (!(chunk instanceof Uint8Array)) fail('INVALID_CHUNK');
    if (chunk.byteLength > declaredBytes - actual) fail('DECODED_SIZE_MISMATCH');
    actual += chunk.byteLength;
  }
  if (actual !== declaredBytes) fail('DECODED_SIZE_MISMATCH');
  return actual;
}
