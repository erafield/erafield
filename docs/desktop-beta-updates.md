# Desktop beta updates

The 0.1.3 client cannot discover 0.1.4. Both existing Windows cohorts need one manual upgrade. The installer must recognize the exact 0.1.0-beta.2 and 0.1.3 inventories including their uninstallers. Preserve any previous backups.

## Release operator

Open **Actions â†’ Desktop beta installers** and choose the **beta** branch. Keep the package version and root lockfile in sync before merging. Use the same exact commit for preparation and dispatch. If beta advances, rebuild and review the new candidate. Existing tags and published assets are never replaced.

### Windows draft (default)

Follow the [private Windows procedure](private-beta-release.md) to prepare and sign the candidate locally. This route needs a private draft and uses GitHub-hosted machines. It requires no deployment environments or signing keys on GitHub.

Leave **Publish** clear for the first run. Windows runs the focused tests and compile. A separate Ubuntu job downloads only the four metadata files, verifies both signatures, checks the release against the source map inventory and compares all asset names, sizes and SHA-256 digests with GitHub. Draft listings require push access, so only the draft job has contents write access on this route. Its verification step uses no package install or downloaded release code.

After verification and approval, dispatch the same commit with **Publish** selected. The job repeats all checks before turning the existing draft into a prerelease. If publication or readback fails, inspect GitHub before retrying. Do not delete or overwrite a release to force a retry.

### All platforms

Select **all-platforms** only after provisioning the native hosts and signing service. Leave **Publish** clear to build only. Select it to create and publish a new private prerelease after verification.

The manual job tests the dispatched beta SHA, compiles the desktop renderer and fans out to three isolated native hosts. Each host checks local licensed inputs, rebuilds the renderer against an independently signed plan and returns the installer plus a signed run receipt. Windows rebuilds the application archive. macOS and Linux require reviewed images with matching archive contents. A separate authority verifies all three outputs and the geography parts, signs both manifests, creates a draft and checks all uploaded names, sizes and digests before publication. A mismatch leaves the draft for inspection. Check GitHub before retrying any interrupted publish.

The workflow depends on approval and signing infrastructure. A merge alone cannot generate an independent admission. Until the hosts and review service exist, use the [existing approved Windows process](private-beta-release.md).

## Test scope

- `npm run test:beta` runs the core regressions, including game state, saves, turn handling, release policy, installer security, account boundaries and updater behavior. The runner executes the entire selection and fails if Node reports more than 1,000 tests. It has no separate elapsed-time or file-count cutoff. The Actions job timeout still applies to the whole job.
- Pull requests to beta also include changed test files and directly named companion tests in server, src and electron. Renamed or indirectly affected logic may require an explicit additional case. Hosted PR jobs have read-only checkout and no signing environment.
- `npm run test:beta:assets` runs the seed and payload integration tests on each provisioned host. Source-only machines do not contain the four held map inputs.
- `npm test` runs the historical server and src suite without the beta test cap. The **Weekly beta regression tests** workflow on main checks out beta every Sunday at 05:17 Europe/Riga. You can also start it manually from main. Its result is independent of installer builds.

Hosted runs lack the four licensed map inputs. Shipped translations also fall below the historical 90% coverage goal. The short check exercises extraction, translation counts and placeholders. Live relay and private-runtime tests need separate isolated QA inputs.

## One-time infrastructure for all platforms

1. Keep the workflow path and dispatch inputs aligned on main and beta. Main must reject builds. Restrict beta-build and beta-publish to the protected beta branch. Restrict ephemeral runner groups to the reviewed workflow and ref. Never allow PR workflows on these hosts. The build jobs have read-only repository access. Only the publish job receives write access.
2. Register a GitHub App with device flow, Contents read and installation restricted to the private game repo. Testers need repository access. Set the nonsecret client ID as ERAFIELD_UPDATE_CLIENT_ID in beta-build. Include the same ID as erafieldUpdateClientId in the approved application package. Keep app secrets and signing credentials out of the game. The worker first tries anonymous release access, so existing clients can discover public releases once the repository opens. Test this before retiring the app. Public publishing requires a separate workflow review.
3. Provision isolated self-hosted runners labelled erafield-beta plus win32-x64, darwin-arm64, linux-x64 or release-authority. Use Node 22, Git, the platform's native tools, PowerShell 7 on Windows and GitHub CLI on the publisher. Use fresh runner temp folders. Keep ERAFIELD_INPUTS outside the checkout. The runner must have a real local path without links. Never place private material in uploaded artifacts.
4. Configure ERAFIELD_SIGNER as an absolute pinned executable and ERAFIELD_SIGNER_SHA256 as its lowercase SHA-256. The executable receives the operation, source SHA and absolute path. It must independently authorize the caller, commit and exact content. The windows operation Authenticode-signs the installer in place. The receipt, delivery and index operations write a 64-byte Ed25519 signature alongside the supplied JSON, appending .sig. Signatures are checked against the existing public release authority. Set ERAFIELD_WINDOWS_CERT_SHA256 to the approved certificate's SHA-256. The signer itself is outside this checkout. Do not copy a personal signing key into GitHub.
5. Install the protected inputs described below. Keep closed-beta rights and native approval separate. Exercise build-only first, including fresh install, both Windows upgrades, denied access, corrupt downloads, rollback, profile preservation and a second signed beta update on real hosts.

## Protected inputs for a source SHA

Under ERAFIELD_INPUTS/<commit> provide the following. All plan and acceptance JSON documents have an adjacent .json.sig signature. A review service must supply these inputs independently. None are generated by PR tests.

- seeds/default holds reviewed regions.geojson and cities.geojson. seeds/earlier holds fault-lines-2014-v1.geojson and modern-day-world-2026-10-v1.geojson. No remote acquisition or replacement of mismatches.
- win32-x64 contains plan.json using erafield-windows-build/2 with predecessor and additionalPredecessors, electron, admission, nsis and payload. The payload directory supplies reviewed static and vendor entries plus the approved connected launch and geography records. The build reconstructs native sources, compiler outputs and package metadata and verifies the entire signed archive inventory before NSIS.
- darwin-arm64 and linux-x64 each contain image.tar.gz with a single image root and plan.json using erafield-posix-build/1. The plan binds target, desktop identity, payload and archive SHA-256, archiveInventory, admissionSha256 and predecessors mapping older versions to installed archive SHA-256. An empty map is valid for a first release. macOS needs a signed bundle with Contents/MacOS/erafield and Contents/Resources. Linux needs erafield and resources. Both need an admitted ordinary connected host. macOS distribution and notarization still require platform acceptance.
- The publisher needs parts containing every original map part and a signed acceptance.json using erafield-beta-acceptance/1. It binds commit, version, geography manifest SHA-256, installers keyed by target with exact signed output digests and evidence matching delivery schema 2. A review service must supply acceptance after seeing the builds. The workflow currently stops if it is absent. Never substitute fixture evidence.

## For testers after activation

Close erafield. For a fresh install, keep all release .part files alongside the matching installer. An upgrade reuses matching verified maps. Windows uses the setup executable. On macOS arm64 or Linux x64, use bash with the downloaded .command or .run installer. These are per-user installers. Verify the release before running them. Never use administrator privileges or sudo as a workaround.

After the first updater-enabled build, a private update check can prompt for GitHub device authorization. Enter only the code shown by the game on the GitHub device page. Tokens stay in the native process and are saved only with OS encryption. Without an available private keyring, another sign-in can be necessary. Offline play remains available. Ctrl+Shift+U checks again or pauses the running operation. Add Alt while idle to forget the local credentials. A postponed update can reuse verified blocks. First downloads, changed compression or a server ignoring byte ranges may require the whole installer again. Save before choosing Restart and install. Keep any preserved backup and report the exact Setup message if an installation fails.
