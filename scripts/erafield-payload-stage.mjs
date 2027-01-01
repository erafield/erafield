// Offline payload assembly primitives. No Electron/NSIS invocation or approval.
import {cityTable,parseCities} from "../electron/erafieldCities.mjs";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { runtimePlan, PRIVATE_RUNTIME_ENTRY_FILES } from "./erafield-runtime-manifest.mjs";
import { REQUIRED_SEEDS } from "./erafield-desktop-assets.mjs";
import { PREPARED_MARK } from "./fmg-vendor.mjs";
import { readFmgPin, FMG_PIN_PATH, FMG_BRIDGE_MARK } from "../server/erafieldFmgAssets.js";
import { verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";
import { normalizeGameBuildIdentity } from "../src/runtime/erafieldVersion.js";
import { verifyDesktopGeography } from "../electron/erafieldDesktopGeography.mjs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/;
const MAX_FILE = 256 * 1024 * 1024;
const MAX_INSTALLED_ASAR = 384 * 1024 * 1024;
const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const blank = v => typeof v !== "string" || !v.trim();

export function safeRelative(relative) {
  if (typeof relative !== "string" || relative.length > 240 ||
      relative.split("/").some(part => !/^[A-Za-z0-9_@.+ -]+$/.test(part) ||
        part.startsWith(".") || /[ .]$/.test(part) || reserved.test(part) ||
        ["__proto__", "constructor", "prototype"].includes(part.toLowerCase()))) {
    throw new Error("Unsafe payload path: " + relative);
  }
  return relative;
}

function canonicalDirectory(dir) {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir) throw new Error("Explicit normalized absolute directory required.");
  const stat = fs.lstatSync(dir);
  const real = fs.realpathSync.native(dir);
  const same = process.platform === "win32" ? real.toLowerCase() === dir.toLowerCase() : real === dir;
  if (!stat.isDirectory() || stat.isSymbolicLink() || !same) throw new Error("Linked or non-canonical directory: " + dir);
  return real;
}

function disjoint(...roots) {
  for (let i = 0; i < roots.length; i++) for (let j = i + 1; j < roots.length; j++) {
    for (const [a,b] of [[roots[i],roots[j]],[roots[j],roots[i]]]) {
      const rel = path.relative(a,b);
      if (!rel || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep))) {
        throw new Error("Assembly roots must be disjoint.");
      }
    }
  }
}

function regularBytes(root, relative) {
  const parts = safeRelative(relative).split("/");
  let target = root;
  for (let i = 0; i < parts.length; i++) {
    target = path.join(target, parts[i]);
    const s = fs.lstatSync(target);
    if (s.isSymbolicLink() || (i === parts.length - 1 ?
        !s.isFile() || s.nlink !== 1 || s.size > MAX_FILE : !s.isDirectory())) {
      throw new Error("Non-regular or oversized payload input: " + relative);
    }
  }
  return fs.readFileSync(target);
}

function checkEntry(entry, bytes) {
  if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) throw new Error("Payload hash/size mismatch: " + entry.path);
}
function row(relative, bytes) {
  return { path: relative, bytes: bytes.length, sha256: digest(bytes) };
}
function jsonBytes(value) { return Buffer.from(JSON.stringify(value, null, 2) + "\n"); }

const fixedSource = [
  "LICENSE", "ERAFIELD_IMPORT.md", "docs/ERAFIELD_UPSTREAM_RECONCILIATION.md",
  "docs/third-party/PMTiles-4.4.0-LICENSE.txt", "docs/third-party/PMTiles-4.4.0-PROVENANCE.md", "docs/third-party/Overture-physical-PROVENANCE.md", FMG_PIN_PATH,
  "electron/erafieldDesktopMain.cjs", "electron/erafieldDesktopRuntime.cjs", "electron/erafieldDesktopBoot.cjs",
  "electron/erafieldDesktopProfile.cjs", "electron/erafieldDesktopShell.cjs",
  "electron/erafieldDesktopGeography.mjs", "electron/erafieldRendererIdentity.mjs", "src/runtime/erafieldVersion.js",
  "electron/erafieldAccountStatusBridge.mjs", "electron/erafieldAccountStatusPreload.cjs",
  "electron/erafieldAccountSignInDialog.mjs", "electron/erafieldAccountSignInPreload.cjs", "electron/erafieldAccountSignIn.html", "electron/erafieldAccountSignInBeta.html",
  "electron/erafieldNativeContentBridge.mjs",
  "electron/erafieldNativeWorkshopLifecycleBridge.mjs",
  "src/runtime/erafieldAccountController.js",
  "src/runtime/erafieldAccountSecurityProjection.js",
  "electron/erafield-desktop-geography.json", "electron/zoomKeys.cjs",
  "scripts/erafield-desktop-assets.mjs", "scripts/map-assets.json",
  "build-erafield/icon.png",
  "server/seed/default/colors.json", "server/seed/default/game.json",
  "server/seed/default/prompts.json", "server/seed/default/scenario.json",
  "server/seed/default/world.json",
  "server/seed/default/modern-day-2016/regions.geojson",
  "server/seed/default/modern-day-2016/cities.geojson",
  "server/seed/default/cover-image.bin", "server/seed/default/flags.json",
  "server/seed/default/tags.json", "server/seed/default/stats.json", "server/seed/default/institution-logos.json",
  "server/seed/default/LICENSE.txt", "server/seed/default/MODERN_DAY_SOURCE.json",
  "server/seed/earlier/modern-day-world-2026-10-v1.geojson",
  "server/seed/earlier/erafield-modern-day-2016-v1.geojson",
  "server/seed/earlier/erafield-modern-day-2016-v1.json",
  "server/seed/earlier/erafield-modern-day-2016-v1.LICENSE.txt",
  ...["actions", "advisor", "chat", "events"].map(n => "server/seed/default/storage/" + n + ".json"),
  ...REQUIRED_SEEDS,
];
// The connected target is a separate, explicitly reviewed *blocked* package.
export const CONNECTED_PAYLOAD_SOURCE_PATHS = Object.freeze([
  "electron/erafieldConnectedMain.mjs",
  "electron/erafieldDesktopUpdates.mjs",
  "electron/erafieldUpdateWindow.mjs",
  "electron/erafieldCities.mjs", cityTable,
  ...parseCities(fs.readFileSync(new URL("../"+cityTable,import.meta.url))).map(([id]) => "build-erafield/atlas/"+id+".svg"),
  "electron/erafieldDesktopIndex.mjs",
  "electron/erafieldUpdateCache.mjs",
  "electron/erafieldUpdateWorker.mjs",
  "electron/erafieldGithubUpdates.mjs",
  "electron/erafieldSetupMaps.mjs",
  "electron/erafieldReleaseVerification.mjs",
  "electron/erafield-connected-launch.json",
  "electron/erafieldConnectedDesktopEntry.mjs",
  "electron/erafieldConnectedRuntimeVerification.mjs",
  "electron/erafieldConnectedMainGuard.mjs",
  "electron/erafieldAccountOnlyNetworkAdmission.mjs",
  "electron/erafieldConnectedHost.mjs",
  "electron/erafieldConnectedAuthWorkerHost.mjs",
  "electron/erafieldConnectedAuthWorker.mjs",
  "electron/erafieldWorkshopInstallControl.mjs",
  "electron/erafieldWorkshopFiles.mjs",
  "electron/erafieldOrdinaryWorkshopLane.mjs",
  "electron/erafieldPortableSaves.mjs",
  "electron/erafieldOrdinaryWorkshopBridge.mjs",
  "electron/erafieldWorkshopAdmittedInstall.mjs",
  "electron/erafieldWorkshopAdmittedLane.mjs",
  "electron/erafieldAuthLaneProtocol.mjs",
  "electron/erafieldAuthenticatorSetup.mjs",
  "electron/erafieldDiscordLink.mjs",
  "electron/qrEncoder.cjs",
  "electron/erafieldAuthLaneCustody.mjs",
  "electron/erafieldAuthLaneOwnerFence.mjs",
  "electron/erafieldAuthPreference.mjs",
  "electron/erafieldAccountLifecycleProjection.mjs",
  "electron/erafieldAccountEventBridge.mjs",
  "electron/erafieldProductionContentPolicy.mjs",
  "electron/erafieldRememberedSessionVault.mjs",
  "electron/erafieldWindowsProfileAcl.cjs",
  "electron/erafieldAccountChallenge.mjs",
  "electron/erafieldAccountChallengePreload.cjs",
  "electron/erafieldAccountLifecycleDialog.mjs",
  "electron/erafieldAccountLifecyclePreload.cjs",
  "electron/erafieldAccountLifecycle.html", "electron/erafieldAccountLifecycleBeta.html",
  "src/runtime/bundleZip.js",
  "src/runtime/bundleFiles.js",
]);
function payloadTarget(value) {
  if (value !== "offline" && value !== "connected-quarantined") throw new Error("Unrecognized quarantined payload target.");
  return value;
}
function assertBlockedConnectedLaunch(bytes) {
  const r = JSON.parse(bytes.toString("utf8"));
  if (!r || Object.keys(r).sort().join(",") !== "admissionSha256,schema,status" ||
      r.schema !== "erafield-connected-launch/1" || r.status !== "blocked" ||
      r.admissionSha256 !== null) throw new Error("Connected payload launch admission must remain blocked.");
}
export function assertQuarantinedPayloadTarget(app, target = "offline") {
  target = payloadTarget(target);
  const pkg = JSON.parse(regularBytes(app,"package.json"));
  const main = target === "offline" ? "electron/erafieldDesktopMain.cjs" : "electron/erafieldConnectedMain.mjs";
  if (pkg.main !== main) throw new Error("Quarantined payload entrypoint does not match reviewed target.");
  if (target === "connected-quarantined") {
    assertBlockedConnectedLaunch(regularBytes(app,"electron/erafield-connected-launch.json"));
    for (const p of CONNECTED_PAYLOAD_SOURCE_PATHS) {
      if (!regularBytes(app,p).length) throw new Error("Empty connected payload source: "+p);
    }
  }
}
export function requiredPayloadSourcePaths(root, target = "offline") {
  target = payloadTarget(target);
  const server = canonicalDirectory(path.join(root,"server"));
  const entries = fs.readdirSync(server,{withFileTypes:true});
  for (const e of entries) {
    if (e.isDirectory() && !["seed","data"].includes(e.name)) {
      throw new Error("Unreviewed native server subdirectory: "+e.name);
    }
    if (e.isSymbolicLink() && e.name!=="data") throw new Error("Linked native server entry: "+e.name);
  }
  return new Set([...fixedSource,...(target === "connected-quarantined" ? CONNECTED_PAYLOAD_SOURCE_PATHS : []),...entries
    .filter(e => /\.(?:js|json|cjs|mjs)$/.test(e.name) && !e.name.includes(".test.") &&
      !["testPmtiles.js","scenarioDiplomacyReview.generated.mjs"].includes(e.name))
    .map(e=>"server/"+e.name)]);
}

function dependencyOwner(relative, packages) {
  const parts = relative.split("/");
  const last = parts.lastIndexOf("node_modules");
  if (last < 0 || parts.length <= last + 2) return null;
  const end = last + (parts[last + 1].startsWith("@") ? 3 : 2);
  const key = parts.slice(0, end).join("/");
  return Object.hasOwn(packages, key) && parts.length > end ? key : null;
}

function allowedInput(relative, packages) {
  if (/^dist\/offline-atlas\/(?:streets\.pmtiles|earth\.pmtiles|SOURCE\.txt)$/.test(relative)) return true;
  // Match exactly the eight owned static Beta artwork leaves emitted by staticCandidatePath.
  if (/^dist\/branding\/beta\/erafield-beta-(?:compact-(?:16|32|48|128|256|512)|label-(?:128|512))\.png$/.test(relative)) return true;
  if (["server/scenarioDiplomacyReview.generated.mjs", "THIRD_PARTY_NOTICES.txt"].includes(relative)) return true;
  if (/^dist\/offline-relief\/(?:SOURCE\.txt|(?:0\/0\/0|1\/[01]\/[01]|2\/[0-3]\/[0-3]|3\/[0-7]\/[0-7])\.jpg)$/.test(relative)) return true;
  if (/^dist\/(?:index\.html|assets\/.+|lang\/(?:prompts\/)?[A-Za-z0-9_-]+\.json|flags\/.+|audio\/.+|brands\/.+|fonts\/.+|logo\.png|icon-16\.png|icon-32\.png|icon-48\.png|icon-192\.png|icon-512\.png|manifest\.json|loading_screen\.jpg)$/.test(relative)) {
    return !/\.(?:pmtiles|geojson|map|exe|dll|node)$/i.test(relative) &&
      !/(?:^|\/)cities-seed\.json$/i.test(relative);
  }
  if (relative.startsWith("fmg/dist/")) return !/\.(?:exe|dll|node|map)$/i.test(relative);
  return relative.startsWith("node_modules/") && dependencyOwner(relative, packages) &&
    !/\.(?:exe|dll|node|map|bat|cmd|ps1)$/i.test(relative);
}

export function validateInventory(entries) {
  return validateRows(entries, false);
}

// Only the installed container gets extra space. Members use validateInventory.
export function validateInstallImageInventory(entries) {
  return validateRows(entries, true);
}

function validateRows(entries, installImage) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 50000) throw new Error("Invalid payload inventory.");
  const folded = new Map();
  const files = new Set();
  let total = 0;
  for (const e of entries) {
    const relative = safeRelative(e?.path);
    const limit = installImage && relative === "resources/app.asar" ? MAX_INSTALLED_ASAR : MAX_FILE;
    if (!Number.isSafeInteger(e.bytes) || e.bytes < 0 || e.bytes > limit || !hashPattern.test(e.sha256)) {
      throw new Error("Invalid payload entry: " + relative);
    }
    total += e.bytes;
    if (total > MAX_TOTAL) throw new Error("Payload inventory exceeds size limit.");
    const parts = relative.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0,i).join("/");
      const key = prefix.toLowerCase();
      if (folded.has(key) && folded.get(key) !== prefix) throw new Error("Case-colliding payload paths: " + relative);
      folded.set(key,prefix);
    }
    if (files.has(relative)) throw new Error("Duplicate payload path: " + relative);
    files.add(relative);
  }
  for (const relative of files) {
    const parts = relative.split("/");
    for (let i = 1; i < parts.length; i++) if (files.has(parts.slice(0,i).join("/"))) throw new Error("File/directory payload collision: " + relative);
  }
  return files;
}

export function prepareReviewedPayload({ sourceRoot, inputRoot, geographyRoot, workspaceParent, reviewBytes, expectedReviewSha256 }) {
  // A separately pinned review is an operator trust decision, not a signature.
  // Never call this against actual geography until rights and release review.
  const source = canonicalDirectory(sourceRoot);
  const input = canonicalDirectory(inputRoot);
  const geography = canonicalDirectory(geographyRoot);
  const parent = canonicalDirectory(workspaceParent);
  disjoint(source,input,geography,parent);
  if (!Buffer.isBuffer(reviewBytes) || reviewBytes.length > 16 * 1024 * 1024 ||
      !hashPattern.test(expectedReviewSha256 || "") || digest(reviewBytes) !== expectedReviewSha256) {
    throw new Error("Payload review digest mismatch.");
  }
  const review = JSON.parse(reviewBytes.toString("utf8"));
  if (review?.status !== "approved-private-payload" || blank(review.reviewedBy) ||
      blank(review.sourceEvidence) || blank(review.dependencyEvidence) || blank(review.rendererEvidence) ||
      blank(review.vendorEvidence)) throw new Error("Payload review is not approved.");
  // The actual release candidate must not be boot-enabled through this helper.
  if (!fs.existsSync(path.join(source,"electron/erafieldDesktopGate.cjs"))) throw new Error("Quarantined payload preparation requires the boot gate.");
  const pkgBytes = regularBytes(source,"package.json");
  const lockBytes = regularBytes(source,"package-lock.json");
  if (digest(pkgBytes) !== review.packageSha256 || digest(lockBytes) !== review.lockSha256) throw new Error("Package/lock review mismatch.");
  const plan = runtimePlan(JSON.parse(pkgBytes),JSON.parse(lockBytes));
  const target = payloadTarget(Object.hasOwn(review,"target") ? review.target : "offline");
  const required = requiredPayloadSourcePaths(source,target);
  if (target === "connected-quarantined") assertBlockedConnectedLaunch(regularBytes(source,"electron/erafield-connected-launch.json"));
  required.add("electron/erafieldDesktopGate.cjs");
  const entries = review.entries;
  const files = validateInventory(entries);
  for (const p of required) if (!files.has(p)) throw new Error("Missing required source input: " + p);
  const entriesByPath = new Map(entries.map(e=>[e.path,e]));
  for (const p of ["dist/index.html","dist/assets/erafield-build.json","server/scenarioDiplomacyReview.generated.mjs","fmg/dist/index.html","fmg/dist/main.js","fmg/dist/LICENSE",
    "THIRD_PARTY_NOTICES.txt", ...PRIVATE_RUNTIME_ENTRY_FILES,
    ...Object.keys(plan.packages).map(p=>p+"/package.json")]) {
    if (!files.has(p) || entriesByPath.get(p).bytes === 0) throw new Error("Missing required payload input: " + p);
  }
  const packagesWithCode = new Set();
  for (const e of entries) {
    if (!required.has(e.path) && !allowedInput(e.path,plan.packages)) throw new Error("Unapproved payload path: " + e.path);
    const bytes = regularBytes(required.has(e.path)?source:input,e.path);
    checkEntry(e,bytes);
    if (target === "connected-quarantined" && CONNECTED_PAYLOAD_SOURCE_PATHS.includes(e.path) && !bytes.length) throw new Error("Empty connected payload source: "+e.path);
    if (e.path.startsWith("node_modules/") && /\.(?:js|cjs|mjs)$/.test(e.path) && e.bytes > 0) {
      packagesWithCode.add(dependencyOwner(e.path,plan.packages));
    }
    if (e.path.endsWith("/package.json") && e.path.startsWith("node_modules/")) {
      const expected = plan.packages[e.path.slice(0,-"/package.json".length)];
      if (expected) {
        const pkg = JSON.parse(bytes);
        if (pkg.name !== expected.name || pkg.version !== expected.version) throw new Error("Runtime dependency identity mismatch: " + e.path);
      }
    }
  }
  for (const p of Object.keys(plan.packages)) {
    if (!packagesWithCode.has(p)) throw new Error("Missing runtime package code: " + p);
  }
  // Existing geography verifier checks reviewed manifest, seeds and all six
  // separate runtime assets. The asset root is never copied into app.asar.
  verifyDesktopGeography({appRoot:source,profileRoot:geography});
  const channel=plan.manifest.erafieldChannel;
  if(channel!=="beta" && channel!=="stable") throw new Error("Missing package release channel.");
  verifyPrivateRenderer(path.join(input,"dist","index.html"),"desktop",plan.manifest.version,channel);
  const gameBuild=normalizeGameBuildIdentity(JSON.parse(regularBytes(input,"dist/assets/erafield-build.json")));
  if(!gameBuild || gameBuild.channel!==channel || gameBuild.gameVersion!==plan.manifest.version || gameBuild.platform!=="desktop") throw Error("Reviewed renderer build manifest does not match package version.");
  const fmg = readFmgPin(source).privateEntries;
  const fmgRows = entries.filter(e=>e.path.startsWith("fmg/dist/"));
  if (fmgRows.length !== fmg.length) throw Error("FMG reviewed inventory count mismatch.");
  for (const e of fmg) {
    const reviewed = entriesByPath.get("fmg/dist/"+e.path);
    if (!reviewed || reviewed.sha256 !== e.sha256 || reviewed.bytes !== e.bytes) throw Error("FMG reviewed inventory mismatch: "+e.path);
  }
  verifyPayloadTree(path.join(input,"fmg","dist"),fmg);
  const fmgHtml = regularBytes(input,"fmg/dist/index.html").toString("utf8");
  if (!fmgHtml.includes(PREPARED_MARK) || !fmgHtml.includes(FMG_BRIDGE_MARK)) throw Error("FMG preparation marker missing.");
  // Only after every input is verified: create an exclusive, new workspace.
  const workspace = fs.mkdtempSync(path.join(parent,"erafield-payload-"));
  const app = path.join(workspace,"app");
  try {
    fs.writeFileSync(path.join(workspace,".erafield-assembly.json"),jsonBytes({application:"erafield",purpose:"quarantined-payload",target,reviewSha256:expectedReviewSha256}),{flag:"wx"});
    fs.mkdirSync(app);
    for (const e of entries) {
      const bytes = regularBytes(required.has(e.path)?source:input,e.path);
      checkEntry(e,bytes);
      const target = path.join(app,e.path);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,bytes,{flag:"wx"});
    }
    const manifest = jsonBytes(target === "connected-quarantined" ? {...plan.manifest,main:"electron/erafieldConnectedMain.mjs"} : plan.manifest);
    fs.writeFileSync(path.join(app,"package.json"),manifest,{flag:"wx"});
    const inventory = [...entries.map(e=>({path:e.path,bytes:e.bytes,sha256:e.sha256})),row("package.json",manifest)]
      .sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    verifyPayloadTree(app,inventory);
    assertQuarantinedPayloadTarget(app,target);
    const receipt = {status:"quarantined-payload-only",target,reviewSha256:expectedReviewSha256,inventory,
      runtimePackages:plan.packages, runtimeAccepted:false, installerProduced:false};
    fs.writeFileSync(path.join(workspace,"receipt.json"),jsonBytes(receipt),{flag:"wx"});
    return {workspace,app,receipt};
  } catch (error) {
    throw new Error("Payload assembly failed; partial workspace preserved at " + workspace,{cause:error});
  }
}

export function verifyPayloadTree(root, entries) {
  root = canonicalDirectory(root);
  const remaining = validateInventory(entries);
  const map = new Map(entries.map(e=>[e.path,e]));
  const directories = new Set();
  for (const p of remaining) {
    const parts = p.split("/");
    for (let i=1;i<parts.length;i++) directories.add(parts.slice(0,i).join("/"));
  }
  function visit(relative = "") {
    for (const e of fs.readdirSync(path.join(root,relative),{withFileTypes:true})) {
      const p = safeRelative(relative ? relative+"/"+e.name : e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) {
        if (!directories.has(p)) throw new Error("Unexpected payload directory: "+p);
        visit(p);
      } else {
        if (!remaining.delete(p)) throw new Error("Unexpected payload file: "+p);
        checkEntry(map.get(p),regularBytes(root,p));
      }
    }
  }
  visit();
  if (remaining.size) throw new Error("Missing payload files: "+[...remaining].join(", "));
}
