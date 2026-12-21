import { PMTiles, FileSource, TileType, Compression, SharedPromiseCache } from "pmtiles";

const limit = 4 * 1024 * 1024;

class LocalSource extends FileSource {
  async getBytes(offset, length) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > limit)
      throw Error("Invalid archive range");
    return super.getBytes(offset, length);
  }
}

async function unpack(data, compression) {
  if (compression === Compression.None) return data;
  if (compression !== Compression.Gzip) throw Error("Unsupported archive compression");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.byteLength;
    if (size > limit) throw Error("Oversized archive entry");
    parts.push(part);
  }
  return new Blob(parts).arrayBuffer();
}

export async function openStreetArchive(file) {
  // Local File only. Never resolve a URL or render markup from archive metadata.
  if (!(file instanceof File)) throw Error("Select a local archive");
  const archive = new PMTiles(new LocalSource(file), new SharedPromiseCache(64, false, unpack), unpack);
  const header = await archive.getHeader();
  if (header.specVersion !== 3 || header.tileType !== TileType.Mvt || header.minZoom > header.maxZoom ||
      header.minZoom > 14 || ![Compression.None, Compression.Gzip].includes(header.tileCompression))
    throw Error("Unsupported street archive");
  const { vector_layers: layers } = await archive.getMetadata();
  if (!Array.isArray(layers) || !["transportation", "boundary"].every(id => layers.some(l => l?.id === id)))
    throw Error("Expected OpenMapTiles roads and boundaries");
  return {
    name: file.name, minZoom: header.minZoom, maxZoom: Math.min(14, header.maxZoom),
    async read(key, signal) {
      signal.throwIfAborted();
      const [z, x, y] = key.split("/").map(Number);
      const tile = await archive.getZxy(z, x, y, signal);
      signal.throwIfAborted();
      return tile?.data;
    },
  };
}
