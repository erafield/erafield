# Normal desktop releases and stable web delivery

Owner decision, 2026-12-13: ordinary Releases in the private erafield/erafield repository are the desktop distribution surface. Beta uses prereleases, stable uses releases, and main also delivers the same version and revision to erafield.net/play. Temporary Actions artifacts may transfer build outputs between jobs but are not the product download surface.

## Implemented boundary

scripts/erafield-release-delivery.mjs validates an already accepted release bundle and prepares its exact normal GitHub Release assets and (stable only) complete Pages directory. It does not construct an installer, confer launch or geography approval, sign releases, dispatch Actions, publish, or deploy. Existing local-only preview and packaging checks remain unchanged. The signed manifest binds the installer bytes, exact clean compiler identities, version/channel/commit, the complete stable site inventory and independent acceptance evidence references. A trusted release authority must independently review those receipts; a hash field or a valid signature alone cannot prove runtime behavior, legal rights or Windows Authenticode acceptance.

The release authority SPKI SHA-256 fingerprint is provisioned independently in trusted configuration, not supplied by the bundle. This is not a request to create or export a production key. Ed25519 signatures cover the exact manifest bytes. Production key custody, rotation, revocation, release freshness, anti-rollback and authenticated private-repository downloads remain implementation and acceptance requirements for the updater. Never embed a personal access token or shared repository credential in a desktop client.

Inputs:
- A clean checkout at the exact reviewed revision, with package.json and package-lock.json agreeing on a releasable canonical game version. Development alpha.0 is not a release version.
- A fresh bundle root with desktop/ containing exactly erafield-{beta|stable}-{version}-setup.exe. Stable additionally contains site/ with the complete accepted deployment tree: unchanged landing page from that revision, play/index.html, play/assets/erafield-build.json and approved static assets. No beta files are deployed to the stable route. The web inventory must be independently accepted for public distribution, not copied from the local preview. The current geography manifest and previously held desktop inputs do not establish web or redistribution rights.
- The signed erafield-release-delivery/1 JSON manifest, its raw 64-byte signature, independently trusted public key, and fresh output directory. The precise fields are implemented and covered by the focused tests.
- ERAFIELD_RELEASE_KEY_SHA256 supplied by trusted release configuration.

CLI (prepare only):
node scripts/erafield-release-delivery.mjs CHANNEL REVIEWED_COMMIT ABS_BUNDLE ABS_MANIFEST ABS_SIGNATURE ABS_PUBLIC_KEY ABS_OUTPUT

The output release-assets/ contains the exact installer, release-manifest.json and release-manifest.sig. delivery-receipt.json declares the intended normal GitHub release tag, exact commit and prerelease flag, with published/deployed false. Stable also produces site/ containing the verified /play tree plus the exact landing page. An incomplete staging directory without a completed receipt is not a release. The receipt is not a signature and must not be trusted in place of re-verifying the signed manifest and file bytes at publication.

## Integration order

1. Reconcile this source proposal with the active beta and main branches. Native builder must produce the admitted, signed installer directly from the reviewed checkout with reviewed offline geography, runtime and locked Windows toolchain. General fresh-install and exact-predecessor upgrade paths must be tested. The previous owner-local installer is evidence, not a reusable release builder or permission to ship. No hosted builder has been provisioned.
2. Implement accepted public web build from the same stable revision, using the existing independent Vite web runtime and actual approved geography. Review browser capability/network policy, rights, complete build and campaign persistence. Do not remove preview restrictions from the existing local-only command. Stable version and source identity must equal desktop; individual build counters can differ.
3. Add protected manual release jobs to the two existing named workflows. Build and verify before the publication job receives write credentials. Use the ordinary private repository Release surface, immutable unique version tags, verified exact tag target, no overwrite or --clobber, and draft-first asset upload with verification before publishing. Use prerelease for beta; stable must stage the complete web site before any public deployment. Repository privacy does not establish asset rights, launch admission or authorization to activate the public game.
4. Integrate the complete stable site into the existing Cloudflare Pages project. Do not deploy only the landing directory after /play becomes active: a Pages deployment replaces the site's files. Preserve the existing landing-page workflow until an explicit transition; thereafter coordinate the two routes through one complete deployment. No beta deployment to /play. Cross-system release and Pages deployment are not atomic; record exact revision and recovery/rollback if either fails.
5. Native updater: authentic private downloads, signed exact release metadata, channel/monotonic version checks, file integrity, safe closed-game upgrade, save preservation and verified rollback. Actual two-version update and fresh-install acceptance required before enabling automatic update delivery.

Current live workflows remain unchanged and compile-only; no release or deployment action was taken. This proposal establishes the delivery intake and staging boundary, not the whole pipeline.

## Unified website workflow implementation — 2026-12-13

Supersedes the website transition portion of the initial proposal above. The existing named Deploy Erafield website workflow is the sole proposed production Pages writer. Its replacement supports manual dispatch and same-repository reusable calls, exact reviewed main revision, read-only repository access, one deployment concurrency group and a designated production environment. Beta is not a caller or production website deployment target. The actual active workflows on GitHub are unchanged pending review and adoption.

Modes:

- `website-update`: read the currently deployed stable compiler identity from the fixed erafield.net /play metadata URL; select the published normal Release with that exact version and source, not latest release or arbitrary caller-supplied game tag. Reconstruct the signed complete web inventory, compare the released landing bytes against Git, replace only index.html with the exact reviewed main landing page, verify all other bytes. Immediately before upload, recheck the deployed game identity and the complete local output. Missing/unrecognized deployed identity fails closed. No landing-only fallback. Continue using the old landing-only workflow before first stable game activation; transition the replacement at that activation, not as an independent premature main deployment.
- `stable-release`: specify the exact accepted stable version and release commit; require a published non-prerelease, non-draft GitHub Release, tag commit on reviewed main history, canonical package/lock version agreement, valid signed release manifest and complete site. Use the landing page from the same release commit, not a later main revision. This permits an explicitly reviewed retry of a released revision, including recovery after a failed Pages deployment; no automatic rollback or stable deployment monotonicity mechanism is implemented. Both modes deploy the entire verified site and check the exact live /play compiler identity plus root HTML digest. These are endpoint checks, not a full live asset crawl or gameplay acceptance.

Stable Releases retain their exact web tree as deterministically partitioned ordinary Release ZIP assets (`erafield-web-site-0001.zip`, etc.; each part at most 1 GiB of input bytes, each actual archive below 2 GiB). No additional artifact store or temporary Actions artifact is needed for website-only redeploys. The signed release manifest already covers every file; the archive worker checks paths, partition membership, byte limits, hashes and nonregular entries while streaming, without extract-all. Python standard library is used, no new dependency. Pack command on the exact clean stable release checkout:

    node scripts/erafield-website-delivery.mjs pack REVIEWED_COMMIT ABS_MANIFEST ABS_SIGNATURE ABS_PUBLIC_KEY ABS_SITE ABS_ARCHIVE_OUTPUT

## Preparing a private stable release with /play

This procedure supersedes the older publication proposal above. The implementation is local pending review. Use it only after the independent game and these workflows reach main with a stable X.Y.Z version. A beta release cannot update erafield.net/play. A website PR is needed only for changes to the site or its delivery code.

### Before activation

- Protect the GitHub environments `erafield-stable-release` and `erafield-website-production`. Restrict both to reviewed main runs. Configure `ERAFIELD_RELEASE_PUBLIC_KEY` (Ed25519 SPKI PEM) and `ERAFIELD_RELEASE_KEY_SHA256` (lowercase SHA-256 of SPKI DER) as trusted variables visible to both jobs. Keep signing keys offline. The beta signer has no role in this procedure.
- Configure the website environment with `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `ERAFIELD_PLAY_PASSWORD`. Follow [private access setup](ERAFIELD_WEB_PRIVATE_PREVIEW.md). Require Pages production fail-closed routing, the matching encrypted password and the plain production variable `ERAFIELD_PLAY_PROVIDERS=direct`. The API check can confirm the secret binding, but only an authenticated request can verify that the passwords match.
- Keep the landing-only workflow until the coordinated transition. Never use a landing-only upload once a game is installed. No step below authorizes signing, uploading, publishing or changing production settings.

### Offline Windows and browser preparation

Use a fresh, clean checkout at the exact reviewed main SHA, locked dependencies and held, verified web inputs. Use absolute paths and fresh output locations outside the checkout for the Windows files, manifest and upload set. Set `ERAFIELD_WEB_MAP_CACHE` and `ERAFIELD_WEB_SEED_ROOT` as described in the browser build guide. Set the trusted `ERAFIELD_RELEASE_KEY_SHA256` locally. The approved input directory must contain the signed Windows build plan (`plan.json`, `plan.sig`), `electron/`, `app.asar`, `admission/` and `nsis/` for this source tree.

    node scripts/erafield-prepare-stable.mjs build REVIEWED_SHA INPUTS PUBLIC_PEM WINDOWS_OUTPUT

The builder produces an unsigned setup and receipt under `compiled/`, a pending `review-template.json` and the complete local `dist-erafield-stable-site/`. Preserve these outputs. Sign a separate copy of the setup with Authenticode, keeping the name `erafield-stable-X.Y.Z-setup.exe`. Pin the reviewed DER certificate SHA-256 in `ERAFIELD_STABLE_CERT_SHA256`. Test that exact signed installer on a fresh install and, for an existing predecessor, an upgrade. Verify map provisioning and browser gameplay. Complete a separate copy of the review with the reviewer, evidence outcomes, signed installer and certificate hashes. Mark it approved only after acceptance. Never substitute a compile receipt for these checks.

    node scripts/erafield-prepare-stable.mjs manifest REVIEWED_SHA INPUTS PUBLIC_PEM WINDOWS_OUTPUT SIGNED_SETUP APPROVED_REVIEW MANIFEST

Have the independent release authority verify the evidence and sign the exact manifest bytes with Ed25519. Use a raw detached 64-byte signature. Prepare the final upload set on the same clean checkout.

    node scripts/erafield-stable-release.mjs pack REVIEWED_SHA SIGNED_SETUP MANIFEST SIGNATURE PUBLIC_PEM UPLOAD_DIRECTORY

Retain the returned manifest SHA-256 and asset inventory outside the upload directory. With separate authorization, create a private GitHub draft in erafield/erafield for a new tag `vX.Y.Z` targeting the full reviewed commit SHA. Leave prerelease off and do not create the tag ahead of time. Upload exactly the files from the completed pack. Record the numeric draft ID.

### Dispatch and recovery

1. Run **erafield Stable Release** from main at the approved SHA. The default `validate` runs tests and compiles in memory. It cannot publish.
2. Select `release-readiness` with that SHA, draft ID and manifest SHA-256 to rehearse the complete draft verification. The protected job requires write permission to see private drafts but this command only reads. It restores the signed website and checks the installer, tag, repository and previous stable versions.
3. When authorized, select `publish` with the same inputs. Tick `deploy_play` for the combined rollout. The combined path checks Pages settings before publication. Publication repeats draft verification, rechecks for changes and reads the published assets and tag back. Only a successful readback can trigger the reusable website workflow. It uses the exact same version and SHA. Environment approvals may still apply.
4. GitHub publication and Pages deployment can fail separately. After a publication error inspect the actual tag, draft and release before retrying. If GitHub succeeded and Pages failed, use the website workflow in `stable-release` mode with the exact published version and source SHA and a reviewed main SHA. Never republish the release to retry Pages. Check authenticated gameplay after the automated probes pass. For subsequent landing edits use `website-update` to preserve the installed game.
