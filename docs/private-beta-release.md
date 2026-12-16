# Private Windows beta releases

Use the private erafield/erafield repository. One beta tag carries the installer, release-manifest.json, release-manifest.sig and the complete set of geography parts. Keep the two source archives GitHub generates separate from the release inventory.

The version and channel policy is in [ERAFIELD_VERSIONING.md](ERAFIELD_VERSIONING.md). Use bare 0.1.3 for VERSION, beta-v0.1.3 for the GitHub prerelease and 0.1.0-beta.2 for CURRENT on the first upgrade. Use the updated team CLI or a manual install. Preserve v0.1.0-beta.2.

## Installing on Windows

For a fresh install, download the setup executable and every .part file from the same release into an empty local folder. Keep their names unchanged. Close erafield and run Setup. Setup verifies and joins the parts, and future installs reuse verified maps. An existing beta with the same maps needs only the new installer for a manual update. Keep the SHA-256 digest and signing information in the release notes.

## Preparing a release

1. Build, sign and review the installer and base desktop delivery from the same clean game commit. Retain the original signed delivery. Keep the reviewed release public key and its SHA-256 SPKI fingerprint in trusted configuration outside the download. Set ERAFIELD_RELEASE_KEY_SHA256 to that fingerprint.
2. Stage the reviewed installer and map parts together in a fresh first-install folder. Compare the SHA-256 of scripts/map-assets.json with the installed verifier's embedded geography version. Use the same manifest as the game build.
3. Run the command below with absolute paths. It verifies the signed base manifest, installer and part inventory, then checks the concatenated bytes of every map against the source manifest. Use an unused output path.

    node scripts/erafield-beta-maps.mjs VERSION GAME_COMMIT BASE_ASSETS FIRST_INSTALL PUBLIC_KEY NEW_MANIFEST

4. Review the new beta-only schema 2 document, sign its exact bytes with the authorized release key, and stage release-manifest.json and release-manifest.sig alongside copies of the installer and parts. The signing key stays outside the release. Preserve the existing schema 1 path for legacy releases and stable builds.
5. Run the draft command with the complete staged folder. Confirm the GitHub draft, tag target, asset digests, audience and installation instructions before publication. A failed verification leaves the draft unpublished. Do not upload extra files.

    node scripts/erafield-team-beta.mjs draft VERSION STAGED_ASSETS PUBLIC_KEY

## Downloading and checking updates

Use authenticated GitHub CLI access and the reviewed updater from a trusted checkout. Use an absent absolute output directory. Replace CURRENT with fresh for a new installation or a previously published version such as 0.1.0-beta.2 for the next sequential upgrade.

    node scripts/erafield-team-beta.mjs check CURRENT
    node scripts/erafield-team-beta.mjs download CURRENT OUTPUT PUBLIC_KEY

A fresh download stages all verified parts. Updates check the signed file list against the local geography cache or legacy beta profile. Missing maps trigger a full map download. Corrupt caches require review. The command checks the release inventory even when reusing local maps. It never launches the installer. Only run Setup after verification succeeds. Unpublished internal builds require a manual upgrade because they have no release history.
