# Release channels and promotion

Use one repository, [erafield/erafield](https://github.com/erafield/erafield). Keep `main` as the default. Visibility controls who can see the repository. The branch and reviewed package determine the release channel.

| Branch | Published experience | Workflow |
| --- | --- | --- |
| `main` | Stable desktop downloads and [public browser play](https://erafield.net/play) from the same verified commit | erafield Stable Release |
| `beta` | Optional experimental desktop installers, separate profile, GitHub prerelease | Desktop beta installers |

The two versions advance independently. A beta release cannot become GitHub's latest stable release or deploy /play. The release workflows use manual dispatch with publishing off by default. Merging code does not ship it.

## Promote a beta

Use a clean checkout of the latest `origin/beta` with the signed-in GitHub CLI, Node 22 and Git. Refresh both branches before starting. Confirm the beta work you want has landed. Review open feature branches separately. Check free space first.

For the first stable release, preview the exact source, channels, installer links, release inventory and local signing Worker fingerprints.

```sh
node scripts/erafield-promote.mjs 1.0.0
```

This command reads Git and GitHub. It makes no writes. The preview can run from a preparation branch but reads the actual remote-tracking beta and main trees. Check that the release tooling has landed on beta before preparing the promotion.

Once authorized to create a local integration and stage the result, run the same command with `--prepare` from clean beta.

```sh
node scripts/erafield-promote.mjs 1.0.0 --prepare
```

This creates a local `promote/v1.0.0` review branch based on main and merges the exact beta commit without committing. It stages the stable channel, both lockfile versions and the landing page. It preserves beta's own version and source branch. Installer links follow the newest **published** beta, which can trail beta source. The nine geography links stay pinned to their reviewed release. Only generated channel differences from earlier promotions can be resolved automatically. Reconcile any independent main changes through normal review first.

1. Review `git status` and `git diff --cached origin/beta`. Only the package, lock and landing may differ from beta. Review the full changes against main too. Run `node --test server/erafieldPromotion.test.js server/erafieldStableDispatch.test.js server/erafieldWebsiteDelivery.test.js` and the complete stable validation suite. If preparation stops, inspect the review branch before continuing. An unfinished local merge can be abandoned with `git merge --abort` after checking for work to preserve.
2. With the appropriate approvals, commit the reviewed integration, push that branch and open a PR into `main`. Use a merge commit to preserve beta ancestry. Confirm neither branch moved during review. If either moved, regenerate from the newly reviewed heads. Avoid a raw beta merge that would leave the stable package marked beta.
3. On the resulting main commit, run **erafield Stable Release** with **Publish** clear to rehearse. Check installer tests, signed plan, manifest and browser acceptance. When release is approved and access checks pass, start a fresh run on that same commit with **Publish** selected. The workflow publishes stable desktop and then deploys the verified browser package. Check both outcomes. If the last step fails, inspect the live identity before recovery. Never overwrite the published tag.
4. Continue experimental work on beta. Choose the next stable version explicitly for each promotion. Every release after 1.0.0 requires a verified signed predecessor manifest and upgrade tests.

## Windows installers until SignPath

Stable and beta installers may ship without Authenticode until SignPath Foundation signing is approved, integrated and verified. This applies to later releases too. Preserve the versioned Windows warning on every stable download page and release. Continue signing the build plan, release manifest and beta update index with the separate release authorities. Require the exact reviewed installer bytes and all normal upgrade checks. No failed signature may fall back to unsigned delivery. See [release verification](ERAFIELD_RELEASE_DELIVERY.md).

## Before opening access

- Review all reachable history, other branches, issues, PRs, Actions logs and artifacts, build inputs and published assets for public distribution. Resolve sensitive material before changing visibility. Preserve required license notices and source offers. Keep the existing repository identity and default branch.
- Protect both branches and release environments. Restrict changes to trusted workflow and signing code. Check who can dispatch and approve runs. Verify the beta and stable signing services separately against reviewed sources and the current runtime admission. Preserve distinct signing keys and the public key pins. Never put signing keys in a checkout.
- Keep /play protected during private rehearsals. For a public stable release, set `ERAFIELD_PLAY_ACCESS=public` in the GitHub production website environment and in the matching Pages production binding during the approved launch. Preserve restricted provider access and the encrypted bridge secret. A repository visibility change alone cannot deploy the site.
- Test signed installers and anonymous downloads on all platforms, an upgrade from the previous beta, profile separation and a fresh browser session without a password. Verify the deployed build identity against the signed stable manifest. If anything differs, pause further publication and use the last verified deployment for rollback.

See [desktop beta updates](desktop-beta-updates.md) and [versioning](ERAFIELD_VERSIONING.md) for private staging, shared release rules and version identities.
