# Workshop lifecycle production integration contract

Status: locally verified candidate, not hosted migration, admission, release or native acceptance.

## Composition
- Apply only after reviewed base social writer and versioned-social upgrade, with its login disabled during migration. The additive workshop_lifecycle_candidate.sql introduces a private immutable withdrawal ledger and exactly 13 executable bridge routines. Keep the existing service social credential; no new administrative credential is necessary. A mismatched capability set fails startup, including old four-function or six-function installations.
- Production community-read/full mounts the new lifecycle service with existing canonical session authority, catalogue, delivery and cloud reader. Accounts mode remains closed for these routes. The community-full writer still needs independently verified package/dependency/provenance assessment and cloud native projection, credential exclusion and import assessment. Never use fixture approvals or accept a declaration alone as proof. Do not reactivate the inherited GitHub hub.
- Native host: instantiate createWorkshopLifecycleClient({getSession,request,getAccountState}) in trusted composition, bind invalidate() to signout/session changes and shutdown. Its request adapter must separately admit only POST /v1/workshop/actions (JSON, bearer, explicit Content-Length 1..16384, JSON response max 256000 bytes, errors 4096) and GET /v1/workshop/reviews (guest, no bearer, exact query below, response max 256000 bytes). Retain exact api.erafield.net HTTPS, vetted public IPv4, no redirects/cookies, abort/timeouts and existing concurrency guards. No arbitrary URL or general HTTP renderer IPC. Keep route admission behind independently reviewed community capability; no accounts-only exposure. Existing transport and native composition intentionally not modified here. Retain existing bookmark-list/report client methods where needed; old unversioned rating/bookmark mutation endpoints now reject VERSION_REQUIRED (409). Do not invoke those for current UI.

## Contract
Authenticated action POST accepts exactly one object containing operation and the named fields; results are {schemaVersion:1,operation,result}. UUIDs are canonical lowercase nonzero UUIDs. No actor, token, identity, raw object key, policy override or authorization claim in request body.
| operation | fields | result |
| --- | --- | --- |
| state | scenarioId,versionId | scenarioId,versionId,ownRating (null or 1..5),bookmarked,canRate,metrics |
| rate | scenarioId,versionId,stars | same state |
| bookmark | scenarioId,versionId,enabled | same state |
| removeBookmark | scenarioId | enabled:false (works after withdrawal) |
| ownReview | scenarioId | review:null or {revisionId,reviewedVersionId,body,moderationHeld} |
| writeReview | requestId,scenarioId,versionId,expectedRevisionId,body | revisionId (equals requestId); expectedRevisionId null for first, otherwise exact current head; body null withdraws own existing review |
| reportReview | requestId,scenarioId,versionId,revisionId,category,explanation | reportId |
| ownPublications | afterId,limit | items,next (scenario ID cursor) |
| ownVersions | scenarioId,beforeOrdinal,limit | items,next (ordinal cursor) |
| withdraw | requestId,scenarioId,versionId,visibilityRevision | requestId,scenarioId,versionId,visibility:'withdrawn',visibilityRevision |

Read-only public GET /v1/workshop/reviews?scenarioId=UUID&versionId=UUID[&afterId=UUID][&limit=1..25], default limit 24. Return {schemaVersion:1,scenarioId,versionId,items,next}. Items contain revisionId, reviewedVersionId, reviewedVersionOrdinal, authorUsername, body, createdAt. Historical review version retained across updates; current distributable scenario/version is mandatory, hidden review heads excluded. Render review and explanation as plain text, never raw HTML. Report category harassment/spam/content/other; review body max 2000 code points; report explanation max 1000. Paginated owner listing limit 1..25, afterId nullable; versions beforeOrdinal nullable, >1 otherwise. Owner history includes finalized admissions only; no draft objects or object keys exposed. Withdrawal is terminal within this creator flow (does not revoke licenses or delete existing versions/dependencies). Do not treat moderation unlisting as creator withdrawal; it remains a separate staff-controlled lifecycle.

Client returns accepted/value, rejected/code, session_invalid, sign_in_required, account_incomplete, invalid_input, busy, unavailable, session_changed or outcome_unknown. Mutations with uncertain outcome require explicit reconciliation; refresh exact state/head, replay the identical request ID and payload only where appropriate. Never automatically retry a write with a new UUID. Rating/bookmark are desired-state operations for exact version; if changed, refresh current state instead of applying stale intent. A successful old review/withdrawal replay returns its historical result, not a new edit. Read-only operations are also fenced by current canonical identity; guest reviews never retrieve provider session. 401/403/404/409/429 and validation errors are distinct from transport/commit uncertainty. Do not expose raw SQL or provider details.

## Release boundaries
No live credentials, migrations, provider activation, public signup, Discord enablement, publishing or deployment. Existing staff moderation policy still requires reviewed staff linkage and MFA; the fixture exercises existing staff decision SQL, not a newly activated staff service. Download metrics requiring verified delivery receipts, actual archive upload/installation, external storage and legal rights review remain separate integration work. Existing public catalogue/featured/creator/search and cloud read/write contracts retained; no new sync or restore acceptance. Existing native account/landing changes preserved.
