// Independent desktop geographic acceptance. Hashes bind human review to the
// actual inputs; a matching hash does not itself establish redistribution rights.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { REQUIRED_SEEDS, verifyDesktopAssets, verifyDesktopAssetsAsync, findVerifiedGeographyCache } from "../scripts/erafield-desktop-assets.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const nonblank = value => typeof value === "string" && value.trim().length > 0;

function readRegular(root, relative) {
  let file = root;
  const parts = relative.split("/");
  for (let i = 0; i < parts.length; i++) {
    file = path.join(file, parts[i]);
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
      throw new Error("Non-regular geographic input: " + relative);
    }
  }
  const bytes = fs.readFileSync(file);
  if (!bytes.length) throw new Error("Empty geographic input: " + relative);
  return bytes;
}

function geographyInputs({ appRoot, profileRoot }) {
  if (!path.isAbsolute(appRoot) || !path.isAbsolute(profileRoot)) throw new Error("Absolute roots required.");
  const record = JSON.parse(readRegular(appRoot, "electron/erafield-desktop-geography.json"));
  if (record?.status !== "approved-private-desktop" || !nonblank(record.reviewedBy) ||
      !nonblank(record.geographyEvidence) || !isHash(record.manifestSha256)) {
    throw new Error("Desktop geographic acceptance is not recorded.");
  }
  const manifestBytes = readRegular(appRoot, "scripts/map-assets.json");
  if (sha(manifestBytes) !== record.manifestSha256) throw new Error("Desktop geographic manifest hash mismatch.");
  const seeds = record.seedSha256;
  if (!seeds || typeof seeds !== "object" || Array.isArray(seeds) ||
      Object.keys(seeds).length !== REQUIRED_SEEDS.length ||
      REQUIRED_SEEDS.some(relative => !Object.hasOwn(seeds, relative) || !isHash(seeds[relative]))) {
    throw new Error("Desktop geographic seed acceptance is incomplete.");
  }
  for (const relative of REQUIRED_SEEDS) {
    if (sha(readRegular(appRoot, relative)) !== seeds[relative]) throw new Error("Desktop geographic seed hash mismatch: " + relative);
  }
  return { manifestSha256: record.manifestSha256, manifestBytes, options: { root: profileRoot, manifest: JSON.parse(manifestBytes) } };
}
export function verifyDesktopGeography(roots) {
  const { manifestSha256, options } = geographyInputs(roots);
  return { manifestSha256, assets: verifyDesktopAssets(options) };
}
export async function verifyDesktopGeographyAsync(roots) {
  const { manifestSha256, options } = geographyInputs(roots);
  return { manifestSha256, assets: await verifyDesktopAssetsAsync(options) };
}

// Cache selection is bound to the same admitted manifest and seed verification.
export async function selectDesktopGeography({appRoot,profileRoot,cacheRoot}){
 const {manifestSha256,manifestBytes,options}=geographyInputs({appRoot,profileRoot});
 const cached=cacheRoot?await findVerifiedGeographyCache({cacheRoot,manifestBytes}):null;
 if(cached)return {root:cached.root,manifestSha256,assets:cached.assets,shared:true};
 return {root:profileRoot,manifestSha256,assets:await verifyDesktopAssetsAsync(options),shared:false};
}
