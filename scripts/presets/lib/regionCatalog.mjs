/*! Open Historia — preset region catalog loader © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Read the verified canonical source instead of an incomplete tile overview.
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {verifyNativeGeographyBytes} from "../../../src/runtime/nativeGeography.js";
export const NATIVE_REGIONS=fileURLToPath(new URL("../../../public/assets/regions-seed.geojson",import.meta.url));
const read=async file=>verifyNativeGeographyBytes(readFileSync(file));
export const loadRegionCatalog=async(file=NATIVE_REGIONS)=>(await read(file)).regions.map(r=>({GID_0:r.countryCode,GID_1:r.id,COUNTRY:r.geographicName,NAME_1:r.name,owner:r.bakedOwner}));
export const loadCountryCatalog=async(file=NATIVE_REGIONS)=>(await read(file)).countries.map(c=>({GID_0:c.code,COUNTRY:c.name}));

// Build a GID_0 -> [GID_1...] index from a region catalog.
export const buildCountryRegionIndex = (catalog) => {
  const index = new Map();
  for (const row of catalog) {
    if (!row.GID_0 || !row.GID_1) continue;
    if (!index.has(row.GID_0)) index.set(row.GID_0, []);
    index.get(row.GID_0).push(row.GID_1);
  }
  return index;
};
