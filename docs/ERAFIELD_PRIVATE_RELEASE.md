# Erafield private release engineering

## Run the workflow

Repository: https://github.com/erafield/erafield (private, standalone).
Actions > Erafield private release > Run workflow > main.

- **validate** (default): locked dependency installation, release-safeguard tests, renderer compilation and a small receipt. It does not create an installer, fetch map archives, deploy, publish, launch the game, run the full suite, or establish gameplay acceptance.
- **windows-installer**: fails before dependency installation until independent identity, required seeds, reviewed acceptance and a real runtime acceptance suite exist. Once those prerequisites are met it runs the full regression suite, vendors FMG, builds the Windows speech helper, compiles, and uses the existing native packaging script with --publish never. It then uploads only the unsigned installer, hash receipt, and licensing/provenance notices as a private Actions artifact. No tag or GitHub Release is created.

Only the exact private repository's main branch can execute this workflow. The token is read-only and checkout does not persist credentials. Actions are pinned to commit SHAs. No signing credentials, Cloudflare deployment, upstream update chunks, or public publishing. Artifacts expire after three days to limit storage use; private runner and artifact quotas still apply.

## Why installation is gated

This source snapshot is not yet a safe independent runtime. Inherited desktop boot, user-data naming, update feeds, map fetcher, Discord registration, analytics, Hub, package identifiers and branding still need independent implementation and acceptance. The imported source deliberately withholds three geographic seed files and a cover image. Several original tests read the withheld geometry, so a full suite cannot be represented as green until this is addressed. Do not copy restricted data or relax tests to get a green workflow.

Before enabling installer packaging, implement and review the actual runtime isolation and appropriate geography, add server/erafieldRuntimeAcceptance.test.js with meaningful behavioral coverage, configure the independent package and installer identifiers/output, and update docs/erafield-release-acceptance.json only after the recorded pre-packaging evidence is accepted. The preflight checks prerequisites, not the truth of a review; it is not a substitute for tests or human acceptance. Installed application smoke and a genuine campaign turn/reload/Undo remain separate acceptance gates after the installer is built. An approved build is not public activation.

## Upstream references

All six inherited workflow files are archived unchanged under docs/upstream-workflows/. They are NOT executable Actions workflows. Original source-level packaging tests now refer to these historical copies; their assertions are unchanged. The new tests cover the active Erafield workflow. Do not restore the old files under .github/workflows. Existing code, licenses, and historical documentation retain their provenance.

For the first Windows build, use Node 22 and the existing packaging seam rather than rewriting the engine. The current lockfile retains the publicly hosted pinned Open Historia MapLibre package; dependency independence is still a follow-up. Other platforms, signing, release feed, web publishing and private artifact distribution policy are deferred.
