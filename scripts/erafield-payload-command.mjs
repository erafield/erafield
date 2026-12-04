// Explicit owner-reviewed quarantined payload preparation; never an installer.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { digest, prepareReviewedPayload } from "./erafield-payload-stage.mjs";
import { createVerifiedPayloadArchive } from "./erafield-payload-archive.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const require = createRequire(import.meta.url);
export const PAYLOAD_ACCEPTANCE = "docs/erafield-payload-acceptance.json";
const hash = value => typeof value==="string" && /^[a-f0-9]{64}$/.test(value);
const nonblank = value => typeof value==="string" && value.trim().length>0;

function readLocal(file, maxBytes) {
  if (!path.isAbsolute(file) || path.normalize(file)!==file) throw new Error("Explicit normalized absolute file required.");
  const stat=fs.lstatSync(file);
  const real=fs.realpathSync.native(file);
  const same=process.platform==="win32"?real.toLowerCase()===file.toLowerCase():real===file;
  if (!same || !stat.isFile() || stat.isSymbolicLink() || stat.nlink!==1 || !stat.size || stat.size>maxBytes) {
    throw new Error("Linked, empty or oversized reviewed file.");
  }
  return fs.readFileSync(file);
}

export function readPayloadApproval(root=ROOT) {
  const record=JSON.parse(readLocal(path.join(root,PAYLOAD_ACCEPTANCE),65536));
  if (record.status!=="approved-quarantined-payload" || !nonblank(record.reviewedBy) ||
      !hash(record.reviewSha256) || !hash(record.asarEntrySha256) ||
      !nonblank(record.asarVersion) || !nonblank(record.asarEvidence)) {
    throw new Error("Quarantined payload preparation has not been explicitly approved.");
  }
  return record;
}

export async function prepareApprovedPayload([inputRoot,geographyRoot,workspaceParent,reviewFile]) {
  // Read only the fixed local approval first. No supplied roots are accessed
  // and no optional build-tool code is imported while the record is blocked.
  const approval=readPayloadApproval();
  const reviewBytes=readLocal(reviewFile,16*1024*1024);
  if (digest(reviewBytes)!==approval.reviewSha256) throw new Error("Approved payload review digest mismatch.");
  const toolRoot=path.join(ROOT,"node_modules","@electron","asar");
  const toolPackage=JSON.parse(readLocal(path.join(toolRoot,"package.json"),1024*1024));
  const entry=path.join(toolRoot,"lib","asar.js");
  if (toolPackage.name!=="@electron/asar" || toolPackage.version!==approval.asarVersion ||
      path.relative(entry,require.resolve("@electron/asar"))!=="" ||
      digest(readLocal(entry,4*1024*1024))!==approval.asarEntrySha256) {
    throw new Error("Reviewed local ASAR tool identity mismatch.");
  }
  // Entry digest is a narrow binding; full toolchain provenance remains review
  // evidence, not proof inferred from this check. No npm, builder or NSIS calls.
  const result=prepareReviewedPayload({sourceRoot:ROOT,inputRoot,geographyRoot,workspaceParent,
    reviewBytes,expectedReviewSha256:approval.reviewSha256});
  try {
    const asar=require("@electron/asar");
    const archive=await createVerifiedPayloadArchive(asar,result);
    return {workspace:result.workspace,...archive};
  } catch (error) {
    throw new Error("Quarantined assembly remains at "+result.workspace,{cause:error});
  }
}
