# CP51 isolated private cloud Request contract

Only a genuine CP50 cloud harness bound to the same genuine CP47 publication harness can construct the handler. Shared synthetic account/session/database, separate bounded public/private stores. Fixed in-process http://127.0.0.1 origin; no socket, real authentication, durable storage or production route. Reuses CP48 bounded exact body reader; existing listener limits unchanged. Five provisional operations on four QA paths:
- GET /v1/qa/cloud/saves: owner-only current campaign/committed revision metadata, charged quota including pending/queued, no storage keys.
- POST /v1/qa/cloud/revisions/reserve: exact CP50 metadata JSON, 16,384-byte bound.
- PUT /v1/qa/cloud/revisions/:revisionId/package: exact raw ZIP Content-Length matching reservation, <=50,000,000 bytes; owner and state preflight before read. Revalidate exact bytes and synthetic approval, no upload of actual saves.
- GET /v1/qa/cloud/revisions/:revisionId/package: exact private committed unqueued bytes, no-store, length/hash, generic attachment name; no range.
- POST /v1/qa/cloud/resolve: exact CP50 selected/expected/alternate IDs; no deletion.

Reject wrong origin, cookies, method, range, query, content encoding/length, malformed metadata, credential fields and unapproved saves. Redacted known errors, generic unknown 503, no raw DB/stack/path leakage. Per-handler active bound is not independent session concurrency, global resource isolation or live transport. No request route for synthetic fixture approval, cleanup, retirement or storage path. Workshop fallback uses CP49 distribution policy. Guest Workshop download cannot access private revision. No deletion or automatic reclamation; owner recovery after dependency revocation does not imply scenario distribution or playable state. Native save projection/import, credential exclusion, real provider, durability/cleanup and release authorization remain outstanding.
