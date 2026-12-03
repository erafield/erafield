// Read-only packaging entrypoint; no dependency install, builder invocation,
// profile access, fetch, signing, or publication.
import { releaseBlockers } from "./erafield-release-preflight.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const ASSEMBLY_BLOCKER = "Reviewed isolated installer assembly and toolchain acceptance are not implemented.";
export function packagingBlockers(root) {
  return [...releaseBlockers(root), ASSEMBLY_BLOCKER];
}
function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !["--check", "--win"].includes(args[0])) {
    throw new Error("Use --check or --win; arbitrary builder arguments are not accepted.");
  }
  const blockers = packagingBlockers();
  console.error("erafield installer packaging is blocked. No installer will be produced.");
  for (const blocker of blockers) console.error("- " + blocker);
  process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
