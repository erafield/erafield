# Erafield private release engineering

## Run the workflow

Repository: https://github.com/erafield/erafield (private, standalone).
Actions > Erafield private release > Run workflow > main.

- **validate** (default): release-safeguard tests, locked dependency installation with --ignore-scripts, private desktop renderer compilation in memory and a small JSON receipt. No installer, map acquisition, deployment, publication, game launch, full suite or gameplay acceptance. Hosted dependency/toolchain provenance still requires review before dispatch.
- **windows-installer**: both release preflight and the separate isolated-assembly gate run before dependency installation. The latter remains blocked even if ordinary prerequisites are present. No installer upload, automatic FMG/speech-helper acquisition or inherited packaging is reachable. See PACKAGE-1A and docs/ERAFIELD_PACKAGE_PREPARATION.md.

Only the exact private repository's main branch can execute this workflow. The token is read-only and checkout does not persist credentials. Actions are pinned to commit SHAs. No signing credentials, Cloudflare deployment, upstream update chunks, or public publishing. Artifacts expire after three days to limit storage use; private runner and artifact quotas still apply.

## Why installation is gated

This source snapshot is not yet a safe independent runtime. Inherited desktop boot, user-data naming, update feeds, map fetcher, Discord registration, analytics, Hub, package identifiers and branding still need independent implementation and acceptance. The imported source deliberately withholds three geographic seed files and a cover image. Several original tests read the withheld geometry, so a full suite cannot be represented as green until this is addressed. Do not copy restricted data or relax tests to get a green workflow.

Before enabling installer packaging, implement and review the actual runtime isolation and appropriate geography, add server/erafieldRuntimeAcceptance.test.js with meaningful behavioral coverage, configure the independent package and installer identifiers/output, and update docs/erafield-release-acceptance.json only after the recorded pre-packaging evidence is accepted. The preflight checks prerequisites, not the truth of a review; it is not a substitute for tests or human acceptance. Installed application smoke and a genuine campaign turn/reload/Undo remain separate acceptance gates after the installer is built. An approved build is not public activation.

## Desktop quarantine (DESKTOP-1, 2026-12-03)

Both desktop entry points now fail before importing Electron or inherited boot services. The quarantine is unconditional in this private checkout; no channel or environment flag can bypass it. Installer preflight also refuses while electron/erafieldDesktopGate.cjs exists, even if an acceptance record claims approval. This is containment, not desktop runtime acceptance. Do not remove the quarantine until the independent boot path and its behavioral tests exist.

scripts/erafield-desktop-assets.mjs provides a read-only verifier for all six desktop runtime asset paths, with exact byte counts and SHA-256, strict manifest membership and rejection of linked paths under the supplied root. It does not choose an asset root, fetch, copy, migrate, or approve any geographic data. It is not wired into startup yet. Tests use synthetic files only; the original desktop manifest remains historical evidence and is not a redistribution license.

Next: define a separate application identity/profile before path access; implement boot without inherited payload/updater, installer counters, shared-engine registration, map migration or downloads; require reviewed, hash-bound geography and an independent asset root; audit renderer/server network paths and test a controlled local startup. Retain the quarantine until that replacement is actually accepted. Direct server, legacy packaging, web dev and asset-fetch scripts are not covered by this desktop entry-point quarantine and remain unauthorized launch paths.

## Independent desktop profile (DESKTOP-2, 2026-12-03)

electron/erafieldDesktopProfile.cjs implements the proposed private desktop identity and pre-ready profile preparation. Product name: erafield; application ID: io.github.erafield.erafield; dedicated profile under OS appData: erafield-private-desktop. Chromium sessionData is explicitly separate under chromium/; native stores continue to use OH_DATA_DIR and OH_ASSETS_DIR, now targeting server/data and public/assets inside this profile. Ownership marker prevents automatic adoption of pre-existing unmarked/foreign directories. Known profile paths reject symlinks/junctions; this is not protection against arbitrary local filesystem tampering. An interrupted initial marker creation fails closed on subsequent startup; no automatic deletion/adoption.

The private environment forces loopback, disables existing update/visit/Discord/payload switches, disables cross-origin and remote relay overrides, clears inherited feed, seed, hub and host overrides, and selects port 4180. This is a startup configuration, not proof of no network egress. Port 4180 is proposed as the dedicated local origin; actual listener collision behavior is still to be implemented and tested. Existing package and installer identifiers remain unchanged until packaging work. No real Electron profile was created.

The new profile module is intentionally not connected to the quarantined inherited entrypoints: their updater, install count, shared engine, map migration and download code would otherwise remain reachable. Next implement the independent boot orchestration and reviewed geographic prerequisites; wire the profile before any Electron userData/sessionData read, server import or single-instance lock, then audit server/renderer/IPC network routes and test actual local startup before lifting quarantine. Do not equate fixture tests with gameplay acceptance.

## Independent boot candidate (DESKTOP-3, 2026-12-03)

The new electron/erafieldDesktopMain.cjs candidate uses the native server via electron/erafieldDesktopBoot.cjs, not the inherited desktop shell. The candidate itself starts with the same unconditional quarantine; package.json still selects the quarantined legacy bootstrap. No normal launch or installer is enabled. Historical upstream shell tests remain unchanged.

The candidate synchronously prepares the owned profile before locking, waits for Electron readiness, verifies reviewed geographic hashes and the compiled index, imports the existing server and waits for its own exported httpServer to bind exactly 127.0.0.1:4180. No probing or port fallback. Only after listener readiness does it create and load the window. Failure quits; early native EADDRINUSE callbacks are handled once. No updater, payload, installation counter, shared-engine registration, migration, map download or other-port cache clearing is invoked by this path. The candidate denies external navigation, popups and permission requests. These controls are not a network sandbox.

electron/erafieldDesktopGeography.mjs verifies the blocked-by-default electron/erafield-desktop-geography.json record against the actual manifest, all three required seed hashes and all six profile assets. The release gate and desktop geography share the required seed list. No geographic files were copied or approved. Hashes establish byte integrity, not license rights. The approval record is local review evidence, not a signature or tamper-resistant policy.

Remaining: NETWORK-1 audit of actual server/renderer/IPC services and browser networking; native shell parity (display mode, microphone/speech, editing context menus, crash recovery, diagnostics, GPU setup); PACKAGE-1 selects the independent entry and includes its verifier/record in the packaged files. Do not remove quarantine or select the candidate as the package entry until these are reconciled and real runtime acceptance is authorized. No live Electron, native game server, map data, gameplay or packaging acceptance yet. Fixture regression tests exercise orchestration and hashes, not actual Electron networking or window behavior.

## Private network boundary (NETWORK-1A, 2026-12-03)

The native server and candidate Electron session now share a fail-closed private HTTP/provider policy selected by the independent profile. Known inherited download, update, presence and clock services are refused; network sharing and remote relay overrides are disabled. The default provider approval set is empty. See docs/ERAFIELD_PRIVATE_NETWORK.md for the precise review contract, audit and limitations. NETWORK-1 is not closed: WebRTC/STUN, remaining renderer/agent/build dependencies and real egress acceptance are outstanding. All launch and packaging gates remain closed.

## Private renderer capability (NETWORK-1B, 2026-12-03)

The desktop candidate requires a compiled private desktop renderer (Vite mode erafield-desktop); the private browser preview requires its separate mode marker. Both private renderer modes refuse inherited multiplayer connection constructors, discovery, host/join/resume, engine boot, community file/music/index calls and import counts. The native policy refuses the multiplayer API and hidden engine page as well. See docs/ERAFIELD_PRIVATE_NETWORK.md for precise boundaries, including remaining agent configuration, model-worker and external dependency review. These are source and fixture-tested controls, not actual browser/OS egress acceptance. The hard launch and installer quarantine remains in place.

## Native shell (DESKTOP-4, 2026-12-03)

Independent display bridge, local graphics preference and diagnostics, editing menu, explicit audio-only native permission, bounded renderer recovery and shutdown cleanup are wired into the quarantined candidate. The existing shared diagnostic log store is used within the owned profile. Private speech selection permits only a present local Whisper model, without downloads or OS/cloud recognition. Private Agent queue/configuration, routes and provider choice are disabled pending independent reviewed integration. See docs/ERAFIELD_DESKTOP_SHELL.md for details, partial parity and acceptance limits. No package main change, gate removal, actual gameplay or speech acceptance.

## Independent installer configuration (PACKAGE-1A, 2026-12-04)

The active package and lockfile root identity are erafield, the main entry selects the independent quarantined candidate, and the Windows x64 NSIS configuration uses separate release-erafield output, build-erafield resources, original Living Mosaic derivative and a local privacy notice. No publisher, inherited update/sign hook or automatic launch. Original package manifest retained in docs/upstream-packaging/package.json; historical test assertions read the original. Active compile-only workflow uploads only the receipt, and old packaging/acquisition CLI paths are refused. This supersedes historical package/entrypoint statements above. The metadata preflight no longer reports identity/publisher/output blockers; boot/geography/runtime acceptance remains blocked and an independent assembly gate still refuses even if those prerequisites were supplied. No actual installer assembly, toolchain acceptance or installed behavior verified. See docs/ERAFIELD_PACKAGE_PREPARATION.md.

## Upstream references

All six inherited workflow files are archived unchanged under docs/upstream-workflows/. They are NOT executable Actions workflows. Original source-level packaging tests now refer to these historical copies; their assertions are unchanged. The new tests cover the active Erafield workflow. Do not restore the old files under .github/workflows. Existing code, licenses, and historical documentation retain their provenance.

For the first Windows build, use Node 22 and a separate reviewed assembly workspace, retaining the native scenario diplomacy bundle contract rather than rewriting the engine. The current lockfile retains the publicly hosted pinned Open Historia MapLibre package; dependency independence and toolchain provenance remain open. Other platforms, signing, release feed, web publishing and private artifact distribution policy are deferred.
