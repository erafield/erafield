# erafield developer documentation

erafield is an independent AI-powered geopolitical sandbox. For contribution, start with [Contributing to erafield](../CONTRIBUTING.md) and [current development conventions](conventions.md). For current release and runtime boundaries, use [release channels](release-channels.md) and [local engineering constraints](ERAFIELD_LOCAL_ENGINEERING.md).

The subsystem references below include inherited engineering documentation. Read them against the current source revision; historical project names, URLs, platform delivery claims and commands are not current Erafield operating instructions. Preserve original attribution and do not use historical instructions to run builds, fetch assets or publish anything.

## Start here

- [Development conventions](conventions.md): source-only review, legitimate repository route, tests and attribution.
- [Architecture overview](architecture.md): subsystem reference; verify current runtime and channel behavior in source.
- [Prompt-making guide](ai-prompts.md): existing pipeline reference; verify current symbols and contracts before changes.

## Contents

### Getting Started
- [Architecture Overview](architecture.md) — Tech stack, the three build variants and the `VITE_OH_WEB` flag, boot sequence, directory map, and the frontend↔`/api`↔storage data flow.
- [Contributing & Conventions](conventions.md) — Repo/remote layout, release-channel workflow, PR-only process, commit/attribution and comment style, local dev, `node --test`, and frozen identifiers.

### Game
- [Game Map & Rendering](game-map.md) — In-game MapLibre rendering: region/country layers, owner colouring, disputed stripes, labels, cities/markers/units, the decorative globe, and `world.json` data flow.
- [In-Game UI (HUD, Panels & Buttons)](game-ui.md) — Complete HUD/panels/buttons reference: shell, z-index ladder, main menu, and every panel with its state/props and map/AI/server data flow.
- [Update Notices & History](update-notices.md) — The banners behind the vault door after an update, and the timeline under the menu's logo: when to write one (every player-facing change, unprompted), the entry format, themed banners, the kit, the house rules.
- [World State & Turn Model](world-state.md) — The `world.json`/`game.json` schema, normalizers, AI impact application, state distribution, country tags, and games-vs-scenarios storage.
- [Projects Funding & Canonical Integrity](projects-funding-and-integrity.md) — Deterministic Projects clock, scenario funding modes, no-GDP policy, stable IDs, secrecy boundaries, fail-closed territory settlement, and future Statistics V2 integration.

### AI & Prompts
- [Advisor Group Chat: Participation, Memory & Action Continuity](advisor-group-participation.md) - Native Group Chat ownership, individual versus shared-batch participation, strict pass and memory contracts, stable Action review, and scoped 2026-11-11 live acceptance evidence.
- [Individual Advisor Action History & Canonical Queue](advisor-action-history.md) - Historical JSON replay boundaries, strict queued-vs-resolved Action validation, native review-card continuity, and stale-ID regression evidence.
- [Advisor Diplomatic-History Context & Retrieval](advisor-diplomatic-context.md) - Bounded Advisor diplomatic briefings, exact dated message retrieval across active and archived chats, confidentiality, and measured long-campaign prompt reduction.
- [AI System Overview](ai-overview.md) — Transport/provider dispatch, key/relay security, streaming vs buffered, token caps, and the `runJsonTask` strict/salvage task pipeline.
- [Prompt-Making Guide](ai-prompts.md) — The reference for authoring and editing AI prompts: every variable, all tasks, end-to-end assembly, and the override/frozen-prompt model.
- [AI Return Schemas & Validation](ai-schemas.md) — AI JSON return schemas, the two-layer validator, and the `runJsonTask` strict/salvage retry discipline.
- [Prompt Budget](prompt-budget.md) — What a time skip sends, part by part, and how much a provider can cache: `scripts/prompt-size.mjs`, and the sizes before and after each change of the prompt compression (Phases 0 to 2).
- [Prompt Compression: the Quality A/B](prompt-compression-ab.md) — Whether the smaller skips read any worse: five saves through Gemini, code checks, a retention probe and a judge; round 2 measures the fixes (no spotlight, relevant countries in view, places, history tiers, the one-line list).

### Editor
- [Map Editor](map-editor.md) — The OpenLayers map editor: tools, region/owner/flag/tag editing, tier-1/tier-2 game-seed export, and how edits reach the game.

### Backend & Data
- [Server & API](server.md) — The Node/Express game server: routes, data-dir layout, asset serving, owner migration, and portability.
- [Map Data & Assets](assets-and-data.md) — Map-data & asset handling from GitHub-Release download through server override resolution to the browser caching/warming model.
- [Runtime Services](runtime-services.md) — Library/scenario/game stores, the country-name resolver, i18n/translator, and tags/labels/community-flags/map-settings services.
- [Languages & Translation](i18n.md) — Shipped language packs for the interface and the prompts' guidance, translation models on the device, Translate with my AI, a scenario's own language packs, the pattern and run lookup, writing UI code that translates (and what the extractor reads), regenerating the packs with Gemini.

### Web & Mobile
- [Historical Web Build architecture](web-build.md) — The browser-only `VITE_OH_WEB` build: fetch-interceptor fake backend, IndexedDB stores, the map files the build carries under its own `/assets`; saves stay in the browser and move by export/import.
- [Historical Android App architecture](mobile.md) — The Capacitor app with everything on the device: the `--mode android` bundle, the map inside the APK, file saving through the share sheet, native HTTP for LAN models, the `android` release channel and the build, and the move to the new app id with its handover build.

### Delivery
- [Historical Player Wiki architecture](wiki.md): reference only; review current Erafield website guidance before publication.
- [Historical delivery and deployment architecture](delivery-and-deploy.md): reference only. Use [current release channels](release-channels.md) for operational instructions.
