# First stable release

The proposed version is 1.0.0. The stable release workflow couples Windows x64, macOS Apple Silicon, Linux x64 and the browser to the same reviewed main commit. The beta on its own branch remains a separate distribution for Windows, macOS and Linux. Keep the two channels' profiles, manifests, signing policies and version histories independent.

## Review the main candidate

- Compare the reviewed candidate with both main and beta before integration. Keep the weekly job on main targeting beta and the beta installer job restricted to beta. Keep the website and stable delivery workflows together. The coordinated website workflow replaces the standalone landing upload. Plan the transition around the first approved stable site.
- Check the root package, both lockfile versions and all three stable setup URLs together. For a first stable release, confirm no predecessor exists and use a null predecessor in the reviewed Windows plan. Recheck that the intended tag is unused.
- Run the full game suite, the release workflow tests and the independent renderer compilation. Review failures against the same tests on the published beta source. Check the actual release checkout with the locked dependencies installed in place. Linked dependency directories can fail the offline tool audit.
- Confirm the approved runtime, signed build plan, admitted application archive, toolchain and [release evidence](ERAFIELD_RELEASE_DELIVERY.md) correspond to the same clean source. Verify independent Windows signing and the matching macOS and Linux receipts. Use the same signed plan for all three installers.

## Verify desktop delivery

For the first stable 1.0.0 installer only, the owner permits a Windows build without Authenticode. Use the explicit `manifest-unsigned-1.0.0` mode with an exact copy of the compiler output. Keep the signed build plan and signed release manifest. Check that Windows reports NotSigned. The independent review must set `windowsPublisher` to `unsigned`, leave `signerCertificateSha256` null and include the exact warning below as `unsignedWarning`. Display it on the download page and in the release notes.

> The Windows 1.0.0 installer is unsigned. Windows may show an unknown publisher or a SmartScreen warning.

Other releases retain the pinned Authenticode check. A failed signature never selects unsigned mode. Do not instruct users to disable security checks.

For each stable setup, use the matching geography cache or put all nine map parts beside the installer before starting it. Keep the original file names. The current website links the exact parts from beta-v0.2.3. Eight map paths share seven distinct file hashes. The largest file spans three parts.

1. Compare the part sizes and digests against the approved map inputs. Keep the part links and release assets available for fresh installs and repairs. When geography changes, recheck all links and the manifest before release.
2. In a disposable, empty Windows profile, test missing parts and a same-size modified part. Neither failure should install the game. Restore the verified files, install, launch, start a campaign, save, exit and reopen. Check reuse of the verified cache with no parts beside setup.
3. Keep a separate beta profile. Check that the stable application never adopts beta credentials or campaigns. Run each application separately because the current desktop listener uses a fixed local port. Confirm uninstall preserves saves and shared geography.
4. On Windows, macOS and Linux, check each advertised beta installer against the signed beta index. Check anonymous download, install, upgrade, repair and launch on its target platform. Test each stable setup separately on a fresh native profile. Confirm the campaign reopens and the beta profile is unchanged. The first macOS and Linux installers refuse existing stable installations. The beta updater and the staging-only account panel do not supply a stable updater or production desktop linking.

## Prepare the public mirror

Keep the authenticated build and signing workflows in the private repository. Use https://github.com/erafield/erafield-public for distribution. Prepare a history-free source snapshot from the exact selected tree, preserving license files, source, executable modes and build instructions. Name the source tag source- followed by the full reviewed build commit. Compare the tree IDs. Keep Actions disabled on the distribution repository and keep all signing material and private builder assets out. Mirror only reviewed release files with the original digests. Check the stable and beta release links, all nine parts and the revision-specific source link anonymously before enabling play.

## Rehearse the public transition

Keep the game closed until the release owner approves opening it. Review these dependencies together.

- **Repository contents.** Review history, all branches, tags, release assets, workflow artifacts and logs. Move internal build inputs and predecessor records to protected storage before changing visibility. Preserve immutable hashes, approved download paths and repair support. Rehearse readback of the new inputs and a full next-release build before retiring any old location.
- **Release controls.** Current dispatch jobs, release scripts and beta signer check private repository identity. Plan the transition with the signer and protected environments. Preserve exact repository ID, workflow, ref, reviewed SHA, channel, authorization and signing checks. Never expose signing credentials to untrusted pull requests.
- **Browser artifacts.** A stable GitHub release includes site archives. A website password only controls requests to that site. Coordinate any public archive distribution with approval to release the game. Verify anonymous access to the matching source tree and all advertised downloads.
- **Accounts.** Follow the [browser release checklist](ERAFIELD_BROWSER_RELEASE.md). Verify production identity settings, privacy information, access controls, both account providers, restore and rollback on the approved target. Opening play needs a reviewed access and probe change.

Keep the previous site and service pair together for rollback. Preserve signed published assets and matching source. If a release has already been published, repair delivery separately without replacing its bytes.
