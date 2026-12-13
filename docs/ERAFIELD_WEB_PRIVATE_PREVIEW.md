# erafield WEB-1: private browser preview

Status: implementation checkpoint, not a playable release. Do not publish.

The browser engine, IndexedDB store, Vite web mode and same-origin API router are inherited. No server-side campaign sessions, content nodes or inference service are introduced. The public website workflow remains a landing-page-only, manually dispatched workflow.

## Local-only procedure

From this checkout, `node scripts/erafield-web-preview.mjs --check` checks the local geographic acceptance record before attempting to stage maps. It intentionally fails at the current checkpoint. Review authorized local geographic inputs and record their hashes in `docs/erafield-web-acceptance.json` only after genuine review. Do not mark the record approved merely to unblock a build. Set `ERAFIELD_WEB_MAP_CACHE` to an existing absolute local cache directory containing files matching the reviewed manifest. Offline staging never downloads a missing or invalid file and preserves corrupt inputs for diagnosis.

After approval, `node scripts/erafield-web-preview.mjs --build` assembles an ignored `dist-erafield-private/` directory, with the independent landing page at / and the web game at /play/. It refuses to overwrite an existing preview. The source landing page is unchanged. Generated seed files remain ignored. No publication workflow is invoked.

The intended local server command is `node scripts/erafield-web-preview.mjs --serve`. It rechecks prerequisites, requires a completed preview marker, binds only to 127.0.0.1:4179 with strict port selection, disables the inherited Vite API proxy and applies restrictive CSP and noindex headers. Do not expose it through a tunnel, deploy it or use the ordinary upstream web build as a substitute.

## Preview boundaries

The private build flag disables inherited demo restrictions, visit counting, hub index/music/comment reads, hub proxy calls, app update requests, service worker registration and legacy HTTP save migration. Its IndexedDB name is separate; existing wire-format identifiers are retained. The hub URL is blank in this build. The local CSP deliberately blocks external provider requests too; live BYOK is not yet enabled. Use a fresh browser profile for eventual acceptance. CSP is defense in depth, not proof that every navigation or network mechanism is isolated.

The legacy desktop/Android/web scripts are retained for architectural compatibility; they are not authorized paths for this private preview. No upstream geographic fetch is allowed under this checkpoint. The inherited public assets and links still need a full provenance and network audit before distribution.

## Outstanding acceptance

- Approved geography and local map cache; no independent distribution authorization recorded.
- Real web build, loopback serving and isolated browser launch.
- Network capture with no unintended upstream requests; test with an isolated profile.
- Scenario creation, turn commit, persistence, restore points, export/import, save compatibility and browser resource limits.
- Explicit user-selected AI provider allowlist, credential/storage review and real BYOK acceptance.
- Independent branding, metadata, optional community services and a separate explicit public release decision.

No public game deployment or repository publication is authorized by this document.
