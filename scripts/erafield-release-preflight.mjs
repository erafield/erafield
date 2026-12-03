// Erafield release gate. This is a prerequisite check, not proof of runtime safety.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REQUIRED_SEEDS } from "./erafield-desktop-assets.mjs";
export { REQUIRED_SEEDS };

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const RUNTIME_ACCEPTANCE = "server/erafieldRuntimeAcceptance.test.js";
export const ACCEPTANCE_RECORD = "docs/erafield-release-acceptance.json";

const json = (root, relative) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  } catch {
    return null;
  }
};
const nonempty = (root, relative) => {
  try {
    const stat = fs.statSync(path.join(root, relative));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
};

export function releaseBlockers(root = ROOT) {
  const blockers = [];
  // The quarantined desktop cannot produce a usable installer even if an
  // acceptance record is accidentally marked approved.
  if (fs.existsSync(path.join(root, "electron/erafieldDesktopGate.cjs"))) {
    blockers.push("Desktop boot remains quarantined; independent runtime acceptance is pending.");
  }
  const pkg = json(root, "package.json");
  if (pkg?.name !== "erafield" ||
      pkg?.build?.appId !== "io.github.erafield.erafield" ||
      pkg?.build?.productName !== "Erafield") {
    blockers.push("Independent package/app identity is not configured.");
  }
  if (pkg?.build?.publish !== null) {
    blockers.push("Inherited installer update/publish configuration has not been removed.");
  }
  if (pkg?.build?.nsis?.artifactName !== "Erafield-Setup.${ext}" ||
      pkg?.build?.directories?.output !== "release") {
    blockers.push("Independent Windows installer output is not configured.");
  }
  for (const relative of REQUIRED_SEEDS) {
    if (!nonempty(root, relative)) blockers.push("Missing required geographic seed: " + relative);
  }
  if (!nonempty(root, RUNTIME_ACCEPTANCE)) {
    blockers.push("Independent runtime acceptance suite is missing.");
  }
  const record = json(root, ACCEPTANCE_RECORD);
  if (record?.status !== "approved" ||
      !record?.reviewedBy ||
      !record?.evidence?.runtime ||
      !record?.evidence?.geography ||
      !record?.evidence?.packaging) {
    blockers.push("Explicit runtime, geography and packaging acceptance is not recorded.");
  }
  return blockers;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const blockers = releaseBlockers();
  if (blockers.length) {
    console.error("Installer packaging is blocked. No installer will be produced.");
    for (const blocker of blockers) console.error("- " + blocker);
    process.exitCode = 1;
  } else {
    console.log("Prerequisites present. The full regression suite and build must still pass.");
  }
}
