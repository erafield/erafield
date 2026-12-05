// Local engineering admission. Separate from the release boot gate.
// Local operator-controlled record, not a signature or OS security boundary.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const APPROVAL = "engineering-approval.json";
const PROFILE = "erafield-private-desktop";
const SEEDS = Object.freeze(["server/seed/default/regions.geojson","server/seed/default/cities.geojson","server/seed/earlier/fault-lines-2014-v1.geojson"]);
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function canonicalDirectory(file, physical) {
  const stat = physical.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(physical.realpathSync.native(file), file) !== "") throw Error("Noncanonical engineering directory.");
}
function regular(file, physical, max) {
  const stat = physical.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size <= 0 || stat.size > max ||
      path.relative(physical.realpathSync.native(file), file) !== "") throw Error("Invalid engineering input: " + path.basename(file));
  return physical.readFileSync(file);
}
function absent(file, physical) {
  try { physical.lstatSync(file); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  throw Error("Offline engineering provider approval must be absent.");
}
function admitEngineering({ launcherDirectory, executable, physical = fs }) {
  if (!path.isAbsolute(launcherDirectory) || path.normalize(launcherDirectory) !== launcherDirectory) throw Error("Absolute engineering launcher directory required.");
  const root = path.resolve(launcherDirectory, "../../..");
  const image = path.join(root, "image");
  const appData = path.join(root, "appdata");
  const expectedLauncher = path.join(image, "resources", "app");
  if (path.relative(expectedLauncher, launcherDirectory) !== "" || path.relative(path.join(image, "erafield.exe"), executable) !== "") throw Error("Engineering executable location mismatch.");
  for (const dir of [root, image, path.join(image,"resources"), expectedLauncher, appData]) canonicalDirectory(dir, physical);
  const record = JSON.parse(regular(path.join(root, APPROVAL), physical, 65536));
  if (record?.status !== "authorized-local-engineering-only" || record.version !== 1 ||
      record.scope !== "private-local-noncommercial-offline" || record.root !== root ||
      typeof record.reviewedBy !== "string" || !record.reviewedBy.trim() ||
      typeof record.authorization !== "string" || !record.authorization.trim() ||
      !/^[a-f0-9]{40}$/.test(record.sourceHead) || !hash(record.packedRuntimeEvidenceSha256) ||
      !hash(record.candidateSha256) || !hash(record.executableSha256) || !hash(record.launcherSha256) ||
      !hash(record.launcherGateSha256) || !hash(record.launcherPackageSha256) || !hash(record.manifestSha256) ||
      record.releaseApproved !== false || record.distributionAuthorized !== false || record.noticeComplete !== false ||
      record.productionRuntimeAccepted !== false || record.providerAccess !== false ||
      !record.seedSha256 || Object.keys(record.seedSha256).length !== SEEDS.length ||
      SEEDS.some(p => !Object.hasOwn(record.seedSha256,p) || !hash(record.seedSha256[p]))) {
    throw Error("Local engineering admission is not explicitly authorized.");
  }
  const candidate = path.join(image, "resources", "candidate.asar");
  for (const [file, digest, max] of [
    [candidate, record.candidateSha256, 2 * 1024 * 1024 * 1024],
    [executable, record.executableSha256, 512 * 1024 * 1024],
    [path.join(expectedLauncher,"main.cjs"),record.launcherSha256,128 * 1024],
    [path.join(expectedLauncher,"gate.cjs"),record.launcherGateSha256,128 * 1024],
    [path.join(expectedLauncher,"package.json"),record.launcherPackageSha256,65536],
  ]) if (sha(regular(file,physical,max)) !== digest) throw Error("Engineering digest mismatch: " + path.basename(file));
  const profile = path.join(appData, PROFILE);
  for (const dir of [profile,path.join(profile,"server"),path.join(profile,"server","data")]) canonicalDirectory(dir,physical);
  const marker = JSON.parse(regular(path.join(profile,".erafield-profile.json"),physical,4096));
  if (marker.application !== "io.github.erafield.erafield" || marker.purpose !== "private-desktop" || marker.version !== 1) throw Error("Engineering profile ownership mismatch.");
  absent(path.join(profile,"server","data","erafield-provider-origins.json"),physical);
  return Object.freeze({root,image,appData,profile,candidate,record});
}

module.exports = { admitEngineering, SEEDS };
