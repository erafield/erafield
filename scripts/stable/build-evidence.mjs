// Deterministic receipts for the build inputs. Native acceptance is a separate release gate.
import {createHash} from "node:crypto";

const hash=value=>createHash("sha256").update(JSON.stringify(value,null,2)+"\n").digest("hex");

export function stableEvidence(plan,geographyRightsSha256){
  const {archiveInventory,cscSha256,nsis,electronDistribution,predecessor}=plan;
  return {
    runtimeSha256:hash(archiveInventory.filter(r=>r.path.startsWith("node_modules/")||r.path==="package.json")),
    geographyRightsSha256,
    packagingReviewSha256:hash(archiveInventory),
    toolchainReviewSha256:hash({cscSha256,nsis,electronDistribution}),
    profileCompatibilitySha256:hash(predecessor),
    freshGeographyProvisioningSha256:hash(archiveInventory.find(r=>r.path==="scripts/map-assets.json"))
  };
}
