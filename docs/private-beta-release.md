# Private Windows beta releases

For automated three-platform releases see [Desktop beta updates](desktop-beta-updates.md). This page describes the earlier manual Windows procedure.

Use the private erafield/erafield repository. One beta tag carries Setup, the signed release manifest and every geography part. Updater-enabled deliveries also include desktop-index.json and desktop-index.sig. Keep the two source archives GitHub generates separate from the release inventory.

The version and channel policy is in [ERAFIELD_VERSIONING.md](ERAFIELD_VERSIONING.md). Use bare 0.1.3 for VERSION, beta-v0.1.3 for the GitHub prerelease and 0.1.0-beta.2 for CURRENT on the first upgrade. Use the updated team CLI or a manual install. Preserve v0.1.0-beta.2.

## Installing on Windows with the legacy manual build

For hosted 0.1.5 and later installers, follow [the current Windows instructions](desktop-beta-updates.md#for-testers-after-activation).

For a fresh install, download the setup executable and every .part file from the same release into an empty local folder. Keep their names unchanged. Close erafield and run Setup. Setup verifies and joins the parts, and future installs reuse verified maps. An existing beta with the same maps needs only the new installer for a manual update. Keep the SHA-256 digest and signing information in the release notes.

## Preparing a release

1. Build, sign and review the installer and base desktop delivery from the same clean game commit. Retain the original signed delivery. Keep the reviewed release public key and its SHA-256 SPKI fingerprint in trusted configuration outside the download. Set ERAFIELD_RELEASE_KEY_SHA256 to that fingerprint.
2. Stage the reviewed installer and map parts together in a fresh first-install folder. Compare the SHA-256 of scripts/map-assets.json with the installed verifier's embedded geography version. Use the same manifest as the game build.
3. Run the command below with absolute paths. It verifies the signed base manifest, installer and part inventory, then checks the concatenated bytes of every map against the source manifest. Use an unused output path.

    node scripts/erafield-beta-maps.mjs VERSION GAME_COMMIT BASE_ASSETS FIRST_INSTALL PUBLIC_KEY NEW_MANIFEST

4. Review the new beta-only schema 2 document, sign its exact bytes with the authorized release key, and stage release-manifest.json and release-manifest.sig alongside copies of the installer and parts. The signing key stays outside the release. Preserve the existing schema 1 path for legacy releases and stable builds.
5. For 0.1.4 onward, continue with **Windows update index** below. For legacy releases only, run the draft command with the complete staged folder. Confirm the GitHub draft, tag target, asset digests, audience and installation instructions before publication. A failed verification leaves the draft unpublished. Do not upload extra files.

    node scripts/erafield-team-beta.mjs draft VERSION STAGED_ASSETS PUBLIC_KEY

## Windows update index

Run from the clean beta checkout used to build the installer. Use absolute paths outside the checkout. Set ERAFIELD_UPDATE_CLIENT_ID to the same public GitHub App client ID as the packaged application. Keep credentials and the signing key out of the checkout and all assets.

1. Complete the signed Windows build, installation review and steps 1â€“4 above. STAGED_ASSETS must contain exactly the verified setup executable, all map parts and both release-manifest files. Use the signed Windows build plan, its detached signature the matching app.asar and the reviewed admission directory. INDEX_DIR must be a new directory separate from STAGED_ASSETS.

       node scripts/erafield-windows-draft.mjs index STAGED_ASSETS INDEX_DIR PLAN PLAN_SIG APP_ASAR ADMISSION_DIR

2. Independently review the printed SHA-256 and desktop-index.json. Verify the supported previous versions, block hashes, map identity and commit. Sign its exact bytes with the authorized release authority offline. Place the raw 64-byte Ed25519 signature at INDEX_DIR/desktop-index.sig. Never upload the plan or archive.
3. With authorization for that draft, use the authenticated GitHub CLI account to upload the verified files. This command creates a private draft only and checks the result.

       node scripts/erafield-windows-draft.mjs upload STAGED_ASSETS INDEX_DIR

4. Check the draft, release notes, access and asset list. Run the [Windows draft workflow](desktop-beta-updates.md) with Publish clear first. Check fresh installation, both supported upgrade paths, profile preservation and private sign-in before approving distribution.

## Downloading and checking updates

Use authenticated GitHub CLI access and the reviewed updater from a trusted checkout. Use an absent absolute output directory. Replace CURRENT with fresh for a new installation or a previously published version such as 0.1.0-beta.2 for the next sequential upgrade.

    node scripts/erafield-team-beta.mjs check CURRENT
    node scripts/erafield-team-beta.mjs download CURRENT OUTPUT PUBLIC_KEY

A fresh download stages all verified parts. Updates check the signed file list against the local geography cache or legacy beta profile. Missing maps trigger a full map download. Corrupt caches require review. The command checks the release inventory even when reusing local maps. It never launches the installer. Only run Setup after verification succeeds. Unpublished internal builds require a manual upgrade because they have no release history.
