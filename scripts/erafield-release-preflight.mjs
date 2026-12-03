// erafield release gate. Prerequisite check, not proof of runtime safety.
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
    const stat = fs.lstatSync(path.join(root, relative));
    return stat.isFile() && !stat.isSymbolicLink() && stat.size > 0;
  } catch {
    return false;
  }
};

export function releaseBlockers(root = ROOT) {
  const blockers = [];
  if (fs.existsSync(path.join(root, "electron/erafieldDesktopGate.cjs"))) {
    blockers.push("Desktop boot remains quarantined; independent runtime acceptance is pending.");
  }
  const pkg = json(root, "package.json");
  const lock = json(root, "package-lock.json");
  const build = pkg?.build;
  if (pkg?.name !== "erafield" || pkg?.main !== "electron/erafieldDesktopMain.cjs" ||
      lock?.name !== "erafield" || lock?.packages?.[""]?.name !== "erafield" ||
      build?.appId !== "io.github.erafield.erafield" || build?.productName !== "erafield" ||
      build?.executableName !== "erafield") {
    blockers.push("Independent package/app identity is not configured.");
  }
  if (build?.publish !== null || build?.afterPack || build?.afterSign ||
      build?.nsis?.differentialPackage !== false) {
    blockers.push("Inherited installer update/publish configuration has not been removed.");
  }
  const nsis = build?.nsis;
  if (nsis?.artifactName !== "erafield-setup.${ext}" ||
      build?.directories?.output !== "release-erafield" ||
      build?.directories?.buildResources !== "build-erafield" ||
      build?.beforePack !== "./scripts/erafield-before-pack.cjs" ||
      build?.win?.icon !== "build-erafield/icon.png" ||
      nsis?.include !== "build-erafield/installer.nsh" ||
      nsis?.shortcutName !== "erafield" || nsis?.runAfterFinish !== false ||
      nsis?.deleteAppDataOnUninstall !== false || nsis?.perMachine !== false ||
      !nonempty(root, "build-erafield/icon.png") ||
      !nonempty(root, "build-erafield/installer.nsh") ||
      !nonempty(root, "scripts/erafield-before-pack.cjs")) {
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
    console.log("Prerequisites present. The isolated assembly gate, full regression suite and build must still pass.");
  }
}
