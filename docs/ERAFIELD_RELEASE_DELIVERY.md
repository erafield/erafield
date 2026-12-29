# Stable desktop and web delivery

Run **Actions > erafield Stable Release > Run workflow** on `main` in `erafield/erafield`. This is the single release entry point for Windows x64, macOS Apple Silicon, Linux x64 and the game at `/play/`.

| Publish | Result |
| --- | --- |
| Clear (default) | Build, sign, install and test, then assemble the verified bundle as a one-day Actions artifact. No release, tag or Pages upload. |
| Selected | Repeat those checks, verify the production website policy and publish the exact tested bytes to GitHub and Cloudflare Pages. |

Only a manual first attempt on the current main revision qualifies. Start a new dispatch for a new build. Before each release, update the game and lockfile versions, installer URLs and release notes together. Keep the release tag unused. For additional checks see the [desktop checklist](ERAFIELD_STABLE_CANDIDATE.md) and [browser checklist](ERAFIELD_BROWSER_RELEASE.md).

## What the workflow checks

1. Validate the game and protected inputs. Recover the previous ordinary stable release from its signed manifest and hash-bound `stable-review.json`. The first 1.0.0 release has no predecessor. Keep the verified foundation on `beta-build-inputs-v1` and the nine reviewed parts on `beta-v0.2.3` available in this repository.
2. Build the browser site from the same commit, verify the map bytes, exercise the menu and signed-out catalogue offline and bind all desktop builds to its build ID. The desktop compiler creates one application archive. A separate job verifies the plan and requests a signature.
3. Package the three native installers. Fresh runners install each one, verify geography and separate profiles, start and reopen a campaign, and test upgrades when a predecessor exists. Check the unsigned Windows installer against the compiler receipt and retain the version-specific publisher warning. macOS uses an ad hoc seal without notarization.
4. Match the native receipts, smoke results, package digests and complete browser file inventory to the signed plan. A separate job signs the combined delivery manifest. The packer verifies the signatures and produces three installers, the manifest and signature, the review inventory and partitioned website ZIPs.
5. With Publish selected, the sole GitHub writer creates a staging draft and re-downloads every file. It checks the complete extracted site, signed assets, unchanged draft, current main and unused version again. The known superseded 1.0.0 draft is retained under a different draft name before publication. Unknown conflicting drafts stop publication. The release tag targets the exact reviewed commit.
6. The existing website workflow runs automatically with the published commit, version and manifest digest. It verifies the tag, source, full archive contents and Pages configuration, uploads the whole site, then compares live game identity, landing page, access, account session and map delivery.

## Configuration

- Protect the `erafield-stable-release` and `erafield-website-production` environments for main. Configure the same `ERAFIELD_STABLE_PUBLIC_KEY` (Ed25519 SPKI PEM) and `ERAFIELD_STABLE_KEY_SHA256` (SHA-256 of SPKI DER) in both. Put `ERAFIELD_STABLE_SIGNER_URL` ending in `/sign` only in the stable environment.
- Deploy the dedicated Worker from `tools/stable-signing` with `STABLE_SIGNING_KEY` (base64 PKCS8 DER) and `STABLE_ACTOR_IDS` (comma-separated numeric GitHub operator IDs) as Worker secrets. Use a separate key from beta. Preserve the stable key across releases. Rotation requires a reviewed predecessor migration.
- The repository supplies `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` to the preflight and reusable deployment. The website environment supplies `ERAFIELD_PLAY_PASSWORD` in protected mode. Public play requires an explicit matching policy in Pages and GitHub, plus public source. Changing repository visibility also changes access to GitHub files independently of the website.
- The hosted workflow explicitly sets ERAFIELD_WINDOWS_PUBLISHER to unsigned until SignPath Foundation is approved, integrated and verified. Keep ERAFIELD_STABLE_CERT_SHA256 unset in that mode. Require NotSigned, no signer certificate, exact compiler bytes and signed review evidence. Reject conflicting policy and a downgrade from a publisher-signed predecessor. Keep the stable Ed25519 plan, signed release manifest and verification pins mandatory. Only 1.0.0 may omit the predecessor. Later releases must verify the signed previous release and exercise upgrades.
- Check hosted runner availability, minutes and artifact storage before dispatch. The first site and bundle together exceed 7 GiB. Workflows keep intermediate artifacts for one day.

## Recovery

GitHub publication and Pages deployment are separate operations. If GitHub succeeds and Pages fails, leave the published files and tag intact. Use **Deploy erafield website** in `stable-release` mode with the reviewed main SHA, published release SHA, version and manifest SHA-256 shown in the pack summary. If a staging upload failed before publication, inspect the draft and the intended tag before a new dispatch. Staging drafts are identified by run ID and are never reused.

For landing-only changes select `website-update` with the reviewed main SHA and no release fields. That mode verifies the installed game before and immediately before upload and reconstructs the complete site while replacing only the landing page. Keep the previous site and compatible service version for recovery.

## Offline diagnostics

The commands below are for reproducing individual stages locally. The hosted workflow requires no manually uploaded draft or receipt. Preserve original evidence. Never publish an offline test bundle.

### Offline desktop and browser preparation

Use a fresh, clean checkout at the exact reviewed main SHA, locked dependencies and held, verified web inputs. Use absolute paths and fresh output locations outside the checkout for the Windows files, manifest and upload set. Set `ERAFIELD_WEB_MAP_CACHE` and `ERAFIELD_WEB_SEED_ROOT` as described in the browser build guide. Set the trusted `ERAFIELD_RELEASE_KEY_SHA256` locally. The approved input directory must contain the signed Windows build plan (`plan.json`, `plan.sig`), `electron/`, `app.asar`, `admission/` and `nsis/` for this source tree.

    node scripts/erafield-prepare-stable.mjs build REVIEWED_SHA INPUTS PUBLIC_PEM WINDOWS_OUTPUT

Keep the original setup and compiler receipt in compiled/, the review template and the complete dist-erafield-stable-site/. Copy the exact setup with its original name for independent review. Require NotSigned and no signer certificate. Set windowsPublisher to unsigned, signerCertificateSha256 to null and unsignedWarning to the exact versioned text from the download page. Record the installer and receipt hashes. Test a fresh install and, for every successor, an upgrade. Verify map provisioning and browser gameplay. Complete and approve the review only after acceptance.

On macOS Apple Silicon and Linux x64, use the same clean commit, public key fingerprint, signed plan, approved app.asar and admission files. Supply the matching local Electron 44.1.1 ZIP. Run one command on each respective host. The first stable release requires a null predecessor.

    node scripts/erafield-stable-unix.mjs darwin-arm64 REVIEWED_SHA INPUTS PUBLIC_PEM MAC_ZIP MAC_OUTPUT
    node scripts/erafield-stable-unix.mjs linux-x64 REVIEWED_SHA INPUTS PUBLIC_PEM LINUX_ZIP LINUX_OUTPUT

Transfer both installers and their adjacent darwin-arm64.json and linux-x64.json receipts beside the reviewed Windows setup. Check the hashes after transfer. Verify native first install, geography, campaign reopening and beta profile isolation for each. Record the results and exact hashes under `platforms` in the approved review. The macOS ad hoc seal does not establish developer identity or notarization. Verify actual download and OS launch behavior.

    node scripts/erafield-prepare-stable.mjs manifest-unsigned REVIEWED_SHA INPUTS PUBLIC_PEM WINDOWS_OUTPUT REVIEWED_SETUP APPROVED_REVIEW MANIFEST

Have the independent release authority verify the evidence and sign the exact manifest bytes with Ed25519. Use a raw detached 64-byte signature. Prepare the final upload set on the same clean checkout.

    node scripts/erafield-stable-release.mjs pack REVIEWED_SHA REVIEWED_SETUP MANIFEST SIGNATURE PUBLIC_PEM UPLOAD_DIRECTORY
