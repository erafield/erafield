# erafield development conventions

Start with [Contributing to erafield](../CONTRIBUTING.md). This page is a short technical reference; contributor discovery belongs on the project website.

## Repository and branches

The project repository is [erafield/erafield](https://github.com/erafield/erafield). The current [release channel procedure](release-channels.md) distinguishes stable `main` from experimental `beta`. Use an isolated topic branch or fork after confirming the target with a maintainer. Changes land through reviewed pull requests; release publication is a separate authorized process. Never force-push shared branches or deploy from an ordinary contribution.

## Source review and tests

[README](../README.md) describes current dependencies and local development boundaries. Node.js 22 within the supported LTS range is appropriate. Read the relevant source and tests at a pinned revision before running commands. A first contribution can be a source review or a focused test with fictional fixtures, without private map data or credentials.

With reviewed development dependencies installed:

```sh
npm test
npm run lint
```

For targeted tests, use `node --test path/to/test.js` when the selected module and dependency requirements are understood. `npm run test:beta` on beta is the release-regression runner; provisioned geographical checks require separately reviewed assets. Do not treat source-only results as packaged or live acceptance.

Many older launch, build, packaging and asset-fetch commands have been replaced or disabled. Follow the independent [release guidance](release-channels.md) and [local engineering constraints](ERAFIELD_LOCAL_ENGINEERING.md); do not bypass gates or import other projects' profiles or credentials.

## Changes and attribution

- Keep scope small. Explain non-obvious decisions, preserve stable identifiers, and use nearby source patterns. Test behavior rather than simply asserting an implementation detail.
- Preserve all existing copyright and licence notices. Use your own legitimate contribution identity and cite third-party materials, datasets and dependencies. Do not remove historical credits or change licences.
- Keep private assets, personal data, logs, secrets and credentials out of commits and screenshots.
- Follow [AGENTS.md](../AGENTS.md) for player-visible change notices and screenshots. No visual change should be identified as such; docs-only work needs no player update notice.

## Historical references

The original upstream contributor agreement remains unmodified in [CLA.md](../CLA.md). Its original contributor and conventions documents are available at the preserved [source revision](https://github.com/erafield/erafield/tree/d51b4201dc074ba7be7040545271c15d8b2e6f01). They are historical references, not current contribution requirements. See [import provenance](../ERAFIELD_IMPORT.md) and [upstream reconciliation](ERAFIELD_UPSTREAM_RECONCILIATION.md).
