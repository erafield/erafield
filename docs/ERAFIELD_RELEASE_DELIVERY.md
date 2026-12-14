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

Upload all returned ZIP files to the same normal stable GitHub Release together with the existing installer, signed release manifest and signature. That publication step remains to be implemented with the actual Windows/web builders. Never attach beta website archives to the stable production route. Configure the independently pinned public key and its fingerprint in trusted GitHub variables and explicitly protect the designated erafield-website-production environment before activation; existing Cloudflare credentials remain scoped to the deploy step. No keys or credentials are provisioned by this proposal. Cloudflare's documented direct upload uses the prebuilt complete tree; the existing 20,000 file and 25 MiB per-file budgets remain enforced. The GitHub Release asset size limit is 2 GiB per file.

Future caller (illustrative, not yet connected to the active compile-only stable workflow): the successful actual stable publication job must expose the exact game version and invoke the existing workflow as a reusable job:

    deploy_website:
      needs: publish_stable
      uses: ./.github/workflows/erafield-deploy-website.yml
      with:
        mode: stable-release
        reviewed_commit: ${{ github.sha }}
        release_commit: ${{ github.sha }}
        release_version: ${{ needs.publish_stable.outputs.game_version }}
      secrets:
        CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
        CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}

Never connect a compilation receipt or a draft release to this call. Reuse the same workflow for retry or landing-only changes after first stable deployment. Existing private web preview and installer admission remain separate. Actual stable build, asset distribution rights, reusable Windows installer, protected environment, signing key custody, deployed /play, actual hosted runner acceptance and updater remain outstanding. This is a source proposal and no deploy/release action has occurred.
