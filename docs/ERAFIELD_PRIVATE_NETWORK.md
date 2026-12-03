# erafield private network boundary — NETWORK-1A (2026-12-03)

This is source-level containment, not live network acceptance or a general network sandbox. All launch and release quarantine remains in effect.

## Native and renderer policy

The independent profile sets OH_CHANNEL=erafield and pins 127.0.0.1:4180. Only this channel selects server/erafieldNetworkPolicy.js, which requires the exact binding and rejects non-loopback, unexpected Host/Origin and same-site/cross-site browser requests before the normal native routes. Local processes remain trusted; these headers are not authentication. CSP limits external resources and connections. The candidate Electron window installs a request filter using the very same policy object before loading the renderer; its existing external navigation, popup and permission denials remain. Neither inherited desktop entry point is enabled.

The following inherited services are refused in private mode: hub file downloads, remote music retrieval, official basemaps, multiplayer clock and presence; network-sharing writes are disabled. The hub fetch seam independently refuses private-mode downloads, update checks return local capability without fetching a feed, Discord IPC is disabled, and the inherited updater/shared engine are not exposed. Remote AI relay overrides and saved LAN relay settings cannot enable access. The existing local campaign stores, user-authored maps and local music routes are not blanket-disabled. Legacy modes retain their prior contracts.

## Provider review

No external provider is approved by default. A missing review file means an empty origin set; malformed, linked, oversized or nonregular files fail closed. The file is erafield-provider-origins.json in the owned profile's server/data directory, not in the repository. Format: status "approved-private-provider-origins", nonempty reviewedBy and evidence strings, origins array (at most 32 canonical HTTP(S) origins without trailing slash). No credentials belong in this record. No actual review file has been created. Approval is manual and requires the operator's separate explicit decision; ordinary game settings cannot add an origin. This review record is not a signature or protection against malicious local filesystem modification.

Each exact reviewed origin may be used for GET/POST at any path on that origin. The native relay retains its existing DNS/metadata, redirect, header, size and streaming checks and additionally checks this approval before transport. Renderer XHR/fetch can use the same origins (including preflight); CSP does not allow external images, scripts or frames from them. The filter rejects other external destinations, including ordinary WebSocket connections. Port 4180 is conservatively excluded from provider approvals. Known inherited service domains and literal metadata endpoints are also excluded. Prefer HTTPS for external providers; local HTTP may be reviewed separately. Origin approval is not per-request consent, a provider identity guarantee or a substitute for credential handling. Real CORS/preflight behavior, direct browser DNS and redirects between approved origins require runtime testing.

## Audit and outstanding acceptance

- server/server.js: inspected hub fetch, update routes, music and official map endpoints, clock, presence and relay; policy connected at native entry.
- src/Game/AI/main.jsx: inherited compatible provider relay fallback and direct Gemini/native Anthropic fetch paths must remain viable with reviewed origins; no actual provider calls exercised.
- src/runtime/hubImportCount.js, assets.js, countryFlags.js, institutionLogos.js: inherited import-count, remote tile/flag/logo URLs remain source references. Candidate HTTP filtering is not the final product-level removal of attempts or UI dependencies.
- src/multiplayer/transport/peer.js and src/multiplayer/signaling/nostr.js: WebRTC peer creation, public STUN servers and Nostr relays remain in source. CSP and webRequest are NOT adequate proof of UDP/WebRTC containment. Explicit private multiplayer capability gates, including the web preview and desktop renderer build identity, are required in NETWORK-1B.
- Electron/Chromium background traffic, model/download workers, agent/MCP and external agent networking, OS-level egress and pinned upstream build/dependency fetches are not covered by this application policy. Audit and explicit runtime evidence remain required.
- The independent web preview retains its separate offline CSP. This desktop policy does not enable its provider access or establish a browser egress guarantee.
- No real Electron window, game server, provider request, packet capture, installer, geographic asset acquisition, or deployment was performed. Tests exercise policy functions, filesystem fixtures, mocked request/middleware hooks and source wiring only. Do not lift quarantine based on these tests.

Next: NETWORK-1B private renderer identity/capability enforcement, WebRTC and signaling containment, remaining inherited-service and agent audit, provider transport review and explicitly authorized isolated behavioral acceptance. Then native shell parity and packaging, subject to geography and runtime gates.
