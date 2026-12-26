import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import { MAX_REGION_BYTES, MODERN_DAY_REGIONS } from "../../server/modernDaySeed.js";

export const packedRegions = MODERN_DAY_REGIONS + ".gz";

export function packRegions(source) {
  assert(source.length > 0 && source.length <= MAX_REGION_BYTES, "Invalid Modern Day source size");
  const packed = gzipSync(source, { level: 9 });
  verifyPackedRegions(packed, source);
  return packed;
}

// Compare the content across runner platforms, independent of gzip header bytes.
export function verifyPackedRegions(packed, source) {
  assert(source.length > 0 && source.length <= MAX_REGION_BYTES, "Invalid Modern Day source size");
  assert(packed.length > 0 && packed.length <= 16 * 1024 * 1024, "Invalid packaged map size");
  assert(gunzipSync(packed, { maxOutputLength: source.length }).equals(source),
    "Packaged Modern Day map differs from reviewed source");
}
