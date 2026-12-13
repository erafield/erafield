# erafield - bounded provider acceptance preparation

This contract prepares an explicitly reviewed, finite local engineering trial. It is not approval for any provider, a launch mode, an installer, production acceptance, a monetary spending guarantee or a credential-management redesign. The existing offline engineering launcher still refuses all provider-origin records and blocks Node outbound transport; the normal desktop and packaging gates remain blocked. No actual provider approval file is supplied by the source or UI.

## Why the native relay

The independent desktop's OpenAI-compatible provider path goes directly through the existing same-origin native relay, without a direct-browser attempt or CORS retry. Nonprivate renderer behavior is unchanged. The bounded record makes the renderer's external XHR/fetch unavailable even for the reviewed provider; its CSP stays self-only for connections. The native relay validates the exact endpoint, method, model, input size, explicit output cap, admitted message/tool/response-format envelope and bearer header before reserving an attempt. Model discovery, arbitrary paths and all GET requests are refused in this scope. Configure the exact model ID rather than relying on discovery.

This first prepared scope is deliberately limited to one OpenAI-compatible HTTPS chat-completions endpoint on standard port 443 and public IPv4 DNS answers. The transport selects a fresh connection, explicit TLS certificate validation and checked DNS lookup, in addition to the existing native metadata guard and manual/no-follow redirect behavior. Local HTTP/LAN models, Gemini native, Anthropic native, model discovery, batch APIs, externally executed provider tools and agents require separate review. The previous origin-only record format is retained as historical source behavior; it is not sufficient for this bounded acceptance. No broad provider capability is inferred.

## Reviewed record and durable reservations

The bounded record replaces the origin-list record in the separate owned acceptance profile, only after an exact owner authorization. It is named erafield-provider-origins.json and must be an unlinked regular JSON file. Its exact keys are:

- status: approved-private-provider-acceptance
- version: 1
- scopeId: 32 lowercase hexadecimal characters, unique to this trial
- reviewedBy and evidence: nonempty strings documenting the operator and actual review
- endpoint: canonical exact HTTPS chat-completions URL, no query, fragment, credentials or nonstandard port
- model: exact nonempty model ID (up to 256 characters)
- expiresAt: canonical UTC ISO timestamp including milliseconds
- maxRequests: positive integer, at most 100 (a ceiling, not a recommended amount)
- maxRequestBytes: positive integer, at most 2 MiB of serialized JSON payload
- maxOutputTokens: positive integer, at most 65,536, required explicitly in each request as exactly one of max_tokens or max_completion_tokens

An external reviewed provisioning procedure must create erafield-provider-acceptance-{scopeId}/scope.json and reservations/ in the same profile data directory. scope.json contains exactly scopeId and recordSha256 (SHA-256 of exact record bytes). Missing directories or marker, a changed review, malformed or gapped slots, expiry, an exhausted budget, wrong model/endpoint or invalid payload/header all refuse the request before transport. Each valid attempted send creates the next numbered reservation with exclusive creation and file flush, containing only index, reservedAt, requestBytes and outputCap. A failure, cancellation, retry or orderly process restart does not refund the attempt. The review file is checked again on each reservation, so deleting or changing it refuses subsequent sends; an already-sent request cannot be recalled.

This is an operator-controlled filesystem contract, not a signature, OS-level egress sandbox or protection against a local user deliberately editing/rolling back files. Deleting the final valid reservation could roll back the count; no such maintenance is permitted. A torn or gapped journal is refused rather than silently repaired. Do not copy the journal into another trial, reset it to retry, or add a new scope without explicit review. No prompts, API keys or provider responses are recorded in reservation files. The existing player-side provider settings and local relay carry credentials only at execution time; review their storage and diagnostics before real use.

Request count, serialized bytes and requested output caps are not actual input/output token billing or a hard currency cap. Verify the selected provider's wire-limit support, pricing, retention and any provider-side spending cap separately. No automatic live provider provisioning or source release-gate change is part of this preparation.

## Acceptance sequence

1. Verify native source and synthetic transport regressions; no external DNS or request in these tests.
2. Select an exact endpoint/model, owner-approved attempt count, request/output bounds, expiration, and provider-side cost controls. Never put a real API key into chat, QA receipts, source or approval files.
3. Review a separate local provider-enabled launcher and transport confinement without relaxing the offline launcher, normal gate or unrelated external-service restrictions.
4. Use only a new disposable campaign/profile to test actual approved turn, persistence, reload and Undo; reconcile transport attempts and provider usage. Stop at any mismatch or exhaustion. Keep this evidence distinct from synthetic replies and the current offline desktop.
5. Separately review isolated installer lifecycle, rights/notices and hosted workflow gates. No distribution or hosted artifact upload inferred.
