# Desktop beta updates

The 0.1.3 client cannot discover 0.1.4. Both existing Windows cohorts need one manual upgrade. The installer must recognize the exact 0.1.0-beta.2 and 0.1.3 inventories including their uninstallers. Preserve any previous backups.

## Release operator

After the one-time setup, anyone with workflow dispatch access can open **Actions > Desktop beta installers > Run workflow**, select **beta**, and keep **all-platforms**. Leave **Publish** clear on the first run. For an approved release, select **Publish** when starting the run. There is no local build or signing step. Dispatch a fresh run if a job fails. Inspect any existing draft or tag before retrying. Never overwrite an existing version.

Merge a version bump into beta before each release. Keep package.json and the root lockfile in sync. The workflow tests the selected commit, checks the private repository and latest published beta, compiles the desktop archive once, and checks licensed inputs. All three native jobs consume the same verified archive. A branch change stops publication. The workflow on main only lists the inputs and tells the operator to select beta.

Hosted runners build Windows x64 Setup, a macOS Apple silicon .command installer and a Linux x64 .run installer. Windows has no publisher certificate and can show an unknown publisher warning. The Mac app has an ad-hoc signature without Apple notarization. OS policy may prevent opening the app. A successful CI launch does not prove macOS quarantine or SmartScreen acceptance on a tester's computer.

Clean machines exercise fresh installs and a Windows upgrade from the previous release. For 0.1.4 they also check the earlier 0.1.0-beta.2 upgrade. The probes check the installed archive and renderer version. They do not prove account sign-in, gameplay or an in-game update. Check those separately before announcing an update.

Only a checked Publish option allows all-platforms to create a private prerelease. It verifies the signed manifest and index, the installation history, installer hashes and map parts. It checks the complete uploaded draft before publishing. Failed uploads can leave a draft. The private website and stable channels are separate.

## One-time setup

1. Keep the game repository private. Publish the approved 257883915-byte base.tar.gz as a private build input under the prerelease tag beta-build-inputs-v1. Check its SHA-256 against foundation in scripts/desktop/policy.mjs. The bundle contains reviewed 0.1.3 toolchain, runtime and licensed build inputs. Keep beta-build-inputs-v1 and the latest published beta available. Starting with 0.1.5, each hosted run takes the map parts from the immediate predecessor, checks its signed manifest and compares the parts with the pinned geography. Each new release includes its own complete set. Retain older releases until the replacement passes a clean install, upgrade, private sign-in and rollback review. Deleting a release breaks new downloads from that version of Setup. Never expose private inputs, release assets or historical tags by switching repository visibility without reviewing distribution rights.
2. Install the device-flow GitHub App on the private game repo with Contents read. Set the nonsecret repository variable ERAFIELD_UPDATE_CLIENT_ID. Testers need repository read access. Test anonymous access before retiring the app for public releases.
3. Deploy tools/beta-signing independently with a new beta-only Ed25519 PKCS#8 private key encoded as base64 in the Worker secret BETA_SIGNING_KEY. Keep Cloudflare credentials and private keys outside GitHub. Pin the public SPKI PEM in electron/erafieldDesktopIndex.mjs and its DER SHA-256 in server/erafieldBetaPipeline.test.js. Set ERAFIELD_SIGNER_URL to the HTTPS endpoint ending in /sign. The workflow refuses the legacy offline key. Keep the same key across versions. Changing it requires an explicit migration for existing clients.
4. The Worker checks GitHub's signed identity, the private repository ID, workflow, beta ref, event, commit, run, attempt and exact document digest. All writers who can change the beta workflow must be trusted to authorize updates. The Worker cannot independently attest that tests ran. Only the plan and final metadata jobs get GitHub OIDC tokens. Update signatures bind the installers by hash. The legacy installerSignatureSha256 evidence field records the hash of desktop-index.sig in this route.
5. Check Actions usage and billing limits before running. The first run uses five install jobs in addition to the test, plan, packaging and verification jobs. Set artifact retention to one day. The publish job saves a hash-addressed inventory under the private input tag for subsequent upgrades. Changes to toolchains, runtime dependencies, geography or admission need fresh review. Keep the signed metadata and previous installers available.

Hosted Windows builds use Microsoft.Net.Compilers.Toolset 4.14.0 from NuGet. The signed plan pins its compiler separately from the legacy Windows system compiler. Verify the NuGet catalog SHA-512 before extraction and the complete net472 file inventory before and after compilation. The compiler stays in runner temp. WPF references still come from the Windows .NET Framework. A toolchain upgrade requires a fresh package, compiler and inventory review.

The [Windows draft procedure](private-beta-release.md) is a legacy option for releases prepared under the matching pinned authority. An old-key draft cannot pass verification after switching the pin. Do not copy the Worker key to a workstation for this route.

## Test scope

- `npm run test:beta` runs the core regressions, including game state, saves, turn handling, release policy, installer security, account boundaries and updater behavior. The runner executes the entire selection and fails if Node reports more than 1,000 tests. It has no separate elapsed-time or file-count cutoff. The Actions job timeout still applies to the whole job.
- Pull requests to beta also include changed test files and directly named companion tests in server, src and electron. Renamed or indirectly affected logic may require an explicit additional case. Hosted PR jobs have read-only checkout and no signing environment.
- `npm run test:beta:assets` runs the seed and payload integration tests once on the hosted packaging checkout. Source-only machines do not contain the four held map inputs.
- `npm test` runs the historical server and src suite without the beta test cap. The **Weekly beta regression tests** workflow on main checks out beta every Sunday at 05:17 Europe/Riga. You can also start it manually from main. Its result is independent of installer builds.

Source-only PR runs lack the four licensed map inputs. Shipped translations also fall below the historical 90% coverage goal. The short check exercises extraction, translation counts and placeholders. Live relay and private-runtime tests need separate isolated QA inputs.

## For testers after activation

Close erafield and back up any important saves outside the installation folder. Verify the installer against the release. Keep security software enabled and run as your usual user.

- For hosted Windows x64 betas starting with 0.1.5, download just the matching setup executable. Pick a local NTFS folder for a new installation. Setup uses an erafield-beta subfolder. Upgrades of registered installations run in place. The profile and verified map cache stay under your Windows account.
- If maps are missing, Setup can ask you to authorize the GitHub app at https://github.com/login/device with a code shown by Setup. Use an account with repository access. This authorization stays in memory. The game may ask separately. Reopen the same Setup to resume an interrupted transfer. Allow room for both the downloaded parts and the assembled map cache. Setup removes its own completed parts after verification.
- Offline Windows installation still accepts a complete set of matching .part files next to Setup. Silent /S never prompts or downloads. For a fresh installation on macOS arm64 or Linux x64, keep all matching .part files beside the installer and run the .command or .run file with bash.
- If Windows points at a missing installation, select the folder containing the moved erafield-beta directory or a new location. Confirm repair only if the displayed destination is correct. Setup only adopts a verified predecessor. If it refuses the location, keep all files and report the code. Avoid manual registry edits or deleting the profile.

Before announcing a release, check the published private download on a clean Windows account with antivirus enabled. A build-only run uses local parts because the new release does not exist yet. Test GitHub authorization, interruption and resume, an in-place update with no network, a moved predecessor and uninstall. Record any quarantine report and the exact binary hash for review.

After the first updater-enabled build, a private update check can prompt for GitHub device authorization. Enter only the code shown by the game on the GitHub device page. Tokens stay in the native process and are saved only with OS encryption. Without an available private keyring, another sign-in can be necessary. Offline play remains available. Ctrl+Shift+U checks again or pauses the running operation. Add Alt while idle to forget the local credentials. A postponed update can reuse verified blocks. First downloads, changed compression or a server ignoring byte ranges may require the whole installer again. Save before choosing Restart and install. Keep any preserved backup and report the exact Setup message if an installation fails.
