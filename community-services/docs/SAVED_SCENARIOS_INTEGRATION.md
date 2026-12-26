# Saved scenarios — authenticated collection contract

Status: source candidate, release closed. No renderer redesign, native activation, hosted migration or publication. Baseline: MAIN-5 six-layer atlas composition index f4769d169569811fc68c2c790499c70fd989175d6198b942f1de8bb720a9f93c.

## Product behavior

- Existing bookmarks identify a scenario, not the version first saved. A saved scenario resolves to the current exact distributable version at read time. No historical saved-version identity is invented.
- Authenticated operation on existing POST /v1/workshop/actions: {"operation":"savedScenarios","afterId":null,"limit":25}. Input has exactly these fields. Limit 1–25. afterId is null or canonical UUID. No caller-supplied account identity.
- Response is {items,next}. Each item has exactly scenarioId, availability, versionId, ordinal, title, creatorUsername, packageBytes. Available items carry the current version and safe public metadata. Unavailable items carry scenarioId, availability:"unavailable", and null for all other fields. No moderation reason, owner-only metadata, or historical version disclosure.
- Ascending scenario UUID keyset; next is the final returned UUID when one extra result exists, otherwise null. This is not a chronological sort or a snapshot across pages. Cursor remains valid after removal. Refresh from null for new memberships or updated versions.
- Existing version-specific bookmark action adds/removes an available target; removeBookmark with scenarioId removes unavailable or available membership idempotently. Stale version actions must be rejected, never redirected silently to a newer version.
- Availability is a database distribution snapshot, not evidence that archive bytes exist locally, install is authorized, rights are verified, or a download will succeed.

## Admission

Apply database/access/saved_scenarios_candidate.sql only after the exact reviewed Workshop lifecycle candidate and separate owner authorization. Migration requires disabled social login, existing thirteen-function bridge, and no direct raw private access. Success adds only one guarded function (fourteen total); it does not enable LOGIN. No new credential. Existing v4 runtime expects thirteen functions and fails closed on a fourteen-function role.

Deployment v5 explicitly enables savedScenarios:true with accountManagement:true and staffModeration:boolean, existing provider/storage/admission fields, non-accounts mode. The full runtime continues to require branded durable admission. v1–v4 remain unchanged and do not expose this operation. Client createWorkshopLifecycleClient({savedScenarios:true,...}) must be explicitly opted in; its default rejects before SDK lookup/network. No new public endpoint.

## MAIN integration

MAIN owns the atlas renderer, native admission and desktop acceptance. Preserve all seven redesigned React/CSS source paths. Reconcile this delta against exact before hashes; do not overwrite concurrent runtime edits. In the future reviewed native successor, propagate a distinct saved-collection admission flag through connected account and alpha player session runtime constructors to the trusted lifecycle client. Extend the native operation gate and projectWorkshop page branch for savedScenarios only after verifying the named admission. Keep native default denied; do not treat existing Workshop admission as saved-collection admission. Existing /v1/workshop/actions is the only service route.

Use exact scenarioId/versionId when acting on an available row. Show unavailable entries without guessing metadata; allow explicit removal. Treat signed-out, unavailable, rejected, malformed and empty-success states separately. Never silently turn a failed read into an empty collection. Clear user data on session invalidation; discard stale results after account change. If removal returns outcome_unknown, explicitly re-read for the currently authenticated account before another user-directed action. No automatic replay, download, install, or write.

Evidence is local PGlite SQL, actual guarded HTTP handler and trusted client with disposable fixture sessions. No desktop visual or live provider acceptance.
