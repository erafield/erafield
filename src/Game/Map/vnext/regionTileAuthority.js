/*! Open Historia — stock/scenario region authority policy © 2026 Open Historia contributors, AGPL-3.0-or-later (see LICENSE). */

/**
 * True only when every non-authored scenario region has an exact id in the
 * region PMTiles archive that would replace it at close zoom.
 *
 * Punctuation, numeric-vs-string shape, gid0 and polity names intentionally do
 * not count as identity evidence. If exact identity cannot be proved, canonical
 * scenario geometry remains responsible for rendering and hit-testing.
 */
import { NATIVE_GEOGRAPHY } from "../../../runtime/nativeGeography.js";
export const hasExactRegionTileIdentity = (records = [], tileRegionIds = new Set(), sourceSha256 = "") => {
  if(sourceSha256!==NATIVE_GEOGRAPHY.sourceSha256||records.length!==NATIVE_GEOGRAPHY.regionCount||tileRegionIds.size!==NATIVE_GEOGRAPHY.regionCount)return false;
  const seen=new Set();
  let stockLikeCount = 0;
  for (const record of records ?? []) {
    if (!record || record.authored === true) return false;
    stockLikeCount += 1;
    const id = String(record.id ?? "");
    if (!id || seen.has(id) || !tileRegionIds?.has?.(id)) return false;
    seen.add(id);
  }
  return stockLikeCount === NATIVE_GEOGRAPHY.regionCount;
};
