# First stable release

The first stable version is 1.0.0. Use **Actions > erafield Stable Release** from the original repository's main branch. The stable release workflow couples Windows x64, macOS Apple Silicon, Linux x64 and the browser to the same reviewed main commit. The beta on its own branch remains a separate distribution for Windows, macOS and Linux. Keep the two channels' profiles, manifests, signing policies and version histories independent.

## Review the main candidate

- Compare the reviewed candidate with both main and beta before integration. Keep the weekly job on main targeting beta and the beta installer job restricted to beta. Keep the website and stable delivery workflows together. The coordinated website workflow replaces the standalone landing upload. Plan the transition around the first approved stable site.
- Check the root package, both lockfile versions and all three stable setup URLs together. For a first stable release, confirm no predecessor exists and use a null predecessor in the reviewed Windows plan. Recheck that the intended tag is unused.
- Run the full game suite, the release workflow tests and the independent renderer compilation. Review failures against the same tests on the published beta source. Check the actual release checkout with the locked dependencies installed in place. Linked dependency directories can fail the offline tool audit.
- Confirm the approved runtime, signed build plan, admitted application archive, toolchain and [release evidence](ERAFIELD_RELEASE_DELIVERY.md) correspond to the same clean source. Verify the Windows publisher status and the matching macOS and Linux receipts. Use the same signed plan for all three installers.

## Verify desktop delivery

Until SignPath Foundation signing is approved and integrated, stable Windows installers may ship without Authenticode on every version. Require Windows to report NotSigned and compare the installer with the exact compiler receipt. The approved review must declare windowsPublisher as unsigned, set signerCertificateSha256 to null and include the exact warning in unsignedWarning. Use the actual release version on the download page and in release notes. The first release reads as follows.

> The Windows 1.0.0 installer is unsigned. Windows may show an unknown publisher or a SmartScreen warning.

Later releases still require the previous signed manifest, verified upgrade inventory and upgrade tests. A failed signature never selects unsigned mode. Do not instruct users to disable security checks.

Download only the installer for the target platform. Setup reuses a verified map cache or matching local parts and downloads missing parts anonymously from the pinned public `beta-v0.2.3` release (up to 3.4 GB). Reopen Setup after a network interruption to resume. Keep enough free space for both the downloaded parts and the assembled maps. macOS and Linux use curl for online installation.

For offline setup, keep all nine files beside the installer with their original names. Pass `/OFFLINE` on Windows or `--offline` on macOS and Linux. The build pins the split file hashes from the signed desktop index. Verify `scripts/stable/map-downloads.mjs` against that index when geography changes. Eight installed paths share seven distinct maps. One map spans three parts.

1. Compare the part sizes and digests against the approved map inputs. Keep the part links and release assets available for fresh installs and repairs. When geography changes, recheck all links and the manifest before release.
2. In a disposable profile, test missing parts and a same-size modified part offline. Neither failure should install the game. Test an online fresh install without manual downloads, interrupt it and resume. Confirm mismatched bytes never enter the cache. Launch, start a campaign, save, exit and reopen. Check reuse of the verified cache with no parts beside setup.
3. Keep a separate beta profile. Check that the stable application never adopts beta credentials or campaigns. Run each application separately because the current desktop listener uses a fixed local port. Confirm uninstall preserves saves and shared geography.
4. On Windows, macOS and Linux, check each advertised beta installer against the signed beta index. Check anonymous download, install, upgrade, repair and launch on its target platform. Test each stable setup separately on a fresh native profile. Confirm the campaign reopens and the beta profile is unchanged. First installs refuse unexpected existing applications. Upgrades check the predecessor and the saved campaign. The beta updater and the staging-only account panel do not supply a stable updater or production desktop linking.


## Rehearse the public transition

Use the original `erafield/erafield` repository for code, builds, release tags, source links and downloads. The stable workflow accepts either visibility on the original repository ID. The beta channel has separate signing and visibility rules.

1. Before opening the repository, review its history, branch contents, Actions logs and artifacts, release files, dependency notices and redistribution rights for the held build inputs. Preserve the pinned foundation and all nine map parts. A Pages password cannot protect public GitHub downloads.
2. Keep the two GitHub release environments restricted to main. Check the stable signing operator, verification key and the [browser access settings](ERAFIELD_BROWSER_RELEASE.md). Keep beta keys separate.
3. On the intended main revision, rehearse with **Publish** clear. Review all three native results and the offline browser check. A rehearsal creates time-limited Actions artifacts and no release. Confirm graphics, account providers and actual operating system warnings separately.
4. After launch approval, verify from a signed-out browser that the original repository and the matching commit are readable. Set the intended Pages access policy, then run with **Publish** selected. Check the three downloads, all map links and the deployed game's source link. Verify live sign-in, save, restore and sign-out.
5. Keep the previous site and service pair together for recovery. Follow [release delivery](ERAFIELD_RELEASE_DELIVERY.md) to retry a failed website deployment without replacing the release.
