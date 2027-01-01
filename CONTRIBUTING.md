# Contributing to erafield

erafield is an independent, community-driven AI-powered geopolitical sandbox. Contributions are voluntary and welcome. Visit [erafield.net](https://erafield.net/) to discover the project and its community, or start with [the source repository](https://github.com/erafield/erafield).

## Working with the repository

- Start with the [README](README.md) and [current development conventions](docs/conventions.md). Before larger changes, coordinate with the maintainers about scope and the target branch.
- Use a focused pull request from your own fork or an authorized topic branch. Describe what changed, why, and how you checked it. Do not merge your own pull request or publish builds.
- Code is licensed under [AGPL-3.0-or-later](LICENSE); third-party materials and scenario assets retain their applicable terms. Contribute only material you have the right to share. Retain existing copyright, source and licence notices, including upstream credits. Identify third-party material and its licences; describe substantial AI assistance in the evidence accompanying the work where relevant. 
- Test within a reviewed, disposable environment. Include exact revision and test outcomes; say explicitly what was not run. With approved dependencies installed, the documented checks are `npm test` and `npm run lint`. Read [release channels](docs/release-channels.md) before any build or packaging work. Do not run disabled inherited commands, fetch unreviewed geographic assets, access production services, or reuse another project profile.
- For a visible change, provide relevant before/after screenshots or recordings across affected layouts. For player-facing changes, follow [the update notices guide](docs/update-notices.md) and [AGENTS.md](AGENTS.md). A docs-only change does not need a player-facing update notice.

## Reporting problems

Share bug reports or feature ideas through the Erafield community linked from [the website](https://erafield.net/). Include build information, scenario, steps, expected behavior and actual result. For a sensitive security concern, ask a maintainer or staff member for a private reporting route; do not post credentials, personal information or exploitable details publicly.

Preserved licence, authorship and source provenance are documented in [ERAFIELD_IMPORT.md](ERAFIELD_IMPORT.md). No separate copyright-assignment agreement has been adopted by erafield.
