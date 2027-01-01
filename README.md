<!-- Open Historia — portions (install, Android app, hub & preset docs) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). -->
<p align="center">
  <img src="docs/brand/readme-header.png" alt="erafield - A living world across time. A geopolitical sandbox." width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="docs/brand/badge-license.svg" alt="Licence: AGPL-3.0-or-later" /></a>
  <img src="docs/brand/badge-status.svg" alt="Status: In development" />
</p>

<p align="center">
  <a href="https://erafield.net">Website</a> &nbsp; / &nbsp;
  <a href="#the-game">The game</a> &nbsp; / &nbsp;
  <a href="#create-a-world">Worldbuilding</a> &nbsp; / &nbsp;
  <a href="#report-a-bug">Report a bug</a> &nbsp; / &nbsp;
  <a href="#development">Development</a> &nbsp; / &nbsp;
  <a href="#our-foundations">Credits</a>
</p>

## What is erafield?

**erafield is an AI-driven geopolitical sandbox.** Take control of a country, write your own orders, negotiate with other governments and advance time to see how the world responds.

Play through a period of real history, explore an alternate timeline or build a world that has never existed. A campaign could begin with the Roman Empire, an independent Baltic state in the modern day or an entirely fictional kingdom on a continent of your own design.

We're building erafield as a free, community-driven game, with as much care for the worlds people create as for the worlds they play.

## The game

| | |
| :--- | :--- |
| **Govern** | Set policy, manage resources, develop your country and issue orders in your own words. |
| **Negotiate** | Talk to other governments, build relationships and pursue agreements. |
| **Explore** | Follow events, consult advisers and watch the political map change as time advances. |
| **Create** | Design scenarios, shape borders and establish the rules and starting conditions of a world. |

These are the core areas of the game we're developing. Individual systems, platforms and community features may differ between development builds.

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

## Create a world

Worldbuilding is central to erafield. A scenario establishes the world at the beginning of a campaign: its geography, countries, political situation, history and simulation rules.

| Historical | Alternate history | Fictional |
| :--- | :--- | :--- |
| Start from a real historical setting. | Change a starting condition and explore a different timeline. | Invent the geography, civilizations and history yourself. |

We want the scenario and map editors to give creators the freedom to build across eras and settings, from ancient civilizations to fantasy worlds and speculative futures. The game should follow the world established by the creator rather than force every scenario to resemble modern Earth.

## Play

Visit **[erafield.net](https://erafield.net)** for the project website.

Check the website for browser and desktop availability. The [erafield source repository](https://github.com/erafield/erafield) contains the game code and build scripts under [AGPL-3.0-or-later](LICENSE). In a stable browser build, **Source for this build** links to the revision running in your browser.

## Report a bug

Tell the erafield team what happened. In **Settings > Help & about**, select **Copy build information** and paste it into your report.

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
- [Browser builds and release checks](docs/ERAFIELD_BROWSER_RELEASE.md)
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

Coordinate changes with the appropriate Trustee or maintainer in [Discord](https://discord.com/invite/fwAy3sdKQy) before starting larger work. See [Contributing to erafield](CONTRIBUTING.md) for repository-specific guidance. Visit [erafield.net](https://erafield.net/) to discover ways to participate.

## Our foundations

erafield is built upon the foundations of [OpenHistoria](https://openhistoria.com/). We acknowledge the original project, its developers and contributors. erafield is developed independently, and its code is licensed under the [GNU Affero General Public License v3.0 or later](https://www.gnu.org/licenses/agpl-3.0.html) (AGPL-3.0-or-later).

**[Original OpenHistoria repository](https://github.com/Open-Historia/open-historia)** &middot; [Original contributors](https://github.com/Open-Historia/open-historia/graphs/contributors) &middot; [Source import](ERAFIELD_IMPORT.md)

## License and credits

**Code:** See the repository's [LICENSE](LICENSE) for the full licence text. Original copyright and applicable notices are retained.

Copyright (C) 2026 Open Historia

Portions of the original project and documentation are also copyright (C) 2026 Nicholas Krol, as identified in the relevant source notices.


**Provider trademarks**

Google, Gemini and the Gemini logo are trademarks of Google LLC. See [provider artwork and credits](public/brands/README.md) for sources and usage.

## Scenarios Are Released Under CC BY 4.0

Scenarios posted or shared in any way are released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This does not grant rights to third-party maps, music, images or other material included in or referenced by a scenario. Those materials retain their own licences. Geographic data and redistribution rights require separate review.

## Music

The soundtrack by [Scott Buckley](https://www.scottbuckley.com.au/) includes "Passage Of Time", "Clear Skies", "Frankincense and Myrrh", "Discovery", "Honour Among Thieves", "A Kind Of Hope", "Legionnaire (2022 Remaster)" and "Vanguard", all released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Seven tracks were re-encoded at a lower bitrate to make the game smaller and otherwise unchanged. "A Kind Of Hope" retains the original recording and encoding, with the licence added to its tags. Track credits, source links and encoding changes are documented in [`public/audio/CREDITS.txt`](public/audio/CREDITS.txt).

## Code signing policy

Windows installers for stable and beta are unsigned until SignPath Foundation signing is approved and integrated. Windows may show an unknown publisher warning. Both channels still require signed release metadata and verified installer hashes. See [release channels](docs/release-channels.md) for the current process. The [Open Historia signing guide](docs/code-signing.md) describes the inherited project.

## Privacy

An erafield-specific privacy policy must reflect the actual services and data handling before public game availability. The inherited Open Historia policy is not a description of erafield's current service behaviour.

---

<p align="center"><sub><a href="https://erafield.net">erafield</a> &nbsp; / &nbsp; A living world across time.</sub></p>
