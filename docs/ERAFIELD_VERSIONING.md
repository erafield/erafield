# erafield game version and build identity (E010)

Root `package.json` is the canonical game version. Its root lockfile entries must match. Do not edit the renderer, installer and web version independently. Community Services has its own package and API identity. Desktop and web derive the same version from the root, while the platform and per-artifact build ID remain separate. The existing web updater's opaque timestamp remains compatible.

## Release channels

Use the [current promotion procedure](release-channels.md). The default branch remains `main`. Public beta is an optional desktop download. The browser always follows a verified stable release from `main`.

The release identity is the pair of root package fields: erafieldChannel and version. Keep both numeric lockfile versions equal to version. The beta branch uses beta and the main branch uses stable. A detached build reads the reviewed package, never the current branch name or local state. Promotion explicitly sets the destination channel and reviews its version and predecessor.

| Branch | Channel | Example title | Tag | GitHub type |
| --- | --- | --- | --- | --- |
| beta | beta | erafield Beta 1.0.4 | beta-v1.0.4 | Prerelease |
| main | stable | erafield 1.0.0 | v1.0.0 | Release |

Each channel advances its own MAJOR.MINOR.PATCH. Use major for compatibility breaks, minor for compatible features and patch for fixes. During 0.x, use minor for substantial milestones. Both channels can release the same number. Compare versions only within a channel. Save schema, service API, backend package and artifact build IDs remain independent.

The first new target is erafield Beta 0.1.3. Preserve published v0.1.0-beta.2 and its signed bytes. The updated team tool reads legacy vX.Y.Z-beta.N history and numeric beta-vX.Y.Z prereleases. Use the updated tool or install manually for the transition. Older tools cannot discover the new tags. Version changes never publish a release.

Player placement: a compact version stamp in the lower main-menu navigation rail, in the narrow-layout header, and the campaign's quick menu. Settings > Help & about includes version, channel, stage, platform, build and source revision, with copyable non-secret diagnostics. Modified source is explicitly identified; a Git base revision is not represented as an exact source commit. If Git is unavailable, the source is unknown. A clean Git commit identifies tracked source, not untracked geographic or other runtime inputs; release assembly also requires the independent byte inventories and acceptance.

Private compiler outputs emit `assets/erafield-build.json` with these same fields and stamp both the game version and the release channel in the compiled HTML. Quarantined desktop payload preparation checks the package version against the renderer and manifest. This is diagnostic identity, not a signature, admission decision or deployment authorization. Real packaged launch, cross-platform save compatibility, channel-specific profiles, CI release parity, Windows version resource mapping and release tags remain separate E010 work.

Routine commits retain `(type) Description` and PR titles retain `type(scope): description`. Do not add a version prefix to every PR. Release-specific PRs and changelogs may name their target version; approved immutable release tags follow the table above. No tag or release is created simply by changing the package version. The owner personally submits GitHub PRs.
