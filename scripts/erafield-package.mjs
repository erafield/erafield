// Installer checks remain read-only. The separately approved --prepare path
// creates only a quarantined payload; no builder, install, fetch or publication.
import { releaseBlockers } from "./erafield-release-preflight.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const ASSEMBLY_BLOCKER = "Reviewed offline Windows installer toolchain and NSIS assembly are not accepted.";
export function packagingBlockers(root) {
  return [...releaseBlockers(root), ASSEMBLY_BLOCKER];
}
async function main() {
  const args = process.argv.slice(2);
  if (args[0]==="--prepare" && args.length===5 && args.slice(1).every(p=>path.isAbsolute(p))) {
    const { prepareApprovedPayload } = await import("./erafield-payload-command.mjs");
    const result = await prepareApprovedPayload(args.slice(1));
    console.log(JSON.stringify(result));
    return;
  }
  if (args.length !== 1 || !["--check", "--win"].includes(args[0])) {
    throw new Error("Use --check, --win, or --prepare with four absolute local paths; arbitrary builder arguments are not accepted.");
  }
  const blockers = packagingBlockers();
  console.error("erafield installer packaging is blocked. No installer will be produced.");
  for (const blocker of blockers) console.error("- " + blocker);
  process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); if (error.cause) console.error(error.cause.message); process.exitCode = 1; });
}
