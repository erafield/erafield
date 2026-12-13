# Native Workshop lifecycle integration (source candidate)

This is the native continuation of the MAIN account/landing, technical Workshop, technical admission/staff and evidence-custody overlays. It does not activate a provider, deploy a service, issue admission evidence, or grant archive distribution/publication rights.

## Scope and admission

The existing account-only desktop admission schemas 1–3 and legacy full mode keep their prior capability boundaries. The new, explicitly separate native desktop schema erafield-connected-desktop-admission/4 uses mode community-read, retains the exact production account lifecycle record from schema 3 (accountManagement=true; rememberedSession remains explicit; no Discord provider), and requires communityLifecycle with exactly workshopLifecycle=true, staffModeration=<boolean>, evidenceSha256=<reviewed private scope evidence hash>. contentPolicySha256 remains null: this mode does not mount native archive download, upload, install, restoration or publication writers. The packaged entrypoint binds the additional reviewed evidence bytes from community-lifecycle-evidence.json. A hash identifies the reviewed artifact; it does not prove service deployment, rights or role acceptance by itself. Do not generate a positive admission record from local fixtures. Provider/host/geography/runtime/catalogue review and normal launch-record custody remain required.

The new scope is not the previously installed accounts-only admission. No existing approved installation or session is altered. Actual service community-read (or separately reviewed compatible service deployment), exact managed migrations/credentials, current provider scope, and staff role/governance/MFA configuration must be independently reviewed before a positive installation. No social provider changes are implied.

## Trusted composition

Only exact GET /v1/workshop/reviews with canonical scenarioId/versionId, optional afterId and explicit limit; POST /v1/workshop/actions (JSON <=16384 bytes); and separately enabled POST /v1/staff/moderation (JSON <=8192 bytes) are added. Success response limits 256000/512000, errors <=4096; existing TLS/public IPv4/hostname/header/framing/no-cookie/no-redirect/cancellation limits retained. Lifecycle-only transport rejects archive writer and cloud/archive reader routes. The main guard and transport use the same staged route policy; no renderer URL or arbitrary fetch/HTTP IPC.

The trusted player session runtime instantiates the verified technical Workshop and staff clients only on explicit opt-in. The existing captured SDK session and canonical server verification remain the identity authority. Session change, navigation, shutdown and profile custody loss fence late results and abort client operations. Staff requires complete verified account plus MFA; the service independently enforces staff roles, current governance, conflict exclusions and decision semantics. No role, token, storage key, provider ID or alternate actor authority is supplied by the renderer.

The new main-process bridge registers only admitted operations and exact top-level local frames; validates requests and reprojects accepted outputs through the technical contracts. The preload exposes named methods only for the separately admitted capability. No old unversioned rating/bookmark mutation is invoked by these surfaces.

## Presentation

Existing landing shell, account strip, catalogue and artwork remain intact. On admitted scenario details, players can read public version-labelled reviews, load current rating/bookmark state, rate/save the exact current version, load their own review, edit/withdraw with the current head, and report a specific revision. Creator management lists owned publications and version history and explicitly confirms terminal withdrawal against the exact visibility revision. Staff tools appear only when that scope is enabled and current session MFA is verified; the service still decides actual staff authorization. Report explanations and review bodies render as plain text. Staff queue supports dismiss, content unlist and review hide; no ban, reinstate or appeal override.

Unknown writes are not acknowledged as success. The renderer holds the original input in memory only for the unchanged verified presentation scope, blocks new mutations while the original is unresolved, permits explicit current-state inspection and then identical request-ID replay only where appropriate. Account/view identity changes discard private drafts and queues, redact the pending payload, and retain an unconfirmed-operation notice. No automatic replay, new UUID retry or stale-target fallback. A prior receipt does not establish a newer head.

## Remaining

Separate bookmark collection/list and removal-after-withdrawal presentation, non-review content reporting, actual archive publishing/delivery/installation, cloud sync/restore, staff enrollment/recovery, actual hosted migration/roles/activation and full application integration/visual acceptance remain open. The native archive round trip is TECHNICAL-7's synthetic-fixture native storage evidence, not production admission. No signed production issuer, real rights/credential-exclusion clearance or live product acceptance follows from this source candidate.
