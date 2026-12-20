<!-- Open Historia — portions (install, Android app, hub & preset docs) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). -->
<p align="center">
  <img src="docs/brand/readme-header.png" alt="erafield - A living world across time. A geopolitical sandbox." width="100%" />
</p>

<p align="center">
  <a href="#erafield-beta"><img src="docs/brand/badge-beta.svg" alt="Beta" /></a>
  <a href="LICENSE"><img src="docs/brand/badge-license.svg" alt="Licence: AGPL-3.0-or-later" /></a>
</p>

<p align="center">
  <a href="#what-to-try">What to try</a> &nbsp; / &nbsp;
  <a href="#report-a-bug">Report a bug</a> &nbsp; / &nbsp;
  <a href="#a-look-inside-the-game">Screenshots</a> &nbsp; / &nbsp;
  <a href="#development">Development</a> &nbsp; / &nbsp;
  <a href="#our-foundations">Credits</a>
</p>

## erafield beta

**Beta release** &nbsp; / &nbsp; Download link coming soon.
<!-- BETA_RELEASE_URL: Replace the line above with the approved beta release link. -->

erafield is an AI-driven geopolitical sandbox. Pick a country, give orders in your own words and see how the world responds. Start with real history, change one detail or invent the whole map.

This is where we try out new features, catch bugs and find out what still feels awkward. Play a campaign the way you usually would. If you have to stop and wonder where your orders went, we want to hear about it.

> [!IMPORTANT]
> Experimental features can change between builds. Start a fresh campaign or test on a copy. Keep a separate backup of any save or scenario you care about.

## What to try

| Try this | What to watch for |
| :--- | :--- |
| **Try a new feature** | Pick a change from the build notes. Can you find it in the game and use it without help? |
| **Advance a turn** | Send a proposal to a neighbour, then advance time. Does the reply match what you sent? Do the Council and the Dispatch name the right countries? |
| **Build a world** | Give a fictional country a new border. Reopen the scenario and start a campaign. Did the right country keep the territory? |
| **Revisit a bug** | Repeat the steps that broke something in an earlier build. Tell us which build you tried and whether it worked this time. |

## Report a bug

Share what happened with the erafield team in the same place you received the beta. In **Settings > Help & about**, select **Copy build information** and paste it into your report.

```text
Build and platform:
Scenario, country and in-game date:
Steps to reproduce:
What I expected:
What happened instead:
Does it happen again after reloading?
```

Even a one-off bug is worth reporting. A cropped screenshot or the exact error message helps. Leave out API keys, personal details and private save data.

If something works but feels confusing, tell us what you were trying to do and where you got stuck.

## A look inside the game

**Politics and institutions**

![The United States in 1923, with its government, legislature and political parties displayed alongside the world map.](docs/brand/screenshots/politics-1923.webp)

*United States, January 1923. A look at the government, legislature and political landscape of a country.*

**A world that responds**

![The Dispatch and The Council open alongside the political map of Europe in a 2026 campaign.](docs/brand/screenshots/dispatch-council-2026.webp)

*The Dispatch and The Council, April 2026. Follow events, consult your advisers and work with diplomatic correspondence.*

<details>
<summary><strong>More from the game: Vox and the diplomatic map</strong></summary>
<br />

![Vox and the diplomatic relations map during a simulated 2026 campaign.](docs/brand/screenshots/vox-diplomacy-2026.webp)

*Vox shows the simulated world's public discourse, while the diplomatic map displays relationships between countries.*

</details>

<sub>Development screenshots from simulated campaigns. In-game reports, dialogue, public posts and political map states are fictional simulation content, not real-world news or official statements. Interface and assets remain subject to change and review.</sub>

## Development

The project uses React, Vite, Node.js, Express and Electron, with MapLibre GL and OpenLayers for map rendering and editing.

The current package declares Node.js `^20.19.0 || >=22.12.0`. Use Node.js 22.12 or newer within a supported LTS release for desktop development.

| Area | Location |
| :--- | :--- |
| Game client and interface | [`src/`](src/) |
| Server and simulation state | [`server/`](server/) |
| Desktop application | [`electron/`](electron/) |
| Build and development tooling | [`scripts/`](scripts/) |
| Documentation | [`docs/`](docs/) |

### Local development

Use the independent erafield development and release procedures. Do not run inherited launch, build, packaging or asset-fetch commands against this baseline. Geographic data must come from reviewed, authorized sources. Do not use another project's application profile or map cache.

- [Game version and build information](docs/ERAFIELD_VERSIONING.md)
- [Private browser preview](docs/ERAFIELD_WEB_PRIVATE_PREVIEW.md)
- [Upstream reconciliation](docs/ERAFIELD_UPSTREAM_RECONCILIATION.md)
- [Desktop and release engineering](docs/ERAFIELD_PRIVATE_RELEASE.md)

With the approved development dependencies installed, the repository exposes the following checks:

```sh
npm test
npm run lint
```

A successful check does not by itself establish gameplay or release readiness.

### Contributing

We welcome contributions from the team, whether they involve code, scenario design, art, writing or testing. Keep changes focused, explain what changed and why, identify third-party material and its licence, and include relevant test results and screenshots for interface changes.

Coordinate changes with the maintainers before starting larger work. The existing upstream [`CLA.md`](CLA.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md) are retained for provenance; they do not establish an erafield copyright-assignment policy. Follow the team's agreed contribution process.

## Our foundations

erafield is built upon the foundations of [OpenHistoria](https://openhistoria.com/). We acknowledge the original project, its developers and contributors. erafield is developed independently, and its code is licensed under the [GNU Affero General Public License v3.0 or later](https://www.gnu.org/licenses/agpl-3.0.html) (AGPL-3.0-or-later).

**[Original OpenHistoria repository](https://github.com/Open-Historia/open-historia)** &middot; [Original contributors](https://github.com/Open-Historia/open-historia/graphs/contributors) &middot; [Source import](ERAFIELD_IMPORT.md)

## License and credits

**Code:** See the repository's [LICENSE](LICENSE) for the full licence text. Original copyright and applicable notices are retained.

Copyright (C) 2026 Open Historia

Portions of the original project and documentation are also copyright (C) 2026 Nicholas Krol, as identified in the relevant source notices.


## Scenarios Are Released Under CC BY 4.0

Scenarios posted or shared in any way are released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This does not grant rights to third-party maps, music, images or other material included in or referenced by a scenario. Those materials retain their own licences. Geographic data and redistribution rights require separate review.

## Music

The soundtrack by [Scott Buckley](https://www.scottbuckley.com.au/) includes "Passage Of Time", "Clear Skies", "Frankincense and Myrrh", "Discovery", "Honour Among Thieves", "A Kind Of Hope", "Legionnaire (2022 Remaster)" and "Vanguard", all released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Seven tracks were re-encoded at a lower bitrate to make the game smaller and otherwise unchanged. "A Kind Of Hope" retains the original recording and encoding, with the licence added to its tags. Track credits, source links and encoding changes are documented in [`public/audio/CREDITS.txt`](public/audio/CREDITS.txt).

## Code signing policy

The private erafield beta signs release metadata. The Windows installer is unsigned. The inherited [Open Historia signing guide](docs/code-signing.md) describes that project’s SignPath setup.

## Privacy

An erafield-specific privacy policy must reflect the actual services and data handling before public game availability. The inherited Open Historia policy is not a description of erafield's current service behaviour.

---

<p align="center"><sub><a href="https://erafield.net">erafield</a> &nbsp; / &nbsp; A living world across time.</sub></p>
