// Same-origin, hash-pinned PMTiles transport for hosts without usable Range.
// Only reviewed physical archives use this source; legacy political archives
// retain their existing reader and identity. No archive is loaded whole.
import webManifest from "../../scripts/map-assets.web.json" with { type: "json" };
import { mapArchiveUrl } from "./worldFiles.js";
const hash = async bytes => {
  const b = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(b), v => v.toString(16).padStart(2, "0")).join("");
};
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export const physicalArchivePin = (url, href = globalThis.location?.href) => {
  if (!href) return null;
  const absolute = new URL(url, href).href;
  for (const [key, pin] of Object.entries(webManifest.physicalArchives ?? {})) {
    if (absolute === new URL(mapArchiveUrl(key), href).href) return pin;
  }
  return null;
};
export class ChunkedPhysicalSource {
  constructor(url, pin, { fetchImpl = globalThis.fetch, cacheChunks = 24 } = {}) {
    if (!validHash(pin?.sha256) || !validHash(pin?.indexSha256) ||
        !Number.isSafeInteger(pin.bytes) || pin.bytes <= 0 ||
        !Number.isSafeInteger(pin.chunkBytes) || pin.chunkBytes <= 0 || pin.chunkBytes > 4 * 1024 * 1024 ||
        !Number.isSafeInteger(cacheChunks) || cacheChunks < 1) throw Error("Invalid physical archive pin");
    this.url = url;
    this.pin = pin;
    this.base = url + ".parts-" + pin.sha256 + "/";
    this.fetchImpl = fetchImpl;
    this.cacheChunks = cacheChunks;
    this.cache = new Map();
    this.pending = new Map();
    this.index = null;
  }
  getKey() { return this.url; }
  async checkedFile(name, expected, size) {
    const r = await this.fetchImpl(this.base + name, { cache: "force-cache", credentials: "same-origin", redirect: "error" });
    if (!r.ok) throw Error("Physical archive part unavailable: " + r.status);
    const b = await r.arrayBuffer();
    if ((size !== undefined && b.byteLength !== size) || await hash(b) !== expected) throw Error("Physical archive part integrity failure: " + name);
    return b;
  }
  async getIndex() {
    if (!this.index) {
      const p = this.pin;
      const request = this.checkedFile("index.json", p.indexSha256).then(b => {
        const d = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(b));
        if (d.format !== "erafield-pmtiles-chunks-v1" || d.sha256 !== p.sha256 ||
            d.bytes !== p.bytes || d.chunkBytes !== p.chunkBytes ||
            !Array.isArray(d.chunks) || d.chunks.length !== Math.ceil(p.bytes / p.chunkBytes) ||
            !d.chunks.every(validHash)) throw Error("Invalid physical archive index");
        return d;
      });
      this.index = request;
      request.catch(() => { if (this.index === request) this.index = null; });
    }
    return this.index;
  }
  async part(i, index) {
    if (this.cache.has(i)) {
      const value = this.cache.get(i); this.cache.delete(i); this.cache.set(i, value); return value;
    }
    if (!this.pending.has(i)) {
      const p = this.pin, size = Math.min(p.chunkBytes, p.bytes - i * p.chunkBytes);
      const request = this.checkedFile("part-" + String(i).padStart(6, "0") + ".bin", index.chunks[i], size)
        .then(b => {
          const value = new Uint8Array(b); this.cache.set(i, value);
          while (this.cache.size > this.cacheChunks) this.cache.delete(this.cache.keys().next().value);
          return value;
        }).finally(() => this.pending.delete(i));
      this.pending.set(i, request);
    }
    return this.pending.get(i);
  }
  async getBytes(offset, length, signal) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 ||
        offset > this.pin.bytes || length > 32 * 1024 * 1024) throw Error("Invalid physical archive range");
    signal?.throwIfAborted?.();
    const end = Math.min(this.pin.bytes, offset + length), result = new Uint8Array(end - offset);
    const index = await this.getIndex(), step = this.pin.chunkBytes;
    for (let cursor = offset; cursor < end;) {
      signal?.throwIfAborted?.();
      const i = Math.floor(cursor / step), part = await this.part(i, index);
      signal?.throwIfAborted?.();
      const start = cursor - i * step, n = Math.min(part.length - start, end - cursor);
      if (n <= 0) throw Error("Invalid physical archive part length");
      result.set(part.subarray(start, start + n), cursor - offset); cursor += n;
    }
    return { data: result.buffer };
  }
}
